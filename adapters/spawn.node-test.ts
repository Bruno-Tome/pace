// Carrying a spawn out (adapters/spawn.ts), in a scratch repo, on a port of the test's own and on the fake tmux: no agent is started. Run by Node: `node --test adapters/spawn.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { fakeTmux } from '../testing/fake-tmux.ts'
import { board as boards } from '../core/api.ts'
import { defaultFleet, type Fleet } from '../core/fleet/fleetfile.ts'
import { nodeBoardPort } from './board-port.ts'
import { answerSpawn, nodeSpawnPort, startSpawn, type SpawnPort } from './spawn.ts'

const NOW = 1_800_000_000_000
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
function repo(): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'pace-spawn-'))), 'app')
  execFileSync('mkdir', [root])
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
  return root
}
const fleet = (over: (f: Fleet) => void = () => {}): Fleet => {
  const f = defaultFleet()
  f.templates.impl = { host: 'claude', role: 'implementer', model: 'sonnet', effort: 'medium', instructions: '', cwd: 'worktree', worktree: { branch: 'impl', from: 'main' }, capabilities: ['edit'], maxTurns: 40 }
  f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
  over(f)
  return f
}

/** A port that answers for git and tmux and says what it was asked, in order */
function fakePort(over: Partial<SpawnPort> = {}) {
  const calls: string[] = []
  const asked: { worktree?: Parameters<SpawnPort['addWorktree']>[0]; window?: Parameters<SpawnPort['openWindow']>[0] } = {}
  const port: SpawnPort = {
    addWorktree: o => { calls.push('worktree'); asked.worktree = o; return { ok: true } },
    openWindow: o => { calls.push('window'); asked.window = o; return { ok: true, pane: '%31' } },
    closePane: pane => { calls.push('close ' + pane) },
    ...over,
  }
  return { port, calls, asked }
}

/** A repo whose board has a spawn of `use`, approved (or as `state` says), and the task it is for when `task` is given */
async function world(use = 'impl', o: { state?: 'pending' | 'approved' | 'denied'; task?: { title: string; brief: string }; by?: string | null } = {}) {
  const root = repo()
  const board = nodeBoardPort(root)
  if (o.by) await board.update(b => boards.heartbeat(b, { at: 1, agent: o.by!, info: { host: 'claude', template: null, role: 'main', provider: 'claude', pane: null, session: 's', worktree: root, branch: 'main', capabilities: [], parent: null } }))
  let task: string | null = null
  if (o.task) {
    const t = await board.update(b => boards.delegate(b, { at: 2, from: o.by ?? null, title: o.task!.title, brief: o.task!.brief, role: 'implementer', needs: [], files: [] } as never))
    if (!t.ok) throw new Error(t.error)
    task = t.id!
  }
  const s = await board.update(b => boards.requestSpawn(b, { at: 3, by: o.by ?? null, use, task, why: 'more hands', overrides: { model: null, effort: null } }))
  if (!s.ok) throw new Error(s.error)
  const spawn = s.id!
  if ((o.state ?? 'approved') !== 'pending') await board.update(b => boards.decideSpawn(b, { at: 4, spawn, state: o.state === 'denied' ? 'denied' : 'approved', by: 'user' }))
  const read = () => { const r = board.read() as { state: string; value: ReturnType<typeof boards.emptyBoard> }; return r.value }
  return { root, board, spawn, read, job: (port: SpawnPort, f = fleet()) => ({ port, board, fleet: f, repoRoot: root, spawn, mode: 'ask' as const, now: NOW }) }
}

