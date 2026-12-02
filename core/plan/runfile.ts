// The run's file (.pace/run.json): where the run stands, as data, written by pace alone (ADR 0030). The durable part of a run (`PaceRun`, core/run.ts) maps onto it and
// back; what is volatile, a turn under way, a prompt sent and the last one, stays in memory and is rebuilt as `rearm` does. Which steps are done is the file's, by the plan's
// ids: the count the views read is worked out from them. A schema says its shape; `runProblems` says what the plan contradicts. Pure; times in ms.

import type { PaceRun } from '../../types'
import { CheckFile, Id, type Plan } from './planfile.ts'
import { Type, childPath, readStrict, sortProblems, strict, type Checked, type Problem, type Schema, type Static } from '../schema.ts'
import { sealProblem, sealed } from './seal.ts'

const nullable = <T extends Schema>(schema: T) => Type.Union([schema, Type.Null()])
const oneOf = <T extends string[]>(...words: [...T]): Type.TUnion<{ [K in keyof T]: Type.TLiteral<T[K]> }> => Type.Union(words.map(w => Type.Literal(w))) as never
const Count = Type.Integer({ minimum: 0 })
const Text = Type.String()
const Name = Type.String({ minLength: 1 })

const Actor = Type.Object({ session: Name, host: Name, model: nullable(Name), agent: nullable(Name) })

/** One step of the plan, as the run has it: where it stands, its sub-steps, the tries, who finished it and how, and who holds it now */
const StepRun = Type.Object({
  state: oneOf('todo', 'now', 'done', 'blocked', 'skipped'),
  substeps: Type.Record(Id, oneOf('todo', 'done')),
  attempts: Count,
  done: nullable(Type.Object({ at: Type.Number(), evidence: Text, commit: nullable(Name), by: Actor })),
  assignee: nullable(Actor),
})

const Max = Type.Integer({ minimum: 1 })
/** What a run can wait on (core/run/waits.ts), each kind with its typed fields and a maximum in seconds */
const WaitItem = Type.Union([
  Type.Object({ kind: Type.Literal('process'), pid: Type.Integer({ minimum: 1 }), max: Max }),
  Type.Object({ kind: Type.Literal('pr'), pr: Type.Integer({ minimum: 1 }), repo: Type.Optional(Name), max: Max }),
  Type.Object({ kind: Type.Literal('file'), path: Name, max: Max }),
  Type.Object({ kind: Type.Literal('time'), max: Max }),
  Type.Object({ kind: Type.Literal('task'), task: Name, max: Max }),
  Type.Object({ kind: Type.Literal('subagent'), agent: Name, max: Max }),
  Type.Object({ kind: Type.Literal('shell'), shell: Name, max: Max }),
  Type.Object({ kind: Type.Literal('check'), check: Type.Optional(Name), max: Max }),
  Type.Object({ kind: Type.Literal('message'), from: Type.Optional(Name), max: Max }),
  Type.Object({ kind: Type.Literal('delegated'), task: Name, max: Max }),
  Type.Object({ kind: Type.Literal('agent'), agent: Name, max: Max }),
  Type.Object({ kind: Type.Literal('spawn'), spawn: Name, max: Max }),
])

const CheckRun = Type.Object({ result: oneOf('pass', 'fail', 'timeout', 'unstarted'), revision: Count, ticks: Count, attempt: Count, at: Type.Number(), output: Text })
const CheckState = Type.Object({
  last: nullable(CheckRun),
  running: nullable(Type.Object({ startedAt: Type.Number(), revision: Count, ticks: Count, probe: Type.Optional(Type.Literal(true)) })),
  runs: Count,
  streak: Count,
})

/** Ultra pace's part of the run: the goal as it was captured, its phase, the gear and the fan-out */
const Ultra = Type.Object({
  goal: Text,
  check: nullable(Text),
  reviewers: Type.Optional(Type.Array(Name)),
  finish: Type.Optional(oneOf('pace', 'model')),
  checkTimeout: Type.Optional(Type.Number({ minimum: 0 })),
  phase: oneOf('plan', 'work', 'fanout', 'integrate', 'review', 'verify'),
  sinceReview: Count,
  quietReviews: Count,
  checkFails: Count,
  models: Type.Object({ floor: Name, ceiling: Name }),
  gear: Type.Object({ model: Name, effort: Name, subagents: Count, subagentModel: Text, fanout: Type.Boolean() }),
  headroomStreak: Count,
  fanout: Type.Optional(Type.Object({ agentIds: Type.Array(Name), steps: Type.Array(Text), reported: Type.Optional(Type.Array(Name)) })),
  due: Type.Optional(Type.Object({ reason: Text, tail: Type.Optional(Text) })),
})

