// A plan file for a test, built from a few lines: the one place a fixture says what a plan is, so a test never writes a Markdown checklist.
// Plan files are the only plans (ADR 0030); this builds one that planProblems accepts, and the run file beside it.

import { sha256Hex } from '../core/pacing/account.ts'
import { DEFAULT_HOST } from '../core/pacing/hosts.ts'
import { planProblems, type Plan } from '../core/plan/planfile.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import type { RunFile } from '../core/plan/runfile.ts'

type StepFile = Plan['steps'][number]

/** A step as a test writes it: its title alone, or the parts that matter to the test; the rest is the plan file's default */
export type StepSpec = string | (Partial<StepFile> & { title: string })

export type PlanSpec = {
  title?: string
  /** The goal's text; the plan's title when absent */
  goal?: string
  doneWhen?: string[]
  reviewers?: string[]
  /** The goal's Check, a shell command; absent: no check (an ultra plan then has `true`, which it needs to end) */
  check?: string | null
  /** Minutes the goal's Check may run; ten when absent */
  checkTimeout?: number
  steps: StepSpec[]
  mode?: 'auto' | 'ultra'
  /** Parts of the policy to change, over the defaults */
  run?: Partial<Plan['run']>
  rules?: string[]
  neverAnswer?: string[]
}

/** An id from a title, as the plan file wants it: lowercase letters, digits and dashes, at most 48, each one once in the plan */
function idFrom(title: string, taken: ReadonlySet<string>): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44).replace(/-+$/, '') || 'step'
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

/** A plan file for a test; it is checked as the repo checks one, and a fixture that does not fit throws with where */
export function planOf(spec: PlanSpec): Plan {
  const taken = new Set<string>()
  const steps = spec.steps.map((s): StepFile => {
    const given = typeof s === 'string' ? { title: s } : s
    const id = given.id ?? idFrom(given.title, taken)
    taken.add(id)
    return { id, detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [], ...given }
  })
  const plan: Plan = {
    v: 1,
    title: spec.title ?? 'A test plan',
    goal: { text: spec.goal ?? spec.title ?? 'A test plan', doneWhen: spec.doneWhen ?? ['the steps are done'], reviewers: spec.reviewers ?? [] },
    checks: spec.check || spec.mode === 'ultra'
      ? [{ id: 'goal', command: { shell: spec.check || 'true' }, cwd: null, timeoutMinutes: spec.checkTimeout ?? 10, env: [], pass: { exit: 0, contains: null }, gate: 'goal', when: 'last-step', retries: 0 }]
      : [],
    run: {
      mode: spec.mode ?? 'auto',
      maxTurns: 40,
      finish: 'pace',
      subagents: { allowed: true, max: 3, model: 'sonnet' },
      models: { floor: 'sonnet', main: 'opus', ceiling: 'opus' },
      effort: { floor: 'medium', ceiling: 'high' },
      reviewEvery: 5,
      checkFailLimit: 3,
      burst: false,
      ignoreWeeks: [],
      git: { commit: 'per-step', push: 'never' },
      hosts: [DEFAULT_HOST],
      ...spec.run,
    },
    rules: spec.rules ?? [],
    neverAnswer: spec.neverAnswer ?? [],
    steps,
    later: [],
    decisions: [],
    revisions: [],
  }
  const problems = planProblems(plan)
  if (problems.length) throw new Error(`the test plan does not fit the plan file: ${JSON.stringify(problems)}`)
  return plan
}

/** The plan file's text, as pace writes it */
export const planTextOf = (spec: PlanSpec | Plan): string => planText('v' in spec ? spec : planOf(spec))

/** The ids of a plan's steps, in order */
export const idsOf = (plan: Plan): string[] => plan.steps.map(s => s.id)

/** The run file beside a plan, the steps in `done` ticked (by id), sealed to the plan's text */
export const runOf = (plan: Plan, done: readonly string[] = [], rev = 1, at = 1): RunFile => seedRun(plan, done, at, rev, sha256Hex(planText(plan)))

/** The two files of a worktree that holds a plan, as a test's file map */
export function planFiles(spec: PlanSpec | Plan, done: readonly string[] = []): Record<string, string> {
  const plan = 'v' in spec ? spec : planOf(spec)
  return { '.pace/plan.json': planText(plan), '.pace/run.json': JSON.stringify(runOf(plan, done), null, 2) + '\n' }
}
