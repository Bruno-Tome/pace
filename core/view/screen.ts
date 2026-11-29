// The window: the feed it draws from, its command bar, the keys and the clicks. Pure; times in ms.

import type { PaceWarmMode } from '../../types'
import type { Step } from '../plan.ts'
import { runsOut } from '../pacing/throttle.ts'
import { rowsOf, snapshotOf, type Row, type Snapshot } from '../pacing/model.ts'
import { clockAt } from '../format.ts'
import { gearText } from '../pacing/gearing.ts'
import { type Hit, type Line, MIN, type Seg, compact, toAnsi, width, wrapSegs } from './shared.ts'
import { planLines } from './plan.ts'
import { type PaneLayout, noUsage, quotaBlock, restLines } from './pane.ts'
import { modesLine } from './band.ts'

/**
 * The window's state: a snapshot, when the session wrote it, the plans' steps, what the buttons toggle, the plans a
 * run can start on and the last command's answer
 */
export type Feed = Snapshot & {
  at: number
  /** The plan the timeline shows; absent without a checklist */
  plan?: { name: string; steps: readonly Step[] }
  /** A second plan drawn beside it: the roadmap beside an ultra run's own plan */
  also?: { name: string; steps: readonly Step[] }
  /** What the band and status-line buttons toggle */
  prefs?: { band: boolean; line: boolean }
  /** Plan files a run can start on, the roadmap first */
  known?: readonly string[]
  /** The last command's answer, shown for 10 seconds from `at` */
  notice?: { id: number; text: string; at: number }
}

/**
 * What the window's keys chose: `focus` is the 1-based quota drawn alone, `picking` what a plan is being chosen
 * for (a run, or the timeline shown), `typing` the path typed for it, `scroll` the rows of the body scrolled past
 */
export type UiState = { focus?: number | undefined; picking?: 'auto' | 'ultra' | 'plan'; typing?: string; scroll?: number }

/**
 * A button: its key, its label and the command it sends; one with no command opens the plan picker. `on` lights it
 * while what it flips is on, `warn` while a run waits on you
 */
export type BarButton = { key: string; label: string; cmd?: string; on?: boolean; warn?: boolean }

/** The next warm mode along: off, compact, ping */
const WARM_NEXT: Record<PaceWarmMode, PaceWarmMode> = { off: 'compact', compact: 'ping', ping: 'off' }

/** The modes' buttons, each lit while what it flips is on; a paused run waits on you to resume or stop it */
function modeButtons(f: Feed): BarButton[] {
  const a = f.auto
  const mode = a?.ultra ? 'ultra' : 'auto'
  const run: BarButton[] = !a ? [{ key: 'a', label: 'auto…' }, { key: 'u', label: 'ultra…' }]
    : a.paused ? [{ key: 'a', label: 'resume', cmd: `${mode} resume`, warn: true }, { key: 'x', label: 'stop', cmd: `${mode} off`, warn: true }]
    : [{ key: mode[0]!, label: mode, cmd: `${mode} off`, on: true }, { key: 's', label: 'burst', cmd: `auto burst${a.burst ? ' off' : ''}`, on: !!a.burst }]
  const warm = f.warm ?? 'off'
  const band = f.prefs?.band ?? true
  const line = f.prefs?.line ?? true
  return [
    { key: 'p', label: 'on pace', cmd: f.onPace ? 'off' : 'on', on: !!f.onPace },
    { key: 'w', label: warm === 'off' ? 'warm' : `warm ${warm}`, cmd: `warm ${WARM_NEXT[warm]}`, on: warm !== 'off' },
    { key: 'b', label: 'band', cmd: band ? 'hide' : 'show', on: band },
    { key: 'l', label: 'status line', cmd: `line ${line ? 'off' : 'on'}`, on: line },
    ...run,
  ]
}

/** The commands that flip nothing: one with no command opens the plan picker */
const COMMANDS: readonly BarButton[] = [
  { key: 'r', label: 'refresh', cmd: 'refresh' },
  { key: 't', label: 'timeline', cmd: 'timeline' },
  { key: 'f', label: 'plan…' },
  { key: 'v', label: 'preview', cmd: 'ultra preview' },
  { key: 'i', label: 'pane', cmd: 'pane' },
  { key: 'm', label: 'window', cmd: 'window' },
]

/** Every button the window's keys reach outside the picker */
const buttons = (f: Feed): BarButton[] => [...modeButtons(f), ...COMMANDS]

/** What each run of the picker starts on the plan chosen */
const PICKING: Record<NonNullable<UiState['picking']>, string> = { auto: 'Start auto mode on:  ', ultra: 'Start ultra pace on:  ', plan: 'Show the timeline of:  ' }

