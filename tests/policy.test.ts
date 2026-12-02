// The plan's policy drives the run (ADR 0030): the `run` block of a plan file is read where the flags and defaults are today, captured at the start like the checks, and a flag of the command that
// started the run overrides it, said and logged. A Markdown plan has no policy and the defaults stand.

import { describe, expect, test } from 'claude-code/testing'

import { lineCheck } from '../core/checks.ts'
import { clampGear, gitNote, policyStart } from '../core/plan/policy.ts'
import type { Plan } from '../core/plan/planfile.ts'
import type { Step } from '../core/plan.ts'
import { idle, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'
import type { PaceGear, PacePolicy } from '../types'

const T = Date.UTC(2026, 10, 23, 12)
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

const PLAN_RUN: Plan['run'] = {
  mode: 'ultra', maxTurns: 300, finish: 'model', subagents: { allowed: false, max: 2, model: 'haiku' }, models: { floor: 'haiku', main: 'sonnet', ceiling: 'opus' },
  effort: { floor: 'low', ceiling: 'medium' }, reviewEvery: 2, checkFailLimit: 2, burst: true, ignoreWeeks: ['fable'], git: { commit: 'per-group', push: 'never' }, hosts: ['claude'],
}

describe('the policy at a start', () => {
  test('the turns are the plan\'s when the command gave none, the command\'s when it did, and the override is said', () => {
    expect(policyStart(PLAN_RUN, {}).max).toBe(300)
    const r = policyStart(PLAN_RUN, { max: 50 })
    expect(r.max).toBe(50)
    expect(r.policy.overrides).toEqual(['max turns: the plan says 300, the command 50'])
    // The same number is no override
    expect(policyStart(PLAN_RUN, { max: 300 }).policy.overrides).toBeUndefined()
  })

  test('the models are the plan\'s floor and ceiling and the one the run starts on, each overridden by the command\'s floor..ceiling, and said', () => {
    const plan = policyStart(PLAN_RUN, {})
    expect([plan.models, plan.main]).toEqual([{ floor: 'haiku', ceiling: 'opus' }, 'sonnet'])
    const flag = policyStart(PLAN_RUN, { floor: 'sonnet', ceiling: 'sonnet' })
    expect(flag.models).toEqual({ floor: 'sonnet', ceiling: 'sonnet' })
    expect(flag.policy.overrides).toEqual(['floor: the plan says haiku, the command sonnet', 'ceiling: the plan says opus, the command sonnet'])
  })

  test('who ends the run, whether it bursts and the weeks it ignores are the plan\'s', () => {
    const r = policyStart(PLAN_RUN, {})
    expect([r.finish, r.burst, r.ignore]).toEqual(['model', true, ['fable']])
    const plain = policyStart({ ...PLAN_RUN, finish: 'pace', burst: false, ignoreWeeks: [] }, {})
    expect([plain.finish, plain.burst, plain.ignore]).toEqual(['pace', false, []])
  })

  test('what the run reads as it goes is kept: the review interval, the fail limit, the subagents, the effort bounds and the git policy', () => {
    expect(policyStart(PLAN_RUN, {}).policy).toEqual({
      reviewEvery: 2, checkFailLimit: 2, subagents: { allowed: false, max: 2, model: 'haiku' }, effort: { floor: 'low', ceiling: 'medium' }, git: { commit: 'per-group', push: 'never' },
    })
  })
})

describe('the gear within the policy', () => {
  const GEAR: PaceGear = { model: 'opus', effort: 'xhigh', subagents: 4, subagentModel: 'sonnet', fanout: true }
  const policy = (over: Partial<PacePolicy> = {}): PacePolicy => ({ ...policyStart(PLAN_RUN, {}).policy, ...over })

  test('no subagents when the plan allows none, and no fan-out; with some, no more than the plan says, on the plan\'s model', () => {
    expect(clampGear(GEAR, policy())).toMatchObject({ subagents: 0, fanout: false })
    const some = policy({ subagents: { allowed: true, max: 2, model: 'haiku' } })
    expect(clampGear(GEAR, some)).toMatchObject({ subagents: 2, fanout: true, subagentModel: 'haiku' })
    expect(clampGear({ ...GEAR, subagents: 1 }, some).subagents).toBe(1)
    // With no model named the gear's own stands
    expect(clampGear(GEAR, policy({ subagents: { allowed: true, max: 8, model: null } })).subagentModel).toBe('sonnet')
  })

  test('the effort is held between the plan\'s floor and ceiling, and an effort that is not Claude\'s is left alone', () => {
    expect(clampGear(GEAR, policy()).effort).toBe('medium')
    expect(clampGear({ ...GEAR, effort: 'low' }, policy({ effort: { floor: 'medium', ceiling: 'high' } })).effort).toBe('medium')
    expect(clampGear({ ...GEAR, effort: 'high' }, policy({ effort: { floor: 'low', ceiling: 'max' } })).effort).toBe('high')
    expect(clampGear({ ...GEAR, effort: 'minimal' }, policy()).effort).toBe('minimal')
  })

  test('with no policy the gear is as it was', () => {
    expect(clampGear(GEAR, undefined)).toBe(GEAR)
  })
})

describe('the git policy in the prompts', () => {
  test('is said when the plan has one: commit after each step, after each group, or not at all, and never push', () => {
    expect(gitNote({ commit: 'per-step', push: 'never' })).toContain('commit after each step')
    expect(gitNote({ commit: 'per-group', push: 'never' })).toContain('commit after each group')
    expect(gitNote({ commit: 'none', push: 'never' })).toContain('do not commit')
    expect(gitNote({ commit: 'per-step', push: 'never' })).toContain('never push')
    expect(gitNote(undefined)).toBe('')
  })

  test('a plan that lets the run push its branch says so, and a plan that names a ref to merge into says that, locally and by the pull request on the remote', () => {
    const pushed = gitNote({ commit: 'per-step', push: 'branch' })
    expect(pushed).toContain("push the run's branch")
    expect(pushed).not.toContain('never push')
    expect(pushed).not.toContain('merge')
    const local = gitNote({ commit: 'per-step', push: 'never', merge: { into: 'release/2' } })
    expect(local).toContain('never push')
    expect(local).toContain('merge into release/2')
    expect(local).not.toContain('pull request')
    const both = gitNote({ commit: 'per-group', push: 'branch', merge: { into: 'main' } })
    expect(both).toContain("push the run's branch")
    expect(both).toContain('merge into main')
    expect(both).toContain("merge the branch's pull request on the remote")
  })

  test('a plan with no merge says nothing of merging, as before', () => {
    expect(gitNote({ commit: 'per-step', push: 'never' })).toBe(" The plan's git policy: commit after each step, never push.")
  })
})

describe('the run reads the policy as it goes', () => {
  const STEPS: Step[] = [{ text: 'One', state: 'done', section: 'A' }, { text: 'Two', state: 'next', section: 'A' }]
  const GEAR: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
  const ULTRA = { goal: 'ships.', check: null, models: { floor: 'sonnet', ceiling: 'opus' }, gear: GEAR, phase: 'work' as const }
  const START = { kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }
  const PACE_TURN = { kind: 'turn.start', owner: 'pace' }
  const END = { kind: 'turn.end', why: 'answer', running: false, progressed: true, steps: STEPS }

  test('a start keeps the policy it was given, and a Markdown plan\'s start has none', () => {
    const policy = policyStart(PLAN_RUN, {}).policy
    expect(play([{ ...START, policy }]).state.policy).toEqual(policy)
    expect(play([START]).state.policy).toBeUndefined()
  })

  test('a review is owed every reviewEvery steps of the plan, five when there is none', () => {
    const ready = (policy?: PacePolicy) => {
      const s = play([{ ...START, ultra: ULTRA, ...(policy ? { policy } : {}) }, PACE_TURN]).state
      return { ...s, ultra: { ...s.ultra!, sinceReview: 2 } }
    }
    const plan = play([END], ready(policyStart(PLAN_RUN, {}).policy))
    expect(sent(plan.effects)[0]!.prompt).toContain('steps since the last review')
    expect(sent(plan.effects)[0]!.prompt).toContain('2 steps since the last review')
    expect(sent(play([END], ready()).effects)[0]!.prompt).not.toContain('since the last review')
  })

  test('the gear of an ultra run is held within the policy, from the first prompt', () => {
    const s = play([{ ...START, ultra: ULTRA, policy: policyStart(PLAN_RUN, {}).policy }, PACE_TURN, END]).state
    expect(s.ultra!.gear).toMatchObject({ subagents: 0, fanout: false, effort: 'medium' })
  })

  test('the git policy is in the prompts of a run that has one, and in no other', () => {
    const policy = policyStart(PLAN_RUN, {}).policy
    expect(sent(play([{ ...START, policy }]).effects)[0]!.prompt).toContain('commit after each group')
    expect(sent(play([START]).effects)[0]!.prompt).not.toContain('commit')
  })

  test('the fail limit parks a run on its own check after as many fails in a row as the plan says, three when it says none', () => {
    const CHECKS = [{ ...lineCheck('true', 5), id: 'lint', gate: 'step' as const, when: 'each-step' as const }]
    const tick = (ticks: number) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: 1, evidence: 'x' }, steps: [{ text: 'One', state: 'next', section: 'A' }, STEPS[1]!], revision: 3, ticks })
    const fail = (ticks: number) => ({ kind: 'check.finished', check: 'lint', result: 'fail', revision: 3, current: 3, allTicked: false, exit: 1, output: 'FAIL', ticks })
    const run = (policy?: PacePolicy) => {
      let state = play([{ ...START, checks: CHECKS, ...(policy ? { policy } : {}) }, PACE_TURN]).state
      for (let i = 1; i <= 2; i++) {
        state = play([tick(i - 1), { kind: 'turn.end', why: 'answer', running: false, progressed: true }, fail(i)], state).state
        state = play([PACE_TURN], state).state
      }
      return state
    }
    expect(run(policyStart(PLAN_RUN, {}).policy).phase).toBe('paused')
    expect(run().phase).not.toBe('paused')
  })
})
