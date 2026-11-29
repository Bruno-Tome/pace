// The board for a Node host (adapters/board-port.ts), in a scratch repo: a board tool called from a folder is answered on the board of its repo, as the caller that folder, host and session make. Run by Node:
// `node --test adapters/board-port.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { boardCallOf, type BoardToolCall } from '../core/api.ts'
import { answerBoardSpawn, assignBoard, boardReading, callBoard, closeBoard, tellBoard, whereIs } from './board-port.ts'
import { readBoardStore } from './board-store.ts'
import type { ReapPort } from './reap.ts'
import type { SpawnPort } from './spawn.ts'
import { defaultFleet } from '../core/fleet/fleetfile.ts'
import { MACHINE_FLEET_FILE } from '../core/paths.ts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-port-')))
  git(root, 'init', '-q', '-b', 'trunk')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
  return root
}
const call = (name: string, input: unknown): BoardToolCall => {
  const r = boardCallOf(name, input)
  if (!('call' in r)) throw new Error(r.result.text)
  return r.call
}
const WHO = { host: 'codex', provider: 'codex', session: 's-1', pane: '%4' }

describe('where a folder is', () => {
  test('is the top of its worktree and its branch, and nothing outside a repo; a detached head has no branch', () => {
    const root = repo()
    mkdirSync(join(root, 'sub'))
    expect(whereIs(join(root, 'sub'))).toEqual({ worktree: root, branch: 'trunk' })
    git(root, 'checkout', '-q', '--detach')
    expect(whereIs(root)).toEqual({ worktree: root, branch: null })
    expect(whereIs(realpathSync(tmpdir()))).toBe(null)
  })
})

describe('a board tool called from a folder', () => {
  test('registers the caller with its tmux server: what its host said, else the socket of this process\'s $TMUX', async () => {
    const root = repo()
    const was = process.env.TMUX
    process.env.TMUX = '/tmp/tmux-501/mine,1,0'
    try {
      await callBoard(call('pace_say', { to: 'all', body: 'hi' }), WHO, root, 1000)
      await callBoard(call('pace_say', { to: 'all', body: 'hi' }), { ...WHO, session: 's-9', tmux: '/tmp/said' }, root, 2000)
    } finally {
      if (was === undefined) delete process.env.TMUX; else process.env.TMUX = was
    }
    const b = JSON.parse(readFileSync(join(root, '.git', 'pace', 'board.json'), 'utf8'))
    const agents = (b.board ?? b).agents ?? JSON.parse(b.text ?? '{}').agents
    expect(Object.values(agents).map((a: any) => a.tmux)).toEqual(['/tmp/tmux-501/mine', '/tmp/said'])
  })

  test('is answered on the board of its repo, as the caller its host, session, pane and folder make', async () => {
    const root = repo()
    const said = await callBoard(call('pace_say', { to: 'all', body: 'hello' }), WHO, root, 1000)
    expect(said.ok).toBe(true)
    const board = await callBoard(call('pace_board', {}), WHO, root, 2000)
    expect(board.text).toContain('You are a-codex-1 (main)')
    expect(board.text).toContain('hello')
    expect(existsSync(join(root, '.git', 'pace', 'board.json'))).toBe(true)
    const other = await callBoard(call('pace_inbox', {}), { ...WHO, session: 's-2' }, root, 3000)
    expect(other.text).toContain('hello')
  })

  test('is answered in a linked worktree on the one board of the repo, with that worktree as where the caller is', async () => {
    const root = repo()
    const linked = join(realpathSync(mkdtempSync(join(tmpdir(), 'pace-port-'))), 'wt')
    git(root, 'worktree', 'add', '-q', '-b', 'side', linked)
    await callBoard(call('pace_say', { to: 'all', body: 'from main' }), WHO, root, 1000)
    const seen = await callBoard(call('pace_inbox', {}), { host: 'pi', provider: 'pi', session: 'p-1', pane: null }, realpathSync(linked), 2000)
    expect(seen.text).toContain('from main')
    const view = await callBoard(call('pace_board', {}), { host: 'pi', provider: 'pi', session: 'p-1', pane: null }, linked, 3000)
    expect(view.text).toContain('a-pi-2 main pi')
  })

  test('says there is no board outside a git repo, and makes nothing', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pace-port-')))
    const r = await callBoard(call('pace_say', { to: 'all', body: 'x' }), WHO, dir, 1000)
    expect(r).toEqual({ ok: false, text: 'There is no board here: not in a git repository: the board is kept in its common directory. Nothing was changed.' })
    const v = await callBoard(call('pace_board', {}), WHO, dir, 1000)
    expect(v.ok).toBe(true)
    expect(v.text).toContain('The board is empty')
  })
})

