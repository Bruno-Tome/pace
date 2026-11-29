import { describe, expect, test } from 'claude-code/testing'

import {
  MAX_MESSAGES, Board as BoardSchema, asks, cancel, claim, decideSpawn, delegate, failedSpawn, newAgentId, spawned, emptyBoard, expire, heartbeat, reap, inbox, invariants, read, readBoard, readBoardFile, report, requestSpawn, say, userSay, userTask,
  type AgentInfo, type Board, type PaneState, type ReapCall,
} from '../core/fleet/board.ts'
import { problemsText, validate, type Static } from '../core/schema.ts'
import { sealed } from '../core/plan/seal.ts'

const T0 = Date.UTC(2026, 10, 24, 12)
const MIN = 60_000
const REPO = { root: '/r', commonDir: '/r/.git' }

const info = (role: string, over: Partial<AgentInfo> = {}): AgentInfo => ({
  host: 'claude', template: null, role, provider: 'anthropic', pane: null, session: null, worktree: '/r', branch: null, capabilities: [], parent: null, ...over,
})

/** a board with two agents, a-claude-1 (a planner) and a-codex-2 (an implementer), both idle */
function two(): Board {
  let b = emptyBoard(REPO)
  for (const [id, role] of [['a-claude-1', 'planner'], ['a-codex-2', 'implementer']] as const) {
    const r = heartbeat(b, { at: T0, agent: id, info: info(role) })
    if (!r.ok) throw new Error(r.error)
    b = r.board
  }
  return b
}
const ok = (r: { ok: boolean } & Record<string, unknown>): Board => {
  if (!r.ok) throw new Error(String(r.error))
  return r.board as Board
}

describe('the board starts empty and reads back strictly', () => {
  test('an empty board is valid and a hand edit that breaks the shape is refused with its path', () => {
    const b = emptyBoard(REPO)
    expect(readBoard(JSON.parse(JSON.stringify(b)))).toEqual({ ok: true, board: b })
    const bad = JSON.parse(JSON.stringify(two()))
    bad.agents['a-codex-2'].extra = 1
    expect(readBoard(bad)).toEqual({ ok: false, error: 'agents.a-codex-2.extra: unknown key' })
    const wrong = JSON.parse(JSON.stringify(two()))
    wrong.agents['a-codex-2'].seen = 'now'
    expect(readBoard(wrong)).toEqual({ ok: false, error: 'agents.a-codex-2.seen: expected a number' })
    const missing = JSON.parse(JSON.stringify(b))
    delete missing.claims
    expect(readBoard(missing)).toEqual({ ok: false, error: 'claims: missing' })
    expect(readBoard(null).ok).toBe(false)
  })

  test('the schema says each fault by its path, in the file\'s own words, and the types are the schema\'s', () => {
    const typed: Static<typeof BoardSchema> = two()
    expect(typed.v).toBe(1)
    expect(validate(BoardSchema, JSON.parse(JSON.stringify(two()))).ok).toBe(true)
    const faults = (f: (b: any) => void) => { const b = JSON.parse(JSON.stringify(two())); f(b); const r = validate(BoardSchema, b); return r.ok ? [] : r.problems.map(p => p.path + ' ' + p.message) }
    expect(faults(b => { b.agents['a-codex-2'].extra = 1 })).toEqual(['$.agents.a-codex-2.extra unknown key'])
    expect(faults(b => { b.agents['a-codex-2'].seen = 'now' })).toEqual(['$.agents.a-codex-2.seen must be number'])
    expect(faults(b => { delete b.claims })).toEqual(['$.claims missing'])
    expect(faults(b => { b.agents['not an id'] = b.agents['a-codex-2'] })[0]).toContain('not an id')
    expect(faults(b => { b.tasks = { t1: { title: '' } } }).length).toBeGreaterThan(0)
    expect(faults(b => { b.messages = Array.from({ length: MAX_MESSAGES + 1 }, () => null) }).length).toBeGreaterThan(0)
  })

  test('a broken reference is an error that names its path', () => {
    const b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-codex-2' }))
    const bad = JSON.parse(JSON.stringify(b))
    bad.tasks.t3.needs = ['t99']
    expect(readBoard(bad)).toEqual({ ok: false, error: 'tasks.t3.needs.0: no task t99' })
  })
})

describe('agents', () => {
  test('a heartbeat registers an agent, and one with no registration is refused', () => {
    const b = two()
    expect(b.agents['a-codex-2']).toMatchObject({ status: 'idle', role: 'implementer', task: null, seen: T0 })
    expect(heartbeat(b, { at: T0, agent: 'a-new-9' })).toEqual({ ok: false, error: 'a-new-9 is not on the board' })
    const later = ok(heartbeat(b, { at: T0 + MIN, agent: 'a-codex-2', status: 'blocked' }))
    expect(later.agents['a-codex-2']).toMatchObject({ status: 'blocked', seen: T0 + MIN })
    expect(later.rev).toBeGreaterThan(b.rev)
  })

  test('an agent silent for a minute with no pane is gone, and holds nothing', () => {
    let b = two()
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-codex-2', files: ['core/x.ts'] }))
    b = ok(claim(b, { at: T0, agent: 'a-codex-2', task: 't3' }))
    expect(b.claims.length).toBe(1)
    b = ok(heartbeat(b, { at: T0 + 2 * MIN, agent: 'a-claude-1' }))
    const gone = expire(b, T0 + 2 * MIN)
    expect(gone.agents['a-codex-2']).toMatchObject({ status: 'gone', task: null })
    expect(gone.agents['a-claude-1']!.status).toBe('idle')
    expect(gone.claims).toEqual([])
    expect(gone.tasks.t3).toMatchObject({ state: 'open', to: null })
    expect(invariants(gone)).toEqual([])
  })

  test('an agent with a pane is not gone for silence', () => {
    let b = emptyBoard(REPO)
    b = ok(heartbeat(b, { at: T0, agent: 'a-codex-2', info: info('implementer', { pane: '%4' }) }))
    expect(expire(b, T0 + 10 * MIN).agents['a-codex-2']!.status).toBe('idle')
  })

  test('a gone agent that speaks again is back, idle', () => {
    const gone = expire(two(), T0 + 5 * MIN)
    expect(gone.agents['a-codex-2']!.status).toBe('gone')
    expect(ok(heartbeat(gone, { at: T0 + 6 * MIN, agent: 'a-codex-2' })).agents['a-codex-2']!.status).toBe('idle')
  })
})

