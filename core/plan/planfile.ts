// The plan file (.pace/plan.json): what to do and how the run may do it, as data, read strictly (ADR 0029, 0030). A schema says its shape; `planProblems` says what a
// schema cannot: ids that repeat, a step that needs one not before it, a parallel group that needs itself, a step for the user with an agent, and the rest. Pure.

import { MAX_RETRIES, MAX_TIMEOUT_MINUTES, type Check } from '../checks.ts'
import { CLAUDE_LADDER, rankIn, type Ladder } from '../pacing/gears.ts'
import { AGENT_HOSTS } from '../pacing/hosts.ts'
import { Type, oneOfList, readStrict, sortProblems, strict, type Checked, type Problem, type Schema, type Static } from '../schema.ts'

/** A step's, a sub-step's or a check's id: a short name, lower case, digits and dashes */
export const Id = Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,47}$' })
const nullable = <T extends Schema>(schema: T) => Type.Union([schema, Type.Null()])
/** One of these words: a union of constants, so a fault says which they are */
const oneOf = <T extends string[]>(...words: [...T]): Type.TUnion<{ [K in keyof T]: Type.TLiteral<T[K]> }> => Type.Union(words.map(w => Type.Literal(w))) as never
const Effort = oneOf('low', 'medium', 'high', 'xhigh', 'max')
const Host = oneOfList(AGENT_HOSTS)
const Day = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })

/** A check, as the plan states it: the shape of `Check` in core/checks.ts, which a test holds equal */
const CheckObject = Type.Object({
  id: Id,
  command: Type.Union([Type.Object({ argv: Type.Array(Type.String(), { minItems: 1 }) }), Type.Object({ shell: Type.String({ minLength: 1 }) })]),
  cwd: nullable(Type.String({ minLength: 1 })),
  timeoutMinutes: Type.Integer({ minimum: 1, maximum: MAX_TIMEOUT_MINUTES }),
  env: Type.Array(Type.String({ minLength: 1 })),
  pass: Type.Object({ exit: Type.Integer(), contains: nullable(Type.String({ minLength: 1 })) }),
  gate: oneOf('goal', 'step', 'none'),
  when: oneOf('last-step', 'each-step', 'review', 'manual'),
  retries: Type.Integer({ minimum: 0, maximum: MAX_RETRIES }),
})

/** A check of a plan as a run keeps its own copy of it (core/plan/runfile.ts): the same shape, every object closed */
export const CheckFile = strict(CheckObject)

const StepFile = Type.Object({
  id: Id,
  title: Type.String({ minLength: 1 }),
  /** the step's text under its first line */
  detail: Type.String(),
  /** `user`: handed over with pace_block, and the run goes on */
  owner: oneOf('model', 'user'),
  /** `review`: a quality gate; `observe`: writes a finding, not code */
  kind: oneOf('work', 'review', 'observe'),
  /** the steps it runs after: each before it in the plan */
  needs: Type.Array(Id),
  /** a group: members with no `needs` between them may run at once */
  parallel: nullable(Id),
  /** ticked inside the step, which is done when all are */
  substeps: Type.Array(Type.Object({ id: Id, title: Type.String({ minLength: 1 }) })),
  /** who does it, when not the main thread: a subagent of this session, or an agent from the fleet by template */
  agent: nullable(Type.Object({ where: oneOf('subagent', 'fleet'), use: nullable(Type.String({ minLength: 1 })), type: nullable(Type.String({ minLength: 1 })), model: nullable(Type.String({ minLength: 1 })), effort: nullable(Effort), host: nullable(Host) })),
  /** a check of the plan, by id, that must pass before the step may be ticked */
  verify: nullable(Id),
  tags: Type.Array(Type.String()),
})

