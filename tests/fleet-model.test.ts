import { describe, expect, test } from 'claude-code/testing'

import type { PaceRun } from '../types'
import { idle } from '../core/run.ts'
import { emptyBoard, type Agent, type Board, type Task } from '../core/fleet/board.ts'
import { byProvider, byRepo, byUrgency, feedRunOf, fleetModel, groupLines, memberLine, qlFeedOf, recommendLine, type FleetMember, type LiveAgent, type QlSession } from '../core/fleet/fleet.ts'
import type { PaceFeed } from '../core/pacing/host.ts'
import type { Snapshot } from '../core/pacing/model.ts'
import type { Line } from '../core/view.ts'

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0)
const MIN = 60_000
const H = 60 * MIN
const DAY = 24 * H

/** The 5-hour window at `five` with half of it gone, and the week at `week` with half of it gone */
const quotas = (five: number, week: number, at = NOW): Snapshot => ({
  samples: [{ at, quotas: { five_hour: { percent: five, resetsAt: at + 2.5 * H }, seven_day: { percent: week, resetsAt: at + 3.5 * DAY } } }],
  prompts: [],
  cache: null,
})

const pace = (over: Partial<PaceFeed>): PaceFeed => ({
  version: 1, host: 'claude', provider: 'claude', session: 's', cwd: '/work/pace', at: NOW, snapshot: quotas(30, 30), ...over,
})

const live = (over: Partial<LiveAgent>): LiveAgent => ({
  terminal: 't1', status: 'working', app: 'claude-code', title: 'claude', cwd: '/work/pace', branch: 'main', ...over,
})

const ql = (over: Partial<QlSession>): QlSession => ({
  host: 'codex', session: 'q', terminal: 't2', cwd: '/work/ql', at: NOW,
  state: 'working', since: NOW - 5 * MIN, repo: 'me/ql', tree: 'ql', edited: 2, read: 3, ...over,
})

describe('reading a ql feed', () => {
  test('what the fleet needs of it: state, since, repo, tree and the files edited and read', () => {
    const feed = {
      version: 1, host: 'codex', session: 'q', terminal: 't2', cwd: '/work/ql', at: NOW,
      state: {
        state: 'blocked', since: NOW - MIN, agents: [], repo: 'me/ql', tree: 'ql', durations: {}, open: {},
        files: { '/work/ql/a.ts': { reads: 1, edits: 2, last: NOW }, '/work/ql/b.ts': { reads: 4, edits: 0, last: NOW } },
      },
    }
    expect(qlFeedOf(feed)).toEqual({
      host: 'codex', session: 'q', terminal: 't2', cwd: '/work/ql', at: NOW,
      state: 'blocked', since: NOW - MIN, repo: 'me/ql', tree: 'ql', edited: 1, read: 1,
    })
  })

  test('null for anything that is not one', () => {
    expect(qlFeedOf(null)).toBeNull()
    expect(qlFeedOf({ version: 2 })).toBeNull()
    expect(qlFeedOf({ version: 1, host: 'codex', session: 'q', cwd: '/x', at: NOW, state: { state: 1 } })).toBeNull()
  })
})

