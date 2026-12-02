// The plan's policy drives the run (ADR 0030): the `run` block of a plan file is read where the flags and defaults are today, at the start. What the start itself needs (the turns, the models, who ends the
// run, burst, the weeks ignored) comes back for the host to start with; what the run reads as it goes (the review interval, the fail limit, the subagents, the effort bounds, the git policy) is
// kept in the run as `PacePolicy`, captured like the checks, so an edit of the plan changes nothing of a run that began. A flag of the command that started the run overrides the plan's value, and the
// override is said in words, for the answer and the log. Pure.

import type { PaceGear, PacePolicy } from '../../types'
import type { Plan } from './planfile.ts'

/** What the command that started the run gave: each present key overrides the plan's */
export type Flags = { max?: number; floor?: string; ceiling?: string }

/** What a start takes from the plan's policy, with the flags over it */
export type PolicyStart = {
  max: number
  models: { floor: string; ceiling: string }
  /** the model the run starts on */
  main: string
  finish: 'pace' | 'model'
  burst: boolean
  ignore: string[]
  policy: PacePolicy
}

export function policyStart(run: Plan['run'], flags: Flags): PolicyStart {
  const overrides: string[] = []
  const over = <T extends string | number>(name: string, plan: T, given: T | undefined): T => {
    if (given === undefined) return plan
    if (given !== plan) overrides.push(`${name}: the plan says ${plan}, the command ${given}`)
    return given
  }
  const max = over('max turns', run.maxTurns, flags.max)
  const floor = over('floor', run.models.floor, flags.floor)
  const ceiling = over('ceiling', run.models.ceiling, flags.ceiling)
  return {
    max, models: { floor, ceiling }, main: run.models.main, finish: run.finish, burst: run.burst, ignore: [...run.ignoreWeeks],
    policy: {
      reviewEvery: run.reviewEvery, checkFailLimit: run.checkFailLimit, subagents: { ...run.subagents }, effort: { ...run.effort }, git: { ...run.git, ...(run.git.merge ? { merge: { ...run.git.merge } } : {}) },
      ...(overrides.length ? { overrides } : {}),
    },
  }
}

/** Claude's effort levels, in order: a level that is not one of them (another host's) is not held to the plan's bounds */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** The gear held within the policy: no more subagents than the plan allows (none, and no fan-out, when it allows none) on its model, and the effort between its floor and ceiling */
export function clampGear(gear: PaceGear, policy: PacePolicy | undefined): PaceGear {
  if (!policy) return gear
  const { subagents: subs, effort } = policy
  const subagents = subs.allowed ? Math.min(gear.subagents, subs.max) : 0
  const at = EFFORTS.indexOf(gear.effort)
  const lo = EFFORTS.indexOf(effort.floor)
  const hi = EFFORTS.indexOf(effort.ceiling)
  const held = at < 0 || lo < 0 || hi < 0 ? gear.effort : EFFORTS[Math.min(Math.max(at, lo), hi)]!
  return { ...gear, effort: held, subagents, fanout: gear.fanout && subagents > 0, subagentModel: subs.model ?? gear.subagentModel }
}

/** What the plan's git policy adds to a prompt: when to commit, whether the run's branch is pushed, and the ref it may merge into, locally and (where it may push) by the pull request on the remote; none for a run with no policy */
export function gitNote(git: PacePolicy['git'] | undefined): string {
  if (!git) return ''
  const commit = git.commit === 'per-step' ? 'commit after each step' : git.commit === 'per-group' ? 'commit after each group of steps' : 'do not commit'
  const push = git.push === 'branch' ? "push the run's branch" : 'never push'
  const merge = git.merge ? `, merge into ${git.merge.into}${git.push === 'branch' ? " (locally, or merge the branch's pull request on the remote)" : ' (locally)'}` : ''
  return ` The plan's git policy: ${commit}, ${push}${merge}.`
}
