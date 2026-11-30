import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto, PaceGear, PaceUltra } from '../types'
import type { Step } from '../core/plan.ts'
import { clockAt } from '../core/format.ts'
import { idle } from '../core/run.ts'
import { statusText } from '../core/view/status.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)

const CRUISE: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
const ULTRA: PaceUltra = {
  goal: 'pace ships 1.0 with CI green.', check: 'claude plugin test .', phase: 'work',
  sinceReview: 0, quietReviews: 0, checkFails: 0, models: { floor: 'sonnet', ceiling: 'opus' },
  gear: CRUISE, headroomStreak: 0,
}

const run = (ultra: Partial<PaceUltra> = {}, auto: Partial<PaceAuto> = {}): PaceAuto => ({ plan: 'PLAN.md', turns: 3, max: 80, ultra: { ...ULTRA, ...ultra }, ...auto })

describe('/pace status', () => {
  const steps: Step[] = [
    { text: 'Read the feed', state: 'done', section: 'A' },
    { text: 'Draw the band. Then its sheen', state: 'next', section: 'A' },
    { text: 'Ship it', state: 'next', section: 'B' },
  ]
  const auto = (a: Partial<PaceAuto> = {}): PaceAuto => ({ plan: 'PLAN.md', turns: 3, max: 40, ...a })

  test('a step with sub-steps says how many are done and which it is on, before the count of steps done', () => {
    const withSubs: Step[] = [steps[0]!, { ...steps[1]!, text: 'Draw the band', substeps: [{ id: 'bars', title: 'Draw the bars', state: 'done' }, { id: 'sheen', title: 'Draw the sheen', state: 'next' }, { id: 'sparks', title: 'Draw the sparks', state: 'next' }] }, steps[2]!]
    expect(statusText(run(), { steps: withSubs, now: NOW })).toContain('step: Draw the band, 1 of 3 sub-steps done, now Draw the sheen (1 of 3 done)')
    expect(statusText(auto(), { steps: withSubs.map(s => ({ ...s, substeps: undefined })), now: NOW })).toContain('step: Draw the band (1 of 3 done)')
  })

  test('an ultra run under way: the mode, plan, step, turn, phase, gear and how to stop it', () => {
    expect(statusText(run(), { steps, now: NOW }))
      .toBe('ultra ▶ · work · PLAN.md · step: Draw the band (1 of 3 done) · turn 3/80 · cruise · opus high · 2 agents · /pace ultra off stops it')
  })

  test('an auto mode run says the same, less the gear, with burst and the weeks it ignores', () => {
    expect(statusText(auto(), { steps, now: NOW })).toBe('auto ▶ · turn 3/40 · PLAN.md · step: Draw the band (1 of 3 done) · /pace auto off stops it')
    expect(statusText(auto({ burst: true, ignore: ['fable', 'opus'] }), { steps, now: NOW }))
      .toBe('auto ▶ · turn 3/40 · PLAN.md · step: Draw the band (1 of 3 done) · burst · ignoring fable, opus wk · /pace auto off stops it')
  })

  test('a paused run says how to resume it or end it, by its own mode', () => {
    expect(statusText(auto({ paused: true, why: 'You interrupted' }), { steps, now: NOW }))
      .toBe('auto ⏸ · paused · PLAN.md · step: Draw the band (1 of 3 done) · turn 3/40 · /pace auto resume continues it, /pace auto off ends it')
    expect(statusText(run({}, { paused: true }), { now: NOW })).toContain('/pace ultra resume continues it, /pace ultra off ends it')
  })

  test('a hold or a wait says until when and why, and that resume goes on now', () => {
    const at = clockAt(NOW + 15 * 60_000, false)
    const held = statusText(auto({ heldUntil: NOW + 15 * 60_000, why: 'Pacing: at this rate 5-hour window gasses out in 1h' }), { steps, now: NOW })
    expect(held).toContain(`auto ⏸ · held until ${at} · PLAN.md · (Pacing: at this rate 5-hour window gasses out in 1h)`)
    expect(held).toContain('/pace auto resume goes on now, /pace auto off stops it')
    const waiting = statusText(auto({ waitingUntil: NOW + 15 * 60_000, why: 'Waiting on the test run' }), { steps, now: NOW })
    expect(waiting).toContain(`auto ⏳ · waiting · PLAN.md · until ${at} · (Waiting on the test run)`)
    expect(waiting).toContain('/pace auto resume goes on now')
  })

  test('the step is the first one not done; every step done, or no plan read, says so or leaves it out', () => {
    expect(statusText(auto(), { steps: steps.map(s => ({ ...s, state: 'done' as const })), now: NOW })).toContain('all 3 steps done')
    const bare = statusText(auto(), { now: NOW })
    expect(bare).toBe('auto ▶ · turn 3/40 · PLAN.md · /pace auto off stops it')
    expect(statusText(auto(), { steps: [], now: NOW })).toBe(bare)
  })

  test('a long step is cut to its first sentence, or to a short line with an ellipsis', () => {
    const long = (text: string): Step[] => [{ text, state: 'next', section: null }]
    expect(statusText(auto(), { steps: long('x'.repeat(200)), now: NOW })).toContain(`step: ${'x'.repeat(69)}… (0 of 1 done)`)
    expect(statusText(auto(), { steps: long('The band. ' + 'y'.repeat(200)), now: NOW })).toContain('step: The band (0 of 1 done)')
  })

  test('a run on a host with gears of its own (pi, ACP) is ultra pace, with the gear it holds', () => {
    const gears = { floor: 'mini', ceiling: 'sol', model: 'sol', effort: 'medium', streak: 0, gear: { model: 'gpt-5.6-sol', effort: 'medium', subagents: 0, subagentModel: '', fanout: false } }
    const t = statusText(auto({ gears }), { now: NOW })
    expect(t).toContain('ultra ▶ · turn 3/40 · PLAN.md')
    expect(t).toContain('gpt-5.6-sol medium')
    expect(t).toContain('/pace ultra off stops it')
  })

  test('with no run it says how to start one', () => {
    expect(statusText(null, { now: NOW }))
      .toBe('No run under way. /pace auto [plan file] [turns] starts auto mode; /pace ultra [plan file] [turns] [floor..ceiling] starts ultra pace')
  })
})