/** The plan picker's buttons: the plans the session knows, a typed path, cancel */
const pickButtons = (f: Feed): BarButton[] => [
  ...(f.known ?? []).slice(0, 9).map((plan, i) => ({ key: String(i + 1), label: plan })),
  { key: 't', label: 'a path' },
  { key: '\x1b', label: 'cancel' },
]

const keyName = (key: string) => (key === '\x1b' ? 'esc' : key)

/**
 * Buttons laid out left to right in `cols` after `lead`, wrapping to rows indented under it: the rows, and each
 * button's place on them
 */
function buttonRows(list: readonly BarButton[], cols: number, lead: Seg | null): { lines: Line[]; hits: Hit[] } {
  const indent = lead ? width([lead]) : 0
  const lines: Line[] = [lead ? [lead] : []]
  const hits: Hit[] = []
  let used = indent
  for (const b of list) {
    const label = `[${keyName(b.key)}] ${b.label}`
    const w = [...label].length
    const gap = used > indent ? 2 : 0
    if (used > indent && used + gap + w > cols) {
      lines.push(indent ? [{ t: ' '.repeat(indent) }] : [])
      used = indent
    }
    const line = lines[lines.length - 1]!
    if (gap) line.push({ t: '  ' })
    const x = used + gap + 1
    if (b.on || b.warn) line.push({ t: label, color: b.warn ? 'warning' : 'success', bold: true })
    else line.push({ t: `[${keyName(b.key)}]`, color: 'suggestion', bold: true }, { t: ` ${b.label}` })
    hits.push({ x, y: lines.length, w, label, key: b.key })
    used = x - 1 + w
  }
  return { lines, hits }
}

/** Rows of buttons stacked, each button's place moved down past the rows above it */
function stack(groups: readonly { lines: Line[]; hits: Hit[] }[]): { lines: Line[]; hits: Hit[] } {
  const lines: Line[] = []
  const hits: Hit[] = []
  for (const g of groups) {
    hits.push(...g.hits.map(h => ({ ...h, y: lines.length + h.y })))
    lines.push(...g.lines)
  }
  return { lines, hits }
}

/** A row's label in the command bar: `on`, `off`, `do` */
const barLead = (t: string): Seg => ({ t: t.padEnd(6), dim: true })

/**
 * The command bar: the picker while a plan is being chosen, the typed path while one is typed, else three rows of
 * buttons: the modes on, the modes off, and the commands
 */
function commandBar(f: Feed, ui: UiState, cols: number, charted: number): { lines: Line[]; hits: Hit[] } {
  if (ui.typing != null) {
    return { lines: [[{ t: 'plan file: ', dim: true }, { t: ui.typing, bold: true }, { t: '▏', color: 'suggestion' }, { t: `   enter ${ui.picking === 'plan' ? 'shows' : 'starts'} · esc cancels`, dim: true }]], hits: [] }
  }
  if (ui.picking) return buttonRows(pickButtons(f), cols, { t: PICKING[ui.picking], bold: true })
  const modes = modeButtons(f)
  const on = modes.filter(b => b.on || b.warn)
  const focus: BarButton[] = ui.focus != null ? [{ key: String(ui.focus), label: 'all' }] : charted > 1 ? [{ key: `1–${charted}`, label: 'focus' }] : charted ? [{ key: '1', label: 'focus' }] : []
  return stack([
    on.length ? buttonRows(on, cols, barLead('on')) : { lines: [[barLead('on'), { t: 'nothing', dim: true }]], hits: [] },
    buttonRows(modes.filter(b => !b.on && !b.warn), cols, barLead('off')),
    buttonRows([...COMMANDS, ...focus, { key: 'q', label: 'quit', cmd: 'quit' }], cols, barLead('do')),
  ])
}

/** Terminals at least this wide draw the charts two to a row */
const TWO_COLUMNS = 180

/** Terminals at least this wide draw two plans side by side */
const TWO_PLANS = 120

/** Seconds a command's answer stays under the title */
const NOTICE_MS = 10_000