describe('messages', () => {
  test('a message has a sender or is the user, goes to a known agent, all, or a role, and reads once', () => {
    let b = two()
    b = ok(say(b, { at: T0, from: 'a-claude-1', to: 'a-codex-2', kind: 'question', body: 'which node?' }))
    b = ok(say(b, { at: T0, from: null, to: 'all', kind: 'note', body: 'ship it' }))
    b = ok(say(b, { at: T0, from: 'a-claude-1', to: 'role:implementer', kind: 'note', body: 'for you' }))
    expect(inbox(b, 'a-codex-2').map(m => m.body)).toEqual(['which node?', 'ship it', 'for you'])
    expect(inbox(b, 'a-claude-1').map(m => m.body)).toEqual(['ship it'])
    b = read(b, 'a-codex-2')
    expect(inbox(b, 'a-codex-2')).toEqual([])
    expect(inbox(b, 'a-claude-1').length).toBe(1)
  })

  test('read marks only the messages it is told of, and the rest stay unread', () => {
    let b = two()
    for (const body of ['one', 'two', 'three']) b = ok(say(b, { at: T0, from: 'a-claude-1', to: 'a-codex-2', kind: 'note', body }))
    const [first, second] = inbox(b, 'a-codex-2')
    b = read(b, 'a-codex-2', [first!.id, second!.id])
    expect(inbox(b, 'a-codex-2').map(m => m.body)).toEqual(['three'])
    const same = read(b, 'a-codex-2', [first!.id])
    expect(same).toBe(b)
    expect(read(b, 'a-codex-2', []).rev).toBe(b.rev)
    expect(inbox(read(b, 'a-codex-2'), 'a-codex-2')).toEqual([])
  })

  test('a message from nobody on the board, to nobody, empty or too long, or a reply to nothing, is refused', () => {
    const b = two()
    const m = { at: T0, from: 'a-claude-1' as string | null, to: 'a-codex-2', kind: 'note' as const, body: 'x' }
    expect(say(b, { ...m, from: 'a-ghost-7' })).toEqual({ ok: false, error: 'a-ghost-7 is not on the board' })
    expect(say(b, { ...m, to: 'a-ghost-7' })).toEqual({ ok: false, error: 'a-ghost-7 is not on the board' })
    expect(say(b, { ...m, to: 'everyone' })).toEqual({ ok: false, error: 'to: not an agent, all or role:<role>' })
    expect(say(b, { ...m, body: '' })).toEqual({ ok: false, error: 'body: empty' })
    expect(say(b, { ...m, body: 'x'.repeat(8001) })).toEqual({ ok: false, error: 'body: longer than 8000' })
    expect(say(b, { ...m, replyTo: 'm99' })).toEqual({ ok: false, error: 'replyTo: no message m99' })
  })

  test('a gone agent cannot speak', () => {
    const gone = expire(two(), T0 + 5 * MIN)
    expect(say(gone, { at: T0, from: 'a-codex-2', to: 'all', kind: 'note', body: 'x' })).toEqual({ ok: false, error: 'a-codex-2 is gone' })
  })

  test('past ' + MAX_MESSAGES + ' the oldest are handed back to be archived and the newest kept', () => {
    let b = two()
    let archived: string[] = []
    for (let i = 0; i < MAX_MESSAGES + 5; i++) {
      const r = say(b, { at: T0 + i, from: null, to: 'all', kind: 'note', body: 'n' + i })
      if (!r.ok) throw new Error(r.error)
      b = r.board
      archived = archived.concat((r.archived ?? []).map(m => m.body))
    }
    expect(b.messages.length).toBe(MAX_MESSAGES)
    expect(archived).toEqual(['n0', 'n1', 'n2', 'n3', 'n4'])
    expect(b.messages[0]!.body).toBe('n5')
    expect(new Set(b.messages.map(m => m.id)).size).toBe(MAX_MESSAGES)
  })
})

describe('tasks', () => {
  test('a delegated task is open, addressed to an agent or a role, and tells its addressee', () => {
    let b = two()
    const r = delegate(b, { at: T0, from: 'a-claude-1', title: 'tests', brief: 'write them', role: 'implementer', files: ['tests/'] })
    b = ok(r)
    const id = (r as { id: string }).id
    expect(b.tasks[id]).toMatchObject({ state: 'open', from: 'a-claude-1', to: null, role: 'implementer', files: ['tests/'] })
    expect(inbox(b, 'a-codex-2')[0]).toMatchObject({ kind: 'handoff', task: id, from: 'a-claude-1' })
    expect(inbox(b, 'a-claude-1')).toEqual([])
  })

  test('a task for nobody, or that needs a task that is not there, is refused', () => {
    const b = two()
    const t = { at: T0, from: 'a-claude-1' as string | null, title: 't', brief: 'b' }
    expect(delegate(b, t)).toEqual({ ok: false, error: 'a task goes to an agent or a role' })
    expect(delegate(b, { ...t, to: 'a-codex-2', role: 'implementer' })).toEqual({ ok: false, error: 'a task goes to an agent or a role, not both' })
    expect(delegate(b, { ...t, to: 'a-ghost-7' })).toEqual({ ok: false, error: 'a-ghost-7 is not on the board' })
    expect(delegate(b, { ...t, to: 'a-codex-2', needs: ['t99'] })).toEqual({ ok: false, error: 'needs: no task t99' })
  })

  test('an agent claims a task addressed to it, holds it, and holds only one', () => {
    let b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 'one', brief: 'b', to: 'a-codex-2' }))
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 'two', brief: 'b', to: 'a-codex-2' }))
    const [first, second] = Object.keys(b.tasks)
    b = ok(claim(b, { at: T0 + 1, agent: 'a-codex-2', task: first! }))
    expect(b.agents['a-codex-2']).toMatchObject({ status: 'working', task: first })
    expect(b.tasks[first!]).toMatchObject({ state: 'claimed', to: 'a-codex-2' })
    expect(claim(b, { at: T0 + 2, agent: 'a-codex-2', task: second! })).toEqual({ ok: false, error: 'a-codex-2 already holds ' + first })
  })

  test('a task addressed to another agent or role, or taken, or waiting on an unfinished one, is not claimable', () => {
    let b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 'one', brief: 'b', to: 'a-codex-2' }))
    const t = Object.keys(b.tasks)[0]!
    expect(claim(b, { at: T0, agent: 'a-claude-1', task: t })).toEqual({ ok: false, error: t + ' is addressed to a-codex-2' })
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 'role', brief: 'b', role: 'implementer' }))
    const r = Object.keys(b.tasks)[1]!
    expect(claim(b, { at: T0, agent: 'a-claude-1', task: r })).toEqual({ ok: false, error: r + ' is for the role implementer' })
    b = ok(claim(b, { at: T0, agent: 'a-codex-2', task: t }))
    expect(claim(b, { at: T0, agent: 'a-claude-1', task: t })).toEqual({ ok: false, error: t + ' is claimed' })
    b = ok(delegate(b, { at: T0, from: null, title: 'later', brief: 'b', role: 'planner', needs: [t] }))
    const l = Object.keys(b.tasks)[2]!
    expect(claim(b, { at: T0, agent: 'a-claude-1', task: l })).toEqual({ ok: false, error: l + ' waits on ' + t })
  })

  test('a path is claimed by one live task: a second on it, or inside it, is refused until the first ends', () => {
    let b = ok(delegate(two(), { at: T0, from: null, title: 'a', brief: 'b', to: 'a-codex-2', files: ['core/'] }))
    b = ok(delegate(b, { at: T0, from: null, title: 'b', brief: 'b', to: 'a-claude-1', files: ['core/fleet/board.ts'] }))
    const [a, c] = Object.keys(b.tasks)
    b = ok(claim(b, { at: T0, agent: 'a-codex-2', task: a! }))
    expect(claim(b, { at: T0, agent: 'a-claude-1', task: c! })).toEqual({ ok: false, error: 'core/fleet/board.ts is claimed by ' + a })
    b = ok(report(b, { at: T0, agent: 'a-codex-2', task: a!, state: 'done', result: { summary: 's', evidence: 'e', commit: null, artifacts: [] } }))
    expect(b.claims).toEqual([])
    b = ok(claim(b, { at: T0, agent: 'a-claude-1', task: c! }))
    expect(b.claims.map(x => x.path)).toEqual(['core/fleet/board.ts'])
  })

  test('a report moves the task along; done and failed need a result and free the agent and the paths', () => {
    let b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 'a', brief: 'b', to: 'a-codex-2', files: ['x.ts'] }))
    const t = Object.keys(b.tasks)[0]!
    b = ok(claim(b, { at: T0, agent: 'a-codex-2', task: t }))
    const result = { summary: 's', evidence: 'e', commit: 'abc', artifacts: [] }
    b = ok(report(b, { at: T0 + 1, agent: 'a-codex-2', task: t, state: 'running' }))
    expect(b.tasks[t]!.state).toBe('running')
    expect(report(b, { at: T0 + 2, agent: 'a-codex-2', task: t, state: 'done' })).toEqual({ ok: false, error: 'done needs a result' })
    expect(report(b, { at: T0 + 2, agent: 'a-claude-1', task: t, state: 'done', result })).toEqual({ ok: false, error: 'a-claude-1 does not hold ' + t })
    b = ok(report(b, { at: T0 + 3, agent: 'a-codex-2', task: t, state: 'review', result }))
    expect(b.tasks[t]).toMatchObject({ state: 'review', result })
    expect(b.agents['a-codex-2']).toMatchObject({ status: 'idle', task: null })
    expect(b.claims.length).toBe(1)
    b = ok(report(b, { at: T0 + 4, agent: null, task: t, state: 'done', result }))
    expect(b.tasks[t]).toMatchObject({ state: 'done' })
    expect(b.tasks[t]!.at.finished).toBe(T0 + 4)
    expect(b.claims).toEqual([])
    expect(report(b, { at: T0 + 5, agent: null, task: t, state: 'running' })).toEqual({ ok: false, error: t + ' is done' })
  })

  test('the one who asked, the addressee or the user cancels a live task, and a finished one stays', () => {
    let b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 'a', brief: 'b', to: 'a-codex-2', files: ['x.ts'] }))
    const t = Object.keys(b.tasks)[0]!
    b = ok(claim(b, { at: T0, agent: 'a-codex-2', task: t }))
    expect(cancel(b, { at: T0, by: 'a-ghost-7', task: t })).toEqual({ ok: false, error: 'a-ghost-7 is not on the board' })
    b = ok(cancel(b, { at: T0 + 1, by: 'a-claude-1', task: t }))
    expect(b.tasks[t]).toMatchObject({ state: 'cancelled' })
    expect(b.agents['a-codex-2']).toMatchObject({ status: 'idle', task: null })
    expect(b.claims).toEqual([])
    expect(cancel(b, { at: T0 + 2, by: null, task: t })).toEqual({ ok: false, error: t + ' is cancelled' })
  })
})

