// How a run reads the plan it follows, whichever its kind (ADR 0030). A Markdown plan is read by its text, as it always was. A JSON plan is read by plan.json, which says what the steps are, and by the run
// file beside it, which says which are done: the steps a run is given have a title for their text and their state from the run. Everything a host asks of a plan goes through here: its steps and
// revision at each event, its facts at a start (goal, checks, what is never answered, what it lacks), whether a turn moved it, and the tick, which edits a Markdown plan and leaves a JSON plan as it is,
// saying in run.json that the step is done. Pure over the port it is given.

import { sha256Hex } from '../pacing/account.ts'
import type { Check } from '../checks.ts'
import { isJsonPlan, PREV_SUFFIX } from '../paths.ts'
import { checksOf, goalOf, lockBroken, neverAutoAnswerOf, planChanges, planLacks, revisionsOf, stepsOf, tickStep, type Goal, type Step } from '../plan.ts'
import { planText, seedRun } from './planconvert.ts'
import { applyPatch } from './planpatch.ts'
import { planProblems, readPlan, type Plan, type PlanContext } from './planfile.ts'

/** What reading a plan file asks of the models' ladder: nothing. A plan file whose models are another host's own ids is a valid plan; the start of a run asks the host's ladder (`planFacts`) */
const NO_LADDER: PlanContext = { ladder: null }
import { readRunFile, readRunFileOn, reseedRun, type RunFile } from './runfile.ts'
import { sealed } from './seal.ts'
import { loadSealedVia, saveSealedVia, sealedState, sealedText, type Loaded, type SealedIO } from './sealedfile.ts'
import type { Problem } from '../schema.ts'
import { shellWord } from '../fleet/tmux.ts'
import type { PlanPatch } from '../run/tools.ts'

/** What a run asks of files: a path's text ('' when it is not there), a whole-file write, and, when the host can, a removal and whether a path is there (see SealedIO) */
export type PlanIO = SealedIO

/** What reading a plan asks of files */
type PlanReader = Pick<PlanIO, 'read' | 'exists'>

export { isJsonPlan }

/** The run file of a JSON plan: run.json in the plan's own folder */
export const runFileOf = (plan: string): string => plan.replace(/[^/]*$/, 'run.json')

export const said = (problems: readonly Problem[]): string => problems.slice(0, 5).map(p => `${p.path} ${p.message}`).join('; ')
const finished = (run: RunFile | null, id: string): boolean => {
  const state = run && Object.hasOwn(run.steps, id) ? run.steps[id]!.state : undefined
  return state === 'done' || state === 'skipped'
}

/** The steps a run is given from a plan file and its run file (none yet: nothing done): a title for the text, done or skipped as done, the group a step is in, and whether it is parallel */
export function stepsOfPlan(plan: Plan, run: RunFile | null): Step[] {
  return plan.steps.map(s => ({
    text: s.title, state: finished(run, s.id) ? 'done' : 'next', section: s.tags[0] ?? null, ...(s.parallel ? { parallel: true as const } : {}),
    // A step for the fleet says which it is and the template it is started as; no other step has the keys, as a Markdown plan's never do
    // and the check of the plan that says it is done, when the plan names one
    ...(s.agent?.where === 'fleet' && s.agent.use !== null ? { id: s.id, agent: { where: 'fleet' as const, use: s.agent.use }, ...(s.verify ? { verify: s.verify } : {}) } : {}),
    // A step with sub-steps has them as the run file has them; one with none has no key, as a Markdown plan's steps never do
    ...(s.substeps.length ? { substeps: s.substeps.map(x => ({ id: x.id, title: x.title, state: finished(run, s.id) || run?.steps[s.id]?.substeps[x.id] === 'done' ? ('done' as const) : ('next' as const) })) } : {}),
  }))
}

const lineOf = (c: Check): string => ('shell' in c.command ? c.command.shell : c.command.argv.map(shellWord).join(' '))