/** The run under way with its figures; nothing without one, the buttons saying which modes are on */
function modesBlock(f: Feed, now: number, cols: number): Line[] {
  const a = f.auto
  const label = (t: string): Seg => ({ t: `${t}  `, dim: true })
  const sep: Seg = { t: ' · ', dim: true }
  const out: Line[] = []
  if (!a) return out
  const u = a.ultra
  const where: Seg = a.paused ? { t: '⏸ paused · ', color: 'warning', bold: true }
    : a.heldUntil != null ? { t: `⏸ held until ${clockAt(a.heldUntil, a.heldUntil - now >= 86400_000)} · `, color: 'warning', bold: true }
    : { t: '▶ ', color: 'success', bold: true }
  const turn: Seg = { t: `${a.plan} · turn ${a.turns}/${a.max}${a.burst ? ' · burst' : ''}${a.why && a.heldUntil != null ? ` · ${a.why}` : ''}`, dim: true }
  out.push(...wrapSegs([label(u ? 'ultra pace' : 'auto mode'), where, turn], cols))
  if (u) {
    out.push(...wrapSegs([label('goal'), { t: u.goal }], cols))
    out.push(...wrapSegs([label('gear'), { t: gearText(u.gear), bold: true }, { t: ` · ${u.models.floor}..${u.models.ceiling}`, dim: true }, sep, label('phase'), { t: u.phase }, { t: u.fanout ? ` · ${u.fanout.reported?.length ?? 0} of ${u.fanout.agentIds.length} subagents reported` : '', dim: true }], cols))
    if (u.check) out.push(...wrapSegs([label('check'), { t: u.check }, { t: u.checkFails ? ` · failed ${u.checkFails}×` : '', color: 'warning' }], cols))
  }
  out.push([])
  return out
}

/** The plans' timelines under the charts: two side by side on a wide terminal, else one under the other; nothing without a checklist */
export function planBlock(f: Feed, now: number, cols: number): Line[] {
  const plans = [f.plan, f.also].filter((p): p is NonNullable<Feed['plan']> => !!p && Array.isArray(p.steps) && p.steps.length > 0)
  if (!plans.length) return []
  const lines = (p: NonNullable<Feed['plan']>, w: number) => planLines(p.steps, { plan: p.name, auto: f.auto?.plan === p.name ? f.auto : null, cols: w, now, rows: PLAN_ROWS })
  if (plans.length === 2 && cols >= TWO_PLANS) return [[{ t: 'Plan', bold: true }], ...sideBySide(lines(plans[0]!, pairWidth(cols)), lines(plans[1]!, pairWidth(cols)), pairWidth(cols)), []]
  return plans.flatMap(p => [[{ t: 'Plan', bold: true }], ...lines(p, cols), []])
}

/** Rows the window gives a plan's timeline */
const PLAN_ROWS = 12

/** The fewest rows a chart is drawn in: past them the body scrolls instead */
const CHART_MIN = 6

/** Rows PgUp and PgDn scroll */
const PAGE = 10

/**
 * The window, `cols` by at most `rows`: a title with the figures' age, the run's row, the last command's answer and
 * the command bar, fixed at the top; under them the body, scrolled by `ui.scroll`: the run under way, the charts (two
 * to a row on a wide terminal, as tall as the rows left allow, the plans never squeezing them), the plans, the
 * prompting rate, the cache and the suggestions. In ANSI, with each button's place on the screen and the scroll as
 * drawn, held to the body's end. A focused quota is drawn alone, its chart taking every row.
 */
export function screenOf(f: Feed, now: number, cols: number, rows: number, ui: UiState = {}): { text: string; hits: Hit[]; scroll: number } {
  const charted = chartedOf(f, now)
  const above = aboveBar(f, now, cols)
  const bar = commandBar(f, ui, cols, charted.length)
  const head: Line[] = [...above, ...bar.lines, []]
  const room = Math.max(1, rows - head.length)
  const lines = splitBody(f, now, cols, room, ui)
  // What does not fit scrolls, its last row saying how much is left either way
  const over = lines.length > room
  const shown = over ? room - 1 : room
  const scroll = over ? Math.min(Math.max(0, ui.scroll ?? 0), lines.length - shown) : 0
  const below = lines.length - scroll - shown
  const more: Line = [{ t: `${scroll ? '↑' : ' '}${below > 0 ? '↓' : ' '} ${below > 0 ? `${below} more rows` : 'the end'} · ↑↓ PgUp PgDn or the wheel scroll`, dim: true }]
  const all = [...head, ...lines.slice(scroll, scroll + shown), ...(over ? [more] : [])].slice(0, rows)
  return { text: all.map(l => toAnsi(clip(l, cols))).join('\n'), hits: bar.hits.map(h => ({ ...h, y: above.length + h.y })), scroll }
}

/** The quotas the split charts and a digit focuses, nine at most */
const chartedOf = (f: Feed, now: number): Row[] => rowsOf(f.samples, now).filter(r => r.view.kind === 'pace').slice(0, 9)

