// Ultra pace's throttle: how much room the quotas leave, and the gear that spends it. Pure.
//
// Under pace is quota lost at the reset; over pace is quota run out before it. The throttle reads the same verdicts
// every other surface reads (each quota's status and rate level), never a second opinion.

import type { PaceGear, PaceGears, PaceQuota, PaceSnapshot } from '../types'
import { clockAt, formatDuration, forModel } from './quota.ts'
import { CLAUDE_LADDER, gearOf, type Ladder } from './gears.ts'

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

/** The user's bounds on the gear: the models it ranges over, and the model and effort they run at */
export type GearBounds = { floor: string; ceiling: string; model: string; effort: PaceGear['effort'] }

/** Decisions in a row a headroom with more room must hold before the gear climbs */
const CLIMB_AFTER = 2

/** The gears, lightest first */
const NOTCHES = ['ease', 'cruise', 'push'] as const
type Notch = (typeof NOTCHES)[number]

/** A notch on the ladder (core/gears.ts): Claude's unless the host offers its own */
const gearAt = (notch: Notch, b: GearBounds, ladder: Ladder = CLAUDE_LADDER): PaceGear => gearOf(notch, ladder, b)

/** The notch a gear sits at, by what never waits on the cache: its subagents and fan-out; `cruise` if none fits */
function notchOf(g: PaceGear, b: GearBounds, ladder: Ladder = CLAUDE_LADDER): number {
  if (!ladder.sub) {
    // A ladder with no subagents: told apart by model and thinking
    const i = NOTCHES.findIndex(n => { const at = gearAt(n, b, ladder); return at.model === g.model && at.effort === g.effort })
    return i < 0 ? 1 : i
  }
  const i = NOTCHES.findIndex(n => {
    const at = gearAt(n, b, ladder)
    return at.subagents === g.subagents && at.subagentModel === g.subagentModel && at.fanout === g.fanout
  })
  return i < 0 ? 1 : i
}

/**
 * The gear for the next turn, and the streak to carry. It drops at once to less room, but climbs one notch at a time
 * and only once more room has held for two decisions: flapping costs more than either gear. `cold`: whether the
 * cache has lapsed or a handoff starts a fresh context; the main model changes only then, since a new model starts
 * with a cold cache.
 */
export function gearFor(headroom: Headroom, bounds: GearBounds, current: { gear: PaceGear; streak: number; cold: boolean }, ladder: Ladder = CLAUDE_LADDER): { gear: PaceGear; streak: number } {
  if (headroom === 'hold') return { gear: current.gear, streak: 0 }
  const at = notchOf(current.gear, bounds, ladder)
  const want = NOTCHES.indexOf(headroom)
  const streak = want > at ? current.streak + 1 : 0
  const next = want <= at ? want : streak >= CLIMB_AFTER ? at + 1 : at
  const gear = gearAt(NOTCHES[next]!, bounds, ladder)
  return { gear: current.cold ? gear : { ...gear, model: current.gear.model }, streak: next > at ? 0 : streak }
}

/** The gear a run starts in: cruise, the user's model and effort, until the headroom says otherwise */
export const startingGear = (b: GearBounds, ladder: Ladder = CLAUDE_LADDER): PaceGear => gearAt('cruise', b, ladder)

/** The model families pace ranks, lightest first; a model of none of them is left as named */
const FAMILIES = ['haiku', 'sonnet', 'opus', 'fable'] as const
const familyOf = (model: string) => FAMILIES.find(f => model.toLowerCase().includes(f))
const rankOf = (model: string) => { const f = familyOf(model); return f ? FAMILIES.indexOf(f) : -1 }

/** A subagent's model: the gear's when the caller names none or a heavier one, the caller's when it is lighter */
export function subagentModelFor(g: PaceGear, asked: string | undefined): string {
  if (!asked) return g.subagentModel
  const rank = rankOf(asked)
  return rank > rankOf(g.subagentModel) ? g.subagentModel : asked
}

/**
 * Whether a subagent is a quality gate the goal asked for: its type is one the `Reviewers:` line names, in any case, or a
 * plugin's agent by its short name (`pr-review-toolkit:code-reviewer` for `code-reviewer`). A reviewer is not a worker: it
 * runs on the model it asks for and is left out of the gear's count.
 */
