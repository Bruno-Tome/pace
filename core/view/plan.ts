// The plan's timeline. Pure; times in ms.

import type { PaceAuto, PaceRun } from '../../types'
import { seenChecks } from '../checks.ts'
import type { Step } from '../plan.ts'
import { clockAt } from '../format.ts'
import { type Line, type Seg, pctOf, width, wrapSegs } from './shared.ts'

// ----------------------------------------------------------------------
// The plan's timeline
// ----------------------------------------------------------------------

export type PlanLayout = {
  /** The plan file, as named */
  plan: string
  /** Auto mode's run on this plan; null when it is not running one */
  auto: PaceAuto | null
  /** Columns the lines may take */
  cols: number
  now: number
  /** Rows the lines may take; 30 when not said */
  rows?: number
}

const NO_STEPS = 'No steps in this plan yet: write them in .pace/plan.json (the pace-plans skill says how), and the run ticks them off as it goes.'

/** What auto mode is doing on the plan, in a few words */
function runText(a: PaceAuto | null, now: number): Seg {
  if (!a) return { t: 'auto mode off', dim: true }
  if (a.paused) return { t: `paused · ${a.why ?? '/pace auto resume picks it back up'}`, color: 'warning' }
  if (a.heldUntil != null) return { t: `holding until ${clockAt(a.heldUntil, a.heldUntil - now >= 86400_000)} · ${a.why ?? ''}`, color: 'warning' }
  if (a.waitingUntil != null) return { t: `${a.why ?? 'Waiting'} · until ${clockAt(a.waitingUntil, false)}`, color: 'subtle' }
  return { t: `turn ${a.turns} of ${a.max}`, color: 'success' }
}

/** A run of steps drawn as one node: `count` steps folded away before or after the ones shown */
type Fold = { fold: 'done' | 'next'; count: number }

/** What an ultra run adds to its timeline: the phase of the step under way, and the steps out on subagents */
type RunMarks = { phase?: string; out: ReadonlySet<string> }

/** A step's sub-steps in a few words, for a step not yet done: how many are done, and the one it is on; none for a step with none */
function subsOf(e: Step): { count: string; now: string } | null {
  const subs = e.substeps
  if (!subs?.length) return null
  const open = subs.find(x => x.state !== 'done')
  return { count: subs.filter(x => x.state === 'done').length + ' of ' + subs.length + ' sub-steps', now: open?.title ?? '' }
}

/** A node: its mark and its text */
function nodeLine(e: Step | Fold, upNext: boolean, lastDone: boolean, marks: RunMarks = { out: new Set() }): Line {
  if ('fold' in e) {
    const s = e.count === 1 ? '' : 's'
    return e.fold === 'done'
      ? [{ t: '  ' }, { t: '✔', color: 'success', dim: true }, { t: '  ' }, { t: `${e.count} earlier step${s} done`, dim: true }]
      : [{ t: '  ' }, { t: '○', color: 'subtle' }, { t: '  ' }, { t: `${e.count} more step${s}`, dim: true }]
  }
  if (e.state === 'done') return [{ t: '  ' }, { t: '✔', color: 'success', ...(lastDone ? { pop: true } : {}) }, { t: '  ' }, { t: e.text, dim: true }]
  const subs = subsOf(e)
  if (e.state === 'now') return [{ t: '  ' }, { t: '◉', color: 'suggestion', bold: true, spin: true }, { t: '  ' }, { t: e.text, bold: true }, { t: ` · ${marks.phase ?? 'under way'}`, color: 'suggestion', whole: true }, ...(subs ? [{ t: ` · ${subs.count}`, dim: true, whole: true }, { t: ` · now ${subs.now}`, color: 'suggestion' as const }] : [])]
  if (marks.out.has(e.text)) return [{ t: '  ' }, { t: '◌', color: 'suggestion', spin: true }, { t: '  ' }, { t: e.text }, { t: ' · with a subagent', color: 'suggestion', whole: true }]
  return upNext
    ? [{ t: '  ' }, { t: '○', color: 'subtle' }, { t: '  ' }, { t: e.text }, { t: ' · up next', dim: true, whole: true }, ...(subs ? [{ t: ` · ${subs.count}`, dim: true, whole: true }] : [])]
    : [{ t: '  ' }, { t: '○', color: 'subtle' }, { t: '  ' }, { t: e.text, dim: true }, ...(subs ? [{ t: ` · ${subs.count}`, dim: true, whole: true }] : [])]
}

/** The line between two nodes: solid behind the work, two flowing rows into the step under way, dotted ahead */
function linkLines(from: Step | Fold, to: Step | Fold): Line[] {
  const done = (e: Step | Fold) => ('fold' in e ? e.fold === 'done' : e.state === 'done')
  if (!('fold' in to) && to.state === 'now') return [[{ t: '  ' }, { t: '│', color: 'success', flow: true }], [{ t: '  ' }, { t: '│', color: 'success', flow: true }]]
  if (done(from) && done(to)) return [[{ t: '  ' }, { t: '│', color: 'success', dim: true }]]
  if (done(from)) return [[{ t: '  ' }, { t: '│', color: 'success' }]]
  return [[{ t: '  ' }, { t: '┆', color: 'subtle' }]]
}

/** A node's line wrapped to `cols`: its text's later rows under its first, on `rail`, the line down to the next node */
function wrapNode(line: Line, rail: Seg, cols: number): Line[] {
  const [indent, mark, gap, ...body] = line
  const rows = wrapSegs(body, Math.max(8, cols - 5))
  return rows.map((r, i) => (i ? [{ t: '  ' }, rail, { t: '  ' }, ...r] : [indent!, mark!, gap ?? { t: '  ' }, ...r]))
}

