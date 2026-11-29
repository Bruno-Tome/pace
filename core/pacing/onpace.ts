// On pace mode and warm mode: what pace does about a heavy or cold context and a rate that runs a quota out, with no plan to
// work. They read the meter's verdicts (the context's fill, whether the rate runs a quota out) and decide. Pure.

import type { PaceSnapshot, PaceWarmMode } from '../../types'
import { fillOf, runsOut } from './throttle.ts'

/** A context this full is worth compacting or handing off: every prompt re-sends it */
export const HEAVY = 0.6
/** Effort levels, lightest first */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/**
 * On pace mode's effort for a request: one level lighter than asked while the rate would run a quota out before
 * its reset, the effort asked otherwise. A lighter effort, not a lighter model: a model switch rewrites the cache.
 */
export function effortFor<T extends string | number | undefined>(s: PaceSnapshot, effort: T): T {
  const i = EFFORTS.indexOf(effort as (typeof EFFORTS)[number])
  if (i <= 0 || !runsOut(s)) return effort
  return EFFORTS[i - 1] as T
}

/** On pace mode after a turn: compact a heavy context while the cache is warm, when reading it is cheapest */
export function upkeep(s: PaceSnapshot): 'compact' | null {
  return s.cache && s.cache.secondsLeft > 0 && fillOf(s) >= HEAVY ? 'compact' : null
}

/** The warm mode in force: yours when set, else on pace mode's own, compacting a large context and pinging a small one */
export function warmModeFor(o: { onPace: boolean; warm: PaceWarmMode }, s: { cache: { tokens: number; window: number } | null }): PaceWarmMode {
  if (o.warm !== 'off' || !o.onPace) return o.warm
  return fillOf(s) >= 0.3 ? 'compact' : 'ping'
}
