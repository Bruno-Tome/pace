// The run dashboard: the run as the window draws it, from the feed's run (PaceAuto.run). The summary says the state in words and a glyph (never color
// alone), the goal, the steps against the plan, the turns against the cap, the gear and the check, in the same number of lines for every state of one width, so the charts
// under it do not move. Pure; times in ms.

import type { PaceAuto, PaceRun } from '../../types'
import type { Step } from '../plan.ts'
import { clockAt, describeItem, spanText } from '../format.ts'
import { gearText } from '../pacing/gearing.ts'
import { PLAN_FILE } from '../paths.ts'
import type { Line, Seg } from './shared.ts'
import { width } from './shared.ts'

/** The summary's height, in every state and at every width */
export const SUMMARY_LINES = 5

/** Below this many columns the labels are short and the bar narrow */
const NARROW = 70
/** From this many columns the bar is at its widest */
const WIDE = 110

type Phase = PaceRun['phase']

/** Each state's glyph, word and color: the word and the glyph say it, the color only adds to it */
const STATE: Record<Phase, { glyph: string; word: string; color: string }> = {
  idle: { glyph: '○', word: 'idle', color: 'subtle' },
  running: { glyph: '▶', word: 'running', color: 'success' },
  waiting: { glyph: '⏳', word: 'waiting', color: 'suggestion' },
  held: { glyph: '⏸', word: 'held', color: 'warning' },
  parked: { glyph: '■', word: 'parked', color: 'warning' },
  paused: { glyph: '⏸', word: 'paused', color: 'warning' },
  done: { glyph: '✓', word: 'done', color: 'success' },
}

/** A phase's glyph and word, as every view of a run says it (`■ parked`) */
export const stateText = (phase: Phase): string => STATE[phase].glyph + ' ' + STATE[phase].word

/** The run's state: its own phase, or for a run the feed carries without it, what the view fields say */
export function phaseOf(a: PaceAuto): Phase {
  if (a.run) return a.run.phase
  return a.paused ? 'paused' : a.heldUntil != null ? 'held' : a.waitingUntil != null ? 'waiting' : 'running'
}

/** The run in one line, as the band and /pace status say it: the mode, the state's glyph, the steps done of the plan and what the run is doing (\`ultra ▶ 26/31 · work\`, \`auto ⏳ 5/12 · waiting on PR #412's checks\`) */
export function runLine(a: PaceAuto, now: number): Seg[] {
  const r = a.run
  const u = a.ultra
  const phase = phaseOf(a)
  const st = STATE[phase]
  const steps = r?.total ? ' ' + r.done + '/' + r.total : ''
  const wait = r?.wait
  const left = wait ? wait.items.filter((_, i) => wait.cleared[i] === undefined) : []
  const until = r?.hold?.until ?? a.heldUntil
  const doing = phase === 'running' ? (u ? u.phase : 'turn ' + a.turns + '/' + a.max)
    : phase === 'waiting' ? (left.length ? 'waiting on ' + left.map(describeItem).join(wait!.any ? ' or ' : ' and ') : 'waiting')
    : phase === 'held' ? (until != null ? 'held until ' + clockAt(until, until - now >= 86400_000) : 'held')
    : phase === 'parked' ? (r?.block ? 'parked on ' + r.block.task : 'parked')
    : st.word
  // A host with gears of its own (pi, ACP) runs ultra pace with no ultra part in the feed
  return [{ t: (u || a.gears ? 'ultra' : 'auto') + ' ' + st.glyph, color: st.color, bold: true }, { t: steps }, { t: ' · ' + doing, dim: true }]
}

/** A line cut to the columns, its last character an ellipsis when it was cut */
export function fit(line: Line, cols: number): Line {
  if (width(line) <= cols) return line
  const out: Line = []
  let room = cols - 1
  for (const s of line) {
    const chars = [...s.t]
    if (chars.length <= room) { out.push(s); room -= chars.length; continue }
    if (room > 0) out.push({ ...s, t: chars.slice(0, room).join('') })
    break
  }
  out.push({ t: '…', dim: true })
  return out
}