describe('what a waiting session reads of the board', () => {
  test('is its place, what it has not read and from whom, and the agents, off the repo\'s board; the board of a repo that has none says it is not there', async () => {
    const root = repo()
    expect(boardReading(WHO, root)).toEqual({ me: null, unread: [], delegated: {}, tasks: {}, agents: {}, asks: [], spawns: {}, requests: [] })
    await callBoard(call('pace_say', { to: 'all', body: 'hello' }), { ...WHO, session: 's-2' }, root, 1000)
    await callBoard(call('pace_say', { to: 'all', body: 'second' }), WHO, root, 2000)
    const r = boardReading(WHO, root)!
    expect(r.me).toBe('a-codex-2')
    expect(r.unread.map(m => m.from)).toEqual(['a-codex-1'])
    expect(r.agents).toEqual({ 'a-codex-1': 'idle', 'a-codex-2': 'idle' })
    await callBoard(call('pace_inbox', {}), WHO, root, 3000)
    expect(boardReading(WHO, root)!.unread).toEqual([])
  })

  test('is none outside a repo and for a board file that cannot be used', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pace-port-')))
    expect(boardReading(WHO, dir)).toBe(null)
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'x' }), WHO, root, 1000)
    writeFileSync(join(root, '.git', 'pace', 'board.json'), '{')
    expect(boardReading(WHO, root)).toBe(null)
  })
})

describe('the person\'s say and task, carried out on the board of the repo a folder is in', () => {
  test('a say is on the board from nobody, an answer to the agent that asked, and says what it made', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), WHO, root, 1000)
    const note = await tellBoard({ kind: 'tell', to: 'a-codex-1', body: 'carry on' }, root, 2000)
    expect(note).toBe('Said to a-codex-1 (m3).')
    await callBoard(call('pace_say', { to: 'user', body: 'which node?', kind: 'question' }), WHO, root, 3000)
    const answered = await tellBoard({ kind: 'tell', to: 'a-codex-1', body: 'node 22' }, root, 4000)
    expect(answered).toMatch(/^Answered a-codex-1's question \(m\d+\): it is in its inbox\.$/)
    const inbox = await callBoard(call('pace_inbox', {}), WHO, root, 5000)
    expect(inbox.text).toContain('the user → you (note): carry on')
    expect(inbox.text).toContain('the user → you (answer): node 22')
  })

  test('a task is on the board from nobody, for an agent or a role, with its id', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), WHO, root, 1000)
    expect(await tellBoard({ kind: 'assign', to: 'a-codex-1', body: 'Write the store' }, root, 2000)).toBe('Handed t3 to a-codex-1: a handoff is in its inbox.')
    expect(await tellBoard({ kind: 'assign', to: 'implementer', body: 'Wire the host' }, root, 3000)).toBe('Handed t4 to the role implementer: a handoff is in its role\'s inboxes.')
  })

  test('is refused in the board\'s words with nothing changed, and outside a repo says there is no board', async () => {
    const root = repo()
    expect(await tellBoard({ kind: 'tell', to: 'a-codex-9', body: 'x' }, root, 1000)).toBe('a-codex-9 is not on the board. Nothing was changed.')
    expect(await tellBoard({ kind: 'assign', to: 'Not A Role', body: 'x' }, root, 1000)).toBe('role: not a role name. Nothing was changed.')
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pace-port-')))
    expect(await tellBoard({ kind: 'tell', to: 'all', body: 'x' }, dir, 1000)).toBe('There is no board here: not in a git repository: the board is kept in its common directory. Nothing was changed.')
  })
})

