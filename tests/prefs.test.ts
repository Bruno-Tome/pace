import { describe, expect, test } from 'claude-code/testing'

import type { PaceUltra } from '../types'
import type { PaceAuto, PaceRun } from '../types'
import type { Room } from '../core/pacing/throttle.ts'
import { autoOf, prefsFrom, STORED_WAIT_KINDS } from '../core/prefs.ts'
import { WAIT_KINDS } from '../core/run/waits.ts'
import { idle, step, type RunEvent } from '../core/run.ts'

const ULTRA: PaceUltra = {
  goal: 'pace ships 1.0 with CI green.', check: 'claude plugin test .',
  phase: 'work', sinceReview: 2, quietReviews: 0, checkFails: 1,
  models: { floor: 'sonnet', ceiling: 'opus' },
  gear: { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true },
  headroomStreak: 1,
  fanout: { agentIds: ['a1', 'a2'], steps: ['Bump plugin.json', 'Move Unreleased'] },
  due: { reason: 'the goal\'s check failed', tail: '1 fail' },
}
const RUN = { plan: 'PLAN.md', turns: 7, max: 80 }

test('an ultra pace run reads back whole from a session\'s stored modes', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: ULTRA } }).auto).toEqual({ ...RUN, ultra: ULTRA })
})

test('how an ultra run finishes reads back, and a value that is neither is dropped', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, finish: 'model' } } }).auto).toEqual({ ...RUN, ultra: { ...ULTRA, finish: 'model' } })
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, finish: 'pace' } } }).auto).toEqual({ ...RUN, ultra: { ...ULTRA, finish: 'pace' } })
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, finish: 'whenever' } } }).auto).toEqual({ ...RUN, ultra: ULTRA })
})

test('a run stored by an older pace, without ultra pace, reads as plain auto mode', () => {
  expect(prefsFrom({}, { at: 0, auto: RUN }).auto).toEqual(RUN)
})

test('an ultra pace run that does not parse is dropped, leaving the plain auto mode run', () => {
  const broken = [
    { ...ULTRA, goal: 3 },
    { ...ULTRA, phase: 'dream' },
    { ...ULTRA, gear: { ...ULTRA.gear, effort: 'maximum' } },
    { ...ULTRA, models: null },
    'ultra',
  ]
  for (const ultra of broken) expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra } }).auto).toEqual(RUN)
})

test('a fan-out or a review owed that does not parse is left out, the rest of the run kept', () => {
  const { fanout: _, ...noFanout } = ULTRA
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, fanout: { agentIds: 'a1' } } } }).auto).toEqual({ ...RUN, ultra: noFanout })
  const { due: __, ...noDue } = ULTRA
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, due: { tail: 'x' } } } }).auto).toEqual({ ...RUN, ultra: noDue })
})

test('the step a run holds for the fleet reads back; a step that does not parse is left out of the run, and a flag that is not true is dropped', () => {
  const run = step(idle(), { at: 0, kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }, ROOM).state
  const fleet = { step: 'Build it', id: 'build', use: 'impl', asked: true as const, answered: true as const }
  expect(autoOf({ ...RUN, run: { ...run, fleet } })?.run?.fleet).toEqual(fleet)
  expect(autoOf({ ...RUN, run })?.run?.fleet).toBeUndefined()
  expect(autoOf({ ...RUN, run: { ...run, fleet: { step: 'Build it' } } })?.run?.fleet).toBeUndefined()
  expect(autoOf({ ...RUN, run: { ...run, fleet: { ...fleet, asked: 'yes', answered: 1 } } })?.run?.fleet).toEqual({ step: 'Build it', id: 'build', use: 'impl' })
})

test('a run in burst reads back in burst; one stored without it is not', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, burst: true } }).auto).toEqual({ ...RUN, burst: true })
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, burst: 'yes' } }).auto).toEqual(RUN)
})

test('a fan-out\'s reports read back with it; a run stored before them reads with none', () => {
  const out = { agentIds: ['a1', 'a2'], steps: ['x', 'y'] }
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, fanout: { ...out, reported: ['a1'] } } } }).auto?.ultra?.fanout).toEqual({ ...out, reported: ['a1'] })
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, fanout: out } } }).auto?.ultra?.fanout).toEqual(out)
})