/** Left and right on one line: the right part at the end when it fits, after the left one when it does not */
function spread(left: Line, right: Line, cols: number): Line {
  const gap = cols - width(left) - width(right)
  return gap >= 2 ? [...left, { t: ' '.repeat(gap) }, ...right] : [...left, { t: '  ' }, ...right]
}

/** A bar of the done part of a whole */
function bar(done: number, total: number, cells: number): Seg[] {
  const full = total > 0 ? Math.round((Math.min(done, total) / total) * cells) : 0
  return [{ t: '█'.repeat(full), color: 'success' }, { t: '░'.repeat(cells - full), dim: true }]
}

/** Whole minutes from a minute up, so a reason does not tick every second */
const minutes = (seconds: number) => spanText(seconds >= 60 ? Math.floor(seconds / 60) * 60 : Math.max(0, Math.floor(seconds)))

/** Why a run that is not moving is not, and what clears it: what it waits on, the hold, the task it is parked on, what paused it; null for one that moves */
export function reasonOf(a: PaceAuto, now: number): string | null {
  const r = a.run
  const at = (ms: number) => clockAt(ms, ms - now >= 86400_000)
  switch (phaseOf(a)) {
    case 'waiting': {
      const w = r?.wait
      if (w) {
        const left = w.items.filter((_, i) => w.cleared[i] === undefined)
        const waited = (now - w.at) / 1000
        return left.map(item => (item.kind === 'time' ? 'a timer · ' + minutes(waited) + ' of ' + minutes(item.max) : describeItem(item) + ' · ' + minutes(waited) + ' of ' + minutes(item.max))).join(w.any ? ' or ' : ' and ')
      }
      const stalls = r?.stalls ?? a.stalls ?? 0
      const until = r?.until ?? a.waitingUntil
      return (stalls ? 'no progress in ' + stalls + ' turn' + (stalls === 1 ? '' : 's') : 'work running') + (until != null ? ' · pace looks again at ' + at(until) : '')
    }
    case 'held': {
      const until = r?.hold?.until ?? a.heldUntil
      const why = r?.hold?.why ?? a.why
      return (until != null ? 'until ' + at(until) : 'held') + (why ? ' · ' + why : '')
    }
    case 'parked': {
      const b = r?.block
      return b ? 'task ' + b.task + ' asks: ' + b.why + ' · your answer clears it' : (r?.why ?? a.why ?? 'on a task of yours') + ' · your answer clears it'
    }
    case 'paused': return r?.why ?? a.why ?? 'paused: a resume picks it back up'
    default: return null
  }
}

/** Steps between reviews, and fails in a row that park the run, where the plan's policy says nothing (core/run/ultra.ts REVIEW_EVERY, core/run/base.ts CHECK_FAILS) */
const REVIEW_EVERY = 5
const CHECK_FAILS = 3

/** The Checks line: each check's state (passed at which revision, failed how often in a row, under way), the goal check's failures against the limit, the review owed or when the next is due */
export function checksLine(a: PaceAuto): Seg[] {
  const r = a.run
  const u = a.ultra
  const sep: Seg = { t: ' · ', dim: true }
  const out: Seg[] = []
  const add = (...segs: Seg[]) => { if (out.length) out.push(sep); out.push(...segs) }
  for (const [id, c] of Object.entries(r?.checks ?? {})) {
    if (c.running) add({ t: id + ' running', color: 'suggestion' })
    else if (!c.last) continue
    else if (c.last.result === 'pass') add({ t: id + ' ✓ rev ' + c.last.revision, color: 'success' })
    else add({ t: id + ' ✗ rev ' + c.last.revision + (c.last.result === 'unstarted' ? ' · could not start' : c.last.result === 'timeout' ? ' · timed out' : '') + (c.streak > 1 ? ' · ' + c.streak + '× in a row' : ''), color: 'error' })
  }
  if (!out.length) add(u?.check ? { t: u.check + ' · not run yet', dim: true } : { t: u ? 'none' : 'auto mode runs no check', dim: true })
  if (u?.checkFails) add({ t: u.checkFails + ' of ' + (r?.policy?.checkFailLimit ?? CHECK_FAILS) + ' failures', color: 'warning' })
  if (r?.reviews) add({ t: 'review owed' + (r.due ? ': ' + r.due.reason : ''), color: 'warning' })
  else if (u) {
    const left = Math.max(0, (r?.policy?.reviewEvery ?? REVIEW_EVERY) - u.sinceReview)
    add({ t: 'review in ' + left + ' step' + (left === 1 ? '' : 's'), dim: true })
  }
  return out
}

