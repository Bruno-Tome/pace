// The machine's side of an agent ending (adapters/reap.ts), in a scratch repo, with a port of the test's own for tmux and git: a pane that goes, an agent a spawn started that is idle past
// the limit or done, a worktree with changes left and said, a pane that says blocked. No agent is started or closed. Run by Node: `node --test adapters/reap.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { board as boards } from '../core/api.ts'
import { defaultFleet, type Fleet } from '../core/fleet/fleetfile.ts'
import { nodeBoardPort } from './board-port.ts'
import { reapBoard, type ReapPort } from './reap.ts'

const NOW = 1_800_000_000_000
const MIN = 60_000
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
function repo(): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'pace-reap-'))), 'app')
  execFileSync('mkdir', [root])
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
  return root
}
const fleet = (over: (f: Fleet) => void = () => {}): Fleet => { const f = defaultFleet(); over(f); return f }

/** tmux's listing of panes, a line each, in the format core/fleet/tmux.ts asks for */
const pane = (id: string, agent = '', dead = false) => [id, '/tmp', 'claude', agent, '', '@1', 'main', dead ? '1' : '0'].join('\t')
const listing = (...lines: string[]) => lines.join('\n') + '\n'

/** A port that answers for tmux and git, and says what it was asked */
function fakePort(o: { panes: string | null; dirty?: Record<string, boolean | null>; remove?: ReapPort['removeWorktree'] }) {
  const calls: string[] = []
  let asked = 0
  const port: ReapPort = {
    panes: () => { asked++; return o.panes },
    closePane: p => { calls.push('close ' + p) },
    dirty: path => (o.dirty && path in o.dirty ? o.dirty[path]! : false),
    removeWorktree: o.remove ?? ((_repo, path) => { calls.push('remove ' + path); return { ok: true } }),
  }
  return { port, calls, asked: () => asked }
}

/** A board with the person's own session (a-claude-1, pane %1) and an agent a spawn started (a-claude-2, pane %7, a worktree of its own) */
async function world() {
  const root = repo()
  const tree = join(root, '..', 'app.impl-s1')
  git(root, 'worktree', 'add', '-q', '-b', 'impl-s1', tree)
  const board = nodeBoardPort(root)
  const info = (over: object) => ({ host: 'claude', template: null, role: 'main', provider: 'claude', pane: null, session: null, worktree: root, branch: 'main', capabilities: [], parent: null, ...over })
  await board.update(b => boards.heartbeat(b, { at: NOW - 60 * MIN, agent: 'a-claude-1', info: info({ pane: '%1' }) as never }))
  await board.update(b => boards.heartbeat(b, { at: NOW - 60 * MIN, agent: 'a-claude-2', info: info({ template: 'impl', role: 'implementer', pane: '%7', worktree: tree, branch: 'impl-s1' }) as never }))
  const read = () => (board.read() as unknown as { value: ReturnType<typeof boards.emptyBoard> }).value
  const reap = (port: ReapPort, f: Fleet = fleet(), now = NOW) => reapBoard({ board, port, fleet: f, repoRoot: root, now })
  return { root, tree, board, read, reap }
}
const all = listing(pane('%1'), pane('%7'))

describe('a pane of another tmux server', () => {
  test('is not this server\'s to judge: its agent stays, no pane is closed, whatever this server lists; one of this server is judged as before', async () => {
    const w = await world()
    await w.board.update(b => boards.heartbeat(b, { at: NOW - 60 * MIN, agent: 'a-claude-2', info: { ...(w.read().agents['a-claude-2'] as object), tmux: '/tmp/other' } as never }))
    const { port, calls } = fakePort({ panes: listing(pane('%1')) })
    const r = await reapBoard({ board: w.board, port, fleet: fleet(), repoRoot: w.root, now: NOW, server: '/tmp/mine' })
    expect(r).toEqual({ gone: [], closed: [] })
    expect(calls).toEqual([])
    expect(w.read().agents['a-claude-2']!.status).not.toBe('gone')
    const own = await reapBoard({ board: w.board, port: fakePort({ panes: listing(pane('%1')) }).port, fleet: fleet(), repoRoot: w.root, now: NOW, server: '/tmp/other' })
    expect(own.gone).toEqual(['a-claude-2'])
  })
})