describe('auto mode\'s run with gears', () => {
  test('reads back the gears an ultra run shifts on a host other than Claude Code', () => {
    const gear = { model: 'm', effort: 'low', subagents: 1, subagentModel: '', fanout: false }
    const gears = { floor: 'm', ceiling: 'n', model: 'n', effort: 'medium', gear, streak: 1 }
    expect(autoOf({ plan: 'P.md', turns: 2, max: 80, gears })).toEqual({ plan: 'P.md', turns: 2, max: 80, gears })
    expect(autoOf({ plan: 'P.md', turns: 2, max: 80, gears: { floor: 3 } })).toEqual({ plan: 'P.md', turns: 2, max: 80 })
  })
})

test('a run\'s check timeout reads back with it; a run stored before it reads with none, and a bad one is left out', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, checkTimeout: 20 } } }).auto?.ultra?.checkTimeout).toBe(20)
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: ULTRA } }).auto?.ultra).toEqual(ULTRA)
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: ULTRA } }).auto?.ultra?.checkTimeout).toBeUndefined()
  // Kept to an hour, whatever was stored
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, checkTimeout: 500 } } }).auto?.ultra?.checkTimeout).toBe(60)
  for (const bad of ['20m', 0, -1, NaN, null]) expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, checkTimeout: bad } } }).auto?.ultra).toEqual(ULTRA)
})

test('the topics a run never auto-answers read back with it; a run stored before them reads with none', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, neverAnswer: ['database', 'deploys'] } }).auto).toEqual({ ...RUN, neverAnswer: ['database', 'deploys'] })
  expect(prefsFrom({}, { at: 0, auto: RUN }).auto).toEqual(RUN)
  for (const bad of ['database', 7, [3], null, []]) expect(prefsFrom({}, { at: 0, auto: { ...RUN, neverAnswer: bad } }).auto).toEqual(RUN)
})

test('the reviewers a goal named read back with the run; a run stored before them reads with none, and a bad list is left out', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, reviewers: ['code-reviewer', 'security-review'] } } }).auto?.ultra?.reviewers).toEqual(['code-reviewer', 'security-review'])
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: ULTRA } }).auto?.ultra?.reviewers).toBeUndefined()
  for (const bad of ['code-reviewer', 7, [1], null, []]) expect(prefsFrom({}, { at: 0, auto: { ...RUN, ultra: { ...ULTRA, reviewers: bad } } }).auto?.ultra).toEqual(ULTRA)
})

test('the models a run ignores read back; a run stored without them is not ignoring any, and what is no list of names is dropped', () => {
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ignore: ['fable', 'opus'] } }).auto).toEqual({ ...RUN, ignore: ['fable', 'opus'] })
  expect(prefsFrom({}, { at: 0, auto: RUN }).auto).toEqual(RUN)
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ignore: [] } }).auto).toEqual(RUN)
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ignore: 'fable' } }).auto).toEqual(RUN)
  expect(prefsFrom({}, { at: 0, auto: { ...RUN, ignore: ['fable', 7] } }).auto).toEqual(RUN)
})

// The run's own state, stored under PaceAuto.run (ADR 0027)
const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const T = Date.UTC(2026, 10, 23, 12)
const RUN_STATE = (): PaceRun => {
  let s = idle()
  const events: RunEvent[] = [
    { at: T, kind: 'start', plan: 'PLAN.md', max: 40, lacks: null, burst: true, ignore: ['fable'], neverAnswer: ['pricing'] },
    { at: T, kind: 'turn.start', owner: 'pace' },
    { at: T, kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'process', pid: 7, max: 600 }, { kind: 'time', max: 60 }], any: false }, steps: [{ text: 'a', state: 'next', section: null }] },
  ]
  for (const e of events) s = step(s, e, ROOM).state
  return s
}

test('a run stored under PaceAuto.run reads back whole, wait and all', () => {
  const run = RUN_STATE()
  expect(run.wait?.id).toBe('w1')
  const stored = JSON.parse(JSON.stringify({ ...RUN, run }))
  expect(prefsFrom({}, { at: 0, auto: stored }).auto).toEqual({ ...RUN, run })
})

test('a run stored by an older pace has no run, and reads as one the markers drive', () => {
  expect(prefsFrom({}, { at: 0, auto: RUN }).auto).toEqual(RUN)
})