describe('the agents', () => {
  test('a pi agent counts under the provider its feed names, the one whose quota it spends', () => {
    const m = fleetModel({
      pace: [pace({ host: 'codex', provider: 'codex', session: 'c', terminal: 't2' }), pace({ host: 'pi', provider: 'codex', session: 'p', terminal: 't3' })],
      ql: [],
      agents: [live({ terminal: 't2', app: 'codex' }), live({ terminal: 't3', app: 'pi' })],
      now: NOW,
    })
    expect(m.agents.find(a => a.key === 't3')).toMatchObject({ host: 'pi', provider: 'codex' })
    expect(m.providers.find(p => p.provider === 'codex')!.agents).toEqual(['t2', 't3'])
  })

  test('one per agent tmux runs, joined to its feeds by pane: host, state, repo, branch, context and files', () => {
    const m = fleetModel({
      pace: [pace({ host: 'codex', provider: 'codex', session: 'c', terminal: 't2', context: { tokens: 50_000, window: 200_000 } })],
      ql: [ql({})],
      agents: [live({ terminal: 't2', app: 'codex', status: 'blocked', cwd: '/work/ql', branch: 'fix' })],
      now: NOW,
    })
    expect(m.agents).toEqual([{
      key: 't2', terminal: 't2', host: 'codex', provider: 'codex', session: 'c', title: 'claude', state: 'blocked', since: NOW - 5 * MIN,
      cwd: '/work/ql', repo: 'me/ql', branch: 'fix', context: 25, edited: 2, read: 3, stale: false, waitsOn: [],
    }])
  })

  test("the pane's own status wins over ql's; with no feed an agent has no context", () => {
    const m = fleetModel({ pace: [], ql: [ql({ terminal: 't1', state: 'done' })], agents: [live({})], now: NOW })
    expect(m.agents[0]).toMatchObject({ host: 'claude', provider: 'claude', state: 'working', context: null })
  })

  test('an agent no feed knows: its folder for a repo, the app its pane runs for the host; a host with no quotas has no provider', () => {
    const m = fleetModel({ pace: [], ql: [], agents: [live({ terminal: 't5', app: 'gemini', cwd: '/work/site', branch: null })], now: NOW })
    expect(m.agents[0]).toMatchObject({ host: 'gemini', provider: null, repo: 'site', branch: null, context: null, edited: 0, since: null })
  })

  test('a live feed from outside tmux is an agent too, with no pane; a stale one is dropped', () => {
    const m = fleetModel({
      pace: [pace({ host: 'codex', provider: 'codex', session: 'out', at: NOW - MIN }), pace({ session: 'old', at: NOW - 7 * H })],
      ql: [ql({ session: 'out', terminal: undefined, state: 'done' })],
      agents: [],
      now: NOW,
    })
    expect(m.agents.map(a => [a.key, a.terminal, a.host, a.state])).toEqual([['codex-out', null, 'codex', 'done']])
  })
})

describe('the providers', () => {
  const m = fleetModel({
    pace: [
      pace({ session: 'a', terminal: 't1', snapshot: quotas(90, 40) }),
      pace({ host: 'codex', provider: 'codex', session: 'b', terminal: 't2', snapshot: quotas(10, 38) }),
    ],
    ql: [],
    agents: [live({}), live({ terminal: 't2', app: 'codex', status: 'idle' })],
    now: NOW,
  })

  test('one per provider: its 5-hour and weekly use, the room left in the tighter one, and its agents', () => {
    expect(m.providers.map(p => [p.provider, p.fiveHour?.percent, p.week?.percent, p.left, p.tightest, p.agents, p.working]))
      .toEqual([['codex', 10, 38, 62, 'week', ['t2'], 0], ['claude', 90, 40, 10, '5 hours', ['t1'], 1]])
  })

  test('the recommendation: the most room, and why in one line', () => {
    expect(m.recommended).toEqual({ provider: 'codex', why: 'Codex: 62% of the week left, 0 agents working' })
  })

  test('ties go to the provider with fewer agents working', () => {
    const tie = fleetModel({
      pace: [pace({ session: 'a', terminal: 't1' }), pace({ host: 'codex', provider: 'codex', session: 'b', terminal: 't2' })],
      ql: [],
      agents: [live({ status: 'working' }), live({ terminal: 't2', app: 'codex', status: 'done' })],
      now: NOW,
    })
    expect(tie.recommended?.provider).toBe('codex')
  })

  test('a provider whose readings no longer hold is stale and never recommended', () => {
    const stale = fleetModel({
      // Its feed written a minute ago, its newest reading 5½ hours old: what the 5-hour window holds now is unknown
      pace: [pace({ session: 'a', at: NOW - MIN, snapshot: quotas(10, 10, NOW - 5.5 * H) })],
      ql: [], agents: [], now: NOW,
    })
    expect(stale.providers[0]?.stale).toBe(true)
    expect(stale.recommended).toBeNull()
  })
})

