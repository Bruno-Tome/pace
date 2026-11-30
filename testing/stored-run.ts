// A stored run as a test seeds it: the fields the views read, put on the machine's state, so that a host reads it back as a run (one stored without its state is no run)

import type { PaceAuto } from '../types'
import { autoOfRun, idle, type Run } from '../core/run.ts'

export function withRun(a: PaceAuto): PaceAuto {
  const phase: Run['phase'] = a.paused ? 'paused' : a.heldUntil != null ? 'held' : a.waitingUntil != null ? 'waiting' : 'running'
  const due = a.ultra?.due
  const run: Run = {
    ...idle(), mode: a.ultra ? 'ultra' : 'auto', plan: a.plan, phase, turns: a.turns, max: a.max,
    ...(a.stalls ? { stalls: a.stalls } : {}),
    ...(a.burst ? { burst: true as const } : {}),
    ...(a.ignore ? { ignore: a.ignore } : {}),
    ...(a.neverAnswer ? { neverAnswer: a.neverAnswer } : {}),
    ...(a.ultra ? { ultra: a.ultra } : {}),
    ...(due ? { reviews: 1, due } : {}),
    ...(a.heldUntil != null ? { hold: { until: a.heldUntil, why: a.why ?? '' } } : {}),
    ...(a.waitingUntil != null && !a.paused ? { until: a.waitingUntil } : {}),
    ...(a.why && !(a.heldUntil != null) ? { why: a.why } : {}),
  }
  return autoOfRun(run)
}