describe('pace_spawn on a Node host', () => {
  const CLAUDE = { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }
  /** A home whose machine fleet has one template that wants no worktree of its own */
  function home(): string {
    const h = realpathSync(mkdtempSync(join(tmpdir(), 'pace-home-')))
    const f = defaultFleet()
    f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
    mkdirSync(dirname(join(h, MACHINE_FLEET_FILE)), { recursive: true })
    writeFileSync(join(h, MACHINE_FLEET_FILE), JSON.stringify(f))
    return h
  }
  const fakePort = () => {
    const calls: string[] = []
    const port: SpawnPort = {
      addWorktree: () => { calls.push('worktree'); return { ok: true } },
      openWindow: o => { calls.push('window ' + o.cwd); return { ok: true, pane: '%31' } },
      closePane: p => { calls.push('close ' + p) },
    }
    return { port, calls }
  }
  const spawn = { use: 'review', why: 'a second pair of eyes' }

  test('a host that cannot say its mode asks: the spawn is left pending and nothing is started', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await callBoard(call('pace_spawn', spawn), CLAUDE, root, 1000, { home: h, port })
    expect(r.ok).toBe(true)
    expect(r.text).toContain('waits for the user')
    expect(calls).toEqual([])
  })

  test('under an auto harness it is approved by policy and carried out through the port, in the repo, with the agent on the board', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await callBoard(call('pace_spawn', spawn), CLAUDE, root, 1000, { home: h, port, mode: 'auto' })
    expect(r.text).toContain('Started a-claude-2 (reviewer) in pane %31')
    expect(calls).toEqual(['window ' + root])
    const view = await callBoard(call('pace_board', {}), CLAUDE, root, 2000, { home: h, port })
    expect(view.text).toContain('a-claude-2')
  })

  test('the person approves a waiting spawn: it is decided by the user, carried out through the port, and the agent is on the board', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await callBoard(call('pace_spawn', spawn), CLAUDE, root, 1000, { home: h, port })
    const id = /(\S+) waits for the user/.exec(r.text)![1]!
    const said = await answerBoardSpawn({ kind: 'approve', spawn: id }, root, 2000, { home: h, port })
    expect(said).toContain('Started a-claude-2')
    expect(calls).toEqual(['window ' + root])
    const view = await callBoard(call('pace_board', {}), CLAUDE, root, 3000, { home: h, port })
    expect(view.text).toContain('a-claude-2')
    expect(await answerBoardSpawn({ kind: 'approve', spawn: id }, root, 4000, { home: h, port })).toBe(`pace: ${id} is started, not waiting for the person`)
  })

  test('the person denies a waiting spawn: nothing is started; a spawn that is none is said so', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await callBoard(call('pace_spawn', spawn), CLAUDE, root, 1000, { home: h, port })
    const id = /(\S+) waits for the user/.exec(r.text)![1]!
    expect(await answerBoardSpawn({ kind: 'deny', spawn: id }, root, 2000, { home: h, port })).toBe(`Denied ${id}: nothing was started.`)
    expect(calls).toEqual([])
    expect(await answerBoardSpawn({ kind: 'deny', spawn: 'nope' }, root, 3000, { home: h, port })).toBe('pace: no spawn nope')
  })

  test('an approval that a limit reached since the request now refuses is denied, with the reason in the text, and nothing is started', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await callBoard(call('pace_spawn', spawn), CLAUDE, root, 1000, { home: h, port })
    const id = /(\S+) waits for the user/.exec(r.text)![1]!
    const f = defaultFleet()
    f.limits.agents = 1
    f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
    writeFileSync(join(h, MACHINE_FLEET_FILE), JSON.stringify(f))
    expect(await answerBoardSpawn({ kind: 'approve', spawn: id }, root, 2000, { home: h, port })).toBe(`Denied ${id}: not started, the fleet is at its most: 1 agent.`)
    expect(calls).toEqual([])
  })

  test("asks the host for the room of the template's provider", async () => {
    const root = repo(), h = home(), { port } = fakePort(), asked: string[] = []
    await callBoard(call('pace_spawn', spawn), CLAUDE, root, 1000, { home: h, port, mode: 'auto', room: p => { asked.push(p); return null } })
    expect(asked).toEqual(['claude'])
  })

  test('a worktree is added from the repo\'s main checkout, whichever worktree the caller is in', async () => {
    const root = repo(), h = realpathSync(mkdtempSync(join(tmpdir(), 'pace-home-')))
    const f = defaultFleet()
    f.templates.impl = { host: 'claude', role: 'implementer', model: null, effort: null, instructions: '', cwd: 'worktree', worktree: { branch: 'impl', from: 'main' }, capabilities: [], maxTurns: 20 }
    mkdirSync(dirname(join(h, MACHINE_FLEET_FILE)), { recursive: true })
    writeFileSync(join(h, MACHINE_FLEET_FILE), JSON.stringify(f))
    const linked = join(dirname(root), 'linked-' + Math.random().toString(36).slice(2, 8))
    execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', 'side', linked])
    const seen: string[] = []
    const port: SpawnPort = {
      addWorktree: o => { seen.push(o.repo); return { ok: true } },
      openWindow: () => ({ ok: true, pane: '%31' }),
      closePane: () => {},
    }
    const r = await callBoard(call('pace_spawn', { use: 'impl', why: 'x' }), CLAUDE, linked, 1000, { home: h, port, mode: 'auto' })
    expect(r.ok).toBe(true)
    expect(seen).toEqual([root])
  })

  test("a template the fleet lacks is refused in the fleet's words and nothing is started", async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await callBoard(call('pace_spawn', { use: 'nope', why: 'x' }), CLAUDE, root, 1000, { home: h, port, mode: 'auto' })
    expect(r.ok).toBe(false)
    expect(r.text).toContain('no template nope')
    expect(calls).toEqual([])
  })
})