describe('carrying out an approved spawn', () => {
  test('the agent is registered with the tmux server its window was opened on: the socket of this process\'s $TMUX', async () => {
    const w = await world('impl', { by: 'a-claude-1' })
    const was = process.env.TMUX
    process.env.TMUX = '/tmp/tmux-501/mine,123,0'
    try {
      const r = await startSpawn(w.job(fakePort().port))
      expect(w.read().agents[(r as { agent: string }).agent]!.tmux).toBe('/tmp/tmux-501/mine')
    } finally {
      if (was === undefined) delete process.env.TMUX; else process.env.TMUX = was
    }
  })

  test('a worktree on a branch of its own, a window in it with the brief first, and the agent on the board with its pane', async () => {
    const w = await world('impl', { task: { title: 'Fix the build', brief: 'it breaks on "main"; look at ci' }, by: 'a-claude-1' })
    const { port, calls, asked } = fakePort()
    const r = await startSpawn(w.job(port))
    const branch = 'impl-' + w.spawn
    expect(calls).toEqual(['worktree', 'window'])
    expect(asked.worktree).toEqual({ repo: w.root, path: join(dirname(w.root), 'app.' + branch), branch, from: 'main' })
    expect(asked.window).toMatchObject({ name: 'pace-implementer', cwd: join(dirname(w.root), 'app.' + branch), session: null, keepOnExit: false })
    expect(asked.window!.argv.slice(0, 5)).toEqual(['claude', '--model', 'sonnet', '--effort', 'medium'])
    const prompt = asked.window!.argv.at(-1)!
    expect(prompt).toContain('Fix the build')
    expect(prompt).toContain('it breaks on "main"; look at ci')
    expect(r).toMatchObject({ ok: true, pane: '%31', folder: join(dirname(w.root), 'app.' + branch) })
    const b = w.read()
    const id = (r as { agent: string }).agent
    expect(b.agents[id]).toMatchObject({ host: 'claude', template: 'impl', role: 'implementer', pane: '%31', status: 'idle', task: null, parent: 'a-claude-1', branch, capabilities: ['edit'] })
    expect(b.spawns[w.spawn]).toMatchObject({ state: 'started', agent: id })
  })

  test('a template with no worktree of its own starts in the repo, and asks git for nothing', async () => {
    const w = await world('review')
    const { port, calls, asked } = fakePort()
    const r = await startSpawn(w.job(port))
    expect(calls).toEqual(['window'])
    expect(asked.window).toMatchObject({ cwd: w.root })
    expect(r).toMatchObject({ ok: true, folder: w.root })
    expect(w.read().agents[(r as { agent: string }).agent]).toMatchObject({ role: 'reviewer', branch: null, parent: null })
  })

  test('the fleet\'s tmux session and keep-on-exit go to the window', async () => {
    const w = await world('review')
    const { port, asked } = fakePort()
    await startSpawn(w.job(port, fleet(f => { f.tmux.session = 'agents'; f.tmux.keepPaneOnExit = true })))
    expect(asked.window).toMatchObject({ session: 'agents', keepOnExit: true })
  })

  test('a spawn that is not approved starts nothing: pending, denied, started, or not there', async () => {
    for (const state of ['pending', 'denied'] as const) {
      const w = await world('impl', { state })
      const { port, calls } = fakePort()
      const r = await startSpawn(w.job(port))
      expect(r).toEqual({ ok: false, why: `${w.spawn} is ${state}, not approved` })
      expect(calls).toEqual([])
      expect(w.read().spawns[w.spawn]!.state).toBe(state)
    }
    const w = await world('impl')
    const { port, calls } = fakePort()
    expect((await startSpawn(w.job(port))).ok).toBe(true)
    expect(await startSpawn(w.job(port))).toEqual({ ok: false, why: `${w.spawn} is started, not approved` })
    expect(await startSpawn({ ...w.job(port), spawn: 's999' })).toEqual({ ok: false, why: 'no spawn s999' })
    expect(calls).toEqual(['worktree', 'window'])
  })
})