/** What the split draws over its command bar: a title with the figures' age, the run's row, the last command's answer */
function aboveBar(f: Feed, now: number, cols: number): Line[] {
  const age = Math.max(0, now - f.at)
  const title: Line = [{ t: 'Pace', bold: true }, { t: `  · updated ${age < MIN ? 'just now' : `${compact(age / 1000)} ago`}`, dim: true }]
  const modes = splitModes(f, now)
  const notice = f.notice && now - f.notice.at < NOTICE_MS ? wrapSegs([{ t: '› ', color: 'suggestion' }, { t: f.notice.text }], cols) : []
  return [title, ...(modes ? [modes] : []), ...notice]
}

/**
 * The split's body in `room` rows: the run under way, the charts (two to a row when wide, sharing the rows the rest
 * but the plans leaves), the plans, the prompting rate, the cache and the suggestions; a focused quota alone, its
 * chart taking every row
 */
function splitBody(f: Feed, now: number, cols: number, room: number, ui: UiState, svg = false): Line[] {
  const charted = chartedOf(f, now)
  const focused = ui.focus != null ? charted[ui.focus - 1] : undefined
  const layout = (w: number, h: number): PaneLayout => ({ cols: w, chartWidth: Math.max(16, w - 6), chartHeight: () => h, keyed: true, svg })
  if (focused) return quotaBlock(f, focused, layout(cols, Math.max(4, room - quotaBlock(f, focused, layout(cols, 0)).length)))
  const two = cols >= TWO_COLUMNS && charted.length > 1 && !svg
  const colW = two ? Math.floor((cols - 3) / 2) : cols
  const chartRows = two ? Math.ceil(charted.length / 2) : charted.length
  // The charts share what the rest but the plans leaves, each between CHART_MIN and 16 rows; the plans scroll in under them.
  // Pictures are not paired: one line cannot hold two
  const body = (h: number, plans: boolean): Line[] => {
    const blocks = rowsOf(f.samples, now).map(row => quotaBlock(f, row, layout(colW, h)))
    const top = two && !svg ? pairs(blocks, colW) : blocks.flat()
    return [...modesBlock(f, now, cols), ...(blocks.length ? top : noUsage(true)), ...(plans ? planBlock(f, now, cols) : []), ...restLines(f, now, layout(cols, h))]
  }
  const fixed = body(0, false).length
  return body(Math.max(CHART_MIN, Math.min(16, Math.floor((room - fixed) / Math.max(1, chartRows)))), true)
}

/** A row of the split's command bar, for a surface that draws its own buttons: what it holds, and its buttons */
export type BarRow = { lead: 'on' | 'off' | 'do'; buttons: BarButton[] }

/** The split in parts, for a surface that draws its own buttons and fields, and scrolls and closes its own pane */
export type SplitParts = {
  /** The title, the run's row and the last command's answer */
  above: Line[]
  /** The modes on, the modes off and the commands; empty while a plan is picked */
  bar: BarRow[]
  /** What a plan is being picked for, said before the picker; absent while none is */
  picking?: string
  /** The plans a run can start on, the roadmap first */
  known: readonly string[]
  body: Line[]
}

/**
 * The split for a pane `cols` wide with `rows` to show it in: the bar as buttons without the window's own (quit, the
 * pane), a digit for each quota the split charts, or `all` back from the one focused; the charts as SVG under `svg`
 */
export function splitParts(f: Feed, now: number, cols: number, rows: number, ui: UiState = {}, svg = false): SplitParts {
  const charted = chartedOf(f, now)
  const modes = modeButtons(f)
  const focus: BarButton[] = ui.focus != null ? [{ key: String(ui.focus), label: 'all' }] : charted.map((r, i) => ({ key: String(i + 1), label: r.short }))
  const bar: BarRow[] = ui.picking ? [] : [
    { lead: 'on', buttons: modes.filter(b => b.on || b.warn) },
    { lead: 'off', buttons: modes.filter(b => !b.on && !b.warn) },
    { lead: 'do', buttons: [...COMMANDS.filter(b => b.key !== 'i'), ...focus] },
  ]
  const above = aboveBar(f, now, cols)
  return {
    above, bar, known: f.known ?? [],
    ...(ui.picking ? { picking: PICKING[ui.picking].trim() } : {}),
    body: splitBody(f, now, cols, Math.max(1, rows - above.length - bar.length - 1), ui, svg),
  }
}

/** The window as text alone */
export const screen = (f: Feed, now: number, cols: number, rows: number, ui: UiState = {}): string => screenOf(f, now, cols, rows, ui).text

