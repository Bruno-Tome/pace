// What a plan file needs to be made and to be sealed to a run: its text as pace writes it, an id from a title, and the run file seeded from a plan. Pure; times in ms.

import { sha256Hex } from '../pacing/account.ts'
import { idle } from '../run.ts'
import { PLAN_FILE } from '../paths.ts'
import type { Plan } from './planfile.ts'
import { toRunFile, type RunFile } from './runfile.ts'

/** An id from a title: lower case, runs of anything but letters and digits as one dash, at most 48 characters, never empty */
function slug(title: string): string {
  const s = title.replace(/(\*\*|__|~~|`)/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 48).replace(/-+$/, '')
  return s || 'step'
}

/** The id a title takes among the ids `taken`: its slug, or the slug with -2, -3, and so on once it is seen, kept inside 48 characters */
export function idFor(title: string, taken: ReadonlySet<string>): string {
  const base = slug(title)
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base.slice(0, 48 - String(n).length - 1).replace(/-+$/, '')}-${n}`
  return id
}

/** The plan file's text, as pace writes it */
export function planText(plan: Plan): string {
  return `${JSON.stringify(plan, null, 2)}\n`
}

/** A run file for a plan, the steps in `done` ticked: a test's, and a start's when the plan has none yet */
export function seedRun(plan: Plan, done: readonly string[], at: number, rev = 1, sha256 = sha256Hex(planText(plan))): RunFile {
  const finished = new Set(done)
  const by = { session: 'seed', host: 'pace', model: null, agent: null }
  const steps = plan.steps.map(s => ({
    id: s.id,
    state: finished.has(s.id) ? ('done' as const) : ('todo' as const),
    substeps: Object.fromEntries(s.substeps.map(x => [x.id, finished.has(s.id) ? ('done' as const) : ('todo' as const)])),
    attempts: 0,
    done: finished.has(s.id) ? { at, evidence: 'seeded as done', commit: null, by } : null,
    assignee: null,
  }))
  const run = { ...idle(), mode: plan.run.mode, plan: PLAN_FILE, phase: 'idle' as const, max: plan.run.maxTurns, total: plan.steps.length }
  return toRunFile(run, { rev, plan: { sha256, revision: plan.revisions.length }, steps, ticks: steps.filter(x => x.state === 'done').length })
}
