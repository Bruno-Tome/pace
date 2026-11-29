// The throttle: how much room the quotas leave a run, and the one answer the meter gives the driver (the room). Pure. What a
// run does with the room (the gear it climbs to, the subagents and models it allows) is core/pacing/gearing.ts.
//
// Under pace is quota lost at the reset; over pace is quota run out before it. The throttle reads the same verdicts
// every other surface reads (each quota's status and rate level), never a second opinion.

import type { PaceGear, PaceQuota, PaceSnapshot } from '../../types'
import { clockAt, formatDuration } from '../format.ts'
import { forModel } from './quota.ts'
import { CLAUDE_LADDER, gearOf, type Bounds, type Ladder } from './gears.ts'

/** How hard the quotas let ultra pace drive, from most room to none */
export type Headroom = 'push' | 'cruise' | 'ease' | 'hold'

const ORDER: readonly Headroom[] = ['push', 'cruise', 'ease', 'hold']

/** Spend this close to a quota's dollar budget leaves no room to push */
const NEAR_BUDGET = 0.8

/**
 * One quota's room; one that cannot be set against the clock cruises rather than pushes blind. A quota idle of
 * prompts may still be spending (subagents at work while the main thread waits): its dollars an hour against its
 * budget judge it then, where the shared spend prices them.
 */
export function quotaRoom(q: PaceQuota, burst = false): Headroom {
  // In burst the rate is the person's call, as for auto mode's holds: only a quota already gassed out leaves no room
  if (burst) return q.status === 'gassedOut' ? 'hold' : 'push'
  if (q.rate.level === 'fast' || q.status === 'gassedOut') return 'hold'
  const { usdPerHour: spend, usdBudgetPerHour: budget } = q.rate
  if (q.rate.level === 'idle' && spend != null && budget != null && budget > 0) {
    if (spend > budget) return 'ease'
    if (spend >= budget * NEAR_BUDGET && q.status !== 'over') return 'cruise'
  }
  if (q.status === 'over' || q.rate.level === 'burst') return 'ease'
  if (q.status === 'onPace' || q.status == null || q.rate.level === 'brisk') return 'cruise'
  return 'push'
}

/**
 * The room the tightest quota `model` draws on leaves, in `burst` push unless one is gassed out; `cruise` with no quota
 * to read. A week the run `ignore`s sets none.
 */
export function headroomOf(snap: PaceSnapshot, model: string | undefined, burst = false, ignore?: readonly string[]): Headroom {
  const rooms = forModel(snap, model, ignore).quotas.map(q => quotaRoom(q, burst))
  if (!rooms.length) return 'cruise'
  return rooms.reduce((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a))
}

/** Whether the prompt cache is cold at `now`: no cache, or its time left as of the snapshot run out since */
export const coldAt = (s: PaceSnapshot, now: number): boolean => !s.cache || s.cache.secondsLeft * 1000 - (now - s.at) <= 0

/** Why work waits: a quota gassed out until it resets, or a rate that would gas one out, looked at again after a while */
export type Hold = { kind: 'gassedOut' | 'pacing'; until: number; why: string }

/** What the person told the meter about a run (`burst`, `ignore`), and the bounds and ladder ultra pace keeps its gear within */
export type RoomRun = { burst?: boolean; ignore?: readonly string[]; gear?: { bounds: Bounds; ladder?: Ladder } }

/** What the quotas leave a run, the one answer the driver asks of the meter */
export type Room = {
  /** How hard the quotas let work drive */
  headroom: Headroom
  /** The gear this headroom allows within the run's bounds; null with no bounds (auto mode) and on a hold */
  gear: PaceGear | null
  /** Subagents that may run at once: the gear's, 0 on a hold under ultra pace; null where nothing limits them (auto mode) */
  subagents: number | null
  /** What work must wait for, and until when; null when nothing */
  hold: Hold | null
  /** How full the context is, 0–1; 0 when its window is not known */
  fill: number
  /** The prompt cache as of the snapshot */
  cache: PaceSnapshot['cache']
  /** Whether the cache has lapsed as of the snapshot: a handoff costs nothing more than a fresh start then */
  cold: boolean
  /** What the next prompt should know about pacing, led by a space; '' when nothing */
  notes: string
}

const MIN = 60_000

/** How long a run holds before looking again at a rate that would gas a quota out */
const PACING_HOLD = 15 * MIN

/**
 * What a run must wait for: a quota already gassed out, until its reset and a minute; else, unless the run is in burst,
 * where the rate is the person's call, one whose rate would gas it out, looked at again after a while. `snap` is the
 * quotas the run counts (see `forModel`); null for neither.
 */
export function holdOf(snap: PaceSnapshot, burst = false): Hold | null {
  const out = snap.quotas.find(q => q.status === 'gassedOut' && q.resetsAt != null)
  if (out) return { kind: 'gassedOut', until: out.resetsAt! + MIN, why: `Gassed out: ${out.name} resets at ${clockAt(out.resetsAt!, out.resetsAt! - snap.at >= 86400_000)}` }
  const fast = burst ? undefined : snap.quotas.find(q => q.rate.level === 'fast')
  if (!fast) return null
  const when = fast.rate.emptyIn != null ? ` gasses out in ${formatDuration(fast.rate.emptyIn)}` : ' runs out before it resets'
  return { kind: 'pacing', until: snap.at + PACING_HOLD, why: `Pacing: at this rate ${fast.name}${when}` }
}

/** How full the context is, 0–1; 0 when its window is not known, which would read as full */
export const fillOf = (s: { cache: { tokens: number; window: number } | null }): number => (s.cache && s.cache.window > 0 ? s.cache.tokens / s.cache.window : 0)

/** A rate known to run a quota out before its reset: a burst, or too fast with a run-out behind it */
export const runsOut = (s: PaceSnapshot) => s.quotas.some(q => (q.rate.level === 'burst' || q.rate.level === 'fast') && q.rate.emptyIn != null)

/** What the next turn should know about pacing: said in the prompt, never in the system prompt, which stays cached */
export function pacingNote(s: PaceSnapshot): string {
  const notes: string[] = []
  const over = s.quotas.find(q => q.key !== 'five_hour' && (q.status === 'over' || q.rate.level === 'burst'))
  if (over) notes.push(`${over.name} is over pace: hand searches, reads and routine edits to subagents on a lighter model (haiku, sonnet).`)
  if (s.quotas.some(q => q.rate.level === 'brisk' || q.rate.level === 'burst')) notes.push('Spending is brisk: do fewer, fuller steps.')
  return notes.length ? ` Pace: ${notes.join(' ')}` : ''
}

/**
 * What the quotas a session on `model` draws on leave a run: the headroom, the gear it allows within the run's bounds, a
 * hold, the context and the cache, and the pacing notes. A week the run ignores, and the weeks of other models, are in
 * none of it; in burst the rate holds nothing and the headroom is push unless a quota is already gassed out.
 */
export function roomOf(snap: PaceSnapshot, model: string | undefined, run: RoomRun = {}): Room {
  const counted = forModel(snap, model, run.ignore)
  const headroom = headroomOf(snap, model, run.burst, run.ignore)
  const gear = headroom === 'hold' || !run.gear ? null : gearOf(headroom, run.gear.ladder ?? CLAUDE_LADDER, run.gear.bounds)
  return {
    headroom, gear,
    subagents: gear ? gear.subagents : run.gear ? 0 : null,
    hold: holdOf(counted, run.burst),
    fill: fillOf(snap), cache: snap.cache, cold: coldAt(snap, snap.at),
    notes: pacingNote(counted),
  }
}