/** The goal of a plan file as a run keeps it: its text and Done when lines, the goal check that runs on the last step as a shell line (an argv quoted word by word) with its limit, and its reviewers */
export function goalOfPlan(plan: Plan): Goal {
  const check = plan.checks.find(c => c.gate === 'goal' && c.when === 'last-step')
  return {
    text: plan.goal.text, criteria: [...plan.goal.doneWhen], check: check ? lineOf(check) : null,
    ...(check ? { checkTimeout: check.timeoutMinutes } : {}), ...(plan.goal.reviewers.length ? { reviewers: [...plan.goal.reviewers] } : {}),
  }
}

/**
 * The plan as a run sees it at a moment: its steps and revision; `mark`, the text of what it is made of, which a turn that changed none of it made no progress on; `text`, a Markdown plan's own text;
 * `ticks`, how many times a step was ticked, reopened or dropped, which makes a pass of a check stale (a Markdown plan has no count: the steps done stand in); `refused`, why the run file is refused
 * (edited by hand, or cut short) when it is: the steps are then the .prev's, or none, and no tick is read from them.
 */
export type PlanState = { kind: 'markdown' | 'json'; steps: Step[]; revision: number; ticks: number; mark: string; text: string; refused: string | null }

/** Why a run file is refused, with its path, or null when it holds (or is not there) */
export const refusal = (path: string, loaded: Loaded<RunFile>): string | null =>
  loaded.state === 'prev' ? `${path} is refused: ${said(loaded.refused)}` : loaded.state === 'refused' ? `${path} is refused: ${said(loaded.problems)}` : null

/** The run file for a plan, as read: its text, and the file it comes to (the `.prev` when that one stands in for a refused file, looked at only then) */
async function runOf(io: PlanReader, plan: string, valid: Plan, planText: string): Promise<{ text: string; loaded: Loaded<RunFile> }> {
  const path = runFileOf(plan)
  const text = await sealedText(io, path)
  // A run file the plan has moved from, by a person's edit, is read as followed to the plan (nothing is written by a read)
  const reader = (t: string) => readRunFileOn(t, valid, { sha256: sha256Hex(planText) })
  const first = sealedState(text, null, reader)
  return { text: text ?? '', loaded: first.state === 'refused' ? sealedState(text, await sealedText(io, path + PREV_SUFFIX), reader) : first }
}

/** The state of the plan at `plan`: tolerant, as a Markdown plan that is not there has no steps: a plan file that is not valid has none either */
export async function planState(io: PlanReader, plan: string): Promise<PlanState> {
  const text = await io.read(plan)
  if (!isJsonPlan(plan)) { const steps = stepsOf(text, false); return { kind: 'markdown', steps, revision: revisionsOf(text), ticks: doneCount(steps), mark: text, text, refused: null } }
  const read = readPlan(text, NO_LADDER)
  if (!read.ok) return { kind: 'json', steps: [], revision: 0, ticks: 0, mark: `${text}\0${await io.read(runFileOf(plan))}`, text: '', refused: `${plan} is refused: ${said(read.problems)}` }
  const { text: runText, loaded } = await runOf(io, plan, read.value, text)
  const run = loaded.state === 'ok' || loaded.state === 'prev' ? loaded.value : null
  const steps = stepsOfPlan(read.value, run)
  return { kind: 'json', steps, revision: read.value.revisions.length, ticks: run?.ticks ?? doneCount(steps), mark: `${text}\0${runText}`, text: '', refused: refusal(runFileOf(plan), loaded) }
}

/** The steps with the first one not done marked as the one under way, when the plan is being worked on, as `stepsOf` marks it; the steps given are not changed */
export function underway(steps: readonly Step[], active: boolean): Step[] {
  let first = active
  return steps.map(s => {
    if (!first || s.state === 'done') return { ...s }
    first = false
    return { ...s, state: 'now' as const }
  })
}