/** The run: the plan it follows, who holds it, where it stands, what it waits on, each step and each check, and a bounded log */
export const RunFile = strict(Type.Object({
  v: Type.Literal(1),
  /** the write it is: 1 at the first, one more at each after it, so it only grows */
  rev: Type.Integer({ minimum: 1 }),
  plan: Type.Object({ path: Name, sha256: Type.String({ pattern: '^[0-9a-f]{64}$' }), revision: Count }),
  /** retired, never set by anyone (ADR 0030): a file from before still carries it and is read, ignored; a write leaves it out */
  lease: Type.Optional(nullable(Type.Object({ session: Name, host: Name, pid: Type.Integer(), at: Type.Number() }))),
  mode: oneOf('auto', 'ultra'),
  phase: oneOf('idle', 'running', 'waiting', 'held', 'parked', 'paused', 'done'),
  /** how many times a step of the plan was ticked, reopened or dropped: a pass of a check is stale once it moves (none: the steps done stand in) */
  ticks: Type.Optional(Count),
  turns: Count,
  max: Count,
  /** one entry for each step of the plan, by its id */
  steps: Type.Record(Id, StepRun),
  ultra: Type.Optional(Ultra),
  ticked: Type.Boolean(),
  stalls: Count,
  waitSeq: Count,
  waits: Type.Array(Type.Object({ id: Name, items: Type.Array(WaitItem, { minItems: 1 }), any: Type.Boolean(), cleared: Type.Record(Type.String({ pattern: '^\\d+$' }), Text), at: Type.Number() }), { maxItems: 1 }),
  /** what cleared a wait, to say in the next prompt */
  wake: nullable(Type.Array(Text)),
  block: nullable(Type.Object({ task: Name, why: Text })),
  hold: nullable(Type.Object({ until: Type.Number(), why: Text })),
  until: Type.Optional(Type.Number()),
  why: Type.Optional(Text),
  /** the Check under way, on the plan's revision it started on; `probe`: the model asked for it */
  check: nullable(Type.Object({ revision: Count, probe: Type.Optional(Type.Literal(true)) })),
  checks: Type.Optional(Type.Record(Id, CheckState)),
  /** the plan's checks as data, captured at the start: an edit of the plan changes nothing of what this run runs */
  planChecks: Type.Optional(Type.Array(CheckFile)),
  /** the plan's revision and ticks as the run last saw them */
  seen: Type.Optional(Type.Object({ revision: Count, ticks: Count })),
  /** the plan's policy as captured at the start */
  policy: Type.Optional(Type.Object({
    reviewEvery: Type.Integer({ minimum: 1 }),
    checkFailLimit: Type.Integer({ minimum: 1 }),
    subagents: Type.Object({ allowed: Type.Boolean(), max: Type.Integer({ minimum: 0, maximum: 8 }), model: nullable(Type.String()) }),
    effort: Type.Object({ floor: Type.String({ minLength: 1 }), ceiling: Type.String({ minLength: 1 }) }),
    git: Type.Object({ commit: oneOf('none', 'per-step', 'per-group'), push: oneOf('never', 'branch'), merge: Type.Optional(Type.Object({ into: Type.String({ minLength: 1 }) })) }),
    overrides: Type.Optional(Type.Array(Type.String())),
  })),
  reviews: Type.Object({ count: Count, due: nullable(Type.Object({ reason: Text, tail: Type.Optional(Text) })) }),
  parallel: Type.Optional(Type.Array(Text)),
  fleet: Type.Optional(Type.Object({ step: Text, id: Name, use: Name, verify: Type.Optional(Name), asked: Type.Optional(Type.Literal(true)), answered: Type.Optional(Type.Literal(true)), task: Type.Optional(Name), verifying: Type.Optional(Type.Literal(true)), verified: Type.Optional(oneOf('fail', 'timeout', 'unstarted')) })),
  model: Type.Optional(Name),
  effort: Type.Optional(Name),
  closing: Type.Optional(Type.Literal(true)),
  verify: Type.Optional(Type.Literal(true)),
  burst: Type.Optional(Type.Literal(true)),
  ignore: Type.Optional(Type.Array(Name)),
  neverAnswer: Type.Optional(Type.Array(Name)),
  /** retired as `lease` is */
  sessions: Type.Optional(Type.Array(Type.Object({ id: Name, host: Name, worktree: Name, branch: nullable(Name), startedAt: Type.Number() }))),
  /** bounded: the newest last */
  log: Type.Array(Type.Object({ at: Type.Number(), event: Name, step: nullable(Id), detail: Text }), { maxItems: 500 }),
  /** the sha256 of the rest of the file, as canonical JSON: pace writes it, so a file edited by hand, even into a valid one, does not match (core/plan/seal.ts, ADR 0030) */
  sum: Type.String({ pattern: '^[0-9a-f]{64}$' }),
}))
/** The records of a file are keyed by ids: TypeBox types a record with a pattern for its keys as unknown, so they are said here */
export type RunFile = Omit<Static<typeof RunFile>, 'steps' | 'checks'> & { steps: Record<string, Static<typeof StepRun>>; checks?: Record<string, Static<typeof CheckState>> }