test('a run that does not parse is dropped, the rest of the stored run kept', () => {
  const good = RUN_STATE()
  const broken = [
    { ...good, v: 2 }, { ...good, phase: 'dream' }, { ...good, turns: '3' }, { ...good, plan: 7 }, { ...good, mode: 'turbo' },
    { ...good, turn: { owner: 'robot', calls: 0, progressed: false } }, { ...good, ignore: [3] }, { ...good, block: { task: 1 } }, 'run', null, 4,
  ]
  for (const run of broken) expect(prefsFrom({}, { at: 0, auto: { ...RUN, run } }).auto).toEqual(RUN)
})

test('the checks a run keeps read back whole, and a run that never ran one has none', () => {
  const checks = { goal: { last: { result: 'fail', revision: 2, ticks: 0, attempt: 1, at: T, output: 'FAIL 3' }, running: null, runs: 2, streak: 2 } }
  const run = { ...RUN_STATE(), checks }
  expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run })) }).auto).toEqual({ ...RUN, run })
  const { checks: _, ...older } = run
  expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run: older })) }).auto).toEqual({ ...RUN, run: older })
})

test('checks that do not parse make the whole stored run no run', () => {
  const good = RUN_STATE()
  const one = { last: null, running: null, runs: 0, streak: 0 }
  const last = { result: 'fail', revision: 2, ticks: 0, attempt: 1, at: T, output: 'x' }
  const broken = [
    'goal', null, [one], { goal: 3 }, { goal: { ...one, runs: -1 } }, { goal: { ...one, streak: '1' } }, { goal: { ...one, extra: 1 } }, { goal: { ...one, last: { ...last, result: 'maybe' } } },
    { goal: { ...one, last: { ...last, output: 4 } } }, { goal: { ...one, last: { ...last, at: 'now' } } }, { goal: { ...one, running: { startedAt: 1, revision: 'a', ticks: 0 } } },
  ]
  for (const checks of broken) expect(prefsFrom({}, { at: 0, auto: { ...RUN, run: { ...good, checks } } }).auto).toEqual(RUN)
})

const PLAN_CHECK = { id: 'lint', command: { argv: ['npm', 'run', 'lint'] }, cwd: null, timeoutMinutes: 5, env: ['CI=1'], pass: { exit: 0, contains: null }, gate: 'step', when: 'each-step', retries: 1 }
const stored = (run: unknown) => prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run })) }).auto

test('the plan\'s checks, what the run last saw of the plan and a probing check read back whole; a run without them has none', () => {
  const good = RUN_STATE()
  const shell = { ...PLAN_CHECK, id: 'goal', command: { shell: 'sh scripts/goal-check.sh' }, cwd: 'sub', timeoutMinutes: 60, pass: { exit: 0, contains: 'ok' }, gate: 'goal', when: 'last-step', retries: 3 }
  const run = {
    ...good, planChecks: [PLAN_CHECK, shell], seen: { revision: 2, ticks: 4 },
    checks: { lint: { last: null, running: { startedAt: 1, revision: 2, ticks: 4, probe: true as const }, runs: 0, streak: 0 } },
  }
  expect(stored(run)).toEqual({ ...RUN, run })
  expect(stored(good)).toEqual({ ...RUN, run: good })
  const plain = { ...run, checks: { lint: { last: null, running: { startedAt: 1, revision: 2, ticks: 4 }, runs: 0, streak: 0 } } }
  expect(stored(plain)).toEqual({ ...RUN, run: plain })
})

const POLICY = { reviewEvery: 3, checkFailLimit: 2, subagents: { allowed: true, max: 4, model: null }, effort: { floor: 'low', ceiling: 'high' }, git: { commit: 'per-step', push: 'never' }, overrides: ['max turns: the plan says 300, the command 50'] }

test('the plan\'s policy reads back whole; a run without it has none', () => {
  const good = RUN_STATE()
  const noOverrides = { reviewEvery: 1, checkFailLimit: 1, subagents: { allowed: false, max: 0, model: 'sonnet' }, effort: { floor: 'low', ceiling: 'max' }, git: { commit: 'none', push: 'never' } }
  for (const policy of [POLICY, noOverrides, { ...POLICY, subagents: { allowed: true, max: 8, model: null }, git: { commit: 'per-group', push: 'never' } },
    { ...POLICY, git: { commit: 'per-step', push: 'branch' } }, { ...POLICY, git: { commit: 'per-step', push: 'branch', merge: { into: 'release/2' } } }]) {
    const run = { ...good, policy }
    expect(stored(run)).toEqual({ ...RUN, run })
  }
  expect(stored(good)).toEqual({ ...RUN, run: good })
})