describe('spawns', () => {
  test('a request is pending on the board with who asked and why, and the next one has its own id', () => {
    let b = two()
    const r = requestSpawn(b, { at: T0, by: 'a-claude-1', use: 'implementer', task: null, why: 'a second pair of hands', overrides: { model: null, effort: 'high' } })
    b = ok(r)
    const id = (r as { id: string }).id
    expect(b.spawns[id]).toMatchObject({ by: 'a-claude-1', use: 'implementer', state: 'pending', approvedBy: null, agent: null, at: T0 })
    const again = requestSpawn(b, { at: T0, by: null, use: 'reviewer', task: null, why: 'w', overrides: { model: null, effort: null } })
    expect((again as { id: string }).id).not.toBe(id)
    expect(requestSpawn(b, { at: T0, by: 'a-ghost-7', use: 'x', task: null, why: 'w', overrides: { model: null, effort: null } })).toEqual({ ok: false, error: 'a-ghost-7 is not on the board' })
    expect(requestSpawn(b, { at: T0, by: null, use: 'x', task: 't99', why: 'w', overrides: { model: null, effort: null } })).toEqual({ ok: false, error: 'task: no task t99' })
  })
})

describe('deciding and starting a spawn', () => {
  const ask = (b: Board, over: Partial<Parameters<typeof requestSpawn>[1]> = {}) => {
    const r = requestSpawn(b, { at: T0, by: 'a-claude-1', use: 'implementer', task: null, why: 'w', overrides: { model: null, effort: null }, ...over })
    return { b: ok(r), id: (r as { id: string }).id }
  }
  const approved = (over: Partial<Parameters<typeof requestSpawn>[1]> = {}) => {
    const { b, id } = ask(two(), over)
    return { b: ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'policy' })), id }
  }

  test('decideSpawn: a pending spawn is approved by policy or by the user, or denied with nobody approving', () => {
    const { b, id } = ask(two())
    const rev = b.rev
    const yes = ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'user' }))
    expect(yes.spawns[id]).toMatchObject({ state: 'approved', approvedBy: 'user', agent: null })
    expect(yes.rev).toBe(rev + 1)
    expect(ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'policy' })).spawns[id]!.approvedBy).toBe('policy')
    const no = ok(decideSpawn(b, { at: T0, spawn: id, state: 'denied', by: 'user' }))
    expect(no.spawns[id]).toMatchObject({ state: 'denied', approvedBy: null })
    expect(invariants(no)).toEqual([])
  })
  test('decideSpawn refuses an unknown spawn and one already decided', () => {
    const { b, id } = ask(two())
    expect(decideSpawn(b, { at: T0, spawn: 's99', state: 'approved', by: 'policy' })).toEqual({ ok: false, error: 'no spawn s99' })
    const yes = ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'policy' }))
    expect(decideSpawn(yes, { at: T0, spawn: id, state: 'denied', by: 'user' })).toEqual({ ok: false, error: id + ' is approved' })
    const no = ok(decideSpawn(b, { at: T0, spawn: id, state: 'denied', by: 'user' }))
    expect(decideSpawn(no, { at: T0, spawn: id, state: 'approved', by: 'user' })).toEqual({ ok: false, error: id + ' is denied' })
  })

  test('spawned: the agent is on the board idle, of the spawn\'s template, child of who asked, and the spawn is started', () => {
    const { b, id } = approved({ use: 'reviewer' })
    const n = ok(spawned(b, { at: T0 + 5, spawn: id, agent: 'a-claude-3', info: info('reviewer', { template: 'other', parent: null, pane: '%7' }) }))
    expect(n.agents['a-claude-3']).toMatchObject({ template: 'reviewer', parent: 'a-claude-1', status: 'idle', task: null, seen: T0 + 5, role: 'reviewer', pane: '%7' })
    expect(n.spawns[id]).toMatchObject({ state: 'started', agent: 'a-claude-3' })
    expect(n.rev).toBe(b.rev + 1)
    expect(invariants(n)).toEqual([])
  })
  test('spawned: a spawn a person started has no parent, and its open task is left open', () => {
    let { b, id } = ask(two(), { by: null, task: null })
    b = ok(delegate(b, { at: T0, from: null, title: 't', brief: 'b', role: 'reviewer' }))
    const task = Object.keys(b.tasks)[0]!
    ;({ b, id } = ask(b, { by: null, task }))
    b = ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'user' }))
    const n = ok(spawned(b, { at: T0, spawn: id, agent: 'a-claude-3', info: info('reviewer', { parent: 'a-claude-1' }) }))
    expect(n.agents['a-claude-3']!.parent).toBeNull()
    expect(n.tasks[task]).toEqual(b.tasks[task])
    expect(n.tasks[task]!.state).toBe('open')
  })
  test('spawned refuses an unknown spawn, one not approved, one already started, a bad id and an id already on the board', () => {
    const { b: pending, id } = ask(two())
    const call = { at: T0, spawn: id, agent: 'a-claude-3', info: info('implementer') }
    expect(spawned(pending, { ...call, spawn: 's99' })).toEqual({ ok: false, error: 'no spawn s99' })
    expect(spawned(pending, call)).toEqual({ ok: false, error: id + ' is pending' })
    const { b } = approved()
    expect(spawned(b, { ...call, agent: 'nope' })).toEqual({ ok: false, error: 'nope is not an agent id' })
    expect(spawned(b, { ...call, spawn: Object.keys(b.spawns)[0]!, agent: 'a-codex-2' })).toEqual({ ok: false, error: 'a-codex-2 is already on the board' })
    const sid = Object.keys(b.spawns)[0]!
    const done = ok(spawned(b, { ...call, spawn: sid }))
    expect(spawned(done, { ...call, spawn: sid, agent: 'a-claude-9' })).toEqual({ ok: false, error: sid + ' is started' })
  })

  test('failedSpawn: an approved spawn becomes failed and nothing else changes', () => {
    const { b, id } = approved()
    const n = ok(failedSpawn(b, { at: T0, spawn: id }))
    expect(n.spawns[id]).toMatchObject({ state: 'failed', agent: null })
    expect(n.agents).toEqual(b.agents)
    expect(n.rev).toBe(b.rev + 1)
    expect(invariants(n)).toEqual([])
  })
  test('failedSpawn refuses an unknown spawn and one not approved', () => {
    const { b, id } = ask(two())
    expect(failedSpawn(b, { at: T0, spawn: 's99' })).toEqual({ ok: false, error: 'no spawn s99' })
    expect(failedSpawn(b, { at: T0, spawn: id })).toEqual({ ok: false, error: id + ' is pending' })
    const f = ok(failedSpawn(ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'policy' })), { at: T0, spawn: id }))
    expect(failedSpawn(f, { at: T0, spawn: id })).toEqual({ ok: false, error: id + ' is failed' })
  })

  test('newAgentId: a-<host>-<next number>, the host cut to letters and digits', () => {
    expect(newAgentId(emptyBoard(REPO), 'claude')).toBe('a-claude-1')
    expect(newAgentId(two(), 'Claude')).toBe('a-claude-3')
    expect(newAgentId(two(), 'Pi Agent!')).toBe('a-piagent-3')
    expect(newAgentId(two(), '!!')).toBe('a-agent-3')
  })
  test('a started spawn without an agent breaks an invariant', () => {
    const { b, id } = approved()
    const bad = { ...b, spawns: { ...b.spawns, [id]: { ...b.spawns[id]!, state: 'started' as const } } }
    expect(invariants(bad)).toEqual(['spawns.' + id + '.agent: started with no agent'])
  })
})