const doneCount = (steps: readonly Step[]): number => steps.filter(s => s.state === 'done').length

/**
 * What a turn did to the plan: whether it ticked a step, and the ticked steps it unlocked (changed with no revision logged). A JSON plan has no lock to break: it is changed only through a tool, and a
 * tick is in the run file, never in the plan.
 */
export function planMoved(before: PlanState | null, now: PlanState): { ticked: boolean; lock: string[] } {
  if (!before) return { ticked: false, lock: [] }
  // A run file refused at either end says nothing of what was ticked in between
  const ticked = !before.refused && !now.refused && doneCount(now.steps) > doneCount(before.steps)
  if (now.kind === 'json') return { ticked, lock: [] }
  return { ticked, lock: lockBroken(planChanges(before.text, now.text), now.revision > before.revision) }
}

/** What a start reads of a plan: its steps and revision, its goal, its checks, and the topics it says are never answered */
export type PlanFacts = { kind: 'markdown' | 'json'; steps: Step[]; revision: number; goal: Goal | null; checks: Check[]; neverAnswer: string[]; text: string; policy: Plan['run'] | null }

/** The facts of a plan, or why they cannot be had: a JSON plan that is not there, not valid, or whose run file is refused (edited by hand), with the paths */
export async function planFacts(io: PlanReader, plan: string, ctx?: PlanContext): Promise<{ ok: true; facts: PlanFacts } | { ok: false; error: string }> {
  const text = await io.read(plan)
  if (!isJsonPlan(plan)) {
    return { ok: true, facts: { kind: 'markdown', steps: stepsOf(text, false), revision: revisionsOf(text), goal: goalOf(text), checks: checksOf(text), neverAnswer: neverAutoAnswerOf(text), text, policy: null } }
  }
  if (!text) return { ok: false, error: `${plan} is not there` }
  const read = readPlan(text, NO_LADDER)
  if (!read.ok) return { ok: false, error: `${plan} is not a valid plan file: ${said(read.problems)}` }
  // A reader asks nothing of the ladder; the start asks the host's: Claude's when it names none, none when it says it ranks none
  const broken = planProblems(read.value, ctx)
  if (broken.length) return { ok: false, error: `${plan} is not a valid plan file: ${said(broken)}` }
  const { loaded } = await runOf(io, plan, read.value, text)
  const refused = refusal(runFileOf(plan), loaded)
  if (refused) return { ok: false, error: refused }
  const run = loaded.state === 'ok' ? loaded.value : null
  const valid = read.value
  return { ok: true, facts: { kind: 'json', steps: stepsOfPlan(valid, run), revision: valid.revisions.length, goal: goalOfPlan(valid), checks: [...valid.checks], neverAnswer: [...valid.neverAnswer], text: '', policy: valid.run } }
}

/** What a plan lacks for a run of this kind, as the refusal says it, or null: a Markdown plan as `planLacks` says; a JSON plan always has its goal, and an auto run needs a step not done */
export function lacksOf(kind: 'auto' | 'ultra', facts: PlanFacts, plan: string): string | null {
  if (facts.kind === 'markdown') return planLacks(kind, facts.text, plan)
  if (kind === 'ultra') return null
  return facts.steps.some(s => s.state !== 'done') ? null : `${plan} has no step left to do: auto mode works through a plan with steps not yet done`
}

/** What a model's Edit, Write or NotebookEdit of the plan file is answered with: the plan changes only through pace_replan */
export const planEditDenied = (plan: string): string =>
  `${plan} changes only through pace_replan: say what is missing, wrong or too big, with a patch of ops over the steps (add, remove, move, edit), and pace applies it and logs the revision. Nothing was changed.`

/** What pace says, and the review says, when a turn ends with the plan file changed by anything but pace_replan: it was put back as the turn began, and the edit is kept beside it */
export const planPutBack = (plan: string): string =>
  `${plan} was edited during the turn and pace put it back as the turn began, keeping the edit in ${plan}.rejected: the plan changes only through pace_replan, not by hand`

