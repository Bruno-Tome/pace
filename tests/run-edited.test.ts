// A plan file the model edited by hand (ADR 0030): the host puts it back as the turn began and tells the run, which owes a review that says so and says to use pace_replan.

import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { planEditDenied, planPutBack } from '../core/plan/planread.ts'
import { idle, markerEvents, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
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
const sent = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send')

const STEPS: Step[] = [{ text: 'One', state: 'next', section: 'A' }, { text: 'Two', state: 'next', section: 'A' }]
const AUTO = { kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }
const PACE_TURN = { kind: 'turn.start', owner: 'pace' }
const EDITED = planPutBack('.pace/plan.json')
const END = (over: object = {}) => ({ kind: 'turn.end', why: 'answer', running: false, progressed: true, steps: STEPS, ...over })

describe('a turn that ends with the plan file edited by hand', () => {
  test('owes a review that says pace put it back and that the plan changes only through pace_replan, in the next prompt', () => {
    const out = play([AUTO, PACE_TURN, END({ edited: EDITED })])
    const prompt = sent(out.effects)[0]!.prompt
    expect(prompt).toContain('Review the plan')
    expect(prompt).toContain(EDITED)
    expect(prompt).toContain('pace_replan')
  })

  test('with no edit sends the next step as it did, and says nothing of a plan put back', () => {
    const out = play([AUTO, PACE_TURN, END()])
    expect(sent(out.effects)[0]!.prompt).not.toContain('put it back')
    expect(sent(out.effects)[0]!.prompt).not.toContain('Review the plan')
  })

  test('is carried by the turn.end that markerEvents builds for an answer, and by none for an interrupt: the run is paused then', () => {
    const o = { at: T, steps: STEPS, mode: 'auto' as const, edited: EDITED }
    expect(markerEvents('Done.', o)[0]).toMatchObject({ kind: 'turn.end', edited: EDITED })
    expect('edited' in markerEvents('Done.', { ...o, why: 'interrupt' })[0]!).toBe(false)
    expect('edited' in markerEvents('Done.', { ...o, edited: undefined })[0]!).toBe(false)
  })
})

describe('what is said of the plan file', () => {
  test('a refused edit names the file and the tool to use; a plan put back names the file, where the edit is kept, and the tool', () => {
    expect(planEditDenied('.pace/plan.json')).toContain('.pace/plan.json changes only through pace_replan')
    expect(EDITED).toContain('.pace/plan.json.rejected')
    expect(EDITED).toContain('pace_replan')
    expect(EDITED.endsWith('.')).toBe(false)
  })
})