describe('a pane that goes', () => {
  test('its agent is gone and holds nothing: the task it held is open again, and no pane is closed that is already gone', async () => {
    const w = await world()
    await w.board.update(b => boards.delegate(b, { at: NOW - 59 * MIN, from: 'a-claude-1', title: 'Fix it', brief: 'do', to: 'a-claude-2' }))
    const t = Object.keys(w.read().tasks)[0]!
    await w.board.update(b => boards.claim(b, { at: NOW - 59 * MIN, agent: 'a-claude-2', task: t }))
    const { port, calls } = fakePort({ panes: listing(pane('%1')) })
    const r = await w.reap(port, fleet(f => { f.reap.idleMinutes = null }))
    expect(r.gone).toEqual(['a-claude-2'])
    expect(w.read().agents['a-claude-2']).toMatchObject({ status: 'gone', task: null })
    expect(w.read().tasks[t]).toMatchObject({ state: 'open', to: null })
    expect(calls).toEqual([])
  })

  test('an agent with no pane is gone when it has been silent for half an hour, not before', async () => {
    const w = await world()
    await w.board.update(b => boards.heartbeat(b, { at: NOW - 10 * MIN, agent: 'a-codex-3', info: { host: 'codex', template: null, role: 'main', provider: 'codex', pane: null, session: null, worktree: w.root, branch: 'main', capabilities: [], parent: null } }))
    const quiet = fakePort({ panes: all })
    expect((await w.reap(quiet.port, fleet(f => { f.reap.idleMinutes = null }))).gone).toEqual([])
    expect((await w.reap(quiet.port, fleet(f => { f.reap.idleMinutes = null }), NOW + 21 * MIN)).gone).toEqual(['a-codex-3'])
  })

  test('a pane tmux lists as dead is gone, and tmux that cannot answer concludes nothing', async () => {
    const w = await world()
    const dead = fakePort({ panes: listing(pane('%1'), pane('%7', '', true)) })
    expect((await w.reap(dead.port, fleet(f => { f.reap.idleMinutes = null }))).gone).toEqual(['a-claude-2'])
    const w2 = await world()
    const blind = fakePort({ panes: null })
    const r = await w2.reap(blind.port, fleet(f => { f.reap.idleMinutes = null }))
    expect(r.gone).toEqual([])
    expect(w2.read().agents['a-claude-2']!.status).toBe('idle')
  })

  test('the listing is taken when the board is judged, not before the wait for it: an agent registered in between, whose pane opened after the first look, is not gone', async () => {
    const w = await world()
    let registered = false
    const port = fakePort({ panes: null }).port
    // tmux lists %9 only from the moment its agent is on the board, as a pane a spawn opened and then registered
    port.panes = () => (registered ? listing(pane('%1'), pane('%7'), pane('%9')) : listing(pane('%1'), pane('%7')))
    const waiting = {
      read: () => w.board.read(),
      update: async (f: Parameters<typeof w.board.update>[0]) => {
        await w.board.update(b => boards.heartbeat(b, { at: NOW, agent: 'a-claude-3', info: { host: 'claude', template: 'impl', role: 'implementer', provider: 'claude', pane: '%9', session: null, worktree: w.root, branch: 'main', capabilities: [], parent: null } as never }))
        registered = true
        return w.board.update(f)
      },
    } as unknown as typeof w.board
    const r = await reapBoard({ board: waiting, port, fleet: fleet(f => { f.reap.idleMinutes = null }), repoRoot: w.root, now: NOW })
    expect(r.gone).toEqual([])
    expect(w.read().agents['a-claude-3']!.status).not.toBe('gone')
  })
})