describe('the agent is never looser than the harness that started it', () => {
  test('under a harness that asks the window is held to asking, after the gear and before the prompt; under auto nothing is added', async () => {
    const w = await world('review')
    const ask = fakePort()
    await startSpawn({ ...w.job(ask.port), mode: 'ask' })
    expect(ask.asked.window!.argv.slice(0, 3)).toEqual(['claude', '--permission-mode', 'default'])
    expect(ask.asked.window!.argv.at(-1)).toContain('pace: you were started')
    const auto = await world('review')
    const free = fakePort()
    await startSpawn({ ...auto.job(free.port), mode: 'auto' })
    expect(free.asked.window!.argv[1]).toContain('pace: you were started')
    expect(free.asked.window!.argv.length).toBe(2)
  })

  test('a fleet argv that runs without asking is refused under a harness that asks, before a worktree or a window, and the spawn is failed; under auto it goes through', async () => {
    const loose = fleet(f => { f.hosts.claude!.argv = ['claude', '--dangerously-skip-permissions'] })
    const w = await world('impl')
    const { port, calls } = fakePort()
    const r = await startSpawn({ ...w.job(port, loose), mode: 'ask' })
    expect(r).toEqual({ ok: false, why: 'the argv carries --dangerously-skip-permissions, which runs without asking: not under a harness that asks' })
    expect(calls).toEqual([])
    expect(w.read().spawns[w.spawn]!.state).toBe('failed')
    const auto = await world('impl')
    const free = fakePort()
    expect((await startSpawn({ ...auto.job(free.port, loose), mode: 'auto' })).ok).toBe(true)
    expect(free.asked.window!.argv.slice(0, 2)).toEqual(['claude', '--dangerously-skip-permissions'])
  })
})

describe('what goes wrong', () => {
  test('a worktree that cannot be made fails the spawn, and no window opens', async () => {
    const w = await world('impl')
    const { port, calls } = fakePort({ addWorktree: () => ({ ok: false, why: 'fatal: a branch named impl exists' }) })
    const r = await startSpawn(w.job(port))
    expect(r).toEqual({ ok: false, why: `the worktree for ${w.spawn} could not be made: fatal: a branch named impl exists` })
    expect(calls).toEqual([])
    expect(w.read().spawns[w.spawn]!.state).toBe('failed')
  })

  test('a window that cannot be opened fails the spawn and leaves the worktree, saying so', async () => {
    const w = await world('impl')
    const { port, calls } = fakePort({ openWindow: () => ({ ok: false, why: 'no server running' }) })
    const r = await startSpawn(w.job(port))
    expect(r.ok).toBe(false)
    expect((r as { why: string }).why).toContain('its window could not be opened: no server running')
    expect((r as { why: string }).why).toContain('was made and is left')
    expect(calls).toEqual(['worktree'])
    expect(w.read().spawns[w.spawn]!.state).toBe('failed')
  })

  test('an agent that cannot be put on the board has its pane closed again, and the spawn failed', async () => {
    const w = await world('impl')
    let failNext = false
    const flaky = { read: () => w.board.read(), update: (c: Parameters<typeof w.board.update>[0]) => (failNext ? ((failNext = false), { ok: false as const, why: 'busy', error: 'busy' }) : w.board.update(c)) }
    const { port, calls } = fakePort({ openWindow: () => { failNext = true; calls.push('window'); return { ok: true, pane: '%32' } } })
    const r = await startSpawn({ ...w.job(port), board: flaky })
    expect(r.ok).toBe(false)
    expect((r as { why: string }).why).toContain('it could not be put on the board: busy')
    expect(calls).toEqual(['worktree', 'window', 'close %32'])
    expect(w.read().spawns[w.spawn]!.state).toBe('failed')
  })

  test('a template whose names git or a shell could misread is refused before anything runs', async () => {
    const w = await world('impl')
    const { port, calls } = fakePort()
    const r = await startSpawn(w.job(port, fleet(f => { f.templates.impl!.worktree = { branch: '--upload-pack=x', from: 'main' } })))
    expect(r.ok).toBe(false)
    expect(calls).toEqual([])
    expect(w.read().spawns[w.spawn]!.state).toBe('failed')
  })

  test('a brief with quotes, newlines and shell words is one argument, whatever it holds', async () => {
    const brief = "x'; rm -rf /; echo \"$(touch pwned)\"\nnext line --evil"
    const w = await world('review', { task: { title: 'Odd', brief } })
    const { port, asked } = fakePort()
    await startSpawn(w.job(port))
    expect(asked.window!.argv.at(-1)).toContain(brief)
    expect(asked.window!.argv.filter(a => a.includes('rm -rf')).length).toBe(1)
  })

  test('a template\'s instructions are the end of the first prompt; none leave it as it was', async () => {
    const last = async (instructions: string) => {
      const w = await world('review', { task: { title: 'Odd', brief: 'the brief' } })
      const { port, asked } = fakePort()
      await startSpawn(w.job(port, fleet(f => { f.templates.review!.instructions = instructions })))
      return asked.window!.argv.at(-1)!
    }
    const none = await last('')
    const some = await last('USE-TOOL-X')
    expect(some).toBe(none + '\n\nUSE-TOOL-X')
    expect(none).toContain('the brief')
    expect(none).not.toContain('USE-TOOL-X')
  })
})