describe('the views', () => {
  const m = fleetModel({
    pace: [pace({ session: 'a', terminal: 't1', snapshot: quotas(20, 20) }), pace({ session: 'b', terminal: 't2', snapshot: quotas(20, 20), context: { tokens: 85_000, window: 100_000 } })],
    ql: [],
    agents: [
      live({ terminal: 't1', status: 'working', cwd: '/work/pace', branch: 'main' }),
      live({ terminal: 't2', status: 'done', cwd: '/work/pace', branch: 'main' }),
      live({ terminal: 't3', status: 'blocked', cwd: '/work/ql', branch: 'main' }),
      live({ terminal: 't4', status: 'working', app: 'gemini', cwd: '/work/site', branch: 'dev' }),
    ],
    now: NOW,
  })

  test('by provider: each provider with its agents, then the agents on no provider', () => {
    expect(byProvider(m).map(g => [g.title, g.agents.map(a => a.key)])).toEqual([
      ['Claude', ['t1', 't2', 't3']],
      ['No quotas', ['t4']],
    ])
  })

  test('by provider, two accounts of one are two groups, each with the agents that spend it', () => {
    const two = fleetModel({
      pace: [
        pace({ host: 'codex', provider: 'codex', account: 'aaaa000011112222', session: 'a', terminal: 't1', snapshot: quotas(30, 30) }),
        pace({ host: 'codex', provider: 'codex', account: 'bbbb000011112222', session: 'b', terminal: 't2', snapshot: quotas(70, 70) }),
      ],
      ql: [],
      agents: [live({ terminal: 't1', app: 'codex', title: 'codex' }), live({ terminal: 't2', app: 'codex', title: 'codex' })],
      now: NOW,
    })
    expect(byProvider(two).map(g => [g.title, g.agents.map(a => a.key)])).toEqual([
      ['Codex account 1 · aaaa00…', ['t1']],
      ['Codex account 2 · bbbb00…', ['t2']],
    ])
  })

  test('by repo: who works where, two agents on one tree flagged', () => {
    expect(byRepo(m).map(g => [g.title, g.agents.map(a => a.key), g.clash])).toEqual([
      ['pace · main', ['t1', 't2'], true],
      ['ql · main', ['t3'], false],
      ['site · dev', ['t4'], false],
    ])
  })

  test('by urgency: blocked, then a context nearly full, then done, then working', () => {
    expect(byUrgency(m).map(g => [g.title, g.agents.map(a => a.key)])).toEqual([
      ['Blocked', ['t3']],
      ['Context ≥ 80%', ['t2']],
      ['Working', ['t1', 't4']],
    ])
  })
})

const text = (line: Line) => line.map(s => s.t).join('')

const member = (over: Partial<FleetMember>): FleetMember => ({
  key: 't2', terminal: 't2', host: 'codex', provider: 'codex', title: 'codex', state: 'blocked', since: NOW - 5 * MIN,
  cwd: '/work/ql', repo: 'me/ql', branch: 'fix', context: 25, edited: 2, read: 3, stale: false, waitsOn: [], ...over,
})

