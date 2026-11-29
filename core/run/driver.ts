// A run's commands for a host that has none of its own (ACP, pi, Hermes, Codex): `/pace auto`, `ultra`, `resume`, `off`, `burst`, `ignore` and `status`
// read into what to say and which events to give the run (core/run.ts), the way Claude Code's commands do. A plan the user named goes through `resolvePlan`,
// so a missing one is refused and a name is kept as it is on disk; what the plan lacks is said before anything starts, and a plan is read by its kind (core/plan/planread.ts: Markdown, or a plan file
// with its run file). Pure over the ports it is given.

import type { PaceAuto, PaceUltra } from '../../types'
import type { PaceAction } from './route.ts'
import { ignoreText } from './auto.ts'
import { startingGear } from '../pacing/gearing.ts'
import type { Ladder } from '../pacing/gears.ts'
import { clampGear, policyStart, type PolicyStart } from '../plan/policy.ts'
import { namedChecks } from '../checks.ts'
import { resolvePlan } from '../plan.ts'
import { lacksOf, planFacts, planState, type PlanFacts } from '../plan/planread.ts'
import type { RunEvent } from '../run.ts'
import { statusText } from '../view/status.ts'

/** The lower bound of ultra pace's models when the command names none */
const FLOOR = 'sonnet'

export type DriverCtx = {
  cwd: string
  /** The names in a folder (empty for one that is not there) */
  list(dir: string): Promise<readonly string[]>
  /** A file's text, '' when it is not there */
  read(path: string): Promise<string>
  now: number
  /** The run as the host stored it, if one is */
  stored: PaceAuto | null
  /** The model the session is on, the default ceiling of an ultra run; and its effort */
  model?: string
  effort?: string
  /** A turn is under way as the run starts: the run sends nothing on top of it */
  turnUnderway?: boolean
  /** The ladder the plan file's models are ranked on at a start: Claude's when the host names none, its own, or `null` for a host that ranks no model (a plan's models are then its own ids, taken as given) */
  ladder?: Ladder | null
}

/** What a plan is read through: the folder's names, a file's text, and the ladder its models are ranked on */
type Reader = Pick<DriverCtx, 'cwd' | 'list' | 'read' | 'ladder'>
const readerOf = (q: Reader) => ({ read: (path: string) => q.read(absolute(q.cwd, path)) })

/** What a start comes to once its plan passes: the plan as it is on disk, its facts, the policy over the command's turns and models, the turns, and, for ultra pace, the run's goal, models and gear */
export type Started = { plan: string; facts: PlanFacts; policy: PolicyStart | null; max: number; ultra?: PaceUltra }

/**
 * `/pace auto` and `/pace ultra`: the plan the user named goes through `resolvePlan`, is read by its kind, and must have what the mode needs; or what to say (a missing plan, one that cannot
 * be read, one that lacks its goal). A plan file's policy drives the run, with what the command gave over it; a Markdown plan has none, and the command's turns and the session's model stand.
 */
export async function startOf(a: Extract<PaceAction, { kind: 'auto' | 'ultra' }>, q: Reader & Pick<DriverCtx, 'model' | 'effort'>): Promise<{ say: string } | Started> {
  const ultra = a.kind === 'ultra'
  const found = await resolvePlan(q.list, q.cwd, a.plan)
  if ('error' in found) return { say: found.error }
  const read = await planFacts(readerOf(q), found.plan, q.ladder === undefined ? undefined : { ladder: q.ladder })
  if (!read.ok) return { say: read.error }
  const facts = read.facts
  const lacks = lacksOf(ultra ? 'ultra' : 'auto', facts, found.plan)
  if (lacks) return { say: lacks }
  const policy = facts.policy ? policyStart(facts.policy, { ...(a.turnsGiven ? { max: a.max } : {}), ...(a.kind === 'ultra' && a.floor && a.ceiling ? { floor: a.floor, ceiling: a.ceiling } : {}) }) : null
  const max = policy ? policy.max : a.max
  if (a.kind !== 'ultra') return { plan: found.plan, facts, policy, max }
  const goal = facts.goal!
  const models = policy ? policy.models : { floor: a.floor ?? FLOOR, ceiling: a.ceiling ?? q.model ?? FLOOR }
  const ultraRun: PaceUltra = {
    goal: goal.text, check: goal.check, ...(goal.reviewers ? { reviewers: goal.reviewers } : {}), ...(goal.checkTimeout ? { checkTimeout: goal.checkTimeout } : {}),
    phase: 'plan', sinceReview: 0, quietReviews: 0, checkFails: 0, models, gear: clampGear(startingGear({ ...models, model: policy?.main ?? models.ceiling, effort: (q.effort ?? 'medium') as never }), policy?.policy), headroomStreak: 0,
    ...(policy ? { finish: policy.finish } : {}),
  }
  return { plan: found.plan, facts, policy, max, ultra: ultraRun }
}