describe('a board call looks at the machine first, when the host asks for it', () => {
  const OTHER = { host: 'claude', provider: 'claude', session: 's-9', pane: '%9' }
  /** tmux's listing of panes, a line each, in the format core/fleet/tmux.ts asks for */
  const listing = (...ids: string[]) => ids.map(id => [id, '/tmp', 'claude', '', '', '@1', 'main', '0'].join('\t')).join('\n') + '\n'
  function tmuxPort(panes: () => string | null) {
    let asked = 0
    const port: ReapPort = { panes: () => { asked++; return panes() }, closePane: () => {}, dirty: () => false, removeWorktree: () => ({ ok: true }) }
    return { port, asked: () => asked }
  }
  const status = (root: string, id: string) => boardReading(WHO, root)?.agents[id]

  test('an agent whose pane has gone is gone by the next call, and the call goes on', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), OTHER, root, 1000)
    const { port } = tmuxPort(() => listing('%4'))
    const r = await callBoard(call('pace_say', { to: 'all', body: 'hello' }), WHO, root, 2000, { reap: port })
    expect(r.ok).toBe(true)
    expect(status(root, 'a-claude-1')).toBe('gone')
  })

  test('a plan step asked for looks at the machine as a call does, before the fleet is asked', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), OTHER, root, 1000)
    const { port } = tmuxPort(() => listing('%4'))
    const h = realpathSync(mkdtempSync(join(tmpdir(), 'pace-home-')))
    await assignBoard({ plan: '.pace/plan.json', id: 'x', title: 'X', brief: 'b', use: 'review' }, WHO, root, 2000, { home: h, reap: port })
    expect(status(root, 'a-claude-1')).toBe('gone')
  })

  test('only every fifteen seconds for a repo, and never without the host\'s port', async () => {
    const root = repo()
    const { port, asked } = tmuxPort(() => listing('%4'))
    // a repo with no board has nothing to look at: the first call (without the port) only makes it
    await callBoard(call('pace_say', { to: 'all', body: 'first' }), WHO, root, 500)
    expect(asked()).toBe(0)
    await callBoard(call('pace_say', { to: 'all', body: 'a' }), WHO, root, 1000, { reap: port })
    await callBoard(call('pace_say', { to: 'all', body: 'b' }), WHO, root, 2000, { reap: port })
    expect(asked()).toBe(1)
    await callBoard(call('pace_say', { to: 'all', body: 'c' }), WHO, root, 17_000, { reap: port })
    expect(asked()).toBe(2)
    await callBoard(call('pace_say', { to: 'all', body: 'd' }), WHO, root, 40_000)
    expect(asked()).toBe(2)
  })

  test('a port that fails does not fail the call', async () => {
    const root = repo()
    const port: ReapPort = { panes: () => { throw new Error('tmux is not there') }, closePane: () => {}, dirty: () => false, removeWorktree: () => ({ ok: true }) }
    await callBoard(call('pace_say', { to: 'all', body: 'first' }), WHO, root, 500)
    const r = await callBoard(call('pace_say', { to: 'all', body: 'hello' }), WHO, root, 1000, { reap: port })
    expect(r.ok).toBe(true)
  })
})