describe('/pace status on a host that reads no plan file: the run says where it is', () => {
  const run = (over: Record<string, unknown> = {}): PaceAuto => ({ plan: 'PLAN.md', turns: 3, max: 40, run: { v: 1, mode: 'auto', plan: 'PLAN.md', phase: 'running', turns: 3, max: 40, turn: null, sent: false, ticked: false, stalls: 0, wait: null, waitSeq: 0, wake: null, block: null, check: null, reviews: 0, done: 1, total: 3, step: 'Draw the band', ...over } })

  test('the step under way and how many are done come from the run', () => {
    expect(statusText(run(), { now: NOW })).toBe('auto ▶ 1/3 · turn 3/40 · PLAN.md · step: Draw the band (1 of 3 done) · /pace auto off stops it')
  })

  test('every step done says so, and a plan the run has not read says nothing of steps', () => {
    expect(statusText(run({ done: 3, step: undefined }), { now: NOW })).toContain('all 3 steps done')
    expect(statusText(run({ total: undefined }), { now: NOW })).toBe('auto ▶ · turn 3/40 · PLAN.md · /pace auto off stops it')
  })

  test('steps a host did read win over the run\'s', () => {
    expect(statusText(run(), { steps: [{ text: 'Own', state: 'now', section: null }], now: NOW })).toContain('step: Own (0 of 1 done)')
  })
})

describe('/pace status says the checks', () => {
  const steps: Step[] = [{ text: 'Read the feed', state: 'done', section: 'A' }, { text: 'Ship it', state: 'next', section: 'A' }]
  const last = (result: 'pass' | 'fail' | 'timeout' | 'unstarted') => ({ result, revision: 2, ticks: 0, attempt: 1, at: NOW - 60_000, output: 'x' })
  const withChecks = (checks: NonNullable<PaceAuto['run']>['checks']) => run({}, { run: { ...idle(), mode: 'ultra' as const, plan: 'PLAN.md', phase: 'running' as const, checks } })

  test('the last result of each check that ran, between the gear and how to stop it', () => {
    const t = statusText(withChecks({ goal: { last: last('fail'), running: null, runs: 2, streak: 2 } }), { steps, now: NOW })
    expect(t).toBe('ultra ▶ · work · PLAN.md · step: Ship it (1 of 2 done) · turn 3/80 · cruise · opus high · 2 agents · check goal failed 2× in a row · /pace ultra off stops it')
  })

  test('a check under way, with how long and what it last did', () => {
    const t = statusText(withChecks({ goal: { last: last('fail'), running: { startedAt: NOW - 3 * 60_000, revision: 2, ticks: 0 }, runs: 1, streak: 1 } }), { steps, now: NOW })
    expect(t).toContain('check goal running 3m (last: failed) · /pace ultra off stops it')
  })

  test('each check on its own, and none for a check that never ran, or a run with no checks', () => {
    const t = statusText(withChecks({ goal: { last: last('pass'), running: null, runs: 1, streak: 1 }, lint: { last: last('timeout'), running: null, runs: 1, streak: 1 }, idle: { last: null, running: null, runs: 0, streak: 0 } }), { steps, now: NOW })
    expect(t).toContain('check goal passed · check lint timed out · /pace ultra off')
    expect(t).not.toContain('check idle')
    expect(statusText(run(), { steps, now: NOW })).not.toContain('check ')
  })
})
