// pace_replan with a patch (ADR 0030): the run asks the host to apply it, answers that it is applied at once, and the review that is owed says what came of it. The host's end of it is
// tests/run-host.test.ts, the files' tests/patchfiles.test.ts.

import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { idle, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'
import { replanResult, type PlanPatch } from '../core/run/tools.ts'

const T = Date.UTC(2026, 10, 24, 12)
const room = (): Room => ({ headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' })
type In = Record<string, unknown> & { kind: string }
function play(events: In[], from: Run = idle()) {
  let state = from
  let effects: Effect[] = []
  const all: Effect[] = []
  for (const e of events) {
    const out = step(state, { at: T, ...e } as RunEvent, room())
    state = out.state
    effects = out.effects
    all.push(...effects)
  }
  return { state, effects, all }
}
const sent = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send')
const answered = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'answer' }> => e.kind === 'answer').map(e => e.result)

const STEPS: Step[] = [{ text: 'One', state: 'done', section: 'A' }, { text: 'Two', state: 'next', section: 'A' }]
const AUTO = { kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }
const PACE_TURN = { kind: 'turn.start', owner: 'pace' }
const END = { kind: 'turn.end', why: 'answer', running: false, progressed: true }
const WHY = 'a step is missing'
const PATCH: PlanPatch = [{ kind: 'add', title: 'Five' }]
const REPLAN = (patch?: PlanPatch) => ({ kind: 'tool', call: { tool: 'pace_replan', why: WHY, ...(patch ? { patch } : {}) }, steps: STEPS, revision: 3, ticks: 1 })
const owed = () => play([AUTO, PACE_TURN, REPLAN(PATCH)]).state

describe('pace_replan with a patch', () => {
  test('asks the host to apply it before it answers, and answers that it is applied at once and that the review says what came of it', () => {
    const out = play([AUTO, PACE_TURN, REPLAN(PATCH)])
    const kinds = out.effects.map(e => e.kind).filter(k => k === 'replan' || k === 'answer')
    expect(kinds).toEqual(['replan', 'answer'])
    expect(out.effects.find(e => e.kind === 'replan')).toEqual({ kind: 'replan', why: WHY, patch: PATCH })
    expect(answered(out.effects)[0]!.text).toBe(replanResult(true).text)
    expect(replanResult(true).text).toContain('applied at once if it is valid')
    expect(replanResult(true).text).not.toContain('not applied yet')
  })

  test('owes the review as without a patch, with the model\'s why alone: what came of the patch is added when the host says it', () => {
    const withPatch = owed()
    const without = play([AUTO, PACE_TURN, REPLAN()]).state
    expect(withPatch.reviews).toBe(1)
    expect(withPatch.due).toEqual({ reason: WHY })
    expect(without.due).toEqual({ reason: WHY })
    expect(play([AUTO, PACE_TURN, REPLAN()]).effects.some(e => e.kind === 'replan')).toBe(false)
    expect(answered(play([AUTO, PACE_TURN, REPLAN()]).effects)[0]!.text).toBe(replanResult().text)
  })
})

describe('what came of the patch', () => {
  test('applied: the review says what was done and the plan\'s revision, and nothing is sent or answered by it', () => {
    const out = play([{ kind: 'plan.patched', ok: true, revision: 4, summary: 'added five' }], owed())
    expect(out.state.due).toEqual({ reason: WHY + '. Your patch was applied: added five; the plan is at revision 4' })
    expect(out.state.reviews).toBe(1)
    expect(sent(out.effects)).toEqual([])
    expect(answered(out.effects)).toEqual([])
    const review = play([PACE_TURN, END], out.state)
    expect(sent(review.effects)[0]!.prompt).toContain('Your patch was applied: added five; the plan is at revision 4')
  })

  test('refused: the review says why nothing was changed and to send the patch again, corrected', () => {
    const out = play([{ kind: 'plan.patched', ok: false, why: '$[0].id is no step of the plan' }], owed())
    expect(out.state.due).toEqual({ reason: WHY + '. Your patch was refused and nothing was changed: $[0].id is no step of the plan. Send it again, corrected' })
    const review = play([PACE_TURN, END], out.state)
    expect(sent(review.effects)[0]!.prompt).toContain('Send it again, corrected')
  })

  test('says nothing to a run that is over or has no review owed: the state stays as it was', () => {
    const none = idle()
    expect(play([{ kind: 'plan.patched', ok: true, revision: 4, summary: 'x' }], none).state).toEqual(none)
    // The review went out before the host's word came back: there is nothing to add it to
    const gone = play([PACE_TURN, END], owed()).state
    expect(gone.due).toBeUndefined()
    expect(play([{ kind: 'plan.patched', ok: false, why: 'x' }], gone).state).toEqual(gone)
  })
})