/** The plan: its goal, its checks, how the run may go about it (its policy), its rules and its steps */
export const Plan = strict(Type.Object({
  v: Type.Literal(1),
  title: Type.String({ minLength: 1 }),
  goal: Type.Object({ text: Type.String({ minLength: 1 }), doneWhen: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }), reviewers: Type.Array(Type.String({ minLength: 1 })) }),
  checks: Type.Array(CheckObject),
  run: Type.Object({
    mode: oneOf('auto', 'ultra'),
    maxTurns: Type.Integer({ minimum: 1, maximum: 2000 }),
    /** who ends the run: pace, on a pass, or the model, by claiming the goal */
    finish: oneOf('pace', 'model'),
    subagents: Type.Object({ allowed: Type.Boolean(), max: Type.Integer({ minimum: 0, maximum: 8 }), model: nullable(Type.String({ minLength: 1 })) }),
    models: Type.Object({ floor: Type.String({ minLength: 1 }), main: Type.String({ minLength: 1 }), ceiling: Type.String({ minLength: 1 }) }),
    effort: Type.Object({ floor: Effort, ceiling: Effort }),
    reviewEvery: Type.Integer({ minimum: 1 }),
    checkFailLimit: Type.Integer({ minimum: 1 }),
    burst: Type.Boolean(),
    ignoreWeeks: Type.Array(Type.String({ minLength: 1 })),
    git: Type.Object({ commit: oneOf('none', 'per-step', 'per-group'), push: oneOf('never', 'branch'), merge: Type.Optional(Type.Object({ into: Type.String({ minLength: 1 }) })) }),
    hosts: Type.Array(Host, { minItems: 1 }),
  }),
  rules: Type.Array(Type.String()),
  /** questions pace must not answer for the model */
  neverAnswer: Type.Array(Type.String()),
  steps: Type.Array(StepFile, { minItems: 1 }),
  later: Type.Array(Type.String()),
  decisions: Type.Array(Type.Object({ at: Day, text: Type.String({ minLength: 1 }) })),
  revisions: Type.Array(Type.Object({ at: Day, by: oneOf('user', 'model'), text: Type.String({ minLength: 1 }) })),
}))
export type Plan = Static<typeof Plan>
export type PlanStep = Plan['steps'][number]
export type PlanCheck = Plan['checks'][number]

// What the plan says of a check is what the checks module runs: a type that is not the same one fails to compile here
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
export const CHECK_IS_THE_CHECKS_MODULES: Same<PlanCheck, Check> = true

/** What `planProblems` knows beyond the plan: the fleet's templates (when it is known) and the ladder the models are ranked on: Claude's by default, a host's own, or `null` where nothing is ranked (a reader of the plan, a host with no ladder) */
export type PlanContext = { templates?: readonly string[]; ladder?: Ladder | null }

/** The names an id could be that every object already has */
const RESERVED = new Set(['constructor'])