describe('a plan step goes to the fleet on a Node host', () => {
  const CLAUDE = { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }
  function home(): string {
    const h = realpathSync(mkdtempSync(join(tmpdir(), 'pace-home-')))
    const f = defaultFleet()
    f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
    mkdirSync(dirname(join(h, MACHINE_FLEET_FILE)), { recursive: true })
    writeFileSync(join(h, MACHINE_FLEET_FILE), JSON.stringify(f))
    return h
  }
  const fakePort = () => {
    const calls: string[] = []
    const port: SpawnPort = {
      addWorktree: () => { calls.push('worktree'); return { ok: true } },
      openWindow: o => { calls.push('window ' + o.cwd); return { ok: true, pane: '%31' } },
      closePane: p => { calls.push('close ' + p) },
    }
    return { port, calls }
  }
  const step = (use: string) => ({ plan: '.pace/plan.json', id: 'review-it', title: 'Review it', brief: 'Review the band.', use })

  test('under an auto harness the step is a task on the board for the role, an agent is started through the port, and the answer is the task', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await assignBoard(step('review'), CLAUDE, root, 1000, { home: h, port, mode: 'auto' })
    expect('task' in r).toBe(true)
    expect(calls).toEqual(['window ' + root])
    const view = await callBoard(call('pace_board', {}), CLAUDE, root, 2000, { home: h, port })
    expect(view.text).toContain('Review it')
    expect(view.text).toContain('a-claude-2')
  })

  test('a host that cannot say its mode asks: the spawn is the answer, the task is on the board, and nothing is started', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await assignBoard(step('review'), CLAUDE, root, 1000, { home: h, port })
    expect('spawn' in r).toBe(true)
    expect(calls).toEqual([])
    const view = await callBoard(call('pace_board', {}), CLAUDE, root, 2000, { home: h, port })
    expect(view.text).toContain('Review it')
  })

  test('a template the fleet does not have is refused, and nothing is started or left on the board', async () => {
    const root = repo(), h = home(), { port, calls } = fakePort()
    const r = await assignBoard(step('nope'), CLAUDE, root, 1000, { home: h, port, mode: 'auto' })
    expect('refused' in r && r.refused.includes('nope')).toBe(true)
    expect(calls).toEqual([])
  })
})

describe('a step\'s task is closed on a Node host', () => {
  const CLAUDE = { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }
  const AGENT = { host: 'claude', provider: 'claude', session: 's-agent', pane: '%31' }
  function home(): string {
    const h = realpathSync(mkdtempSync(join(tmpdir(), 'pace-home-')))
    const f = defaultFleet()
    f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
    mkdirSync(dirname(join(h, MACHINE_FLEET_FILE)), { recursive: true })
    writeFileSync(join(h, MACHINE_FLEET_FILE), JSON.stringify(f))
    return h
  }
  const fakePort = (): SpawnPort => ({ addWorktree: () => ({ ok: true }), openWindow: () => ({ ok: true, pane: '%31' }), closePane: () => {} })
  /** The step is a task, an agent started for it claims it and reports it in review */
  async function reported(): Promise<{ root: string; h: string; task: string }> {
    const root = repo(), h = home(), port = fakePort()
    const r = await assignBoard({ plan: '.pace/plan.json', id: 'review-it', title: 'Review it', brief: 'Review the band.', use: 'review' }, CLAUDE, root, 1000, { home: h, port, mode: 'auto' })
    if (!('task' in r)) throw new Error('no task')
    await callBoard(call('pace_claim', { task: r.task }), AGENT, root, 2000, { home: h, port })
    await callBoard(call('pace_report', { task: r.task, state: 'review', summary: 'drew it', evidence: 'ran it' }), AGENT, root, 3000, { home: h, port })
    return { root, h, task: r.task }
  }

  test('the delegator closes the task in review as done, with the result of the agent, and the board says so', async () => {
    const { root, task } = await reported()
    expect(await closeBoard(task, CLAUDE, root, 4000)).toEqual({ ok: true })
    const loaded = readBoardStore(root)
    if (loaded.state !== 'ok') throw new Error('the board is ' + loaded.state)
    expect(loaded.value.tasks[task]).toMatchObject({ state: 'done', result: { summary: 'drew it', evidence: 'ran it' }, at: { finished: 4000 } })
  })

  test('another session cannot, and a folder in no repo says so; nothing is changed', async () => {
    const { root, task } = await reported()
    const other = await closeBoard(task, { ...CLAUDE, session: 's-other', pane: '%8' }, root, 4000)
    expect(other.ok).toBe(false)
    expect((readBoardStore(root) as { value: { tasks: Record<string, { state: string }> } }).value.tasks[task]!.state).toBe('review')
    const outside = await closeBoard(task, CLAUDE, mkdtempSync(join(tmpdir(), 'pace-norepo-')), 4000)
    expect(outside.ok === false && outside.why).toContain('git repository')
  })
})
