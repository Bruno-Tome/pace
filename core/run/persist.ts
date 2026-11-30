// A run as the host keeps it: re-armed after a reload, and read to and from what the views and the prefs hold. Split from core/run.ts (the audit's refactor); core/run.ts re-exports it.

import type { PaceAuto } from '../../types'
import { describeItem, endsAtMax, type WaitItem } from './waits.ts'
import { extrasRunning } from './goal.ts'
import type { Run, RunEvent, Effect } from '../run.ts'
import { idle, live } from './base.ts'

/**
 * What a run read back from storage arms again, so no wake is lost to an unload: its wait's items with what is left of each maximum (an item past it
 * times out at once, as an event, a time being over instead), a Check under way, and a hold. `now` is when it was read.
 */
export function rearm(s: Run, now: number): { effects: Effect[]; events: RunEvent[] } {
  const effects: Effect[] = []
  const events: RunEvent[] = []
  if (!live(s)) return { effects, events }
  const w = s.wait
  if (w) {
    const items: WaitItem[] = []
    const indexes: number[] = []
    w.items.forEach((item, index) => {
      if (w.cleared[index] !== undefined) return
      const left = item.max * 1000 - (now - w.at)
      if (left > 0) { items.push({ ...item, max: Math.ceil(left / 1000) }); indexes.push(index); return }
      events.push({ at: now, kind: 'wait.item', id: w.id, index, text: describeItem(item) + (endsAtMax(item) ? ' is up' : ''), ...(endsAtMax(item) ? {} : { timedOut: true }) })
    })
    if (items.length) effects.push({ kind: 'poll', id: w.id, items, indexes })
  }
  if (s.check) effects.push({ kind: 'check', revision: s.check.revision })
  for (const id of extrasRunning(s)) effects.push({ kind: 'check', revision: s.checks![id]!.running!.revision, id })
  if (s.hold) effects.push({ kind: 'arm', timer: 'hold', at: s.hold.until })
  return { effects, events }
}

/**
 * The run as the views read it, a `PaceAuto`: the plan, the turns and the cap, and what the run is doing as the fields the band, the timeline and `/pace status` have
 * always read (paused, held until, waiting until, and why), with the run itself riding along as `run`
 */
export function autoOfRun(s: Run): PaceAuto {
  const base: PaceAuto = {
    plan: s.plan, turns: s.turns, max: s.max, run: s,
    ...(s.stalls ? { stalls: s.stalls } : {}),
    ...(s.burst ? { burst: true as const } : {}),
    ...(s.ignore ? { ignore: s.ignore } : {}),
    ...(s.neverAnswer ? { neverAnswer: s.neverAnswer } : {}),
    ...(s.ultra ? { ultra: { ...s.ultra, ...(s.due ? { due: s.due } : {}) } } : {}),
  }
  switch (s.phase) {
    case 'paused': return { ...base, paused: true, ...(s.why ? { why: s.why } : {}) }
    case 'parked': return { ...base, paused: true, why: s.why ?? 'Blocked on task ' + s.block?.task + ': ' + s.block?.why }
    case 'held': return s.hold ? { ...base, heldUntil: s.hold.until, why: s.hold.why } : base
    case 'waiting': {
      const w = s.wait
      if (!w) return { ...base, ...(s.until != null ? { waitingUntil: s.until } : {}), ...(s.why ? { why: s.why } : {}) }
      const left = w.items.map((item, i) => [item, i] as const).filter(([, i]) => w.cleared[i] === undefined)
      const ends = left.map(([item]) => w.at + item.max * 1000)
      const until = ends.length ? (w.any ? Math.min(...ends) : Math.max(...ends)) : w.at
      return { ...base, waitingUntil: until, why: s.why ?? 'Waiting on ' + left.map(([item]) => describeItem(item)).join(w.any ? ' or ' : ' and ') }
    }
    default: return base
  }
}

/** What a host says, once, when the run it stored is of a shape this pace does not read */
export const OLD_RUN_SAID = 'pace: the stored run was of an older shape and was dropped: start it again with /pace auto or /pace ultra'

/** The run a stored auto holds: its machine's state, as it is. One stored without it (an older shape) is no run: refused, never lifted onto the machine */
export const runOfAuto = (a: PaceAuto): Run | null => a.run ?? null

/** The run a host starts from what it stored: none is idle; one stored in a shape this pace does not read is idle too, and `say` says it was dropped */
export function runOfStored(a: PaceAuto | null | undefined, say?: (text: string) => void): Run {
  if (!a) return idle()
  const run = runOfAuto(a)
  if (!run) say?.(OLD_RUN_SAID)
  return run ?? idle()
}
