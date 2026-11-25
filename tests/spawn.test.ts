import { describe, expect, test } from 'claude-code/testing'

import { emptyBoard, type Agent, type Board, type Spawn } from '../core/board.ts'
import { defaultFleet, type Fleet } from '../core/fleetfile.ts'
import { canSpawn, type HostMode, type SpawnDecision, type SpawnRequest, type SpawnRoom } from '../core/spawn.ts'

const NOW = Date.UTC(2026, 10, 25, 12)
const HOUR = 3600_000

const fleet = (over: (f: Fleet) => void = () => {}): Fleet => {
  const f = defaultFleet()
  f.hosts.codex = { kind: 'codex', argv: ['codex'], provider: 'codex', models: ['nano', 'mini'], efforts: ['low', 'high'] }
  f.templates.impl = { host: 'claude', role: 'implementer', model: 'sonnet', effort: 'medium', instructions: '', cwd: 'worktree', worktree: { branch: 'impl', from: 'main' }, capabilities: [], maxTurns: 40 }
  f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
  f.templates.cx = { host: 'codex', role: 'implementer', model: 'mini', effort: 'high', instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
  f.templates.ghost = { host: 'nowhere', role: 'ghost', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 5 }
  over(f)
  return f
}
const agent = (over: Partial<Agent> = {}): Agent => ({
  host: 'claude', template: null, role: 'implementer', provider: 'claude', pane: null, session: null, worktree: '/w', branch: null, status: 'idle', task: null, parent: null,
  capabilities: [], seen: NOW, ...over,
} as Agent)
const spawnOf = (over: Partial<Spawn> = {}): Spawn => ({ by: null, use: 'impl', task: null, why: '', overrides: { model: null, effort: null }, state: 'started', approvedBy: 'policy', agent: null, at: NOW - 60_000, ...over } as Spawn)
const board = (agents: Record<string, Agent> = {}, spawns: Record<string, Spawn> = {}): Board => ({ ...emptyBoard({ root: '/w', commonDir: '/w/.git' }), agents, spawns })
const ask = (use = 'impl', over: Partial<SpawnRequest> = {}): SpawnRequest => ({ by: null, use, overrides: { model: null, effort: null }, now: NOW, ...over })
const decide = (f: Fleet, b: Board, r: SpawnRequest, room: SpawnRoom = null, mode: HostMode = 'auto'): SpawnDecision => canSpawn(f, b, r, room, mode)
const refused = (d: SpawnDecision) => (d.kind === 'refuse' ? d.why : d.kind)

describe('the template and the host', () => {
  test('an agent is started as a template of the fleet: a name it does not have is refused, saying which it has', () => {
    expect(refused(decide(fleet(), board(), ask('nope')))).toBe('no template nope: the fleet has impl, review, cx, ghost')
  })

  test('a template whose host the fleet has not is refused', () => {
    expect(refused(decide(fleet(), board(), ask('ghost')))).toBe('ghost: its host nowhere is not in the fleet')
  })

  test('what starts is the template on its host and its provider, at the gear the template says', () => {
    expect(decide(fleet(), board(), ask('impl'))).toEqual({ kind: 'spawn', use: 'impl', host: 'claude', provider: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' })
    expect(decide(fleet(), board(), ask('cx'))).toEqual({ kind: 'spawn', use: 'cx', host: 'codex', provider: 'codex', model: 'mini', effort: 'high', mode: 'auto' })
  })
})

describe('the harness decides', () => {
  test('a harness on auto approves, one that asks asks, one that cannot say asks', () => {
    expect(decide(fleet(), board(), ask(), null, 'auto').kind).toBe('spawn')
    expect(decide(fleet(), board(), ask(), null, 'ask').kind).toBe('ask')
    expect(decide(fleet(), board(), ask(), null, 'unknown').kind).toBe('ask')
  })

  test('the fleet file may only be stricter: never refuses on any harness, always approves on any, and the agent keeps the harness\'s mode', () => {
    const never = fleet(f => { f.spawn.approval = 'never' })
    for (const m of ['auto', 'ask', 'unknown'] as const) expect(refused(decide(never, board(), ask(), null, m))).toBe('the fleet file allows no spawns (spawn.approval is never)')
    const always = fleet(f => { f.spawn.approval = 'always' })
    expect(decide(always, board(), ask(), null, 'ask')).toMatchObject({ kind: 'spawn', mode: 'ask' })
  })

  test('the agent started is never looser than the one that started it: its mode is auto only where the harness is auto', () => {
    expect(decide(fleet(), board(), ask(), null, 'auto')).toMatchObject({ mode: 'auto' })
    expect(decide(fleet(), board(), ask(), null, 'ask')).toMatchObject({ mode: 'ask' })
    expect(decide(fleet(), board(), ask(), null, 'unknown')).toMatchObject({ mode: 'ask' })
  })
})

describe('an idle agent of the role first', () => {
  test('an idle agent of the template\'s role, on its host and holding nothing, is reused', () => {
    expect(decide(fleet(), board({ 'a-claude-1': agent() }), ask())).toEqual({ kind: 'reuse', agent: 'a-claude-1' })
  })

  test('not one that works or holds a task, is gone, has another role or another host, or is the one asking', () => {
    const busy = board({ 'a-claude-1': agent({ status: 'working' }), 'a-claude-2': agent({ task: 't1' }), 'a-claude-3': agent({ status: 'gone' }), 'a-claude-4': agent({ role: 'reviewer' }), 'a-codex-5': agent({ host: 'codex', provider: 'codex' }) })
    const roomy = fleet(f => { f.limits.agents = 10 })
    expect(decide(roomy, busy, ask()).kind).toBe('spawn')
    expect(decide(fleet(f => { f.limits.spawnDepth = 2 }), board({ 'a-claude-1': agent() }), ask('impl', { by: 'a-claude-1' })).kind).toBe('spawn')
  })

  test('the fleet file may turn it off, and a reused agent asks no approval and uses no room', () => {
    expect(decide(fleet(f => { f.spawn.reuseIdle = false }), board({ 'a-claude-1': agent() }), ask()).kind).toBe('spawn')
    const hold = { hold: { kind: 'gassedOut' as const, until: NOW + HOUR, why: 'the week is used' } }
    expect(decide(fleet(), board({ 'a-claude-1': agent() }), ask(), hold, 'ask')).toEqual({ kind: 'reuse', agent: 'a-claude-1' })
  })
})

describe('the limits', () => {
  const live = (n: number, over: Partial<Agent> = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`a-claude-${i + 1}`, agent({ status: 'working', ...over })]))

  test('agents: the ones not gone, against the most the fleet allows', () => {
    const f = fleet(f => { f.limits.agents = 2 })
    expect(decide(f, board(live(1)), ask()).kind).toBe('spawn')
    expect(refused(decide(f, board(live(2)), ask()))).toBe('the fleet is at its most: 2 agents')
    expect(decide(f, board({ ...live(1), 'a-claude-9': agent({ status: 'gone' }) }), ask()).kind).toBe('spawn')
  })

  test('an approved spawn not yet started counts as an agent, so that two at once do not pass the limit', () => {
    const f = fleet(f => { f.limits.agents = 1 })
    expect(refused(decide(f, board({}, { s1: spawnOf({ state: 'approved' }) }), ask()))).toBe('the fleet is at its most: 1 agent')
    expect(decide(f, board({}, { s1: spawnOf({ state: 'denied' }), s2: spawnOf({ state: 'failed' }) }), ask()).kind).toBe('spawn')
  })

  test('perProvider and perRole: what is not named has no limit, and zero is none', () => {
    const f = fleet(f => { f.limits.perProvider = { claude: 1 }; f.limits.perRole = { reviewer: 0 } })
    expect(refused(decide(f, board(live(1)), ask('impl')))).toBe('claude is at its most: 1 agent')
    expect(decide(f, board(live(1)), ask('cx')).kind).toBe('spawn')
    expect(refused(decide(f, board(), ask('review')))).toBe('the role reviewer is at its most: 0 agents')
  })

  test('spawnsPerHour: the spawns of the last hour that were not denied; an older one does not count', () => {
    const f = fleet(f => { f.limits.spawnsPerHour = 2 })
    const two = { s1: spawnOf(), s2: spawnOf({ state: 'started', at: NOW - HOUR + 1000 }) }
    expect(refused(decide(f, board({}, two), ask()))).toBe('2 agents were started in the last hour, the most the fleet allows')
    expect(decide(f, board({}, { s1: spawnOf(), s2: spawnOf({ at: NOW - HOUR - 1 }), s3: spawnOf({ state: 'denied' }) }), ask()).kind).toBe('spawn')
  })

  test('spawnDepth: a person starts at any, an agent started by a person starts at 1, one started by that agent at 2', () => {
    const chain = board({ 'a-claude-1': agent({ status: 'working' }), 'a-claude-2': agent({ status: 'working', parent: 'a-claude-1' }) })
    const one = fleet(f => { f.limits.spawnDepth = 1 })
    expect(decide(fleet(f => { f.limits.spawnDepth = 0 }), board(), ask()).kind).toBe('spawn')
    expect(refused(decide(fleet(f => { f.limits.spawnDepth = 0 }), chain, ask('impl', { by: 'a-claude-1' })))).toBe('a-claude-1 may not start agents: spawnDepth is 0')
    expect(decide(one, chain, ask('impl', { by: 'a-claude-1' })).kind).toBe('spawn')
    expect(refused(decide(one, chain, ask('impl', { by: 'a-claude-2' })))).toBe('a-claude-2 may not start agents: spawnDepth is 1')
    expect(decide(fleet(f => { f.limits.spawnDepth = 2 }), chain, ask('impl', { by: 'a-claude-2' })).kind).toBe('spawn')
  })
})

describe('the room', () => {
  const hold = { hold: { kind: 'gassedOut' as const, until: NOW + HOUR, why: 'the 5 hours are used' } }

  test('a provider on hold starts nothing while the fleet asks for room, and the reason is the hold\'s', () => {
    expect(refused(decide(fleet(), board(), ask(), hold))).toBe('no room on claude: the 5 hours are used')
  })

  test('the fleet may not ask for room, and a provider with no reading is no reason to wait', () => {
    expect(decide(fleet(f => { f.spawn.requireRoom = false }), board(), ask(), hold).kind).toBe('spawn')
    expect(decide(fleet(), board(), ask(), null).kind).toBe('spawn')
    expect(decide(fleet(), board(), ask(), { hold: null }).kind).toBe('spawn')
  })
})

describe('a lighter gear', () => {
  test('a model or effort the request names is on the host\'s ladder and no heavier than the template\'s', () => {
    expect(decide(fleet(), board(), ask('impl', { overrides: { model: 'haiku', effort: 'low' } }))).toMatchObject({ kind: 'spawn', model: 'haiku', effort: 'low' })
    expect(refused(decide(fleet(), board(), ask('impl', { overrides: { model: 'opus', effort: null } })))).toBe('model opus is heavier than the template\'s sonnet')
    expect(refused(decide(fleet(), board(), ask('impl', { overrides: { model: null, effort: 'high' } })))).toBe('effort high is heavier than the template\'s medium')
    expect(refused(decide(fleet(), board(), ask('impl', { overrides: { model: 'gpt-9', effort: null } })))).toBe('model gpt-9 is not on the ladder of claude: haiku, sonnet, opus, fable')
  })

  test('a template with no model of its own takes any on the ladder', () => {
    expect(decide(fleet(), board(), ask('review', { overrides: { model: 'opus', effort: 'max' } }))).toMatchObject({ kind: 'spawn', model: 'opus', effort: 'max' })
  })
})
