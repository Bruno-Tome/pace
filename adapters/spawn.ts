// Carrying a spawn out (ADR 0031): an approved spawn on the board becomes an agent: a worktree on a branch of its own where the template asks for one, a tmux
// window running the host's program with the task's brief as its first prompt, and the agent registered on the board with its pane. Every outside effect goes through a
// `SpawnPort` (git and tmux, each an argv and never a shell string), so that a test answers for them and starts nothing. A worktree is never removed here: what failed
// after it was made is left where it is, and the answer says so.

import { execFileSync } from 'node:child_process'

import { board as boards, canSpawn, type boardtools, firstPrompt, type fleetfile, safeName, startArgv, worktreeOf, type ChildMode } from '../core/api.ts'
import { serverOfEnv, setOptionCommand, windowCommand } from '../core/tmux.ts'

type Fleet = fleetfile.Fleet
type BoardPort = boardtools.BoardPort

type Outcome = { ok: true } | { ok: false; why: string }

/** What a spawn needs of the machine */
export type SpawnPort = {
  /** `git worktree add -b <branch> <path> <from>` in the repo */
  addWorktree(o: { repo: string; path: string; branch: string; from: string }): Outcome | Promise<Outcome>
  /** A window of tmux in `cwd` running `argv` as a program of its own (never through a shell), in `session` where the fleet names one; the pane it made */
  openWindow(o: { name: string; cwd: string; argv: string[]; session: string | null; keepOnExit: boolean }): ({ ok: true; pane: string } | { ok: false; why: string }) | Promise<{ ok: true; pane: string } | { ok: false; why: string }>
  /** Closes a pane that was opened and must not stay */
  closePane(pane: string): void | Promise<void>
}

export type SpawnJob = {
  port: SpawnPort
  board: BoardPort
  fleet: Fleet
  /** The repo's main checkout: where a worktree is added from, and the folder of an agent whose template wants none of its own */
  repoRoot: string
  /** The spawn on the board, approved */
  spawn: string
  /** The mode the agent is to run in, as canSpawn said */
  mode: ChildMode
  now: number
}

export type SpawnResult = { ok: true; agent: string; pane: string; folder: string } | { ok: false; why: string }

/** Turns an approved spawn into a running agent, or says why not and marks the spawn failed on the board */
export async function startSpawn(o: SpawnJob): Promise<SpawnResult> {
  const read = await o.board.read()
  if (read.state !== 'ok' && read.state !== 'prev') return { ok: false, why: 'the board cannot be read' }
  const spawn = read.value.spawns[o.spawn]
  if (!spawn) return { ok: false, why: `no spawn ${o.spawn}` }
  if (spawn.state !== 'approved') return { ok: false, why: `${o.spawn} is ${spawn.state}, not approved` }
  const failed = async (why: string): Promise<SpawnResult> => {
    await o.board.update(b => boards.failedSpawn(b, { at: o.now, spawn: o.spawn }))
    return { ok: false, why }
  }

  const template = o.fleet.templates[spawn.use]
  const host = template ? o.fleet.hosts[template.host] : undefined
  if (!template || !host) return failed(`${spawn.use}: the template or its host is not in the fleet`)
  const task = spawn.task ? read.value.tasks[spawn.task] ?? null : null
  const started = { use: spawn.use, host: template.host, provider: host.provider, model: spawn.overrides.model ?? template.model, effort: spawn.overrides.effort ?? template.effort, mode: o.mode }
  const argv = startArgv(host, started, firstPrompt(spawn.task, task, spawn, template.instructions))
  if ('error' in argv) return failed(argv.error)
  const tree = worktreeOf(o.repoRoot, template, o.spawn)
  if (tree && 'error' in tree) return failed(tree.error)
  if (!safeName(o.spawn)) return failed(`${o.spawn} is not a name pace can use`)

  let folder = o.repoRoot
  if (tree) {
    const made = await o.port.addWorktree({ repo: o.repoRoot, path: tree.path, branch: tree.branch, from: tree.from })
    if (!made.ok) return failed(`the worktree for ${o.spawn} could not be made: ${made.why}`)
    folder = tree.path
  }
  const opened = await o.port.openWindow({ name: 'pace-' + template.role, cwd: folder, argv, session: o.fleet.tmux.session, keepOnExit: o.fleet.tmux.keepPaneOnExit })
  if (!opened.ok) return failed(`its window could not be opened: ${opened.why}${tree ? ` (the worktree ${tree.path} was made and is left)` : ''}`)

  let agent = ''
  const registered = await o.board.update(b => {
    agent = boards.newAgentId(b, host.kind)
    const r = boards.spawned(b, {
      at: o.now, spawn: o.spawn, agent,
      info: { host: host.kind, template: spawn.use, role: template.role, provider: host.provider, pane: opened.pane, tmux: serverOfEnv(process.env.TMUX) ?? null, session: null, worktree: folder, branch: tree?.branch ?? null, capabilities: template.capabilities, parent: spawn.by },
    })
    return r.ok ? { ...r, id: agent } : r
  })
  if (!registered.ok) {
    await o.port.closePane(opened.pane)
    return failed(`it could not be put on the board: ${registered.error}${tree ? ` (the worktree ${tree.path} was made and is left)` : ''}`)
  }
  return { ok: true, agent, pane: opened.pane, folder }
}

