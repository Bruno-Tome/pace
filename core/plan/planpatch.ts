// An edit of the plan file as the model proposes it (pace_replan's patch): ops over the steps that are not done, by their ids, applied to a copy and checked as a whole. A patch
// is taken or refused entire, and a step that is done is never touched. Pure; times in ms.

import { idFor } from './planconvert.ts'
import { readPlan, type Plan, type PlanContext, type PlanStep } from './planfile.ts'
import { sortProblems, type Problem } from '../schema.ts'
import type { RunFile } from './runfile.ts'
import type { PlanPatch } from '../run/tools.ts'

/** What a patch came to: the next plan, with the revision it appended and what it did in a line, or every problem it has by its path in the patch */
export type Patched = { ok: true; plan: Plan; summary: string } | { ok: false; problems: Problem[] }

type Op = PlanPatch[number]
type Where = { after?: string | undefined; first?: boolean | undefined }

/** A day, as the plan's revisions say it */
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** The agent a patch names, with each field it leaves out as null, as the plan file has it */
const agentOf = (a: NonNullable<Extract<Op, { kind: 'add' }>['agent']>): PlanStep['agent'] =>
  ({ where: a.where, use: a.use ?? null, type: a.type ?? null, model: a.model ?? null, effort: a.effort ?? null, host: a.host ?? null })

/**
 * The plan after the patch, or why not: the steps the run has done are \`run\`'s (none are when there is no run file yet), a step it skipped is as done. The ops are applied in order to a copy of
 * the steps, each problem is said by the op that has it, and the plan that results is read as a plan file is, so it is valid or there is no plan after the patch. The revision says why and what.
 */
export function applyPatch(plan: Plan, patch: PlanPatch, run: Pick<RunFile, 'steps'> | null, o: { why: string; at: number; ctx?: PlanContext }): Patched {
  const problems: Problem[] = []
  const said: string[] = []
  let steps: PlanStep[] = plan.steps.map(s => ({ ...s }))
  const bad = (i: number, field: string, message: string): void => { problems.push({ path: '$[' + i + '].' + field, message }) }
  const finished = (id: string): boolean => { const state = run && Object.hasOwn(run.steps, id) ? run.steps[id]!.state : 'todo'; return state === 'done' || state === 'skipped' }

  /** The step an op names, that is a step of the plan and not one that is done */
  const target = (i: number, id: string): PlanStep | null => {
    const s = steps.find(x => x.id === id)
    if (!s) { bad(i, 'id', 'is no step of the plan'); return null }
    if (finished(id)) { bad(i, 'id', 'is a step that is done, which a patch never changes'); return null }
    return s
  }

  /** The steps with \`step\` put where the op says: first, after a step, or at the end; null (and a problem) when the place is wrong */
  const placed = (i: number, list: PlanStep[], step: PlanStep, where: Where): PlanStep[] | null => {
    if (where.first && where.after !== undefined) { bad(i, 'first', 'and after are both said: say one place'); return null }
    if (where.first) return [step, ...list]
    if (where.after === undefined) return [...list, step]
    if (where.after === step.id) { bad(i, 'after', 'is the step being moved'); return null }
    const at = list.findIndex(x => x.id === where.after)
    if (at < 0) { bad(i, 'after', 'is no step of the plan'); return null }
    return [...list.slice(0, at + 1), step, ...list.slice(at + 1)]
  }

  patch.forEach((op, i) => {
    switch (op.kind) {
      case 'add': {
        const id = idFor(op.title, new Set(steps.map(s => s.id)))
        const step: PlanStep = {
          id, title: op.title, detail: op.detail ?? '', owner: 'model', kind: 'work', needs: [...(op.needs ?? [])], parallel: null, substeps: [],
          agent: op.agent ? agentOf(op.agent) : null, verify: null, tags: [],
        }
        const next = placed(i, steps, step, op)
        if (next) { steps = next; said.push('added ' + id) }
        return
      }
      case 'remove': {
        if (!target(i, op.id)) return
        steps = steps.filter(s => s.id !== op.id)
        said.push('dropped ' + op.id)
        return
      }
      case 'move': {
        const s = target(i, op.id)
        if (!s) return
        const next = placed(i, steps.filter(x => x.id !== op.id), s, op)
        if (next) { steps = next; said.push('moved ' + op.id) }
        return
      }
      case 'edit': {
        const s = target(i, op.id)
        if (!s) return
        if (op.title === undefined && op.detail === undefined && op.needs === undefined && op.agent === undefined) { bad(i, 'id', 'is edited with nothing to change: say a title, detail, needs or agent'); return }
        const edited: PlanStep = { ...s, ...(op.title !== undefined ? { title: op.title } : {}), ...(op.detail !== undefined ? { detail: op.detail } : {}), ...(op.needs !== undefined ? { needs: [...op.needs] } : {}), ...(op.agent !== undefined ? { agent: agentOf(op.agent) } : {}) }
        steps = steps.map(x => (x.id === op.id ? edited : x))
        said.push('edited ' + op.id)
      }
    }
  })
  if (problems.length) return { ok: false, problems: sortProblems(problems) }

  const summary = said.join(', ')
  const next: Plan = { ...plan, steps, revisions: [...plan.revisions, { at: dayOf(o.at), by: 'model', text: o.why + ' (' + summary + ')' }] }
  const read = readPlan(JSON.stringify(next), o.ctx)
  return read.ok ? { ok: true, plan: read.value, summary } : { ok: false, problems: read.problems }
}
