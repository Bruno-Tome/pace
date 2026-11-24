// A run kept in its run file (ADR 0030): the durable part of a run on a plan file is saved beside the plan after each change, and read back whole from the file alone. The steps in the file are the file's,
// which a tick (core/planread.ts) writes; a save keeps them, the count of ticks and the lease as they are. A save of a run that has not changed writes nothing (no rev goes up), and a file that is refused
// (edited by hand, cut short, or one the plan contradicts) is never written over: the save says so and the run goes on in memory. Pure over the port it is given.

import type { PaceRun } from '../types'
import { sha256Hex } from './account.ts'
import { isJsonPlan } from './paths.ts'
import { seedRun } from './planconvert.ts'
import { readPlan, type Plan } from './planfile.ts'
import { refusal, runFileOf, said, type PlanIO } from './planread.ts'
import { fromRunFile, readRunFile, readRunFileOn, toRunFile, type RunFile } from './runfile.ts'
import { loadSealedVia, saveSealedVia, sealedText } from './sealedfile.ts'

/** The name the run gives the plan's goal check (core/checks.ts `lineCheck`): a plan may call its own check anything */
const RUN_GOAL = 'goal'

/** The id of the plan's goal check, the one the run runs on the last step, or null when it has none */
const goalIdOf = (plan: Plan): string | null => plan.checks.find(c => c.gate === 'goal' && c.when === 'last-step')?.id ?? null

/** The run's checks under another name: the run's goal check is the plan's `from`'s, kept as `to` */
function renamed(run: PaceRun, from: string, to: string): PaceRun {
  if (from === to || !run.checks || !Object.hasOwn(run.checks, from)) return run
  const { [from]: kept, ...others } = run.checks
  return { ...run, checks: { ...others, [to]: kept! } }
}

/** What a save came to: the file written or left as it was because nothing changed, or why it was not kept */
export type Kept = { ok: true; wrote: boolean } | { ok: false; why: string }

/**
 * Keeps `run` in the run file of the plan file `plan`: the first save starts the file from the plan (no step done), a later one is one rev up with the file before kept as .prev, and a change of
 * phase is logged. What a tick wrote (the steps done, their evidence, the count of ticks) stays as it is.
 */
export async function keepRun(io: PlanIO, plan: string, run: PaceRun, at: number): Promise<Kept> {
  if (!isJsonPlan(plan)) return { ok: false, why: `${plan} is not a plan file: a Markdown plan has no run file` }
  const text = await io.read(plan)
  const read = readPlan(text, { ladder: null })
  if (!read.ok) return { ok: false, why: `${plan} is not a valid plan file: ${said(read.problems)}` }
  const path = runFileOf(plan)
  const sha = sha256Hex(text)
  const reader = (t: string) => readRunFileOn(t, read.value, { sha256: sha, at })
  const loaded = await loadSealedVia(io, path, reader)
  const refused = refusal(path, loaded)
  if (refused) return { ok: false, why: refused }
  // A file the plan has moved from (a person's edit) is read as followed to it, and is written so: it is not "nothing changed"
  const current = await sealedText(io, path)
  const moved = loaded.state === 'ok' && current !== null && !readRunFile(current, read.value).ok
  const goal = goalIdOf(read.value)
  const make = (rev: number, was: RunFile | null): RunFile => {
    const base = was ?? seedRun(read.value, [], at, rev, sha)
    return toRunFile(goal ? renamed(run, RUN_GOAL, goal) : run, {
      rev, plan: { sha256: sha, revision: read.value.revisions.length },
      steps: read.value.steps.map(s => ({ id: s.id, ...base.steps[s.id]! })),
      ...(base.ticks !== undefined ? { ticks: base.ticks } : {}),
      lease: base.lease, sessions: base.sessions,
      log: base.phase !== run.phase
        ? [
          ...base.log, { at, event: 'phase', step: null, detail: `${base.phase} to ${run.phase}` },
          ...(base.phase === 'idle' ? (run.policy?.overrides ?? []).map(detail => ({ at, event: 'override', step: null, detail })) : []),
        ].slice(-500)
        : base.log,
    })
  }
  if (loaded.state === 'ok' && !moved && make(loaded.value.rev, loaded.value).sum === loaded.value.sum) return { ok: true, wrote: false }
  const saved = await saveSealedVia(io, path, reader, make, t => readRunFile(t, read.value))
  return saved.ok ? { ok: true, wrote: true } : { ok: false, why: `${path} could not be written: ${said(saved.problems)}` }
}

/** What a plan file's run file holds: no run yet, the run (no turn under way, no prompt in flight, the progress worked out from its steps), or why the file is refused */
export type Recalled = { kind: 'none' } | { kind: 'ok'; run: PaceRun } | { kind: 'refused'; why: string }

/** The run kept for the plan file `plan`, read from its run file alone */
export async function recallRun(io: Pick<PlanIO, 'read' | 'exists'>, plan: string): Promise<Recalled> {
  if (!isJsonPlan(plan)) return { kind: 'none' }
  const read = readPlan(await io.read(plan), { ladder: null })
  if (!read.ok) return { kind: 'refused', why: `${plan} is not a valid plan file: ${said(read.problems)}` }
  const path = runFileOf(plan)
  const planText = await io.read(plan)
  const loaded = await loadSealedVia({ write: async () => {}, ...io }, path, t => readRunFileOn(t, read.value, { sha256: sha256Hex(planText) }))
  if (loaded.state === 'none') return { kind: 'none' }
  const refused = refusal(path, loaded)
  if (refused || loaded.state !== 'ok') return { kind: 'refused', why: refused ?? `${path} is refused` }
  const run = fromRunFile(loaded.value, read.value.steps.map(s => ({ id: s.id, title: s.title })))
  const goal = goalIdOf(read.value)
  return { kind: 'ok', run: goal ? renamed(run, goal, RUN_GOAL) : run }
}