export function isReviewer(subagentType: string | undefined, reviewers: readonly string[] | undefined): boolean {
  if (!subagentType || !reviewers?.length) return false
  const type = subagentType.toLowerCase()
  return reviewers.some(r => {
    const name = r.toLowerCase()
    return type === name || type.endsWith(`:${name}`)
  })
}

/** Whether one more subagent may start with `running` of them at work */
export const spawnAllowed = (g: PaceGear, running: number): boolean => running < g.subagents

/**
 * The model the main thread runs on: the gear's once the cache is cold, since a new model starts with a cold cache,
 * and the one it last switched to until then; null for the session's own
 */
export const mainModelFor = (g: PaceGear, current: string | null, cold: boolean): string | null => (cold ? g.model : current)

/** Whether the prompt cache is cold at `now`: no cache, or its time left as of the snapshot run out since */
export const coldAt = (s: PaceSnapshot, now: number): boolean => !s.cache || s.cache.secondsLeft * 1000 - (now - s.at) <= 0

/** The model a request names: `model` where it is another family than the request's own, so a version never becomes an alias */
export const requestModel = (model: string | null, requested: string): string =>
  model && familyOf(model) !== familyOf(requested) ? model : requested

/** The gear's notch by name, from what never waits on the cache: its subagents and fan-out */
export const notchName = (g: PaceGear): 'push' | 'cruise' | 'ease' =>
  NOTCHES[notchOf(g, { floor: '', ceiling: '', model: '', effort: 'high' })]!

/** A gear in a few words: `push · opus xhigh · 3 agents` */
export function gearText(g: PaceGear): string {
  const model = familyOf(g.model) ?? g.model
  return `${notchName(g)} · ${model} ${g.effort} · ${g.subagents} agent${g.subagents === 1 ? '' : 's'}`
}

/** The rung of `ladder` a name the user gave stands for: the first model holding it; `fallback` for none */
const rungOf = (ladder: Ladder, name: string | undefined, fallback: string) => (name && ladder.models.find(m => m.toLowerCase().includes(name.toLowerCase()))) || fallback

/**
 * Gears for a run on a host other than Claude Code (pi, an ACP agent): cruising on the user's model and thinking,
 * ranging from `floor` (the ladder's second rung by default, as Claude's floor is sonnet) to `ceiling` (its top)
 */
export function startGears(ladder: Ladder, model: string, effort: string, floor?: string, ceiling?: string): PaceGears {
  const ms = ladder.models.length ? ladder.models : [model]
  const bounds = { floor: rungOf(ladder, floor, ms[Math.min(1, ms.length - 1)]!), ceiling: rungOf(ladder, ceiling, ms[ms.length - 1]!), model, effort }
  return { ...bounds, gear: gearAt('cruise', bounds, ladder), streak: 0 }
}

/**
 * The next turn's gears, and what the host has to set for them: the model only once the cache is cold (a new model
 * starts with a cold cache), the thinking level at once
 */
export function shiftGears(g: PaceGears, headroom: Headroom, ladder: Ladder, cold: boolean): { gears: PaceGears; set: { model?: string; effort?: string } } {
  const { gear, streak } = gearFor(headroom, g, { gear: g.gear, streak: g.streak, cold }, ladder)
  return {
    gears: { ...g, gear, streak },
    set: { ...(gear.model !== g.gear.model ? { model: gear.model } : {}), ...(gear.effort !== g.gear.effort ? { effort: gear.effort } : {}) },
  }
}

/** Why work waits: a quota gassed out until it resets, or a rate that would gas one out, looked at again after a while */
export type Hold = { kind: 'gassedOut' | 'pacing'; until: number; why: string }

/** What the person told the meter about a run (`burst`, `ignore`), and the bounds and ladder ultra pace keeps its gear within */
export type RoomRun = { burst?: boolean; ignore?: readonly string[]; gear?: { bounds: GearBounds; ladder?: Ladder } }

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
  const gear = headroom === 'hold' || !run.gear ? null : gearAt(headroom, run.gear.bounds, run.gear.ladder)
  return {
    headroom, gear,
    subagents: gear ? gear.subagents : run.gear ? 0 : null,
    hold: holdOf(counted, run.burst),
    fill: fillOf(snap), cache: snap.cache, cold: coldAt(snap, snap.at),
    notes: pacingNote(counted),
  }
}