// Seeded random calls through the transitions, and what must hold after each

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('a spawn that will not start leaves no open task for a plan step', () => {
  /** A task delegated for a plan step (or an ordinary one) and a spawn asked for it, pending */
  const asked = (forStep = true) => {
    let b = two()
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 'Build it', brief: 'b', role: 'implementer', ...(forStep ? { step: { plan: '.pace/plan.json', id: 'build' } } : {}) }))
    const task = Object.keys(b.tasks)[0]!
    const r = requestSpawn(b, { at: T0, by: 'a-claude-1', use: 'implementer', task, why: 'for the step', overrides: { model: null, effort: null } })
    return { b: ok(r), id: (r as { id: string }).id, task }
  }

  test('denied: the step\'s task is cancelled, at the time of the answer, with the spawn as it was', () => {
    const { b, id, task } = asked()
    const n = ok(decideSpawn(b, { at: T0 + 9, spawn: id, state: 'denied', by: 'user' }))
    expect(n.spawns[id]).toMatchObject({ state: 'denied', approvedBy: null })
    expect(n.tasks[task]).toMatchObject({ state: 'cancelled', to: null, at: { finished: T0 + 9 } })
    expect(n.rev).toBe(b.rev + 1)
    expect(invariants(n)).toEqual([])
  })

  test('approved: the task stays open for the agent that is to start', () => {
    const { b, id, task } = asked()
    expect(ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'user' })).tasks[task]!.state).toBe('open')
  })

  test('failed to start: the step\'s task is cancelled too', () => {
    const { b, id, task } = asked()
    const n = ok(failedSpawn(ok(decideSpawn(b, { at: T0, spawn: id, state: 'approved', by: 'policy' })), { at: T0 + 20, spawn: id }))
    expect(n.spawns[id]!.state).toBe('failed')
    expect(n.tasks[task]).toMatchObject({ state: 'cancelled', at: { finished: T0 + 20 } })
    expect(invariants(n)).toEqual([])
  })

  test('a task that is not a plan step\'s, one that is claimed already, and a spawn with no task, are left as they were', () => {
    const plain = asked(false)
    expect(ok(decideSpawn(plain.b, { at: T0, spawn: plain.id, state: 'denied', by: 'user' })).tasks[plain.task]!.state).toBe('open')
    const { b, id, task } = asked()
    const taken = ok(claim(b, { at: T0, agent: 'a-codex-2', task }))
    expect(ok(decideSpawn(taken, { at: T0, spawn: id, state: 'denied', by: 'user' })).tasks[task]).toEqual(taken.tasks[task])
    // one cancelled already is not cancelled again at the time of the answer
    const gone = ok(cancel(b, { at: T0 + 1, by: 'a-claude-1', task }))
    expect(ok(decideSpawn(gone, { at: T0 + 50, spawn: id, state: 'denied', by: 'user' })).tasks[task]!.at.finished).toBe(T0 + 1)
    // one addressed to an agent is that agent's to take, whatever becomes of the spawn
    let named = two()
    named = ok(delegate(named, { at: T0, from: 'a-claude-1', title: 'Build it', brief: 'b', to: 'a-codex-2', step: { plan: '.pace/plan.json', id: 'build' } }))
    const nt = Object.keys(named.tasks)[0]!
    const nr = requestSpawn(named, { at: T0, by: 'a-claude-1', use: 'implementer', task: nt, why: 'w', overrides: { model: null, effort: null } })
    expect(ok(decideSpawn(ok(nr), { at: T0, spawn: (nr as { id: string }).id, state: 'denied', by: 'user' })).tasks[nt]!.state).toBe('open')
    const none = ok(requestSpawn(two(), { at: T0, by: 'a-claude-1', use: 'implementer', task: null, why: 'w', overrides: { model: null, effort: null } }))
    expect(ok(decideSpawn(none, { at: T0, spawn: Object.keys(none.spawns)[0]!, state: 'denied', by: 'user' })).tasks).toEqual({})
  })
})