/** The summary of the run under way, or the empty state that says what starts one */
export function runSummary(f: { auto?: PaceAuto | null; known?: readonly string[] }, now: number, cols: number): Line[] {
  const narrow = cols < NARROW
  const label = (long: string, short: string): Seg => ({ t: (narrow ? short : long).padEnd(narrow ? 7 : 12), dim: true })
  const sep: Seg = { t: ' · ', dim: true }
  const a = f.auto
  if (!a) {
    const lines: Line[] = [
      [{ t: 'No run.', bold: true }, { t: '   ' }, { t: 'a', bold: true }, { t: ' auto mode   ' }, { t: 'u', bold: true }, { t: ' ultra pace' }],
      [label('plan', 'plan'), { t: f.known?.[0] ?? PLAN_FILE }],
    ]
    while (lines.length < SUMMARY_LINES) lines.push([])
    return lines.map(l => fit(l, cols))
  }
  const r = a.run
  const u = a.ultra
  const phase = phaseOf(a)
  const st = STATE[phase]
  const rev = r?.seen ? [sep, { t: 'rev ' + r.seen.revision, dim: true }] : []
  const head = spread(
    [label(u ? 'ultra pace' : 'auto mode', u ? 'ultra' : 'auto'), { t: st.glyph + ' ' + st.word, color: st.color, bold: true }, sep, { t: a.plan }, ...rev],
    [{ t: 'turn ' + a.turns + '/' + a.max + (a.burst ? ' · burst' : ''), dim: true }], cols)
  const done = r?.done ?? 0
  const total = r?.total ?? 0
  const cells = narrow ? 10 : cols < WIDE ? 16 : 24
  const steps: Line = [label('steps', 'steps'), ...(total ? bar(done, total, cells) : []), { t: (total ? ' ' : '') + done + '/' + (total || '?') }, ...(r?.step && phase !== 'done' ? [sep, { t: 'now: ', dim: true }, { t: r.step }] : [])]
  const gear: Line = u
    ? [label('gear', 'gear'), { t: gearText(u.gear), bold: true }, { t: ' · ' + u.models.floor + '..' + u.models.ceiling, dim: true }, sep, { t: 'phase ', dim: true }, { t: u.phase }]
    : [label('gear', 'gear'), { t: [r?.model, r?.effort].filter(Boolean).join(' ') || "the session's model", dim: !r?.model }]
  const check: Line = [label('check', 'check'), ...checksLine(a)]
  // A run that is not moving says why on the goal's line, so the height stays
  const reason = reasonOf(a, now)
  const goal: Line = reason ? [label(st.word, st.word.slice(0, 6)), { t: reason, color: st.color }]
    : u ? [label('goal', 'goal'), { t: u.goal }] : [label('goal', 'goal'), { t: 'the plan, one step per turn', dim: true }]
  return [head, goal, steps, gear, check].map(l => fit(l, cols))
}

