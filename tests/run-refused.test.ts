// A tool call on a plan that is refused (ADR 0030): the plan file is not valid, or its run file was edited by hand. A step cannot be ticked in it, and the answer says why, where it used to say that the plan had no steps.

import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { idle, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'

const T = Date.UTC(2026, 10, 24, 12)
const room = (): Room => ({ headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' })
type In = Record<string, unknown> & { kind: string }
function play(events: In[], from: Run = idle()) {
  let state = from
  let effects: Effect[] = []
  for (const e of events) {
    const out = step(state, { at: T, ...e } as RunEvent, room())
    state = out.state
    effects = out.effects
  }
  return { state, effects }
}
const answered = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'answer' }> => e.kind === 'answer').map(e => e.result)

const STEPS: Step[] = [{ text: 'One', state: 'next', section: 'A' }, { text: 'Two', state: 'next', section: 'A' }]
const AUTO = { kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }
const PACE_TURN = { kind: 'turn.start', owner: 'pace' }
const REFUSED = '.pace/plan.json is refused: $.v is not 1'
const DONE = (over: object = {}) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: 1, evidence: 'ran it' }, steps: STEPS, revision: 1, ticks: 0, ...over })

describe('a step done while the plan is refused', () => {
  test('is answered with why, ticks nothing and counts as nothing the plan did', () => {
    const out = play([AUTO, PACE_TURN, DONE({ steps: [], refused: REFUSED })])
    expect(answered(out.effects)).toEqual([{ ok: false, text: REFUSED + '. Nothing was changed.' }])
    expect(out.effects.some(e => e.kind === 'tick')).toBe(false)
    expect(out.state.done).toBe(0)
  })

  test('is answered with why even when the steps are there, as when only the run file is refused', () => {
    const out = play([AUTO, PACE_TURN, DONE({ refused: '.pace/run.json is refused: edited by hand' })])
    expect(answered(out.effects)[0]).toMatchObject({ ok: false })
    expect(out.effects.some(e => e.kind === 'tick')).toBe(false)
  })

  test('with nothing refused is ticked and answered as it was', () => {
    const out = play([AUTO, PACE_TURN, DONE()])
    expect(out.effects.some(e => e.kind === 'tick')).toBe(true)
    expect(answered(out.effects)[0]).toMatchObject({ ok: true })
  })

  test('is the only call a refusal stops: a replan, a room and a wait are answered as they are', () => {
    const replan = play([AUTO, PACE_TURN, { kind: 'tool', call: { tool: 'pace_replan', why: 'x' }, steps: [], refused: REFUSED }])
    expect(answered(replan.effects)[0]).toMatchObject({ ok: true })
    const roomCall = play([AUTO, PACE_TURN, { kind: 'tool', call: { tool: 'pace_room' }, steps: [], refused: REFUSED }])
    expect(answered(roomCall.effects)[0]).toMatchObject({ ok: true })
  })
})