describe('the board holds its invariants on random sequences of calls', () => {
  /** Seeds `from` to `to`, each a sequence of 80 calls, checked after every call: the 150 are split over three tests so that none outruns the engine's limit of 5 s, the strict read being slower than the hand-written one was */
  const sequences = (from: number, to: number) => {
    const AGENTS = ['a-claude-1', 'a-codex-2', 'a-pi-3', 'a-claude-4']
    const PATHS = ['core/', 'core/fleet/board.ts', 'tests/', 'tests/board.test.ts', 'adapters/x.ts', 'README.md']
    for (let seed = from; seed <= to; seed++) {
      const r = rng(seed)
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!
      const some = (xs: readonly string[]) => xs.filter(() => r() < 0.25)
      let b = emptyBoard(REPO)
      let at = T0
      for (let n = 1; n <= 80; n++) {
        at += Math.floor(r() * 40_000)
        const agent = pick([...AGENTS, null])
        const tasks = Object.keys(b.tasks)
        const task = r() < 0.9 && tasks.length ? pick(tasks) : 't99'
        const result = { summary: 's', evidence: 'e', commit: null, artifacts: [] }
        const k = pick(['hb', 'hb', 'say', 'say', 'usay', 'utask', 'delegate', 'delegate', 'claim', 'claim', 'claim', 'report', 'report', 'cancel', 'spawn', 'decide', 'decide', 'started', 'started', 'failedspawn', 'expire', 'reap', 'reap', 'read'] as const)
        const before = b
        let out: { ok: boolean; board?: Board; error?: string }
        switch (k) {
          case 'hb': out = heartbeat(b, { at, agent: agent ?? AGENTS[0]!, info: r() < 0.7 ? info(pick(['planner', 'implementer']), { pane: r() < 0.3 ? '%1' : null }) : undefined, ...(r() < 0.3 ? { status: pick(['idle', 'blocked', 'gone'] as const) } : {}) }); break
          case 'say': out = say(b, { at, from: agent, to: pick(['all', 'role:planner', 'user', pick(AGENTS)]), kind: pick(['note', 'question'] as const), body: 'x' + n }); break
          case 'usay': out = userSay(b, { at, to: pick(['all', 'role:planner', pick(AGENTS)]), body: 'u' + n }); break
          case 'utask': out = userTask(b, { at, to: pick([pick(AGENTS), 'planner', 'implementer']), body: 'do ' + n + '\nand then more' }); break
          case 'delegate': out = delegate(b, { at, from: agent, title: 't', brief: 'b', ...(r() < 0.5 ? { to: pick(AGENTS) } : { role: pick(['planner', 'implementer']) }), files: some(PATHS), needs: r() < 0.2 && tasks.length ? [pick(tasks)] : [] }); break
          case 'claim': out = claim(b, { at, agent: agent ?? AGENTS[0]!, task }); break
          case 'report': out = report(b, { at, agent, task, state: pick(['running', 'review', 'done', 'failed'] as const), result: r() < 0.8 ? result : undefined }); break
          case 'cancel': out = cancel(b, { at, by: agent, task }); break
          case 'spawn': out = requestSpawn(b, { at, by: agent, use: 'implementer', task: r() < 0.3 ? task : null, why: 'w', overrides: { model: null, effort: null } }); break
          case 'decide': { const sp = Object.keys(b.spawns); out = decideSpawn(b, { at, spawn: r() < 0.9 && sp.length ? pick(sp) : 's99', state: pick(['approved', 'denied'] as const), by: pick(['policy', 'user'] as const) }); break }
          case 'started': { const sp = Object.keys(b.spawns); out = spawned(b, { at, spawn: r() < 0.9 && sp.length ? pick(sp) : 's99', agent: r() < 0.9 ? newAgentId(b, 'claude') : pick(AGENTS), info: info('implementer', { pane: r() < 0.3 ? '%2' : null }) }); break }
          case 'failedspawn': { const sp = Object.keys(b.spawns); out = failedSpawn(b, { at, spawn: r() < 0.9 && sp.length ? pick(sp) : 's99' }); break }
          case 'expire': out = { ok: true, board: expire(b, at) }; break
          case 'reap': { const panes = r() < 0.2 ? null : new Map<string, PaneState>([['%1', pick(['idle', 'blocked', 'done'] as const)]]); out = { ok: true, board: reap(b, { now: at, panes, silentMs: 20_000, idleMinutes: r() < 0.5 ? 1 : null, onDone: pick(['keep', 'close'] as const) }).board }; break }
          case 'read': out = { ok: true, board: read(b, agent ?? AGENTS[0]!) }; break
        }
        const where = 'seed ' + seed + ', call ' + n + ' (' + k + ')'
        if (!out.ok) {
          if (JSON.stringify(out.board ?? before) !== JSON.stringify(before)) throw new Error(where + ': a refused call changed the board')
          continue
        }
        b = out.board!
        if (b.rev < before.rev) throw new Error(where + ': rev went down')
        if (k !== 'read' && k !== 'expire' && k !== 'reap' && b.rev <= before.rev) throw new Error(where + ': rev did not grow')
        // A look at the machine that changes the board writes it, and one that changes nothing hands back the same board
        if ((k === 'expire' || k === 'reap') && (b !== before) !== (b.rev > before.rev)) throw new Error(where + ': the board changed without its rev, or its rev without the board')
        const broken = invariants(b)
        if (broken.length) throw new Error(where + ': ' + broken[0])
        const back = readBoard(JSON.parse(JSON.stringify(b)))
        if (!back.ok) throw new Error(where + ': does not read back: ' + back.error)
      }
    }
  }
  test('seeds 1 to 50, of 80 calls each', () => sequences(1, 50))
  test('seeds 51 to 100, of 80 calls each', () => sequences(51, 100))
  test('seeds 101 to 150, of 80 calls each', () => sequences(101, 150))
})