describe('the fleet and the board', () => {
  const agent = (over: Partial<Agent>): Agent => ({
    host: 'claude', template: null, role: 'worker', provider: 'claude', pane: null, session: null, worktree: '/work/pace', branch: 'main', status: 'working', task: null, parent: null,
    capabilities: [], seen: NOW, ...over,
  } as Agent)
  const task = (over: Partial<Task>): Task => ({
    title: 'Wire the hosts', brief: '', from: null, to: null, role: null, step: null, needs: [], state: 'running', worktree: null, files: [], budget: null, result: null,
    at: { created: NOW, claimed: NOW, finished: null }, ...over,
  } as Task)
  const board = (agents: Board['agents'], tasks: Board['tasks'] = {}): Board => ({ ...emptyBoard({ root: '/work/pace', commonDir: '/work/pace/.git' }), agents, tasks })
  const run = { plan: 'PLAN.md', phase: 'running' as const, done: 2, total: 5, step: 'Wire the hosts' }
  const on = (b: Board | null, feeds: PaceFeed[] = [pace({ session: 'a', terminal: 't1', run }), pace({ session: 'b', terminal: 't2', run: { ...run, waiting: ['a-claude-1'] } })], agents = [live({ terminal: 't1' }), live({ terminal: 't2', cwd: '/work/pace-b', branch: 'b' })]) =>
    fleetModel({ pace: feeds, ql: [], agents, now: NOW, boards: b ? [b] : [] })

  test('an agent shows the run its feed carries, and none for an older feed', () => {
    const m = on(null, [pace({ session: 'a', terminal: 't1', run }), pace({ session: 'b', terminal: 't2' })])
    expect(m.agents.map(a => a.run)).toEqual([run, undefined])
  })

  test('an agent on the board, found by its pane or its session, shows who it is and the task it holds', () => {
    const b = board(
      { 'a-claude-1': agent({ pane: 't1', task: 't1' }), 'a-claude-2': agent({ session: 'b', role: 'reviewer', worktree: '/work/pace-b', branch: 'b' }) },
      { t1: task({ to: 'a-claude-1' }) },
    )
    const [first, second] = on(b).agents
    expect(first).toMatchObject({ board: { id: 'a-claude-1', role: 'worker', task: { id: 't1', title: 'Wire the hosts', state: 'running' } } })
    expect(second!.board).toEqual({ id: 'a-claude-2', role: 'reviewer', task: null })
    expect(on(null).agents.map(a => a.board)).toEqual([undefined, undefined])
  })

  test('who waits on whom: the agents its run waits for that still work; one that is idle or gone, or that its pane says is done or blocked, no longer holds it', () => {
    const waits = (b: Board, agents?: LiveAgent[]) => on(b, undefined, agents).agents[1]!.waitsOn
    const both = { 'a-claude-1': agent({ pane: 't1' }), 'a-claude-2': agent({ session: 'b' }) }
    expect(waits(board(both))).toEqual(['a-claude-1'])
    expect(waits(board({ ...both, 'a-claude-1': agent({ pane: 't1', status: 'idle' }) }))).toEqual([])
    expect(waits(board({ ...both, 'a-claude-1': agent({ pane: 't1', status: 'gone' }) }))).toEqual([])
    expect(waits(board(both), [live({ terminal: 't1', status: 'done' }), live({ terminal: 't2', cwd: '/work/pace-b', branch: 'b' })])).toEqual([])
    expect(waits(board(both), [live({ terminal: 't1', status: 'blocked' }), live({ terminal: 't2', cwd: '/work/pace-b', branch: 'b' })])).toEqual([])
    expect(on(board(both)).agents[0]!.waitsOn).toEqual([])
  })

  test('a line says the run, the task it holds and who it waits on, when it has them', () => {
    const b = board({ 'a-claude-1': agent({ pane: 't1', task: 't1' }), 'a-claude-2': agent({ session: 'b' }) }, { t1: task({ to: 'a-claude-1' }) })
    const [first, second] = on(b).agents
    expect(text(memberLine(first!, NOW))).toContain('2/5 Wire the hosts')
    expect(text(memberLine(first!, NOW))).toContain('t1 Wire the hosts')
    expect(text(memberLine(second!, NOW))).toContain('waits on a-claude-1')
    expect(text(memberLine(on(null).agents[0]!, NOW))).not.toContain('waits')
    // a run whose plan has not been read yet has no steps to count
    expect(text(memberLine({ ...first!, run: { plan: 'PLAN.md', phase: 'running', done: 0, total: 0 } }, NOW))).not.toContain('0/0')
  })

  test('by repo, an agent is on its worktree: two trees of one repo on one branch are two groups, two agents on one worktree a clash', () => {
    const m = fleetModel({
      pace: [], ql: [], now: NOW,
      agents: [live({ terminal: 'a' }), live({ terminal: 'b' }), live({ terminal: 'c', cwd: '/other/pace' })],
    })
    expect(byRepo(m).map(g => [g.title, g.agents.map(a => a.key), g.clash])).toEqual([
      ['pace · main', ['a', 'b'], true],
      ['pace · main (/other/pace)', ['c'], false],
    ])
  })
})

describe('the run a feed carries', () => {
  const steps = [
    { text: 'Schemas', state: 'done', section: null }, { text: 'Tools', state: 'done', section: null },
    { text: 'Wire the hosts', state: 'now', section: null }, { text: 'Docs', state: 'next', section: null },
  ] as const
  const running = (over: Partial<PaceRun> = {}): PaceRun => ({ ...idle(), plan: 'PLAN.md', phase: 'running', turns: 1, max: 9, ...over })

  test('its plan, phase, steps done of all and the step now; none where there is no run', () => {
    expect(feedRunOf(running(), steps)).toEqual({ plan: 'PLAN.md', phase: 'running', done: 2, total: 4, step: 'Wire the hosts' })
    expect(feedRunOf(running(), steps.map(s => ({ ...s, state: 'done' as const })))).toEqual({ plan: 'PLAN.md', phase: 'running', done: 4, total: 4 })
    expect(feedRunOf(undefined, steps)).toBeUndefined()
    expect(feedRunOf(running({ phase: 'idle' }), steps)).toBeUndefined()
  })

  test('the agents it waits for: the agent items of its wait that are not cleared', () => {
    const wait: NonNullable<PaceRun['wait']> = {
      id: 'w1', any: false, at: NOW, cleared: { 2: 'idle' },
      items: [{ kind: 'agent', agent: 'a-codex-2', max: 9 }, { kind: 'time', max: 9 }, { kind: 'agent', agent: 'a-pi-3', max: 9 }, { kind: 'agent', agent: 'a-pi-4', max: 9 }],
    }
    expect(feedRunOf(running({ phase: 'waiting', wait }), steps)!.waiting).toEqual(['a-codex-2', 'a-pi-4'])
    expect('waiting' in feedRunOf(running({ wait: { ...wait, items: [{ kind: 'time', max: 9 }] } }), steps)!).toBe(false)
  })
})