/** What a file has that a run does not: the plan as it is (its hash and revision), each step as it stands, and the log */
export type RunContext = {
  /** the write this file is: 1, the first, when none is given */
  rev?: number
  plan: { sha256: string; revision: number }
  steps: readonly ({ id: string } & RunFile['steps'][string])[]
  /** the plan's ticks, when the file counts them */
  ticks?: number
  log?: RunFile['log']
}

/** The file for a run: its durable part, with the steps as they stand. A turn under way, a prompt sent and the last one are not in it */
export function toRunFile(run: PaceRun, ctx: RunContext): RunFile {
  return sealed<Omit<RunFile, 'sum'>>({
    v: 1,
    rev: ctx.rev ?? 1,
    plan: { path: run.plan, sha256: ctx.plan.sha256, revision: ctx.plan.revision },
    mode: run.mode,
    phase: run.phase,
    ...(ctx.ticks !== undefined ? { ticks: ctx.ticks } : {}),
    turns: run.turns,
    max: run.max,
    steps: Object.fromEntries(ctx.steps.map(({ id, ...step }) => [id, step])),
    ...(run.ultra ? { ultra: run.ultra } : {}),
    ticked: run.ticked,
    stalls: run.stalls,
    waitSeq: run.waitSeq,
    waits: run.wait ? [run.wait] : [],
    wake: run.wake,
    block: run.block,
    hold: run.hold ?? null,
    ...(run.until !== undefined ? { until: run.until } : {}),
    ...(run.why !== undefined ? { why: run.why } : {}),
    check: run.check,
    ...(run.checks ? { checks: run.checks } : {}),
    ...(run.planChecks ? { planChecks: run.planChecks } : {}),
    ...(run.seen ? { seen: run.seen } : {}),
    ...(run.policy ? { policy: run.policy } : {}),
    reviews: { count: run.reviews, due: run.due ?? null },
    ...(run.parallel ? { parallel: run.parallel } : {}),
    ...(run.fleet ? { fleet: run.fleet } : {}),
    ...(run.model !== undefined ? { model: run.model } : {}),
    ...(run.effort !== undefined ? { effort: run.effort } : {}),
    ...(run.closing ? { closing: true as const } : {}),
    ...(run.verify ? { verify: true as const } : {}),
    ...(run.burst ? { burst: true as const } : {}),
    ...(run.ignore ? { ignore: run.ignore } : {}),
    ...(run.neverAnswer ? { neverAnswer: run.neverAnswer } : {}),
    log: ctx.log ?? [],
  })
}

const finished = (state: string | undefined) => state === 'done' || state === 'skipped'

/** What a record holds under a key of its own: an id like `constructor` is not found on the record's prototype */
const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined => (record && Object.hasOwn(record, key) ? record[key] : undefined)

/**
 * The run a file holds: no turn under way and no prompt in flight, and the progress of the plan worked out from its steps in the plan's order: how many are done or
 * skipped, of how many (none for a plan with no steps), and the first that is not
 */