/** The modes row under the window's title, saying so while on pace mode thinks one effort level lighter */
function splitModes(f: Feed, now: number): Line | null {
  const lighter = f.onPace && runsOut(snapshotOf(f, now))
  return modesLine(f, now, lighter ? [{ t: ' · effort a level lighter', color: 'warning' }] : [], true)
}

/**
 * What a key pressed in the window does: while a path is typed, it edits it (enter starts the run on it, esc
 * cancels); while a plan is picked, a digit starts the run on that plan, t starts typing, esc cancels; else a
 * digit focuses a quota (again shows all), the arrows and PgUp/PgDn scroll the body, a button's key sends its
 * command or opens the picker, q quits
 */
export function press(ui: UiState, key: string, f: Feed): { ui: UiState; send?: string; quit?: true } {
  if (ui.typing != null) {
    if (key === '\x1b') return { ui: {} }
    if (key === '\r' || key === '\n') return picked(ui, ui.typing)
    if (key === '\x7f' || key === '\b') return { ui: { ...ui, typing: ui.typing.slice(0, -1) } }
    return key.length === 1 && key >= ' ' ? { ui: { ...ui, typing: ui.typing + key } } : { ui }
  }
  if (ui.picking) {
    if (key === '\x1b' || key === 'q') return { ui: {} }
    if (key === 't') return { ui: { ...ui, typing: '' } }
    const plan = /^[1-9]$/.test(key) ? (f.known ?? [])[Number(key) - 1] : undefined
    return plan ? { ui: {}, send: `${ui.picking} ${plan}` } : { ui }
  }
  const by = key === '\x1b[B' ? 1 : key === '\x1b[A' ? -1 : key === '\x1b[6~' ? PAGE : key === '\x1b[5~' ? -PAGE : 0
  if (by) return { ui: { ...ui, scroll: Math.max(0, (ui.scroll ?? 0) + by) } }
  if (key === 'q' || key === 'Q' || key === '\x03') return { ui: {}, quit: true }
  if (/^[1-9]$/.test(key)) return { ui: { ...ui, focus: ui.focus === Number(key) ? undefined : Number(key) } }
  const b = buttons(f).find(x => x.key === key)
  if (!b) return { ui }
  if (b.cmd) return { ui, send: b.cmd }
  return { ui: { ...ui, picking: key === 'u' ? 'ultra' : key === 'f' ? 'plan' : 'auto' } }
}

/** A plan chosen in the picker, by its path: the command that starts the run on it or shows its timeline; a blank path cancels */
export function picked(ui: UiState, plan: string): { ui: UiState; send?: string } {
  return plan.trim() ? { ui: {}, send: `${ui.picking ?? 'auto'} ${plan.trim()}` } : { ui: {} }
}

/** The key of the button at column `x`, row `y` (1-based); none off every button */
export function click(hits: readonly Hit[], x: number, y: number): string | undefined {
  const key = hits.find(h => h.y === y && x >= h.x && x < h.x + h.w)?.key
  return key?.startsWith('1–') ? '1' : key
}

/** Blocks two to a row, the left one padded to `colW` columns */
function pairs(blocks: readonly Line[][], colW: number): Line[] {
  const out: Line[] = []
  for (let i = 0; i < blocks.length; i += 2) {
    const l = blocks[i]!
    const r = blocks[i + 1] ?? []
    for (let j = 0; j < Math.max(l.length, r.length); j++) {
      const left = clip(l[j] ?? [], colW)
      out.push([...left, { t: ' '.repeat(colW - width(left) + 3) }, ...(r[j] ?? [])])
    }
  }
  return out
}

/** A line cut to `cols` columns */
function clip(line: Line, cols: number): Line {
  const out: Line = []
  let left = cols
  for (const s of line) {
    if (left <= 0) break
    const chars = [...s.t]
    out.push(chars.length <= left ? s : { ...s, t: chars.slice(0, left).join('') })
    left -= chars.length
  }
  return out
}

/** The gap between two plans drawn side by side */
const PAIR_GAP = '   '

/** Two columns of lines side by side: each left line padded to `width`, a gap, the right line; the longer runs on alone */
export function sideBySide(left: readonly Line[], right: readonly Line[], width: number): Line[] {
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => {
    const l = left[i] ?? []
    const pad = Math.max(0, width - l.reduce((n, s) => n + [...s.t].length, 0))
    return [...l, { t: ' '.repeat(pad) + PAIR_GAP }, ...(right[i] ?? [])]
  })
}

/** How wide each of two plans is drawn in `cols` */
export const pairWidth = (cols: number) => Math.max(20, Math.floor((cols - PAIR_GAP.length) / 2))