/**
 * A plan file as a turn ends, against its text as the turn began (the host keeps that text, and moves it when pace itself writes the plan): changed by anything but pace, it is put back and the edit kept in `<plan>.rejected`,
 * so that a person who edited while the turn ran loses nothing. What is said, for the host to say and the review to carry, or undefined when the file is as it was.
 */
export async function guardPlanText(io: Pick<PlanIO, 'read' | 'write'>, plan: string, base: string): Promise<string | undefined> {
  const now = await io.read(plan).catch(() => '')
  if (now === base) return undefined
  await io.write(plan + '.rejected', now)
  await io.write(plan, base)
  return planPutBack(plan)
}

/** What a patch to the plan file came to: the revision it made and what it did, or why nothing was changed */
export async function patchPlan(io: PlanIO, plan: string, patch: PlanPatch, o: { why: string; at: number; baseline?: string }): Promise<{ ok: true; revision: number; summary: string } | { ok: false; why: string }> {
  if (!isJsonPlan(plan)) return { ok: false, why: `${plan} is a Markdown plan: a patch applies to a plan file (.pace/plan.json), so change the steps in the review and log it under Revisions` }
  const text = await io.read(plan)
  // The turn's baseline (what a person left, or pace last wrote): a plan that is anything else was changed outside pace_replan, and a patch must not adopt it as its own start
  if (o.baseline !== undefined && text !== o.baseline) return { ok: false, why: `${plan} was changed outside pace_replan during this turn: it is put back as the turn began when the turn ends, so patch the plan as it was, or leave the change to a person` }
  const read = readPlan(text, NO_LADDER)
  if (!read.ok) return { ok: false, why: `${plan} is not a valid plan file: ${said(read.problems)}` }
  const path = runFileOf(plan)
  const loaded = await loadSealedVia(io, path, t => readRunFileOn(t, read.value, { sha256: sha256Hex(text), at: o.at }))
  const refused = refusal(path, loaded)
  if (refused) return { ok: false, why: refused }
  const was = loaded.state === 'ok' ? loaded.value : null
  const patched = applyPatch(read.value, patch, was, { ...o, ctx: NO_LADDER })
  if (!patched.ok) return { ok: false, why: said(patched.problems) }
  const next = planText(patched.plan)
  await io.write(plan, next)
  // With no run file there is nothing to keep in step: the first tick starts one from the plan as it is
  if (was) {
    // The file that is there is read on the old plan (followed to it when a person moved it) and the one that is written must be the new plan's, exactly
    const saved = await saveSealedVia(io, path, t => readRunFileOn(t, read.value, { sha256: sha256Hex(text), at: o.at }), rev => reseedRun(was, patched.plan, { at: o.at, sha256: sha256Hex(next), rev }), t => readRunFile(t, patched.plan)).catch(e => ({ ok: false as const, problems: [{ path, message: String(e) }] }))
    if (!saved.ok) {
      // Both files or neither: the plan goes back as it was
      const back = await io.write(plan, text).then(() => true, () => false)
      return { ok: false, why: back ? `${path} could not be written, so the plan was left as it was: ${said(saved.problems)}` : `${path} could not be written, and the plan could not be put back, so ${plan} is as patched: ${said(saved.problems)}` }
    }
  }
  return { ok: true, revision: patched.plan.revisions.length, summary: patched.summary }
}

/** Who ticked and how they know: when, the evidence, and the session, host and model */
export type Ticker = { at: number; evidence: string; by: { session: string; host: string; model: string | null; agent: string | null } }

/**
 * The run file with one step done, or, with `sub`, one sub-step of it: the step is done with its last sub-step (and with none named, with every sub-step done too), and the record says who finished it and how. The count of ticks
 * is a count of steps: a sub-step ticked with others left moves the revision and nothing else, so it makes no pass of a check stale. A run file not yet there starts from the plan as it is on disk.
 */