export function fromRunFile(file: RunFile, order: readonly { id: string; title: string }[]): PaceRun {
  const next = order.find(s => !finished(own(file.steps, s.id)?.state))
  return {
    v: 1,
    mode: file.mode,
    ...(file.ultra ? { ultra: file.ultra } : {}),
    plan: file.plan.path,
    phase: file.phase,
    turns: file.turns,
    max: file.max,
    turn: null,
    ticked: file.ticked,
    ...(file.parallel ? { parallel: file.parallel } : {}),
    ...(file.fleet ? { fleet: file.fleet } : {}),
    ...(file.model !== undefined ? { model: file.model } : {}),
    ...(file.effort !== undefined ? { effort: file.effort } : {}),
    ...(file.closing ? { closing: true as const } : {}),
    ...(file.verify ? { verify: true as const } : {}),
    sent: false,
    stalls: file.stalls,
    wait: file.waits[0] ?? null,
    waitSeq: file.waitSeq,
    wake: file.wake,
    block: file.block,
    check: file.check,
    ...(file.checks ? { checks: file.checks } : {}),
    ...(file.planChecks ? { planChecks: file.planChecks } : {}),
    ...(file.seen ? { seen: file.seen } : {}),
    ...(file.policy ? { policy: file.policy } : {}),
    reviews: file.reviews.count,
    ...(file.reviews.due ? { due: file.reviews.due } : {}),
    done: order.filter(s => finished(own(file.steps, s.id)?.state)).length,
    ...(order.length ? { total: order.length } : {}),
    ...(next ? { step: next.title } : {}),
    ...(file.hold ? { hold: file.hold } : {}),
    ...(file.until !== undefined ? { until: file.until } : {}),
    ...(file.why !== undefined ? { why: file.why } : {}),
    ...(file.burst ? { burst: true as const } : {}),
    ...(file.ignore ? { ignore: file.ignore } : {}),
    ...(file.neverAnswer ? { neverAnswer: file.neverAnswer } : {}),
  }
}

/** What the plan contradicts in a file, by path in order: its steps and sub-steps are the plan's, a step done says how, a run is done only when the plan's goal is */
export function runProblems(file: RunFile, plan: Plan): Problem[] {
  const out: Problem[] = []
  const add = (path: string, message: string) => out.push({ path, message })

  if (file.plan.revision !== plan.revisions.length) add('$.plan.revision', 'is not the plan\'s revision (' + plan.revisions.length + ')')

  // The keys are exactly the plan's step ids, and each step's sub-steps are the plan's
  const steps = new Map(plan.steps.map(s => [s.id, s]))
  for (const s of plan.steps) if (!own(file.steps, s.id)) add(childPath('$.steps', s.id), 'missing: the plan has this step')
  for (const [id, run] of Object.entries(file.steps)) {
    const path = childPath('$.steps', id)
    const planned = steps.get(id)
    if (!planned) { add(path, 'is no step of the plan'); continue }
    for (const sub of planned.substeps) if (own(run.substeps, sub.id) === undefined) add(childPath(path + '.substeps', sub.id), 'missing: the plan has this sub-step')
    for (const sub of Object.keys(run.substeps)) if (!planned.substeps.some(x => x.id === sub)) add(childPath(path + '.substeps', sub), 'is no sub-step of the plan')
    // A step is done when it says who finished it and how, and has every sub-step done
    if (run.state === 'done' && run.done === null) add(path + '.done', 'a step that is done says who finished it and how')
    if (run.state !== 'done' && run.done !== null) add(path + '.done', 'a step that is not done has no record of being finished')
    const open = Object.entries(run.substeps).filter(([, v]) => v !== 'done').map(([k]) => k)
    if (run.state === 'done' && open.length) add(path + '.state', 'is done with sub-steps that are not (' + open.join(', ') + ')')
  }

  // A check the file keeps is the plan's
  for (const id of Object.keys(file.checks ?? {})) if (!plan.checks.some(c => c.id === id)) add(childPath('$.checks', id), 'is no check of the plan')

  // A check the run carries is the plan's
  ;(file.planChecks ?? []).forEach((c, i) => { if (!plan.checks.some(p => p.id === c.id)) add(childPath('$.planChecks', String(i)), 'is no check of the plan') })

  // A run is done only when every step is done or skipped, and an ultra run too when each check that gates the goal passed on the plan's revision as it is now (auto mode runs no check)
  if (file.phase === 'done') {
    const open = plan.steps.filter(s => !finished(own(file.steps, s.id)?.state)).map(s => s.id)
    if (open.length) add('$.phase', 'is done while a step is not (' + open.join(', ') + ')')
    for (const c of plan.checks.filter(c => c.gate === 'goal' && file.mode === 'ultra')) {
      const last = own(file.checks, c.id)?.last
      if (!(last && last.result === 'pass' && last.revision === file.plan.revision)) add('$.phase', 'is done but the check ' + c.id + ' has no pass at the plan\'s revision (' + file.plan.revision + ')')
    }
  }
  return sortProblems(out)
}

