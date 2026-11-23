import { describe, expect, test } from 'claude-code/testing'

import type { PaceUltra } from '../types'
import { autoOf, prefsFrom } from '../core/prefs.ts'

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
