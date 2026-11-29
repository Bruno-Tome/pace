import { describe, expect, test } from 'claude-code/testing'

import { CLAUDE_LADDER, gearOf } from '../core/pacing/gears.ts'
import type { Plan } from '../core/plan/planfile.ts'
import { policyStart } from '../core/plan/policy.ts'
import type { Step } from '../core/plan.ts'
import { idle, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'

// A policy field is used or it is not there (the audit's refactor): the plan's subagents cap the fan-out, in how many go out and on which model

const T = Date.UTC(2026, 10, 23, 12)
const room = (r: Partial<Room> = {}): Room => ({ headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '', ...r })
type In = Record<string, unknown> & { kind: string }
function play(events: In[], r: Room, from: Run = idle()) {
  let state = from
  let effects: Effect[] = []
  for (const e of events) {
    const out = step(state, { at: T, ...e } as RunEvent, r)
    state = out.state
    effects = out.effects
  }
  return { state, effects }
}

const RUN: Plan['run'] = {
  mode: 'ultra', maxTurns: 300, finish: 'pace', subagents: { allowed: true, max: 2, model: 'haiku' }, models: { floor: 'sonnet', main: 'opus', ceiling: 'opus' },
  effort: { floor: 'medium', ceiling: 'high' }, reviewEvery: 5, checkFailLimit: 3, burst: false, ignoreWeeks: [], git: { commit: 'per-step', push: 'never' }, hosts: ['claude'],
}
const STEPS: Step[] = [
  { text: 'Read', state: 'done', section: 'A' }, { text: 'Left', state: 'now', section: 'A' },
  { text: 'Right', state: 'next', section: 'A', parallel: true }, { text: 'Middle', state: 'next', section: 'A', parallel: true }, { text: 'Third', state: 'next', section: 'A', parallel: true },
]
const AFTER = STEPS.map(x => (x.text === 'Left' ? { ...x, state: 'done' as const } : x))
const fan = gearOf('push', CLAUDE_LADDER, { floor: 'sonnet', ceiling: 'opus', model: 'opus', effort: 'high' })
const ULTRA = { goal: 'ships.', check: null, models: { floor: 'sonnet', ceiling: 'opus' }, gear: fan, phase: 'work' as const }
const START = { kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }
const TICK = { kind: 'tool', call: { tool: 'pace_step_done', step: 2, evidence: 'x' }, steps: STEPS }
const fanout = (run: Plan['run']) => {
  const policy = policyStart(run, {}).policy
  const s = play([{ ...START, policy, ultra: ULTRA }], room()).state
  const out = play([{ kind: 'turn.start', owner: 'pace' }, TICK, { kind: 'turn.end', why: 'answer', running: false, progressed: true, steps: AFTER }], room({ headroom: 'push', gear: fan, subagents: 4 }), s)
  return { fx: out.effects.find(e => e.kind === 'fanout'), model: out.state.ultra?.gear.subagentModel, max: fan.subagents }
}

describe('the plan\'s subagents cap the fan-out', () => {
  test('the gear itself would send three: the room is not what holds it', () => {
    expect(fan.subagents).toBeGreaterThanOrEqual(3)
  })

  test('three parallel steps under max 2 send two subagents out, on the plan\'s model', () => {
    const out = fanout(RUN)
    expect(out.fx).toEqual({ kind: 'fanout', steps: ['Right', 'Middle'] })
    expect(out.model).toBe('haiku')
  })

  test('a plan that allows none sends none, and a larger max sends more', () => {
    expect(fanout({ ...RUN, subagents: { allowed: false, max: 2, model: 'haiku' } }).fx).toBeUndefined()
    expect(fanout({ ...RUN, subagents: { allowed: true, max: 3, model: 'haiku' } }).fx).toEqual({ kind: 'fanout', steps: ['Right', 'Middle', 'Third'] })
  })
})
