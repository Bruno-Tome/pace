// The steps and revision of a plan as the persistent Node hosts (ACP, Hermes) need them where a call cannot wait: the plan read by its kind (core/planread.ts), the Markdown
// as it was, a plan file with the run file's ticks laid over it. `keepSteps` holds the last reading and says it again until `refresh` reads a new one.

import { existsSync, readFileSync } from 'node:fs'

import type { Step } from '../core/plan.ts'
import { planFacts } from '../core/planread.ts'

/** A path's text, '' when it is not there: the reader a plan is read through here */
export const diskReader = {
  read: async (path: string): Promise<string> => { try { return readFileSync(path, 'utf8') } catch { return '' } },
  exists: async (path: string): Promise<boolean> => existsSync(path),
}

/** What a plan says now, or nothing when it cannot be read (not there, not valid, a run file refused): no steps, revision 0 */
export async function readSteps(plan: string): Promise<{ steps: Step[]; revision: number; error: string | null }> {
  const read = await planFacts(diskReader, plan).catch(() => null)
  if (!read) return { steps: [], revision: 0, error: `${plan} could not be read` }
  return read.ok ? { steps: read.facts.steps, revision: read.facts.revision, error: null } : { steps: [], revision: 0, error: read.error }
}

type Reading = Awaited<ReturnType<typeof readSteps>>

/**
 * The last reading of a plan, for a port that asks without waiting. Refreshes and stores run one after another in the order they were called: the later refresh's reading is
 * the one that stays, and a store goes to its file after the stores before it. A failed read of the same plan keeps the reading it had (a plan file briefly unreadable); another plan starts again.
 */
export function keepSteps(read: (plan: string) => Promise<Reading> = readSteps): {
  steps(): Step[]; revision(): number; refresh(plan: string): Promise<void>; store(plan: string, write: () => unknown): Promise<void>
} {
  let last: { plan: string; steps: Step[]; revision: number } = { plan: '', steps: [], revision: 0 }
  let tail: Promise<unknown> = Promise.resolve()
  const queued = (task: () => Promise<void>): Promise<void> => { const run = tail.then(task); tail = run.catch(() => {}); return run }
  const load = async (plan: string): Promise<void> => {
    if (!plan) return
    const got = await read(plan)
    if (got.error && last.plan === plan) return
    last = { plan, steps: got.steps, revision: got.revision }
  }
  return {
    steps: () => last.steps,
    revision: () => last.revision,
    refresh: plan => queued(() => load(plan)),
    store: (plan, write) => queued(async () => { await load(plan); await write() }),
  }
}