describe('the machine\'s port', () => {
  test('git adds the worktree on a new branch from the base, and says why when it cannot', async () => {
    const root = repo()
    const port = nodeSpawnPort()
    const path = join(dirname(root), 'app.wt')
    expect(await port.addWorktree({ repo: root, path, branch: 'wt', from: 'main' })).toEqual({ ok: true })
    expect(existsSync(join(path, '.git'))).toBe(true)
    expect(git(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('wt')
    const again = await port.addWorktree({ repo: root, path: join(dirname(root), 'app.wt2'), branch: 'wt', from: 'main' })
    expect(again.ok).toBe(false)
    expect((again as { why: string }).why).toContain('wt')
  })

  test('tmux gets the window as an argv of its own, detached, with the pane it made; keep-on-exit and closing are tmux commands', async () => {
    const tmux = fakeTmux()
    const run = (argv: readonly string[]) => execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...tmux.env } })
    const port = nodeSpawnPort(run)
    const opened = await port.openWindow({ name: 'pace-x', cwd: '/tmp', argv: ['claude', 'a b; c', "it's"], session: 'agents', keepOnExit: true })
    expect(opened).toEqual({ ok: true, pane: '%20' })
    expect(tmux.calls()[0]).toEqual(['new-window', '-d', '-t', 'agents:', '-n', 'pace-x', '-c', '/tmp', '-P', '-F', '#{pane_id}', 'claude', 'a b; c', "it's"])
    expect(tmux.calls()[1]).toEqual(['set-option', '-p', '-t', '%20', 'remain-on-exit', 'on'])
    await port.closePane('%20')
    expect(tmux.calls().at(-1)).toEqual(['kill-pane', '-t', '%20'])
    expect(tmux.panes()).toEqual([])
  })

  test('a tmux that does not name the pane it made is not taken to have made one', async () => {
    const port = nodeSpawnPort(() => 'no pane here\n')
    expect(await port.openWindow({ name: 'n', cwd: '/', argv: ['a'], session: null, keepOnExit: false })).toEqual({ ok: false, why: 'tmux did not name the pane' })
  })

  test('a tmux that fails is said, not thrown', async () => {
    const port = nodeSpawnPort(() => { throw Object.assign(new Error('x'), { stderr: 'no server running on /tmp/tmux\nmore' }) })
    expect(await port.openWindow({ name: 'n', cwd: '/', argv: ['a'], session: null, keepOnExit: false })).toEqual({ ok: false, why: 'no server running on /tmp/tmux' })
  })
})