describe('drawing the fleet', () => {
  test('an agent in one line: its state and how long, its host, repo, branch, context and files', () => {
    expect(text(memberLine(member({}), NOW))).toBe('● blocked 5m  codex · me/ql · fix · ctx 25% · 2 edited, 3 read')
  })

  test('its state in its color; a context nearly full a warning; what is not known left out; stale said', () => {
    const line = memberLine(member({ state: 'working', since: null, branch: null, context: 85, edited: 0, read: 0, stale: true }), NOW)
    expect(text(line)).toBe('● working  codex · me/ql · ctx 85% · stale')
    expect(line[0]!.color).toBe('success')
    expect(line.find(s => s.t === 'ctx 85%')!.color).toBe('warning')
  })

  test('the recommendation, or why there is none', () => {
    expect(text(recommendLine({ agents: [], providers: [], recommended: { provider: 'codex', why: 'Codex: 62% of the week left, 0 agents working' }, forYou: [] })))
      .toBe('Send work to Codex: 62% of the week left, 0 agents working')
    expect(text(recommendLine({ agents: [], providers: [], recommended: null, forYou: [] }))).toBe('No provider has a live reading yet')
  })

  describe('what waits for the person', () => {
    const repo = (root: string) => ({ root, commonDir: root + '/.git' })
    const msg = (over: Record<string, unknown>) => ({ id: 'm1', at: NOW, from: 'a-claude-1', to: 'user', kind: 'question', body: 'Which branch?', replyTo: null, task: null, readBy: [], ...over })
    const spawn = (over: Record<string, unknown>) => ({ by: 'a-claude-1', use: 'reviewer', task: null, why: 'a second look', overrides: { model: null, effort: null }, state: 'pending', approvedBy: null, agent: null, at: NOW, ...over })
    const boardOf = (root: string, messages: unknown[], spawns: Record<string, unknown> = {}): Board => ({ ...emptyBoard(repo(root)), messages, spawns } as unknown as Board)
    const forYou = (boards?: Board[]) => fleetModel({ pace: [], ql: [], agents: [], now: NOW, ...(boards ? { boards } : {}) }).forYou

    test('an open question and a pending spawn are listed, with the words that answer each', () => {
      const list = forYou([boardOf('/work/a', [msg({})], { s1: spawn({ at: NOW + 1 }) })])
      expect(list).toEqual([
        { kind: 'question', id: 'm1', from: 'a-claude-1', text: 'Which branch?', answer: '/pace say a-claude-1 <text>' },
        { kind: 'spawn', id: 's1', from: 'a-claude-1', text: 'start an agent as reviewer: a second look', answer: '/pace approve s1 | /pace deny s1' },
      ])
    })

    test('two boards: the oldest first, questions and spawns together', () => {
      const a = boardOf('/work/a', [msg({ id: 'm1', at: NOW + 30, body: 'late' })], { s1: spawn({ at: NOW + 10 }) })
      const b = boardOf('/work/b', [msg({ id: 'm2', at: NOW + 20, from: 'a-codex-2', body: 'middle' })])
      expect(forYou([a, b]).map(x => [x.kind, x.id, x.from])).toEqual([['spawn', 's1', 'a-claude-1'], ['question', 'm2', 'a-codex-2'], ['question', 'm1', 'a-claude-1']])
    })

    test('empty with no boards or with nothing waiting; an answered question, a decided spawn and a note are not listed', () => {
      expect(forYou()).toEqual([])
      expect(forYou([])).toEqual([])
      const answered = boardOf('/work/a', [
        msg({ id: 'm1' }), msg({ id: 'm2', from: null, to: 'a-claude-1', kind: 'answer', replyTo: 'm1' }), msg({ id: 'm3', kind: 'note', to: 'a-claude-1' }),
      ], { s1: spawn({ state: 'approved' }), s2: spawn({ state: 'denied' }) })
      expect(forYou([answered])).toEqual([])
    })
  })

  test("a provider's group: its quotas as pace draws them, then its agents; a repo shared by two flagged", () => {
    const m = fleetModel({ pace: [pace({ session: 'a', terminal: 't1' })], ql: [], agents: [live({}), live({ terminal: 't2' })], now: NOW })
    const lines = groupLines(byProvider(m)[0]!, NOW, 100).map(text)
    expect(lines[0]).toBe('Claude · room to push')
    expect(lines.filter(l => l.startsWith('  ● working')).length).toBe(2)
    expect(text(groupLines(byRepo(m)[0]!, NOW, 100)[0]!)).toBe('pace · main · 2 agents on one tree')
  })
})
