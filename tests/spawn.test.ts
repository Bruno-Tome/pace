import { describe, expect, test } from 'claude-code/testing'

import { emptyBoard, type Agent, type Board, type Spawn, type Task } from '../core/fleet/board.ts'
import { defaultFleet, type Fleet, type Host, type Template } from '../core/fleet/fleetfile.ts'
import { canSpawn, firstPrompt, hookModeOf, hostModeOf, safeName, startArgv, worktreeOf, type Started, type HostMode, type SpawnDecision, type SpawnRequest, type SpawnRoom } from '../core/fleet/spawn.ts'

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

  test('the fleet file may only be stricter: never refuses on any harness, always asks the person on any (one that is on auto too), and the agent keeps the harness\'s mode', () => {
    const never = fleet(f => { f.spawn.approval = 'never' })
    for (const m of ['auto', 'ask', 'unknown'] as const) expect(refused(decide(never, board(), ask(), null, m))).toBe('the fleet file allows no spawns (spawn.approval is never)')
    const always = fleet(f => { f.spawn.approval = 'always' })
    // the harness's own word never makes the person's answer unnecessary: a repo that says `always` cannot get an agent started that the harness would have asked about
    for (const m of ['auto', 'ask', 'unknown'] as const) expect(decide(always, board(), ask(), null, m)).toMatchObject({ kind: 'ask', mode: m === 'auto' ? 'auto' : 'ask' })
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

describe('carrying a spawn out', () => {
  const ok = ['feat', 'feat-s1', 'a/b', 'v1.2', 'x_y', 'A'.repeat(100)]
  const bad = ['', 'A'.repeat(101), '-x', '--evil', '.x', '/x', 'a..b', 'a//b', 'a/', 'x.lock', 'a.', 'a b', '$(x)', 'a\nb', 'a;b', 'a`b', "a'b", 'a@{b', 'a~b', 'a:b', 'a*b', 'é']
  test('safeName takes a plain branch or folder name', () => {
    for (const n of ok) expect([n, safeName(n)]).toEqual([n, true])
  })
  test('safeName refuses what git or a shell could misread', () => {
    for (const n of bad) expect([n, safeName(n)]).toEqual([n, false])
  })

  const tpl = (wt: { branch: string; from: string } | null): Template => ({ host: 'claude', role: 'r', model: null, effort: null, instructions: '', cwd: 'worktree', worktree: wt, capabilities: [], maxTurns: 5 })
  test('worktreeOf is null when the template has no worktree', () => {
    expect(worktreeOf('/w/repo', tpl(null), 's1')).toBeNull()
  })
  test('worktreeOf puts the folder beside the repo, named for the branch', () => {
    expect(worktreeOf('/w/repo', tpl({ branch: 'impl', from: 'main' }), 's1')).toEqual({ path: '/w/repo.impl-s1', branch: 'impl-s1', from: 'main' })
    expect(worktreeOf('/w/repo/', tpl({ branch: 'agent/impl', from: 'origin/main' }), 's2')).toEqual({ path: '/w/repo.agent-impl-s2', branch: 'agent/impl-s2', from: 'origin/main' })
    expect(worktreeOf('/repo', tpl({ branch: 'impl', from: 'main' }), 's1')).toEqual({ path: '/repo.impl-s1', branch: 'impl-s1', from: 'main' })
  })
  test('worktreeOf refuses an unsafe branch, an unsafe from and a root that is not absolute, naming the field', () => {
    const e = (r: ReturnType<typeof worktreeOf>) => (r !== null && 'error' in r ? r.error : '')
    expect(e(worktreeOf('/w/repo', tpl({ branch: '--evil', from: 'main' }), 's1'))).toContain('branch')
    expect(e(worktreeOf('/w/repo', tpl({ branch: 'a b', from: 'main' }), 's1'))).toContain('branch')
    expect(e(worktreeOf('/w/repo', tpl({ branch: 'impl', from: '$(x)' }), 's1'))).toContain('from')
    expect(e(worktreeOf('/w/repo', tpl({ branch: 'impl', from: '-x' }), 's1'))).toContain('from')
    expect(e(worktreeOf('w/repo', tpl({ branch: 'impl', from: 'main' }), 's1'))).toContain('repoRoot')
    expect(e(worktreeOf('/', tpl({ branch: 'impl', from: 'main' }), 's1'))).toContain('repoRoot')
  })

  const host = (kind: Host['kind']): Host => ({ kind, argv: [kind, '--x'], provider: kind, models: ['m1', 'm2'], efforts: ['low', 'high'] })
  const st = (model: string | null, effort: string | null, mode: Started['mode'] = 'auto'): Started => ({ use: 'u', host: 'h', provider: 'p', model, effort, mode })
  const withArgv = (kind: Host['kind'], ...argv: string[]): Host => ({ ...host(kind), argv: [kind, ...argv] })
  const askMode = (kind: Host['kind'], ...argv: string[]) => startArgv(withArgv(kind, ...argv), st(null, null, 'ask'), 'go')
  const errorOf = (r: string[] | { error: string }) => (Array.isArray(r) ? '' : r.error)

  test('under a harness that asks, the agent is held to asking: Claude Code in its default permission mode, Codex on request; under auto no flag is added', () => {
    expect(askMode('claude')).toEqual(['claude', '--permission-mode', 'default', 'go'])
    expect(askMode('codex')).toEqual(['codex', '--ask-for-approval', 'on-request', 'go'])
    expect(startArgv(host('claude'), st(null, null, 'auto'), 'go')).toEqual(['claude', '--x', 'go'])
    expect(startArgv(host('codex'), st(null, null, 'auto'), 'go')).toEqual(['codex', '--x', 'go'])
    // after the gear and before the prompt
    expect(startArgv(host('claude'), st('m1', 'low', 'ask'), 'go')).toEqual(['claude', '--x', '--model', 'm1', '--effort', 'low', '--permission-mode', 'default', 'go'])
  })

  test('a mode the argv already holds that asks is left as it is; one that asks less is refused, naming the flag', () => {
    expect(askMode('claude', '--permission-mode', 'plan')).toEqual(['claude', '--permission-mode', 'plan', 'go'])
    expect(askMode('claude', '--permission-mode=dontAsk')).toEqual(['claude', '--permission-mode=dontAsk', 'go'])
    expect(askMode('codex', '--ask-for-approval', 'untrusted')).toEqual(['codex', '--ask-for-approval', 'untrusted', 'go'])
    expect(askMode('codex', '-a', 'on-failure')).toEqual(['codex', '-a', 'on-failure', 'go'])
    for (const loose of [['--dangerously-skip-permissions'], ['--allow-dangerously-skip-permissions'], ['--permission-mode', 'bypassPermissions'], ['--permission-mode=auto'], ['--permission-mode', 'acceptEdits']]) {
      expect(errorOf(askMode('claude', ...loose))).toBe('the argv carries ' + loose.join(' ') + ', which runs without asking: not under a harness that asks')
    }
    for (const loose of [['--dangerously-bypass-approvals-and-sandbox'], ['--yolo'], ['--full-auto'], ['-a', 'never'], ['--ask-for-approval', 'never'], ['--ask-for-approval=never'], ['-c', 'approval_policy="never"'], ['-c', 'approval_policy=never']]) {
      expect(errorOf(askMode('codex', ...loose))).toBe('the argv carries ' + loose.join(' ') + ', which runs without asking: not under a harness that asks')
    }
  })

  test('a Codex policy set as a config value is read in every quoting Codex accepts', () => {
    for (const loose of [['-c', "approval_policy='never'"], ['--config=approval_policy=never'], ['--config=approval_policy="never"'], ['--config', "approval_policy='never'"]]) {
      expect(errorOf(askMode('codex', ...loose))).toBe('the argv carries ' + loose.join(' ') + ', which runs without asking: not under a harness that asks')
    }
    for (const ask of [['-c', "approval_policy='on-request'"], ['--config=approval_policy=on-request'], ['-c', 'approval_policy="on-request"']]) {
      expect(askMode('codex', ...ask)).toEqual(['codex', ...ask, 'go'])
    }
  })

  test('under auto, what the argv holds is the file\'s own: nothing is refused for being loose', () => {
    expect(startArgv(withArgv('claude', '--dangerously-skip-permissions'), st(null, null, 'auto'), 'go')).toEqual(['claude', '--dangerously-skip-permissions', 'go'])
    expect(startArgv(withArgv('codex', '--yolo'), st(null, null, 'auto'), 'go')).toEqual(['codex', '--yolo', 'go'])
  })

  test('a host with no way to be held to asking is refused under a harness that asks, and not under auto', () => {
    expect(errorOf(askMode('pi'))).toBe('a pi agent cannot be held to a harness that asks: it has no way to ask')
    expect(startArgv(host('pi'), st(null, null, 'auto'), 'go')).toEqual(['pi', '--x', 'go'])
  })

  test('startArgv gives the host argv, the gear flags, then the prompt last', () => {
    expect(startArgv(host('claude'), st('m1', 'high'), 'go')).toEqual(['claude', '--x', '--model', 'm1', '--effort', 'high', 'go'])
    expect(startArgv(host('codex'), st('m2', 'low'), 'go')).toEqual(['codex', '--x', '-m', 'm2', '-c', 'model_reasoning_effort="low"', 'go'])
    expect(startArgv(host('pi'), st('m1', 'high'), 'go')).toEqual(['pi', '--x', '--model', 'm1', 'go'])
  })
  test('startArgv puts no flag for a gear that is null', () => {
    expect(startArgv(host('claude'), st(null, null), 'go')).toEqual(['claude', '--x', 'go'])
    expect(startArgv(host('claude'), st('m1', null), 'go')).toEqual(['claude', '--x', '--model', 'm1', 'go'])
    expect(startArgv(host('codex'), st(null, 'low'), 'go')).toEqual(['codex', '--x', '-c', 'model_reasoning_effort="low"', 'go'])
    expect(startArgv(host('pi'), st(null, 'low'), 'go')).toEqual(['pi', '--x', 'go'])
  })
  test('startArgv refuses acp and hermes, a gear off the ladder and an empty prompt', () => {
    const isError = (r: ReturnType<typeof startArgv>) => !Array.isArray(r) && typeof r.error === 'string' && r.error.length > 0
    expect(startArgv(host('acp'), st(null, null), 'go')).toEqual({ error: 'a acp agent cannot be given a first prompt' })
    expect(startArgv(host('hermes'), st(null, null), 'go')).toEqual({ error: 'a hermes agent cannot be given a first prompt' })
    expect(isError(startArgv(host('claude'), st('--evil', null), 'go'))).toBe(true)
    expect(isError(startArgv(host('claude'), st(null, 'max'), 'go'))).toBe(true)
    expect(isError(startArgv(host('claude'), st('m1', 'high'), ''))).toBe(true)
    expect(isError(startArgv(host('claude'), st('m1', 'high'), '  \n '))).toBe(true)
  })
  test('startArgv keeps a prompt that looks like an injection as one element', () => {
    for (const p of ['--evil', '$(rm -rf x)', 'say "hi"\nand \'bye\'; ls', ' spaced  out ']) {
      expect(startArgv(host('claude'), st('m1', null), p)).toEqual(['claude', '--x', '--model', 'm1', p])
    }
  })

  const task = (brief: string): Task => ({ title: 'Fix it', brief } as Task)
  const sp = { why: 'needs a reviewer' } as Spawn
  test('firstPrompt tells the agent its task and how to claim and report', () => {
    expect(firstPrompt('t1', task('do the thing'), sp)).toBe('pace: you were started for task t1: Fix it\ndo the thing\nClaim it with pace_claim and report with pace_report.')
    expect(firstPrompt('t1', task(''), sp)).toBe('pace: you were started for task t1: Fix it\nClaim it with pace_claim and report with pace_report.')
  })
  test('firstPrompt without a task says why and points at the board', () => {
    expect(firstPrompt(null, null, sp)).toBe('pace: you were started: needs a reviewer\nCall pace_board to see the board.')
    expect(firstPrompt('t1', null, sp)).toBe('pace: you were started: needs a reviewer\nCall pace_board to see the board.')
  })
  test('firstPrompt cuts a long brief with an ellipsis and stays under 4000 chars', () => {
    const p = firstPrompt('t1', task('x'.repeat(9000)), sp)
    expect(p.length < 4000).toBe(true)
    expect(p).toContain('…\nClaim it with pace_claim')
    expect(firstPrompt(null, null, { why: 'y'.repeat(9000) } as Spawn).length < 4000).toBe(true)
  })
})

describe('hostModeOf: what a host says of its own harness', () => {
  test('Claude Code: a bypass or auto permission mode is auto, any other asks, none is unknown', () => {
    expect(hostModeOf('claude', 'bypassPermissions')).toBe('auto')
    expect(hostModeOf('claude', 'auto')).toBe('auto')
    for (const m of ['default', 'acceptEdits', 'plan', 'dontAsk']) expect(hostModeOf('claude', m)).toBe('ask')
    expect(hostModeOf('claude', undefined)).toBe('unknown')
    expect(hostModeOf('claude', 'something-new')).toBe('unknown')
  })

  test('Codex: an approval policy of never is auto, the policies that ask are ask, anything else is unknown', () => {
    expect(hostModeOf('codex', 'never')).toBe('auto')
    for (const p of ['untrusted', 'on-request', 'on-failure']) expect(hostModeOf('codex', p)).toBe('ask')
    expect(hostModeOf('codex', undefined)).toBe('unknown')
    expect(hostModeOf('codex', 'granular')).toBe('unknown')
  })

  test('Codex, by what its hook says of its policy (its permission_mode): bypassPermissions is auto, default and the others that ask are ask', () => {
    // The live trial: a Codex under on-request told default, one under never told bypassPermissions
    expect(hookModeOf('codex', 'bypassPermissions')).toBe('auto')
    for (const m of ['default', 'acceptEdits', 'plan', 'dontAsk']) expect(hookModeOf('codex', m)).toBe('ask')
    expect(hookModeOf('codex', 'something-new')).toBe('unknown')
  })

  test('a host with no setting to read is unknown, whatever it says', () => {
    expect(hostModeOf('pi', 'never')).toBe('unknown')
    expect(hostModeOf('hermes', 'auto')).toBe('unknown')
  })
})
