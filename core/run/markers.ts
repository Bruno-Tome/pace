// The `PACE:` markers, deprecated like them: what a turn's answer stands for, for a host with no tools yet and as the fallback after them, as the events the tools
// would have made (core/run.ts re-exports it). Pure.

import type { Step } from '../plan.ts'
import { markerOf } from './auto.ts'
import type { Run, RunEvent } from '../run.ts'
import type { ToolCall } from './tools.ts'

const MARKED = /^PACE: (NEXT|DONE|BLOCKED|WAITING|GOAL|REPLAN)\b/m

/**
 * What a turn's answer stands for, for a host with no tools yet and as the fallback after them: the last `PACE:` line mapped onto the events the tools
 * would have made, then the turn's end. `NEXT` is a turn with progress; `DONE` ends an auto mode run and claims the goal in ultra pace, where `GOAL` does
 * too (auto mode reads it as `NEXT`); `BLOCKED` parks the run, as does a turn that ends on a question; `WAITING` is a turn ended with work running;
 * `REPLAN` owes a review in ultra pace (auto mode reads it as `NEXT`); no marker is a turn that made no pace call. A turn that ended on an error or an
 * interrupt is that, whatever it said. Deprecated, like the markers: the tools are the way.
 */
export function markerEvents(answer: string, o: { at: number; steps: readonly Step[]; mode: Run['mode']; why?: 'answer' | 'error' | 'interrupt'; revision?: number; ticks?: number; progressed?: boolean; ticked?: boolean; lock?: readonly string[]; edited?: string; running?: boolean }): RunEvent[] {
  const { at, steps } = o
  if (o.why && o.why !== 'answer') return [{ at, kind: 'turn.end', why: o.why, running: false }]
  const m = markerOf(answer)
  const end = (extra: { running?: boolean; progressed?: boolean; waitingOn?: string } = {}): RunEvent => ({
    at, kind: 'turn.end', why: 'answer', running: extra.running ?? o.running ?? false, steps,
    ...(extra.progressed || o.progressed ? { progressed: true } : {}), ...(o.ticked ? { ticked: true } : {}), ...(o.revision !== undefined ? { revision: o.revision } : {}), ...(o.ticks !== undefined ? { ticks: o.ticks } : {}), ...(o.lock?.length ? { lock: o.lock } : {}), ...(o.edited ? { edited: o.edited } : {}), ...(extra.waitingOn ? { waitingOn: extra.waitingOn } : {}),
  })
  const tool = (call: ToolCall): RunEvent => ({ at, kind: 'tool', call, steps, ...(o.revision !== undefined ? { revision: o.revision } : {}), ...(o.ticks !== undefined ? { ticks: o.ticks } : {}) })
  const marked = MARKED.test(answer)
  if (!marked && m.kind === 'next') return [end()]
  switch (m.kind) {
    // The markers' old meaning: a turn that needs the user ends the run, which says why (pace_block parks it instead)
    case 'blocked': return [{ at, kind: 'done', why: 'Blocked: ' + (m.reason ?? 'no reason given') }, end()]
    case 'waiting': return [end({ running: true, ...(m.reason ? { waitingOn: m.reason } : {}) })]
    case 'done': case 'goal':
      if (o.mode === 'ultra') return [tool({ tool: 'pace_goal', summary: 'claimed with PACE: ' + m.kind.toUpperCase() }), end()]
      return m.kind === 'done' ? [{ at, kind: 'done' }, end()] : [end({ progressed: true })]
    case 'replan':
      return o.mode === 'ultra' ? [tool({ tool: 'pace_replan', why: m.reason ?? 'the last turn asked for one' }), end()] : [end({ progressed: true })]
    case 'next': return [end({ progressed: true })]
  }
}