/** The run's config, as it captured it at its start (key c): the models, the effort, the subagents, the reviews and the check limit, git and the finish, each from the run's own policy and gear */
export function configBlock(a: PaceAuto, cols: number): Line[] {
  const r = a.run
  const u = a.ultra
  const p = r?.policy
  const label = (t: string): Seg => ({ t: '  ' + t.padEnd(10), dim: true })
  const lines: Line[] = [[{ t: 'config', bold: true }, { t: '      captured at the start of the run: a plan edit changes nothing for it', dim: true }]]
  if (u) lines.push([label('models'), { t: 'floor ' + u.models.floor + ' · main ' + u.gear.model + ' · ceiling ' + u.models.ceiling }])
  if (p) {
    lines.push([label('effort'), { t: p.effort.floor + '..' + p.effort.ceiling }])
    lines.push([label('subagents'), { t: p.subagents.allowed ? 'up to ' + p.subagents.max + (p.subagents.model ? ' on ' + p.subagents.model : '') : 'none' }])
    lines.push([label('reviews'), { t: 'every ' + p.reviewEvery + ' steps · after ' + p.checkFailLimit + ' failed checks in a row the run parks' }])
    lines.push([label('git'), { t: 'commit ' + p.git.commit + ' · push ' + p.git.push + (p.git.merge ? ' · merge into ' + p.git.merge.into : '') }, ...(u?.finish ? [{ t: '   finish: ' + u.finish + (u.finish === 'pace' ? ', on a pass of the goal check' : ', when the model says it is done'), dim: true }] : [])])
    if (p.overrides?.length) lines.push([label('started'), { t: p.overrides.join(' · ') }])
  } else lines.push([label('policy'), { t: 'the defaults: the plan says nothing of its own', dim: true }])
  return [...lines.map(l => fit(l, cols)), []]
}

/** The most step rows the step list draws: past it the steps done long ago, and the ones far ahead, fold into a line each */
const STEP_ROWS = 14

/** The step list (the window's key e): each step with its number, its state, its owner or agent, and the commit it was ticked at; the step under way kept in view */
export function stepsBlock(f: { plan?: { name: string; steps: readonly Step[] }; auto?: PaceAuto | null }, cols: number): Line[] {
  const steps = f.plan?.steps ?? []
  const head: Line = [{ t: 'steps', bold: true }, { t: '       ' + (f.plan?.name ?? 'no plan') + ' · ' + steps.filter(s => s.state === 'done').length + '/' + steps.length + ' done', dim: true }]
  if (!steps.length) return [head, [{ t: '  no steps yet', dim: true }], []]
  const fleet = f.auto?.run?.fleet
  const now = Math.max(0, steps.findIndex(s => s.state !== 'done'))
  const from = steps.length <= STEP_ROWS ? 0 : Math.max(0, Math.min(now - 3, steps.length - STEP_ROWS))
  const to = Math.min(steps.length, from + STEP_ROWS)
  const numW = String(steps.length).length
  // The who column as wide as its widest entry shown, the text taking what is left
  const whoOf = (s: Step) => (s.owner === 'user' ? 'you' : s.by ?? '')
  const whoW = Math.max(0, ...steps.slice(from, to).map(s => whoOf(s).length))
  const textW = Math.max(12, Math.min(56, cols - 6 - numW - (whoW ? whoW + 2 : 0) - 12))
  const row = (s: Step, i: number): Line => {
    const atFleet = fleet && (fleet.id === s.id || fleet.step === s.text)
    const state = s.state === 'done' ? null : atFleet ? (fleet.verifying ? 'verifying' : 'waiting on ' + fleet.use) : s.state === 'now' || i === now ? 'under way' : null
    // The timeline's glyphs: done, under way, at the fleet, ahead
    const glyph: Seg = s.state === 'done' ? { t: '✔', color: 'success' } : state === 'under way' ? { t: '◉', color: 'success' } : state ? { t: '◌', color: 'suggestion' } : { t: '○', dim: true }
    const who = whoOf(s)
    const text = [...s.text].length > textW ? [...s.text].slice(0, textW - 1).join('') + '…' : s.text
    return fit([{ t: '  ' }, glyph, { t: ' ' + String(i + 1).padStart(numW) + '  ' }, { t: text.padEnd(textW), bold: state === 'under way' }, ...(whoW ? [{ t: '  ' + who.padEnd(whoW), dim: !who }] : []), ...(state ? [{ t: '  ' + state, color: state === 'under way' ? 'success' : 'suggestion' }] : []), ...(s.commit ? [{ t: '  ' + s.commit, dim: true }] : [])], cols)
  }
  const lines: Line[] = [head]
  if (from > 0) lines.push([{ t: '  … ' + from + ' done', dim: true }])
  for (let i = from; i < to; i++) lines.push(row(steps[i]!, i))
  if (to < steps.length) lines.push([{ t: '  … ' + (steps.length - to) + ' more', dim: true }])
  return [...lines, []]
}