describe('the board file is pace\'s own write: the board and its seal', () => {
  const file = (b: Board) => JSON.stringify(sealed(b), null, 2)

  test('reads back what pace wrote, without its sum, in any layout and key order', () => {
    const b = two()
    expect(readBoardFile(file(b))).toEqual({ ok: true, value: b })
    expect(readBoardFile(JSON.stringify(sealed(b)))).toEqual({ ok: true, value: b })
    expect(readBoardFile(JSON.stringify(Object.fromEntries(Object.entries(sealed(b)).reverse())))).toEqual({ ok: true, value: b })
    expect(readBoardFile(file(emptyBoard(REPO)))).toEqual({ ok: true, value: emptyBoard(REPO) })
  })

  test('a file with no sum is refused: pace did not write it', () => {
    expect(readBoardFile(JSON.stringify(two()))).toEqual({ ok: false, problems: [{ path: '$.sum', message: 'missing' }] })
    const wrong = { ...sealed(two()), sum: 5 }
    expect(readBoardFile(JSON.stringify(wrong))).toEqual({ ok: false, problems: [{ path: '$.sum', message: 'missing' }] })
  })

  test('a hand edit that leaves the board valid is refused by its sum', () => {
    const f = JSON.parse(file(two()))
    f.agents['a-codex-2'].role = 'owner'
    expect(readBoardFile(JSON.stringify(f))).toEqual({ ok: false, problems: [{ path: '$.sum', message: 'does not match the file: it was edited by hand' }] })
  })

  test('a file that breaks the shape or a reference is refused in the words of readBoard, its sum right or not', () => {
    const f = JSON.parse(file(two()))
    f.agents['a-codex-2'].seen = 'now'
    const shape = readBoardFile(JSON.stringify(sealed(f)))
    expect(shape.ok ? '' : problemsText(shape.problems)).toBe('$ agents.a-codex-2.seen: expected a number')
    const g = JSON.parse(JSON.stringify(ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-codex-2' }))))
    g.tasks.t3.needs = ['t99']
    const ref = readBoardFile(JSON.stringify(sealed(g)))
    expect(ref.ok ? '' : problemsText(ref.problems)).toBe('$ tasks.t3.needs.0: no task t99')
    const extra = readBoardFile(JSON.stringify({ ...sealed(two()), extra: 1 }))
    expect(extra.ok ? '' : problemsText(extra.problems)).toContain('extra: unknown key')
  })

  test('text that is no JSON, or no object, is one problem at the root', () => {
    for (const text of ['', '{', 'null', '[]', '"board"']) {
      const r = readBoardFile(text)
      expect(r.ok).toBe(false)
      expect(r.ok ? [] : r.problems.map(p => p.path)).toEqual(['$'])
    }
    const r = readBoardFile('{')
    expect(r.ok ? '' : r.problems[0]!.message).toContain('is not JSON')
  })
})

describe('the person on the board', () => {
  const ask = (b: Board, body = 'which node?') => ok(say(b, { at: T0, from: 'a-codex-2', to: 'user', kind: 'question', body }))

  test('an agent may ask the person, who is no agent: a message to nobody on the board from the person is refused', () => {
    const b = ask(two())
    expect(b.messages[0]).toMatchObject({ from: 'a-codex-2', to: 'user', kind: 'question' })
    expect(say(two(), { at: T0, from: null, to: 'user', kind: 'note', body: 'to myself' })).toEqual({ ok: false, error: 'the user does not say to the user' })
    expect(inbox(b, 'a-codex-2')).toEqual([])
    expect(inbox(b, 'a-claude-1')).toEqual([])
  })

  test('what has been asked and not answered is the person\'s to answer, oldest first', () => {
    let b = ask(two(), 'first?')
    b = ok(say(b, { at: T0, from: 'a-claude-1', to: 'user', kind: 'question', body: 'second?' }))
    b = ok(say(b, { at: T0, from: 'a-codex-2', to: 'a-claude-1', kind: 'note', body: 'not for the person' }))
    expect(asks(b).map(m => m.body)).toEqual(['first?', 'second?'])
    expect(asks(two())).toEqual([])
  })

  test('the person\'s words to an agent that asked are its answer, to its latest question; to one that did not, a note', () => {
    let b = ask(two(), 'first?')
    b = ok(say(b, { at: T0, from: 'a-codex-2', to: 'user', kind: 'question', body: 'second?', task: null }))
    const second = b.messages[b.messages.length - 1]!
    const answered = ok(userSay(b, { at: T0 + 1, to: 'a-codex-2', body: 'node 22' }))
    const reply = answered.messages[answered.messages.length - 1]!
    expect(reply).toMatchObject({ from: null, to: 'a-codex-2', kind: 'answer', replyTo: second.id, body: 'node 22' })
    expect(asks(answered).map(m => m.body)).toEqual(['first?'])
    expect(inbox(answered, 'a-codex-2').map(m => m.body)).toEqual(['node 22'])
    const note = ok(userSay(two(), { at: T0, to: 'a-codex-2', body: 'carry on' })).messages[0]!
    expect(note).toMatchObject({ from: null, kind: 'note', replyTo: null })
    expect(ok(userSay(two(), { at: T0, to: 'all', body: 'stand by' })).messages[0]).toMatchObject({ to: 'all', from: null, kind: 'note' })
    expect(ok(userSay(two(), { at: T0, to: 'role:implementer', body: 'hello' })).messages[0]).toMatchObject({ to: 'role:implementer', kind: 'note' })
  })

  test('the answer keeps the task its question was about', () => {
    let b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-codex-2' }))
    b = ok(say(b, { at: T0, from: 'a-codex-2', to: 'user', kind: 'question', body: 'which?', task: 't3' }))
    const out = ok(userSay(b, { at: T0, to: 'a-codex-2', body: 'this one' }))
    expect(out.messages[out.messages.length - 1]).toMatchObject({ kind: 'answer', task: 't3' })
  })

  test('is refused by the board\'s reasons: an agent that is not there, and a role that is no role name', () => {
    expect(userSay(two(), { at: T0, to: 'a-codex-9', body: 'x' })).toEqual({ ok: false, error: 'a-codex-9 is not on the board' })
    expect(userSay(two(), { at: T0, to: 'nobody', body: 'x' })).toEqual({ ok: false, error: 'to: not an agent, all or role:<role>' })
    expect(userTask(two(), { at: T0, to: 'a-codex-9', body: 'x' })).toEqual({ ok: false, error: 'a-codex-9 is not on the board' })
    expect(userTask(two(), { at: T0, to: 'Not A Role', body: 'x' })).toEqual({ ok: false, error: 'role: not a role name' })
  })

  test('a task of the person\'s is from nobody, for an agent or a role, titled by its first line', () => {
    const forAgent = ok(userTask(two(), { at: T0, to: 'a-codex-2', body: 'Write the store\nwith its tests, and say when it is done' }))
    expect(forAgent.tasks.t3).toMatchObject({ title: 'Write the store', brief: 'Write the store\nwith its tests, and say when it is done', from: null, to: 'a-codex-2', role: null, state: 'open' })
    expect(inbox(forAgent, 'a-codex-2').map(m => m.kind)).toEqual(['handoff'])
    const forRole = Object.values(ok(userTask(two(), { at: T0, to: 'implementer', body: 'x'.repeat(200) })).tasks)[0]!
    expect(forRole).toMatchObject({ from: null, role: 'implementer' })
    expect(forRole.title.length).toBe(80)
    expect(forRole.title.endsWith('…')).toBe(true)
  })
})


describe('review, gone addressees and blank text', () => {
  const result = { summary: 's', evidence: 'e', commit: 'abc', artifacts: [] }
  /** a task of a-claude-1 for a-codex-2, holding x.ts, handed to review */
  function inReview(): { b: Board; t: string } {
    let b = ok(delegate(two(), { at: T0, from: 'a-claude-1', title: 'a', brief: 'b', to: 'a-codex-2', files: ['x.ts'] }))
    const t = Object.keys(b.tasks)[0]!
    b = ok(claim(b, { at: T0, agent: 'a-codex-2', task: t }))
    b = ok(report(b, { at: T0 + 1, agent: 'a-codex-2', task: t, state: 'review', result }))
    return { b, t }
  }

  test('the delegator closes a task in review, and a stranger cannot', () => {
    const { b, t } = inReview()
    const done = ok(report(b, { at: T0 + 2, agent: 'a-claude-1', task: t, state: 'done', result }))
    expect(done.tasks[t]!.state).toBe('done')
    expect(done.claims).toEqual([])
    expect(invariants(done)).toEqual([])
    expect(ok(report(b, { at: T0 + 2, agent: 'a-claude-1', task: t, state: 'failed', result })).tasks[t]!.state).toBe('failed')
    let c = ok(heartbeat(b, { at: T0, agent: 'a-claude-3', info: info('planner') }))
    expect(report(c, { at: T0 + 2, agent: 'a-claude-3', task: t, state: 'done', result })).toEqual({ ok: false, error: 'a-claude-3 does not hold ' + t })
  })

  test('a task in review goes back to running by its holder, its delegator or the person, and the holder holds it again', () => {
    for (const who of ['a-codex-2', 'a-claude-1', null]) {
      const { b, t } = inReview()
      const back = ok(report(b, { at: T0 + 2, agent: who, task: t, state: 'running' }))
      expect(back.tasks[t]!.state).toBe('running')
      expect(back.agents['a-codex-2']).toMatchObject({ status: 'working', task: t })
      expect(invariants(back)).toEqual([])
    }
  })

  test('a holder that is gone frees the claims of its task in review, and the task keeps its state', () => {
    const { b, t } = inReview()
    expect(b.claims.length).toBe(1)
    const gone = ok(heartbeat(b, { at: T0 + 2, agent: 'a-codex-2', status: 'gone' }))
    expect(gone.tasks[t]!.state).toBe('review')
    expect(gone.claims).toEqual([])
    expect(invariants(gone)).toEqual([])
    expect(report(gone, { at: T0 + 3, agent: 'a-claude-1', task: t, state: 'running' })).toEqual({ ok: false, error: 'a-codex-2 is gone' })
    expect(ok(report(gone, { at: T0 + 3, agent: 'a-claude-1', task: t, state: 'done', result })).tasks[t]!.state).toBe('done')
  })

  test('nothing is said to an agent that is gone', () => {
    const b = ok(heartbeat(two(), { at: T0 + 1, agent: 'a-codex-2', status: 'gone' }))
    expect(say(b, { at: T0 + 2, from: 'a-claude-1', to: 'a-codex-2', kind: 'note', body: 'hi' })).toEqual({ ok: false, error: 'a-codex-2 is gone' })
    expect(userSay(b, { at: T0 + 2, to: 'a-codex-2', body: 'hi' })).toEqual({ ok: false, error: 'a-codex-2 is gone' })
  })

  test('a brief that starts with a blank line is titled by its first line with text, and all and user are not roles', () => {
    const t = Object.values(ok(userTask(two(), { at: T0, to: 'a-codex-2', body: '\n  \nfix it\nnow' })).tasks)[0]!
    expect(t.title).toBe('fix it')
    expect(userTask(two(), { at: T0, to: 'a-codex-2', body: ' \n ' })).toEqual({ ok: false, error: 'title: empty' })
    expect(userTask(two(), { at: T0, to: 'all', body: 'x' })).toEqual({ ok: false, error: 'role: not a role name' })
    expect(userTask(two(), { at: T0, to: 'user', body: 'x' })).toEqual({ ok: false, error: 'role: not a role name' })
    expect(delegate(two(), { at: T0, from: null, title: 't', brief: 'b', role: 'all' })).toEqual({ ok: false, error: 'role: not a role name' })
  })

  test('text of only whitespace is refused', () => {
    expect(say(two(), { at: T0, from: null, to: 'a-codex-2', kind: 'note', body: ' \n\t ' })).toEqual({ ok: false, error: 'body: empty' })
    expect(delegate(two(), { at: T0, from: null, title: '   ', brief: 'b', to: 'a-codex-2' })).toEqual({ ok: false, error: 'title: empty' })
    const { b, t } = inReview()
    for (const state of ['review', 'done', 'failed'] as const) {
      const r = report(b, { at: T0 + 2, agent: null, task: t, state: state === 'review' ? 'done' : state, result: { ...result, summary: '  ' } })
      expect(r).toEqual({ ok: false, error: 'summary: empty' })
    }
    let w = ok(delegate(two(), { at: T0, from: null, title: 'a', brief: 'b', to: 'a-codex-2' }))
    const id = Object.keys(w.tasks)[0]!
    w = ok(claim(w, { at: T0, agent: 'a-codex-2', task: id }))
    expect(report(w, { at: T0 + 2, agent: 'a-codex-2', task: id, state: 'review', result: { ...result, summary: ' ' } })).toEqual({ ok: false, error: 'summary: empty' })
  })
})

describe('agents end cleanly: reap', () => {
  const started = (pane: string | null, over: Partial<AgentInfo> = {}) => info('implementer', { template: 'impl', pane, ...over })
  /** a-claude-1 (the person's own session, pane %1), and a-claude-7 and a-codex-8 started by a spawn, in panes %7 and %8 */
  function fleetBoard(): Board {
    let b = emptyBoard(REPO)
    for (const [id, i] of [['a-claude-1', info('planner', { pane: '%1' })], ['a-claude-7', started('%7')], ['a-codex-8', started('%8', { host: 'codex' })]] as const) b = ok(heartbeat(b, { at: T0, agent: id, info: i }))
    return b
  }
  const alive = (...ids: string[]) => new Map<string, '' | 'working' | 'idle' | 'blocked' | 'done'>(ids.map(i => [i, 'idle']))
  const call = (over: Partial<ReapCall> = {}): ReapCall => ({ now: T0 + MIN, panes: alive('%1', '%7', '%8'), silentMs: 30 * MIN, idleMinutes: 30, onDone: 'keep', ...over })
  const done = (b: Board, to: string) => {
    let next = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to }))
    const id = Object.keys(next.tasks).at(-1)!
    next = ok(claim(next, { at: T0, agent: to, task: id }))
    return ok(report(next, { at: T0, agent: to, task: id, state: 'done', result: { summary: 's', evidence: 'e', commit: null, artifacts: [] } }))
  }

  test('an agent of another tmux server is not judged by this one\'s panes: not gone for a pane this server does not list, not closed when idle; those of this server and those with no server are as before', () => {
    let b = fleetBoard()
    b = ok(heartbeat(b, { at: T0, agent: 'a-claude-1', info: info('planner', { pane: '%1', tmux: '/tmp/x' }) }))
    b = ok(heartbeat(b, { at: T0, agent: 'a-claude-7', info: started('%7', { tmux: '/tmp/y' }) }))
    const late = T0 + 31 * MIN
    const here = reap(b, call({ now: late, panes: alive('%1'), server: '/tmp/x' }))
    expect(here.gone).toEqual(['a-codex-8'])
    expect(here.closing).toEqual([])
    expect(here.board.agents['a-claude-7']!.status).toBe('idle')
    const there = reap(b, call({ now: late, panes: alive('%7', '%8'), server: '/tmp/y' }))
    expect(there.gone.sort()).toEqual(['a-claude-7', 'a-codex-8'])
    expect(there.closing.map(c => c.agent).sort()).toEqual(['a-claude-7', 'a-codex-8'])
    expect(there.board.agents['a-claude-1']!.status).toBe('idle')
    // a caller that names no server judges as it always did
    expect(reap(b, call({ now: late, panes: alive('%1') })).gone.sort()).toEqual(['a-claude-7', 'a-codex-8'])
  })

  test('an agent whose pane has gone is gone and holds nothing; the others stay; with no answer from tmux nothing is concluded', () => {
    let b = fleetBoard()
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-claude-7', files: ['core/x.ts'] }))
    const t5 = Object.keys(b.tasks).at(-1)!
    b = ok(claim(b, { at: T0, agent: 'a-claude-7', task: t5 }))
    const r = reap(b, call({ panes: alive('%1', '%8') }))
    expect(r.gone).toEqual(['a-claude-7'])
    expect(r.closing).toEqual([])
    expect(r.board.agents['a-claude-7']).toMatchObject({ status: 'gone', task: null })
    expect(r.board.agents['a-codex-8']!.status).toBe('idle')
    expect(r.board.claims).toEqual([])
    expect(r.board.tasks[t5]).toMatchObject({ state: 'open', to: null })
    expect(invariants(r.board)).toEqual([])
    const blind = reap(b, call({ panes: null }))
    expect(blind.board).toBe(b)
    expect(blind.gone).toEqual([])
  })

  test('an agent with no pane is gone when it has been silent past silentMs, and an agent in a pane that is there is not, however silent', () => {
    let b = ok(heartbeat(two(), { at: T0, agent: 'a-codex-2', info: info('implementer', { pane: '%2' }) }))
    const quiet = reap(b, call({ now: T0 + 29 * MIN, panes: alive('%2') }))
    expect(quiet.gone).toEqual([])
    const late = reap(b, call({ now: T0 + 31 * MIN, panes: alive('%2') }))
    expect(late.gone).toEqual(['a-claude-1'])
    expect(late.board.agents['a-codex-2']!.status).toBe('idle')
  })

  test('a started agent idle past reap.idleMinutes is closed, its pane named for the host to close; the person\'s own session, one that works and one that is not idle for long enough are not', () => {
    let b = fleetBoard()
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-codex-8' }))
    const t5 = Object.keys(b.tasks).at(-1)!
    b = ok(claim(b, { at: T0, agent: 'a-codex-8', task: t5 }))
    const r = reap(b, call({ now: T0 + 31 * MIN, panes: alive('%1', '%7', '%8') }))
    expect(r.closing).toEqual([{ agent: 'a-claude-7', pane: '%7', worktree: '/r', branch: null, why: 'idle' }])
    expect(r.board.agents['a-claude-7']!.status).toBe('gone')
    expect(r.board.agents['a-claude-1']!.status).toBe('idle')
    expect(r.board.agents['a-codex-8']).toMatchObject({ status: 'working', task: t5 })
    expect(reap(b, call({ now: T0 + 29 * MIN, panes: alive('%1', '%7', '%8') })).closing).toEqual([])
    expect(reap(b, call({ now: T0 + 99 * MIN, panes: alive('%1', '%7', '%8'), idleMinutes: null })).closing).toEqual([])
    expect(invariants(r.board)).toEqual([])
  })

  test('with reap.onDone close an agent whose task has ended is closed at once; with keep it stays until it has been idle long enough; a person\'s own session never', () => {
    const b = done(done(fleetBoard(), 'a-claude-7'), 'a-claude-1')
    const close = reap(b, call({ onDone: 'close' }))
    expect(close.closing.map(c => [c.agent, c.why])).toEqual([['a-claude-7', 'done']])
    expect(close.board.agents['a-claude-7']!.status).toBe('gone')
    expect(close.board.agents['a-claude-1']!.status).toBe('idle')
    expect(reap(b, call({ onDone: 'keep' })).closing).toEqual([])
    expect(reap(b, call({ onDone: 'keep', now: T0 + 31 * MIN })).closing.map(c => [c.agent, c.why])).toEqual([['a-claude-7', 'idle'], ['a-codex-8', 'idle']])
  })

  test('a task that failed or was cancelled has ended too; one in review beside an ended one keeps its agent, and so does an agent that is blocked', () => {
    let failed = ok(delegate(fleetBoard(), { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-claude-7' }))
    const f5 = Object.keys(failed.tasks).at(-1)!
    failed = ok(claim(failed, { at: T0, agent: 'a-claude-7', task: f5 }))
    failed = ok(report(failed, { at: T0, agent: 'a-claude-7', task: f5, state: 'failed', result: { summary: 's', evidence: 'e', commit: null, artifacts: [] } }))
    expect(reap(failed, call({ onDone: 'close' })).closing.map(c => c.agent)).toEqual(['a-claude-7'])
    let cancelled = ok(delegate(fleetBoard(), { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-claude-7' }))
    cancelled = ok(cancel(cancelled, { at: T0, by: 'a-claude-1', task: Object.keys(cancelled.tasks).at(-1)! }))
    expect(reap(cancelled, call({ onDone: 'close' })).closing.map(c => c.agent)).toEqual(['a-claude-7'])
    let both = done(fleetBoard(), 'a-claude-7')
    both = ok(delegate(both, { at: T0, from: 'a-claude-1', title: 't2', brief: 'b', to: 'a-claude-7' }))
    const r5 = Object.keys(both.tasks).at(-1)!
    both = ok(claim(both, { at: T0, agent: 'a-claude-7', task: r5 }))
    both = ok(report(both, { at: T0, agent: 'a-claude-7', task: r5, state: 'review', result: { summary: 's', evidence: 'e', commit: null, artifacts: [] } }))
    expect(reap(both, call({ onDone: 'close' })).closing).toEqual([])
    const blocked = ok(heartbeat(fleetBoard(), { at: T0, agent: 'a-claude-7', status: 'blocked' }))
    expect(reap(blocked, call({ now: T0 + 99 * MIN })).closing.map(c => c.agent)).toEqual(['a-codex-8'])
  })

  test('a task in review keeps its agent: it may be sent back', () => {
    let b = fleetBoard()
    b = ok(delegate(b, { at: T0, from: 'a-claude-1', title: 't', brief: 'b', to: 'a-claude-7' }))
    const t5 = Object.keys(b.tasks).at(-1)!
    b = ok(claim(b, { at: T0, agent: 'a-claude-7', task: t5 }))
    b = ok(report(b, { at: T0, agent: 'a-claude-7', task: t5, state: 'review', result: { summary: 's', evidence: 'e', commit: null, artifacts: [] } }))
    expect(reap(b, call({ onDone: 'close' })).closing).toEqual([])
  })

  test('a pane that says its agent is blocked puts it on the board as blocked, so that a wait on it clears; a pane that says done changes nothing', () => {
    const b = fleetBoard()
    const r = reap(b, call({ panes: new Map([['%1', 'idle'], ['%7', 'blocked'], ['%8', 'done']]) }))
    expect(r.board.agents['a-claude-7']!.status).toBe('blocked')
    expect(r.board.agents['a-codex-8']!.status).toBe('idle')
    expect(r.gone).toEqual([])
    expect(invariants(r.board)).toEqual([])
  })

  test('when there is nothing to do it is the same board, so that a poll writes nothing', () => {
    const b = fleetBoard()
    const r = reap(b, call())
    expect(r.board).toBe(b)
    expect(r).toEqual({ board: b, closing: [], gone: [] })
  })

  test('an agent that is gone is not closed or counted gone again', () => {
    const first = reap(fleetBoard(), call({ now: T0 + 31 * MIN }))
    const again = reap(first.board, call({ now: T0 + 62 * MIN }))
    expect(again.closing).toEqual([])
    expect(again.gone).toEqual([])
  })
})