test('a policy that does not parse makes the whole stored run no run', () => {
  const good = RUN_STATE()
  const sub = POLICY.subagents
  const broken = [
    'x', null, [], {}, { ...POLICY, reviewEvery: 0 }, { ...POLICY, reviewEvery: 1.5 }, { ...POLICY, reviewEvery: '3' }, { ...POLICY, checkFailLimit: 0 }, { ...POLICY, checkFailLimit: -1 },
    { ...POLICY, subagents: { ...sub, allowed: 'yes' } }, { ...POLICY, subagents: { ...sub, max: 9 } }, { ...POLICY, subagents: { ...sub, max: -1 } }, { ...POLICY, subagents: { ...sub, max: 1.5 } },
    { ...POLICY, subagents: { ...sub, model: 3 } }, { ...POLICY, subagents: { allowed: true, max: 1 } }, { ...POLICY, subagents: 'x' },
    { ...POLICY, effort: { floor: '', ceiling: 'high' } }, { ...POLICY, effort: { floor: 'low', ceiling: 3 } }, { ...POLICY, effort: { floor: 'low' } },
    { ...POLICY, git: { commit: 'always', push: 'never' } }, { ...POLICY, git: { commit: 'none', push: 'always' } }, { ...POLICY, git: { commit: 'none' } },
    { ...POLICY, git: { commit: 'none', push: 'branch', merge: { into: '' } } }, { ...POLICY, git: { commit: 'none', push: 'branch', merge: 'main' } }, { ...POLICY, git: { commit: 'none', push: 'branch', merge: { into: 'main', x: 1 } } },
    { ...POLICY, overrides: 'x' }, { ...POLICY, overrides: [1] },
  ]
  for (const policy of broken) expect(stored({ ...good, policy })).toEqual(RUN)
})

test('plan checks, a seen pair or a probe that do not parse make the whole stored run no run', () => {
  const good = RUN_STATE()
  const brokenChecks = [
    'lint', null, {}, [3], [{ ...PLAN_CHECK, id: '' }], [{ ...PLAN_CHECK, command: { argv: [] } }], [{ ...PLAN_CHECK, command: { argv: ['a', ''] } }], [{ ...PLAN_CHECK, command: { shell: '' } }],
    [{ ...PLAN_CHECK, command: {} }], [{ ...PLAN_CHECK, cwd: 4 }], [{ ...PLAN_CHECK, timeoutMinutes: 0 }], [{ ...PLAN_CHECK, timeoutMinutes: 61 }], [{ ...PLAN_CHECK, env: [1] }],
    [{ ...PLAN_CHECK, pass: { exit: 0.5, contains: null } }], [{ ...PLAN_CHECK, pass: { exit: 0, contains: 3 } }], [{ ...PLAN_CHECK, gate: 'all' }], [{ ...PLAN_CHECK, when: 'never' }],
    [{ ...PLAN_CHECK, retries: 4 }], [{ ...PLAN_CHECK, retries: 1.5 }], [PLAN_CHECK, { ...PLAN_CHECK, id: 7 }],
  ]
  for (const planChecks of brokenChecks) expect(stored({ ...good, planChecks })).toEqual(RUN)
  for (const seen of ['x', null, { revision: 1 }, { revision: -1, ticks: 0 }, { revision: 1, ticks: 1.5 }, { revision: '1', ticks: 0 }]) expect(stored({ ...good, seen })).toEqual(RUN)
  const withChecks = { ...good, checks: { lint: { last: null, running: { startedAt: 1, revision: 2, ticks: 4, probe: true as const }, runs: 0, streak: 0 } } }
  // a probe that is not the literal true is as wrong as any other key of a running check: the checks are left out
  const asFalse = { lint: { last: null, running: { startedAt: 1, revision: 2, ticks: 4, probe: false }, runs: 0, streak: 0 } }
  expect(stored({ ...good, checks: asFalse })).toEqual(RUN)
  expect(stored(withChecks)).toEqual({ ...RUN, run: withChecks })
})