/** What a schema cannot say about a plan, by path in order: ids, order, groups, owners, the ladder, goal checks and what a verify or a use names */
export function planProblems(plan: Plan, o: PlanContext = {}): Problem[] {
  const out: Problem[] = []
  const add = (path: string, message: string) => out.push({ path, message })
  const ladder = o.ladder === undefined ? CLAUDE_LADDER : o.ladder

  // Ids are unique across steps and sub-steps (pace_step_done names either), and across checks
  const ids = new Map<string, string>()
  const claim = (seen: Map<string, string>, id: string, path: string) => (seen.has(id) ? add(path, 'repeats the id of ' + seen.get(id)) : seen.set(id, path))
  plan.steps.forEach((s, i) => {
    claim(ids, s.id, '$.steps[' + i + '].id')
    s.substeps.forEach((x, k) => claim(ids, x.id, '$.steps[' + i + '].substeps[' + k + '].id'))
  })
  const checkIds = new Map<string, string>()
  plan.checks.forEach((c, i) => claim(checkIds, c.id, '$.checks[' + i + '].id'))
  // A lookup by id finds this name on any object, so no id is it
  const reserved = (id: string, path: string) => { if (RESERVED.has(id)) add(path, 'is a name every object has') }
  plan.steps.forEach((s, i) => { reserved(s.id, '$.steps[' + i + '].id'); s.substeps.forEach((x, k) => reserved(x.id, '$.steps[' + i + '].substeps[' + k + '].id')) })
  plan.checks.forEach((c, i) => reserved(c.id, '$.checks[' + i + '].id'))

  // A needs names a step before this one, so no cycle can be written; a parallel group's members do not need one another
  const at = new Map<string, number>()
  plan.steps.forEach((s, i) => { if (!at.has(s.id)) at.set(s.id, i) })
  // Whether a step, or any step it needs, is of a group: what it needs through another step is as much a need as one it names
  const reaches = (from: number, group: string, self: number, seen = new Set<number>()): boolean => {
    if (seen.has(from)) return false
    seen.add(from)
    const here = plan.steps[from]!
    if (from !== self && here.parallel === group) return true
    return here.needs.some(id => { const k = at.get(id); return k !== undefined && k < from && reaches(k, group, self, seen) })
  }
  plan.steps.forEach((s, i) => {
    const named = new Map<string, number>()
    s.needs.forEach((id, j) => {
      const path = '$.steps[' + i + '].needs[' + j + ']'
      const before = at.get(id)
      if (before === undefined) add(path, 'names no step')
      else if (before >= i) add(path, 'names a step that does not come before this one')
      else if (named.has(id)) add(path, 'repeats the step $.steps[' + i + '].needs[' + named.get(id) + ']')
      else if (s.parallel !== null && plan.steps[before]!.parallel === s.parallel) add(path, 'needs a step of its own parallel group (' + s.parallel + ')')
      else if (s.parallel !== null && reaches(before, s.parallel, i)) add(path, 'needs, through ' + id + ', a step of its own parallel group (' + s.parallel + ')')
      named.set(id, named.get(id) ?? j)
    })
  })

  // Who does a step: the user, a subagent the plan allows, or an agent of the fleet by a template
  plan.steps.forEach((s, i) => {
    const agent = s.agent
    if (!agent) return
    const path = '$.steps[' + i + '].agent'
    if (s.owner === 'user') add(path, 'a step for the user has no agent')
    if (agent.where === 'subagent' && !plan.run.subagents.allowed) add(path + '.where', 'the plan allows no subagent (run.subagents.allowed)')
    if (agent.host && !plan.run.hosts.includes(agent.host)) add(path + '.host', 'names a host the plan does not list (run.hosts)')
    if (agent.where === 'fleet' && agent.use === null) add(path + '.use', 'a step for the fleet names the template it uses')
    else if (agent.where === 'fleet' && o.templates && !o.templates.includes(agent.use!)) add(path + '.use', 'names no template of the fleet')
  })

  // A verify names a check of the plan
  plan.steps.forEach((s, i) => { if (s.verify !== null && !checkIds.has(s.verify)) add('$.steps[' + i + '].verify', 'names no check') })

  // The run's models go up the ladder, and so do its efforts; a host that has no ladder asks for none (`ladder: null`) and its models are its own
  if (ladder) {
    const { floor, main, ceiling } = plan.run.models
    const ranks = { floor: rankIn(ladder.models, floor), main: rankIn(ladder.models, main), ceiling: rankIn(ladder.models, ceiling) }
    for (const key of ['floor', 'main', 'ceiling'] as const) if (ranks[key] < 0) add('$.run.models.' + key, 'is not on the ladder')
    if (ranks.floor >= 0 && ranks.main >= 0 && ranks.floor > ranks.main) add('$.run.models.floor', 'is above main (' + main + ') on the ladder')
    if (ranks.main >= 0 && ranks.ceiling >= 0 && ranks.main > ranks.ceiling) add('$.run.models.main', 'is above ceiling (' + ceiling + ') on the ladder')
    const efforts = plan.run.effort
    const [low, high] = [ladder.efforts.indexOf(efforts.floor), ladder.efforts.indexOf(efforts.ceiling)]
    if (low < 0) add('$.run.effort.floor', 'is not on the ladder')
    if (high < 0) add('$.run.effort.ceiling', 'is not on the ladder')
    if (low >= 0 && high >= 0 && low > high) add('$.run.effort.floor', 'is above ceiling (' + efforts.ceiling + ') on the ladder')
  }

  // An ultra plan has a goal to check
  if (plan.run.mode === 'ultra' && !plan.checks.some(c => c.gate === 'goal')) add('$.checks', 'an ultra plan needs a check that gates the goal')

  return sortProblems(out)
}

/** A plan read from text: its shape first, and only a plan of the right shape is asked for what a schema cannot say */
export function readPlan(text: string, o: PlanContext = {}): Checked<Plan> {
  const read = readStrict(Plan, text)
  if (!read.ok) return read
  const problems = planProblems(read.value, o)
  return problems.length ? { ok: false, problems } : read
}