/** The steps from `lo` to `hi` drawn as a timeline, with folds for the steps either side of them */
export function timeline(steps: readonly Step[], lo: number, hi: number, cols: number, marks?: RunMarks): Line[] {
  const entries: (Step | Fold)[] = [
    ...(lo > 0 ? [{ fold: 'done' as const, count: lo }] : []),
    ...steps.slice(lo, hi + 1),
    ...(hi < steps.length - 1 ? [{ fold: 'next' as const, count: steps.length - 1 - hi }] : []),
  ]
  const upNext = steps.findIndex(s => s.state === 'next')
  const lastDone = steps.map(s => s.state).lastIndexOf('done')
  return entries.flatMap((e, i) => {
    const below = entries[i + 1]
    const { flow: _, ...rail } = below ? linkLines(e, below)[0]![1]! : { t: ' ' }
    return [
      ...(i ? linkLines(entries[i - 1]!, e) : []),
      ...wrapNode(nodeLine(e, e === steps[upNext], e === steps[lastDone], marks), rail, cols),
    ]
  })
}

/** The order steps join the timeline: the focus, the step after it, two before, then onward, then further back */
function byPriority(focus: number, n: number): number[] {
  const order = [focus, focus + 1, focus - 1, focus - 2]
  for (let i = 2; focus + i < n || focus - i - 1 >= 0; i++) order.push(focus + i, focus - i - 1)
  return order.filter(i => i >= 0 && i < n)
}

/**
 * The plan's timeline: its name and the steps done, a progress bar and what auto mode is doing, then the steps
 * around the one under way (or the next one up), with the rest folded away to fit the rows.
 */
/** What each check last did, one line under the goal, the ones that did not pass in the warning color; none before a check has run */
function checkLines(checks: PaceRun['checks'], now: number, cols: number): Line[] {
  const seen = seenChecks(checks, now)
  if (!seen.length) return []
  const segs: Seg[] = seen.flatMap((c, i): Seg[] => [...(i ? [{ t: '  ·  ', dim: true }] : []), { t: c.id + ' ' + c.text, ...(c.bad ? { color: 'warning' as const } : {}) }])
  return wrapSegs([{ t: 'check  ', dim: true }, ...segs], cols)
}

export function planLines(steps: readonly Step[], o: PlanLayout): Line[] {
  const title: Seg = { t: o.plan, bold: true }
  if (!steps.length) return [[title, { t: '  ·  ', dim: true }, runText(o.auto, o.now)], [], [{ t: NO_STEPS, dim: true }]]
  const done = steps.filter(s => s.state === 'done').length
  const barWidth = Math.max(10, Math.min(40, o.cols - 30, o.cols - 5))
  const filled = Math.round((done / steps.length) * barWidth)
  const bar: Line = [
    { t: '━'.repeat(filled), color: 'success' },
    { t: '─'.repeat(barWidth - filled), color: 'subtle' },
    { t: ` ${pctOf(done / steps.length)}%`, dim: true },
  ]
  const run = runText(o.auto, o.now)
  const u = o.auto?.ultra
  // The phase names the step under way where it is not plain work
  const marks: RunMarks | undefined = u ? { phase: u.phase === 'work' ? undefined : u.phase, out: new Set(u.fanout?.steps ?? []) } : undefined
  // A narrow sidebar gives each its own rows
  const head: Line[] = [
    ...wrapSegs([title, { t: `  ·  ${done} of ${steps.length} steps done`, dim: true }], o.cols),
    ...(u ? wrapSegs([{ t: 'goal  ', dim: true }, { t: u.goal }], o.cols) : []),
    ...(u ? checkLines(o.auto?.run?.checks, o.now, o.cols) : []),
    ...(width(bar) + 5 + width([run]) <= o.cols ? [[...bar, { t: '  ·  ', dim: true }, run]] : [bar, ...wrapSegs([run], o.cols)]),
    [],
  ]
  const room = (o.rows ?? 30) - head.length
  const unfinished = steps.findIndex(s => s.state !== 'done')
  const focus = unfinished < 0 ? steps.length - 1 : unfinished
  let lo = focus
  let hi = focus
  for (const i of byPriority(focus, steps.length).slice(1)) {
    const [nlo, nhi] = [Math.min(lo, i), Math.max(hi, i)]
    if (timeline(steps, nlo, nhi, o.cols, marks).length > room) break
    ;[lo, hi] = [nlo, nhi]
  }
  return [...head, ...timeline(steps, lo, hi, o.cols, marks)]
}

/**
 * The plan section around a plan's timeline: its title and goal above, its last revisions, newest first, under it (each with its date and who made it).
 * `withGoal`: false where a run on the plan draws its goal already (the timeline's own goal line), so it is said once
 */
export function planSection(info: { title?: string; goal?: string; revisions?: readonly { at: string; by: string; text: string }[] }, timeline: Line[], cols: number, withGoal = true): Line[] {
  const cut = (t: string, w: number) => ([...t].length > w ? [...t].slice(0, Math.max(1, w - 1)).join('') + '…' : t)
  const head: Line[] = [
    ...(info.title ? [[{ t: cut(info.title, cols), bold: true }]] : []),
    ...(info.goal && withGoal ? [[{ t: cut(info.goal, cols), dim: true }]] : []),
  ]
  const revs = info.revisions ?? []
  const tail: Line[] = revs.length ? [[], [{ t: 'Revisions', bold: true }], ...revs.map(r => [{ t: r.at + '  ', dim: true }, { t: r.by.padEnd(6) + ' ', dim: true }, { t: cut(r.text, Math.max(10, cols - 20)) }])] : []
  return [...head, ...timeline, ...tail]
}
