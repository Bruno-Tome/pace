// The run dashboard: the run as the window draws it, from the feed's run (PaceAuto.run). The summary says the state in words and a glyph (never color
// alone), the goal, the steps against the plan, the turns against the cap, the gear and the check, in the same number of lines for every state of one width, so the charts
// under it do not move. Pure; times in ms.

import type { PaceAuto, PaceRun } from '../../types'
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

/** The run's state: its own phase, or for a run the feed carries without it, what the view fields say */
export function phaseOf(a: PaceAuto): Phase {
  if (a.run) return a.run.phase
  return a.paused ? 'paused' : a.heldUntil != null ? 'held' : a.waitingUntil != null ? 'waiting' : 'running'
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
  const check: Line = u?.check
    ? [label('check', 'check'), { t: u.check }, ...(u.checkFails ? [{ t: ' · failed ' + u.checkFails + '×', color: 'warning' }] : [])]
    : [label('check', 'check'), { t: u ? 'none' : 'auto mode runs no check', dim: true }]
  // A run that is not moving says why on the goal's line, so the height stays
  const reason = reasonOf(a, now)
  const goal: Line = reason ? [label(st.word, st.word.slice(0, 6)), { t: reason, color: st.color }]
    : u ? [label('goal', 'goal'), { t: u.goal }] : [label('goal', 'goal'), { t: 'the plan, one step per turn', dim: true }]
  return [head, goal, steps, gear, check].map(l => fit(l, cols))
}