/** `/pace auto resume` and `/pace ultra resume`: the run's plan, named as it is on disk, and still with what its mode needs; or what to say */
export async function resumeOf(stored: PaceAuto, q: Reader): Promise<{ say: string } | { plan: string }> {
  const mode = stored.ultra ? 'ultra' : 'auto'
  const found = await resolvePlan(q.list, q.cwd, stored.plan)
  if ('error' in found) return { say: `${found.error}. /pace ${mode} <plan file> starts a run on another file, /pace ${mode} off ends this one` }
  const read = await planFacts(readerOf(q), found.plan, q.ladder === undefined ? undefined : { ladder: q.ladder })
  const lacks = read.ok ? lacksOf(mode, read.facts, found.plan) : read.error
  if (lacks) return { say: `${lacks}. Fix the plan and /pace ${mode} resume, or /pace ${mode} off ends this run` }
  return { plan: found.plan }
}

/** What a command comes to: what to say to the user, the events for the run in order, and, for a resume, the plan's name on disk (the run keeps it from here) */
export type Driven = { say: string; events: RunEvent[]; plan?: string }

export const NOT_RUNNING = 'Auto mode is not running: /pace auto <plan file> starts it'

/** What /pace auto burst says when it is turned on or off */
export const burstText = (on: boolean): string => on
  ? 'Burst on: auto mode no longer holds for pacing, only for a quota gassed out. /pace auto burst off brings the holds back'
  : 'Burst off: auto mode holds again while the rate would gas a quota out'
const absolute = (cwd: string, p: string) => (p.startsWith('/') ? p : cwd + '/' + p)

export async function drive(a: PaceAction, c: DriverCtx): Promise<Driven | null> {
  const io = { read: (path: string) => c.read(absolute(c.cwd, path)) }
  switch (a.kind) {
    case 'stop': return { say: a.ultra ? 'Ultra pace off' : 'Auto mode off', events: [{ at: c.now, kind: 'stop' }] }
    case 'burst':
      if (!c.stored) return { say: NOT_RUNNING, events: [] }
      return { say: burstText(a.on), events: [{ at: c.now, kind: 'burst', on: a.on }] }
    case 'ignore':
      if (!c.stored) return { say: NOT_RUNNING, events: [] }
      return { say: ignoreText(a.model, a.on), events: [{ at: c.now, kind: 'ignore', model: a.model, on: a.on }] }
    case 'status': {
      const steps = c.stored ? (await planState(io, c.stored.plan)).steps : []
      return { say: statusText(c.stored, { steps, now: c.now }), events: [] }
    }
    case 'resume': {
      const stored = c.stored
      if (!stored) return { say: NOT_RUNNING, events: [] }
      const r = await resumeOf(stored, c)
      if ('say' in r) return { say: r.say, events: [] }
      return { say: `${stored.ultra ? 'Ultra pace' : 'Auto mode'} resumed: ${r.plan}`, events: [{ at: c.now, kind: 'resume', lacks: null }], plan: r.plan }
    }
    case 'auto': case 'ultra': {
      const ultra = a.kind === 'ultra'
      const s = await startOf(a, c)
      if ('say' in s) return { say: s.say, events: [] }
      const { facts, policy } = s
      const never = facts.neverAnswer
      const was = c.stored
      const stopped = was && !!was.ultra !== ultra ? (was.ultra ? 'Ultra pace stopped' : 'Auto mode stopped') : undefined
      let start: Extract<RunEvent, { kind: 'start' }> = { at: c.now, kind: 'start', plan: s.plan, max: s.max, lacks: null, steps: facts.steps, ...(c.turnUnderway ? { turnUnderway: true as const } : {}), ...(never.length ? { neverAnswer: never } : {}), ...(facts.kind === 'json' ? { checks: facts.checks } : {}), ...(policy ? { policy: policy.policy, ...(policy.burst ? { burst: true as const } : {}), ...(policy.ignore.length ? { ignore: policy.ignore } : {}) } : {}) }
      if (s.ultra) {
        const u = s.ultra
        start = { ...start, ultra: { goal: u.goal, check: u.check, models: u.models, gear: u.gear, phase: 'plan', ...(u.reviewers ? { reviewers: u.reviewers } : {}), ...(u.checkTimeout ? { checkTimeout: u.checkTimeout } : {}), ...(policy ? { finish: policy.finish } : {}) } }
      }
      // The Check runs on its own timer, so what starts the run names every check it will run and the command of each
      const named = ultra ? namedChecks(facts.checks) : ''
      const overrides = policy?.policy.overrides
      return { say: `${stopped ? `${stopped}. ` : ''}${ultra ? 'Ultra pace' : 'Auto mode'} on: ${s.plan}${named ? ` (${named})` : ''}${overrides ? ` · the command overrides the plan: ${overrides.join('; ')}` : ''}`, events: [start] }
    }
    default: return null
  }
}
