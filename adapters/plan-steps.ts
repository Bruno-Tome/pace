// The steps and revision of a plan as the persistent Node hosts (ACP, Hermes) need them where a call cannot wait: the plan read by its kind (core/plan/planread.ts), the Markdown
// as it was, a plan file with the run file's ticks laid over it. `keepSteps` holds the last reading and says it again until `refresh` reads a new one.

import { existsSync, readFileSync } from 'node:fs'

import { planState, type Step } from '../core/api.ts'

/** A path's text, '' when it is not there: the reader a plan is read through here */
export const diskReader = {
  read: async (path: string): Promise<string> => { try { return readFileSync(path, 'utf8') } catch { return '' } },
  exists: async (path: string): Promise<boolean> => existsSync(path),
}

/** What a plan says now: its steps, revision and the plan state's ticks (the run file's own count, or the steps done); `error` says why not, when it cannot be read (not there, not valid, a run file refused): no steps, revision 0 */
export type Reading = { steps: Step[]; revision: number; ticks?: number; error: string | null }

/** What a plan says now, or nothing when it cannot be read: no steps, revision 0 */
export async function readSteps(plan: string): Promise<Reading> {
  const state = await planState(diskReader, plan).catch(() => null)
  if (!state) return { steps: [], revision: 0, ticks: 0, error: `${plan} could not be read` }
  if (state.refused) return { steps: [], revision: 0, ticks: 0, error: state.refused }
  if (state.kind === 'markdown' && state.text === '') return { steps: [], revision: 0, ticks: 0, error: `${plan} is not there` }
  return { steps: state.steps, revision: state.revision, ticks: state.ticks, error: null }
}

type Kept = { plan: string; steps: Step[]; revision: number; ticks: number; refused: string | null }

/**
 * The last reading of a plan, for a port that asks without waiting. Refreshes and stores run one after another in the order they were called: the later refresh's reading is
 * the one that stays, and a store goes to its file after the stores before it. A failed read of the same plan keeps the reading it had (a plan file briefly unreadable) and says why it
 * failed as the refusal, until a read succeeds; another plan starts again. A refresh says whether what it holds changed.
 */
export function keepSteps(read: (plan: string) => Promise<Reading> = readSteps): {
  steps(): Step[]; revision(): number; ticks(): number; refused(): string | null; refresh(plan: string): Promise<boolean>; store(plan: string, write: () => unknown): Promise<void>
} {
  let last: Kept = { plan: '', steps: [], revision: 0, ticks: 0, refused: null }
  let tail: Promise<unknown> = Promise.resolve()
  // swallowed: the caller of run gets the failure; the tail only keeps the order of what follows
  const queued = <T>(task: () => Promise<T>): Promise<T> => { const run = tail.then(task); tail = run.catch(() => {}); return run }
  const load = async (plan: string): Promise<boolean> => {
    if (!plan) return false
    const got = await read(plan)
    const next: Kept = got.error && last.plan === plan
      ? { ...last, refused: got.error }
      : { plan, steps: got.steps, revision: got.revision, ticks: got.ticks ?? 0, refused: got.error }
    const changed = next.plan !== last.plan || next.revision !== last.revision || next.ticks !== last.ticks || next.refused !== last.refused || JSON.stringify(next.steps) !== JSON.stringify(last.steps)
    last = next
    return changed
  }
  return {
    steps: () => last.steps,
    revision: () => last.revision,
    ticks: () => last.ticks,
    refused: () => last.refused,
    refresh: plan => queued(() => load(plan)),
    store: (plan, write) => queued(async () => { await load(plan); await write() }),
  }
}