/** The run file after the plan changed under it: the records follow the plan's steps by id (a step the plan still has keeps its record, a new one starts open, a dropped one's goes to the log), the plan's hash and revision are the new ones */
export function reseedRun(run: RunFile, plan: Plan, o: { at: number; sha256: string; rev: number }): RunFile {
  const { sum: _sum, ...body } = run
  const added: string[] = []
  const reopened: string[] = []
  const steps = Object.fromEntries(plan.steps.map(s => {
    const was = own(run.steps, s.id)
    if (!was) added.push(s.id)
    const substeps = Object.fromEntries(s.substeps.map(x => [x.id, was?.substeps[x.id] ?? ('todo' as const)]))
    if (!was) return [s.id, { state: 'todo' as const, substeps, attempts: 0, done: null, assignee: null }]
    // A step that is done with a sub-step it has not done is not done: the plan gave it more to do
    if (was.state === 'done' && Object.values(substeps).some(v => v !== 'done')) { reopened.push(s.id); return [s.id, { ...was, state: 'todo' as const, substeps, done: null }] }
    return [s.id, { ...was, substeps }]
  }))
  const revision = plan.revisions.length
  const dropped = Object.keys(run.steps).filter(id => !plan.steps.some(s => s.id === id))
  const said = [added.length ? 'added ' + added.join(', ') : '', dropped.length ? 'dropped ' + dropped.join(', ') : '', reopened.length ? 'reopened ' + reopened.join(', ') : ''].filter(Boolean).join('; ')
  const changed = said !== '' || revision !== run.plan.revision
  const log = [
    ...run.log,
    ...(changed ? [{ at: o.at, event: 'plan changed', step: null, detail: 'to revision ' + revision + (said ? ': ' + said : '') }] : []),
    ...dropped.map(id => ({ at: o.at, event: 'step dropped', step: id, detail: 'dropped from the plan at revision ' + revision })),
  ].slice(-500)
  const open = plan.steps.some(s => !finished(steps[s.id]!.state))
  return sealed<Omit<RunFile, 'sum'>>({
    ...body, rev: o.rev, plan: { ...run.plan, sha256: o.sha256, revision }, steps, log,
    ...(run.ticks !== undefined ? { ticks: run.ticks + dropped.length + reopened.length } : {}),
    ...(run.phase === 'done' && open ? { phase: 'idle' as const } : {}),
  })
}

/**
 * A run file read against the plan as it stands now: as `readRunFile`, except that a file that is pace's own (its shape and its seal hold) and that only the plan has moved from, by a person's edit (a step
 * added or dropped, a revision logged, a sub-step added), is followed to the plan with `reseedRun` and read as that. A file that fails its shape or its seal, or that the plan still contradicts once followed, is
 * refused as before; the plan's text gives the hash the followed file keeps, and `at` is for what it logs (a read that writes nothing gives none).
 */
export function readRunFileOn(text: string, plan: Plan, o: { sha256: string; at?: number }): Checked<RunFile> {
  const read = readRunFile(text, plan)
  if (read.ok) return read
  const theirs = readStrict(RunFile, text)
  if (!theirs.ok) return read
  const unsealed = sealProblem(theirs.value)
  if (unsealed) return { ok: false, problems: [unsealed] }
  const followed = reseedRun(theirs.value, plan, { at: o.at ?? 0, sha256: o.sha256, rev: theirs.value.rev })
  return runProblems(followed, plan).length ? read : { ok: true, value: followed }
}

/** A run file read from text: its shape first, then the plan, and only a file that holds both is held to its seal: one edited by hand, even into a valid one, is refused */
export function readRunFile(text: string, plan: Plan): Checked<RunFile> {
  const read = readStrict(RunFile, text)
  if (!read.ok) return read
  const problems = runProblems(read.value, plan)
  if (problems.length) return { ok: false, problems }
  const unsealed = sealProblem(read.value)
  return unsealed ? { ok: false, problems: [unsealed] } : read
}