test('a wait on a check and a check run by pace_check read back whole', () => {
  const good = RUN_STATE()
  const wait = { ...good.wait!, items: [{ kind: 'check', check: 'goal', max: 600 }, { kind: 'check', max: 60 }] }
  const run = { ...good, wait, check: { revision: 3, probe: true as const } }
  expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run })) }).auto).toEqual({ ...RUN, run })
  const bad = { ...good, wait: { ...good.wait!, items: [{ kind: 'check', check: 4, max: 600 }] } }
  expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run: bad })) }).auto).toEqual({ ...RUN, run: { ...good, wait: null } })
  const plain = { ...good, check: { revision: 3 } }
  expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run: plain })) }).auto).toEqual({ ...RUN, run: plain })
})

test('a wait on the board reads back whole, and one whose fields are no ids is left out', () => {
  const good = RUN_STATE()
  const items = [{ kind: 'message', max: 600 }, { kind: 'message', from: 'a-codex-2', max: 600 }, { kind: 'delegated', task: 't4', max: 3600 }, { kind: 'agent', agent: 'a-codex-2', max: 3600 }]
  const run = { ...good, wait: { ...good.wait!, items } }
  expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run })) }).auto).toEqual({ ...RUN, run })
  for (const bad of [{ kind: 'message', from: 4, max: 60 }, { kind: 'delegated', max: 60 }, { kind: 'agent', agent: '', max: 60 }]) {
    const broken = { ...good, wait: { ...good.wait!, items: [bad] } }
    expect(prefsFrom({}, { at: 0, auto: JSON.parse(JSON.stringify({ ...RUN, run: broken })) }).auto).toEqual({ ...RUN, run: { ...good, wait: null } })
  }
})

test('a wait that does not parse is left out, the rest of the run kept', () => {
  const good = RUN_STATE()
  const { wait: _, ...noWait } = good
  for (const wait of [{ ...good.wait, items: [{ kind: 'command', max: 60 }] }, { ...good.wait, items: [{ kind: 'process', pid: 'x', max: 60 }] }, { ...good.wait, id: 4 }, { ...good.wait, at: 'now' }, 'w1']) {
    expect(prefsFrom({}, { at: 0, auto: { ...RUN, run: { ...good, wait } } }).auto).toEqual({ ...RUN, run: { ...noWait, wait: null } })
  }
})

test('a PaceAuto with every optional field set keeps every one of them through the stored form', () => {
  // Required<> makes this fixture fail to compile when a field is added to PaceAuto and not set here
  const every: Required<PaceAuto> = {
    plan: 'PLAN.md', turns: 7, max: 80, neverAnswer: ['pricing'], heldUntil: T + 60_000, waitingUntil: T + 120_000, why: 'Pacing', paused: true, stalls: 1, burst: true, ignore: ['fable'],
    ultra: { ...ULTRA }, gears: { floor: 'minimal', ceiling: 'high', model: 'gpt', effort: 'low', gear: ULTRA.gear, streak: 1 }, run: RUN_STATE(),
  }
  expect(autoOf(JSON.parse(JSON.stringify(every)))).toEqual(every)
})

test('the kinds a stored wait item may have are the kinds a wait has', () => {
  expect([...STORED_WAIT_KINDS]).toEqual([...WAIT_KINDS])
})

test('the check and the task of a step for the fleet, and where its check stands, read back; what does not parse is dropped', () => {
  const run = step(idle(), { at: 0, kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }, ROOM).state
  const fleet = { step: 'Build it', id: 'build', use: 'impl', verify: 'tests', asked: true as const, answered: true as const, task: 't7', verifying: true as const }
  expect(autoOf({ ...RUN, run: { ...run, fleet } })?.run?.fleet).toEqual(fleet)
  const failed = { ...fleet, verified: 'fail' as const }
  delete (failed as { verifying?: true }).verifying
  expect(autoOf({ ...RUN, run: { ...run, fleet: failed } })?.run?.fleet).toEqual(failed)
  expect(autoOf({ ...RUN, run: { ...run, fleet: { ...fleet, verify: 3, task: '', verifying: 1, verified: 'maybe' } } })?.run?.fleet).toEqual({ step: 'Build it', id: 'build', use: 'impl', asked: true, answered: true })
})
