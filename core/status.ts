// What `/pace status` says about a run, in one line for a toast: where it is, and how to resume or stop it. Pure; times in ms.

import type { PaceAuto } from '../types'
import { seenChecks } from './checks.ts'
import { gearText } from './gearing.ts'
import type { Step } from './plan.ts'
import { clockAt } from './quota.ts'

/** A step in a few words: its first sentence, cut to 70 characters with an ellipsis */
function stepWords(text: string): string {
  const first = text.split(/(?<=\.)\s/)[0]!.replace(/\.$/, '')
  return first.length > 70 ? `${first.slice(0, 69)}…` : first
}

/** The plan's progress in a few words: the step to work on and how many are done, or that all are; nothing before a plan was read */
function progressText(steps: readonly Step[] | undefined): string[] {
  if (!steps?.length) return []
  const done = steps.filter(s => s.state === 'done').length
  const next = steps.find(s => s.state !== 'done')
  // A step with sub-steps says how many are done and the one it is on
  const subs = next?.substeps?.length ? `, ${next.substeps.filter(x => x.state === 'done').length} of ${next.substeps.length} sub-steps done, now ${stepWords(next.substeps.find(x => x.state !== 'done')?.title ?? '')}` : ''
  return [next ? `step: ${stepWords(next.text)}${subs} (${done} of ${steps.length} done)` : `all ${steps.length} steps done`]
}

/**
 * What `/pace status` says, in one line for a toast: the mode, the plan, the step to work on (when `steps` were read),
 * the turn, ultra pace's phase and gear, burst and the weeks the run ignores, and the command to resume or stop it. With
 * no run, how to start one. A run with gears of its own (pi, ACP) is ultra pace.
 */
/** A moment as the run's messages say it: the clock, with the day when it is a day or more away */
export const clockOf = (t: number, withDay: boolean): string => clockAt(t, withDay)

/** The plan's steps as the run last saw them, for a host that reads no plan file of its own: those done, then the one under way, then the rest */
function stepsOfRun(r: PaceAuto['run']): readonly Step[] | undefined {
  if (!r?.total) return undefined
  return Array.from({ length: r.total }, (_, i): Step => ({ text: i === r.done ? (r.step ?? '') : '', state: i < r.done ? 'done' : 'next', section: null }))
}

export function statusText(a: PaceAuto | null, o: { steps?: readonly Step[]; now: number }): string {
  if (!a) return 'No run under way. /pace auto [plan file] [turns] starts auto mode; /pace ultra [plan file] [turns] [floor..ceiling] starts ultra pace'
  const mode = a.ultra || a.gears ? 'ultra' : 'auto'
  const name = mode === 'ultra' ? 'Ultra pace' : 'Auto mode'
  const until = (t: number) => clockAt(t, t - o.now >= 86400_000)
  const why = a.why ? ` (${a.why})` : ''
  const stopped = a.heldUntil != null ? `⏸ held until ${until(a.heldUntil)}${why}` : a.waitingUntil != null ? `⏸ waiting until ${until(a.waitingUntil)}${why}` : null
  const where = a.paused ? [`${name} ⏸ paused`, a.plan] : stopped ? [`${name} ${stopped}`, a.plan] : [`${name} ▶ ${a.plan}`]
  const gear = a.ultra?.gear ?? a.gears?.gear
  const way = a.paused ? `/pace ${mode} resume continues it, /pace ${mode} off ends it`
    : stopped ? `/pace ${mode} resume goes on now, /pace ${mode} off stops it`
    : `/pace ${mode} off stops it`
  return [
    ...where, ...progressText(o.steps ?? stepsOfRun(a.run)), `turn ${a.turns}/${a.max}`,
    ...(a.ultra ? [`phase ${a.ultra.phase}`] : []), ...(gear ? [gearText(gear)] : []),
    ...(a.burst ? ['burst'] : []), ...(a.ignore?.length ? [`ignoring ${a.ignore.join(', ')} wk`] : []),
    ...seenChecks(a.run?.checks, o.now).map(c => `check ${c.id} ${c.text}`),
    way,
  ].join(' · ')
}