function ticked(plan: Plan, was: RunFile | null, id: string, o: Ticker, rev: number, sha: string, sub?: string): RunFile {
  const base = was ?? seedRun(plan, [], o.at, rev, sha)
  const { sum: _sum, ...body } = base
  const step = base.steps[id]!
  if (sub !== undefined) {
    const marked = { ...step.substeps, [sub]: 'done' as const }
    if (Object.values(marked).some(v => v !== 'done')) return sealed<Omit<RunFile, 'sum'>>({ ...body, rev, steps: { ...base.steps, [id]: { ...step, substeps: marked } } })
  }
  const ticks = (base.ticks ?? plan.steps.filter(s => finished(base, s.id)).length) + 1
  const substeps = Object.fromEntries(Object.keys(step.substeps).map(k => [k, 'done' as const]))
  return sealed<Omit<RunFile, 'sum'>>({ ...body, rev, ticks, steps: { ...base.steps, [id]: { ...step, state: 'done', substeps, done: { at: o.at, evidence: o.evidence, commit: null, by: o.by } } } })
}

/**
 * Ticks the plan's step at `index` (counting from 0, the done ones too): a Markdown plan has its line ticked, and a JSON plan is left as it is while run.json says the step is done. Why not, when it is not:
 * the step is already done or not there, the plan is not valid, or the run file is refused (a hand edit is not built on).
 */
export async function tickPlan(io: PlanIO, plan: string, index: number, o: Ticker, substep?: string): Promise<{ ok: true } | { ok: false; why: string }> {
  if (!isJsonPlan(plan)) {
    if (substep !== undefined) return { ok: false, why: 'a Markdown plan has no sub-steps' }
    const out = tickStep(await io.read(plan), index)
    if (out === null) return { ok: false, why: 'the step is already ticked, or the plan has no such step' }
    await io.write(plan, out)
    return { ok: true }
  }
  const text = await io.read(plan)
  const read = readPlan(text, NO_LADDER)
  if (!read.ok) return { ok: false, why: `${plan} is not a valid plan file: ${said(read.problems)}` }
  const step = read.value.steps[index]
  if (!step) return { ok: false, why: `${plan} has no step ${index + 1}` }
  const path = runFileOf(plan)
  const reader = (t: string) => readRunFileOn(t, read.value, { sha256: sha256Hex(text), at: o.at })
  const loaded = await loadSealedVia(io, path, reader)
  const refused = refusal(path, loaded)
  if (refused) return { ok: false, why: refused }
  if (loaded.state === 'ok' && finished(loaded.value, step.id)) return { ok: false, why: `${step.title} is already done` }
  // The sub-steps still open, as the run file has them: a step is ticked whole only with none left, and a sub-step only if the step has it and it is open
  const stateOf = (sub: string) => (loaded.state === 'ok' ? loaded.value.steps[step.id]?.substeps[sub] : undefined) ?? 'todo'
  const open = step.substeps.filter(x => stateOf(x.id) !== 'done')
  if (substep === undefined && open.length) return { ok: false, why: `${step.title} has ${open.length} sub-step${open.length === 1 ? '' : 's'} not yet done: it is done with its last, one pace_step_done each` }
  if (substep !== undefined) {
    if (!step.substeps.some(x => x.id === substep)) return { ok: false, why: `${step.title} has no sub-step ${substep}` }
    if (stateOf(substep) === 'done') return { ok: false, why: `sub-step ${substep} of ${step.title} is already done` }
  }
  const saved = await saveSealedVia(io, path, reader, (rev, was) => ticked(read.value, was, step.id, o, rev, sha256Hex(text), substep), t => readRunFile(t, read.value))
  return saved.ok ? { ok: true } : { ok: false, why: `${path} could not be written: ${said(saved.problems)}` }
}