describe('an agent a spawn started that is no longer needed', () => {
  test('idle past the fleet\'s limit: its pane is closed and, the worktree being clean, the worktree is removed; the branch is left', async () => {
    const w = await world()
    const { port, calls } = fakePort({ panes: all })
    const r = await w.reap(port, fleet(f => { f.reap.idleMinutes = 30 }))
    expect(r.closed).toEqual([{ agent: 'a-claude-2', pane: '%7', worktree: 'removed' }])
    expect(calls).toEqual(['close %7', 'remove ' + w.tree])
    expect(w.read().agents['a-claude-2']!.status).toBe('gone')
    expect(w.read().agents['a-claude-1']!.status).toBe('idle')
    expect(Object.keys(w.read().tasks)).toEqual([])
  })

  test('a worktree with changes is never removed: it is left, and a task for the person says which and why, once', async () => {
    const w = await world()
    const { port, calls } = fakePort({ panes: all, dirty: { [w.tree]: true } })
    const r = await w.reap(port, fleet(f => { f.reap.idleMinutes = 30 }))
    expect(r.closed).toEqual([{ agent: 'a-claude-2', pane: '%7', worktree: 'left' }])
    expect(calls).toEqual(['close %7'])
    const tasks = Object.entries(w.read().tasks)
    expect(tasks.length).toBe(1)
    expect(tasks[0]![1]).toMatchObject({ from: null, role: 'cleanup', state: 'open' })
    expect(tasks[0]![1].title).toContain(w.tree)
    expect(tasks[0]![1].brief).toContain('impl-s1')
    expect(tasks[0]![1].brief).toContain('changes')
    await w.reap(port, fleet(f => { f.reap.idleMinutes = 30 }))
    expect(Object.keys(w.read().tasks).length).toBe(1)
  })

  test('a worktree git cannot say anything of, and one it cannot remove, are left and said too', async () => {
    const w = await world()
    const unknown = fakePort({ panes: all, dirty: { [w.tree]: null } })
    expect((await w.reap(unknown.port, fleet(f => { f.reap.idleMinutes = 30 }))).closed[0]!.worktree).toBe('left')
    expect(Object.values(w.read().tasks)[0]!.brief).toContain('could not be checked for changes')
    const w2 = await world()
    const stuck = fakePort({ panes: all, remove: () => ({ ok: false, why: 'fatal: cannot remove' }) })
    expect((await w2.reap(stuck.port, fleet(f => { f.reap.idleMinutes = 30 }))).closed[0]!.worktree).toBe('left')
    expect(Object.values(w2.read().tasks)[0]!.brief).toContain('fatal: cannot remove')
  })

  test('with reap.onDone close it is closed once its task has ended, and with keep it stays; a worktree that is the repo itself is never removed', async () => {
    const w = await world()
    await w.board.update(b => boards.delegate(b, { at: NOW - 3 * MIN, from: 'a-claude-1', title: 'Fix it', brief: 'do', to: 'a-claude-2' }))
    const t = Object.keys(w.read().tasks)[0]!
    await w.board.update(b => boards.claim(b, { at: NOW - 3 * MIN, agent: 'a-claude-2', task: t }))
    await w.board.update(b => boards.report(b, { at: NOW - 2 * MIN, agent: 'a-claude-2', task: t, state: 'done', result: { summary: 's', evidence: 'e', commit: null, artifacts: [] } }))
    await w.board.update(b => boards.heartbeat(b, { at: NOW - MIN, agent: 'a-claude-2' }))
    const keep = fakePort({ panes: all })
    expect((await w.reap(keep.port, fleet(f => { f.reap.idleMinutes = 30; f.reap.onDone = 'keep' }))).closed).toEqual([])
    const close = fakePort({ panes: all })
    expect((await w.reap(close.port, fleet(f => { f.reap.idleMinutes = 30; f.reap.onDone = 'close' }))).closed.map(c => c.agent)).toEqual(['a-claude-2'])
    const here = await world()
    await here.board.update(b => boards.heartbeat(b, { at: NOW - 60 * MIN, agent: 'a-claude-2', info: { host: 'claude', template: 'impl', role: 'implementer', provider: 'claude', pane: '%7', session: null, worktree: here.root, branch: 'main', capabilities: [], parent: null } }))
    const repoItself = fakePort({ panes: all })
    expect((await here.reap(repoItself.port)).closed).toEqual([{ agent: 'a-claude-2', pane: '%7', worktree: 'none' }])
    expect(repoItself.calls).toEqual(['close %7'])
  })

  test('the person\'s own session is never closed, however long it is idle', async () => {
    const w = await world()
    const { port, calls } = fakePort({ panes: all })
    await w.reap(port, fleet(f => { f.reap.idleMinutes = 1; f.reap.onDone = 'close' }), NOW + 600 * MIN)
    expect(w.read().agents['a-claude-1']!.status).toBe('idle')
    expect(w.read().agents['a-claude-2']!.status).toBe('gone')
    expect(calls).toEqual(['close %7', 'remove ' + w.tree])
  })
})

describe('what a pane says', () => {
  test('a pane that says its agent is blocked puts it on the board as blocked, and a wait on it clears; with the pane done, nothing changes', async () => {
    const w = await world()
    const { port } = fakePort({ panes: listing(pane('%1'), pane('%7', 'state=blocked:app=claude-code')) })
    await w.reap(port, fleet(f => { f.reap.idleMinutes = null }))
    expect(w.read().agents['a-claude-2']!.status).toBe('blocked')
    const w2 = await world()
    await w2.reap(fakePort({ panes: listing(pane('%1'), pane('%7', 'state=done:app=claude-code')) }).port, fleet(f => { f.reap.idleMinutes = null }))
    expect(w2.read().agents['a-claude-2']!.status).toBe('idle')
  })

  test('with nothing to do nothing is written', async () => {
    const w = await world()
    const rev = w.read().rev
    await w.reap(fakePort({ panes: all }).port, fleet(f => { f.reap.idleMinutes = null }), NOW - 59 * MIN)
    expect(w.read().rev).toBe(rev)
  })

  test('a folder that is no repo, or a repo with no board, is nothing to look at', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pace-reap-none-')))
    const r = await reapBoard({ board: nodeBoardPort(dir), port: fakePort({ panes: all }).port, fleet: fleet(), repoRoot: dir, now: NOW })
    expect(r).toEqual({ gone: [], closed: [] })
  })
})