describe('the person answers a spawn that waits for them', () => {
  test('approving records the person, starts the agent in the mode the harness asked in, and the spawn is started', async () => {
    const w = await world('review', { state: 'pending' })
    const { port, calls, asked } = fakePort()
    const { mode: _m, ...job } = w.job(port)
    const r = await answerSpawn({ ...job, approve: true })
    expect(r).toMatchObject({ ok: true, approved: true, folder: w.root })
    expect(calls).toEqual(['window'])
    // in the mode the harness asked in: the agent is held to asking, whatever the fleet file's argv does not say
    expect(asked.window!.argv.slice(0, 3)).toEqual(['claude', '--permission-mode', 'default'])
    expect(asked.window!.argv.length).toBe(4)
    const s = w.read().spawns[w.spawn]!
    expect(s).toMatchObject({ state: 'started', approvedBy: 'user' })
    expect(w.read().agents[(r as { agent: string }).agent]).toMatchObject({ template: 'review', pane: '%31' })
  })

  test('denying starts nothing and leaves the spawn denied', async () => {
    const w = await world('review', { state: 'pending' })
    const { port, calls } = fakePort()
    const { mode: _m, ...job } = w.job(port)
    const r = await answerSpawn({ ...job, approve: false })
    expect(r).toEqual({ ok: true, approved: false })
    expect(calls).toEqual([])
    expect(w.read().spawns[w.spawn]).toMatchObject({ state: 'denied', approvedBy: null, agent: null })
  })

  test('a spawn already decided cannot be answered again, and nothing starts', async () => {
    const w = await world('review', { state: 'approved' })
    const { port, calls } = fakePort()
    const { mode: _m, ...job } = w.job(port)
    expect(await answerSpawn({ ...job, approve: true })).toEqual({ ok: false, why: `${w.spawn} is approved, not waiting for the person` })
    expect(calls).toEqual([])
  })

  test('a spawn that is not on the board is said so', async () => {
    const w = await world('review', { state: 'pending' })
    const { mode: _m, ...job } = w.job(fakePort().port)
    expect(await answerSpawn({ ...job, spawn: 's99', approve: true })).toEqual({ ok: false, why: 'no spawn s99' })
  })

  test('an approved spawn that cannot be carried out is failed on the board and the person is told why', async () => {
    const w = await world('review', { state: 'pending' })
    const { port } = fakePort({ openWindow: () => ({ ok: false, why: 'no tmux' }) })
    const { mode: _m, ...job } = w.job(port)
    const r = await answerSpawn({ ...job, approve: true })
    expect(r).toMatchObject({ ok: false })
    expect((r as { why: string }).why).toContain('no tmux')
    expect(w.read().spawns[w.spawn]).toMatchObject({ state: 'failed', approvedBy: 'user' })
  })
})

describe('an approval asks canSpawn again, so a limit cannot be passed by waiting', () => {
  const other = (board: ReturnType<typeof nodeBoardPort>, id: string, role: string) =>
    board.update(b => boards.heartbeat(b, { at: 5, agent: id, info: { host: 'claude', template: null, role, provider: 'claude', pane: null, session: 's', worktree: '/', branch: 'main', capabilities: [], parent: null } }))
  const answer = (w: Awaited<ReturnType<typeof world>>, port: SpawnPort, f: Fleet, approve: boolean, now = NOW) => {
    const { mode: _m, ...job } = w.job(port, f)
    return answerSpawn({ ...job, now, approve })
  }

  test('a limit reached by an agent started since the request denies the approval with the reason and starts nothing', async () => {
    const w = await world('review', { state: 'pending' })
    await other(w.board, 'a-claude-2', 'main')
    const { port, calls } = fakePort()
    const r = await answer(w, port, fleet(f => { f.limits.agents = 1 }), true)
    expect(r).toEqual({ ok: true, approved: false, why: 'the fleet is at its most: 1 agent' })
    expect(calls).toEqual([])
    expect(w.read().spawns[w.spawn]).toMatchObject({ state: 'denied', approvedBy: null, agent: null })
  })

  test('a spawnsPerHour of 1 with just this spawn in the hour approves it: it is not counted against itself', async () => {
    const w = await world('review', { state: 'pending' })
    const { port, calls } = fakePort()
    const r = await answer(w, port, fleet(f => { f.limits.spawnsPerHour = 1 }), true, 10)
    expect(r).toMatchObject({ ok: true, approved: true })
    expect(calls).toEqual(['window'])
    expect(w.read().spawns[w.spawn]).toMatchObject({ state: 'started', approvedBy: 'user' })
  })

  test('an idle agent that appeared since does not stop the approval', async () => {
    const w = await world('review', { state: 'pending' })
    await other(w.board, 'a-claude-2', 'reviewer')
    const { port, calls } = fakePort()
    const r = await answer(w, port, fleet(f => { f.spawn.reuseIdle = true }), true)
    expect(r).toMatchObject({ ok: true, approved: true })
    expect(calls).toEqual(['window'])
  })

  test('a denial by the person never asks canSpawn: it is a denial whatever the limits say', async () => {
    const w = await world('review', { state: 'pending' })
    await other(w.board, 'a-claude-2', 'main')
    const { port, calls } = fakePort()
    const r = await answer(w, port, fleet(f => { f.limits.agents = 1 }), false)
    expect(r).toEqual({ ok: true, approved: false })
    expect(calls).toEqual([])
    expect(w.read().spawns[w.spawn]).toMatchObject({ state: 'denied' })
  })
})
