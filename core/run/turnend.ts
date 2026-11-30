// A turn's end as the run's event: what the turn did is in the tools' calls, which came in before it; the answer's text says nothing to pace. Pure.

import type { Step } from '../plan.ts'
import type { Run, RunEvent } from '../run.ts'

/**
 * The end of a turn: one that ended on an error or an interrupt is that; any other is a turn that answered, with the plan as it stands, whether the turn
 * moved it (progressed, ticked), a hand edit of the plan put back (edited) and whether work it started runs on (running)
 */
export function turnEndEvents(o: { at: number; steps: readonly Step[]; mode: Run['mode']; why?: 'answer' | 'error' | 'interrupt'; revision?: number; ticks?: number; progressed?: boolean; ticked?: boolean; edited?: string; running?: boolean }): RunEvent[] {
  const { at, steps } = o
  if (o.why && o.why !== 'answer') return [{ at, kind: 'turn.end', why: o.why, running: false }]
  return [{
    at, kind: 'turn.end', why: 'answer', running: o.running ?? false, steps,
    ...(o.progressed ? { progressed: true } : {}), ...(o.ticked ? { ticked: true } : {}), ...(o.revision !== undefined ? { revision: o.revision } : {}), ...(o.ticks !== undefined ? { ticks: o.ticks } : {}), ...(o.edited ? { edited: o.edited } : {}),
  }]
}