export type AnswerJob = Omit<SpawnJob, 'mode'> & {
  /** The person's answer: start it, or do not */
  approve: boolean
}

/**
 * The person answers a spawn that waits for them (canSpawn said `ask`): the board records them as the one who decided, and an approval is carried out at once, in the
 * mode `ask` (the harness asked, so the agent it starts never runs looser than that). A spawn already decided is not answered twice.
 */
export async function answerSpawn(o: AnswerJob): Promise<(SpawnResult & { approved?: true }) | { ok: true; approved: false; why?: string }> {
  const read = await o.board.read()
  if (read.state !== 'ok' && read.state !== 'prev') return { ok: false, why: 'the board cannot be read' }
  const spawn = read.value.spawns[o.spawn]
  if (!spawn) return { ok: false, why: `no spawn ${o.spawn}` }
  if (spawn.state !== 'pending') return { ok: false, why: `${o.spawn} is ${spawn.state}, not waiting for the person` }
  // An approval asks canSpawn again, in the same locked update that records it: a limit reached since the request (another agent, another approval) denies it. This spawn is
  // not counted against itself, and a reuse or an ask does not stop the person's approval.
  let refused: string | null = null
  const decided = await o.board.update(b => {
    refused = null
    if (o.approve) {
      const { [o.spawn]: _this, ...others } = b.spawns
      const d = canSpawn(o.fleet, { ...b, spawns: others }, { by: spawn.by, use: spawn.use, overrides: spawn.overrides, now: o.now }, null, 'ask')
      if (d.kind === 'refuse') refused = d.why
    }
    return boards.decideSpawn(b, { at: o.now, spawn: o.spawn, state: o.approve && refused === null ? 'approved' : 'denied', by: 'user' })
  })
  if (!decided.ok) return { ok: false, why: decided.error }
  if (refused !== null) return { ok: true, approved: false, why: refused }
  if (!o.approve) return { ok: true, approved: false }
  const r = await startSpawn({ ...o, mode: 'ask' })
  return r.ok ? { ...r, approved: true } : r
}

/** The machine's: git and tmux, run as argv with a time limit each */
export function nodeSpawnPort(run: (argv: readonly string[]) => string = argv => execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 })): SpawnPort {
  const said = (e: unknown): string => {
    const err = e as { stderr?: string | Buffer; message?: string }
    return String(err.stderr || err.message || e).trim().split('\n')[0]!.slice(0, 300)
  }
  return {
    addWorktree: ({ repo, path, branch, from }) => {
      try { run(['git', '-C', repo, 'worktree', 'add', '-b', branch, path, from]); return { ok: true } } catch (e) { return { ok: false, why: said(e) } }
    },
    openWindow: ({ name, cwd, argv, session, keepOnExit }) => {
      try {
        const pane = run(windowCommand({ name, cwd, argv, detached: true, print: true, ...(session ? { session } : {}) })).trim()
        if (!/^%\d+$/.test(pane)) return { ok: false, why: 'tmux did not name the pane' }
        if (keepOnExit) { try { run(setOptionCommand(pane, 'remain-on-exit', 'on')) } catch { /* remain-on-exit only keeps a dead pane to read; the window is open without it */ } }
        return { ok: true, pane }
      } catch (e) { return { ok: false, why: said(e) } }
    },
    closePane: pane => { try { run(['tmux', 'kill-pane', '-t', pane]) } catch { /* the pane may already have closed */ } },
  }
}
