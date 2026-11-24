// Every drawing as lines of styled segments: the band above the prompt, the status-line row, the pane and the
// full-screen window. The hooks module turns a line into Text elements, the window and the status line into ANSI.
// Pure; times in ms.

import { activityChips, activityQuery, METRIC_NAME, RANGE_NAME, type ActivityQuery, type ActivityResult, type ActivityRow, type Metric } from './activity.ts'
import type { Accounts } from './account.ts'
import type { ChipRow } from './chips.ts'
import { DIM_NAME } from './dims.ts'
import type { PaceAuto, PaceCacheInfo, PacePrefs, PaceRun, PaceWarmMode } from '../types'
import { cacheLeft, formatTokens, formatUsd, nextCost, ttlSeconds, type Suggestion } from './cache.ts'
import { chart, chartSvg, type Layer } from './chart.ts'
import { seenChecks } from './checks.ts'
import type { Step } from './plan.ts'
import { runsOut } from './throttle.ts'
import { adviceOf, bandRows, isFable, ratedOf, rowsOf, snapshotOf, verdictOf, worstOf, type Row, type Snapshot } from './model.ts'
import * as Q from './quota.ts'
import { bar, budgetText, buckets, rateText, scoreText, sparkline, type Cell, type RateVerdict } from './rate.ts'
import { spentWindows } from './estimate.ts'
import { sessionsOf, usdPerHour, usdPerPrompt } from './spend.ts'
import { gearText, notchName } from './gearing.ts'
import type { FleetAgent, FleetRow } from './host.ts'
import type { Headroom } from './throttle.ts'

const MIN = 60_000

/**
 * A run of styled text. For the band's animation, `bar` marks a bar's cells and `pulse` a warning that blinks; for
 * the plan's, `spin` marks the node of the step under way, `flow` the line into it and `pop` the step done last.
 * `whole` keeps a run on one row when its line wraps.
 */
export type Seg = { t: string; color?: string; dim?: boolean; bold?: boolean; bar?: boolean; pulse?: boolean; spin?: boolean; flow?: boolean; pop?: boolean; whole?: boolean; aura?: boolean; svg?: Drawing }

/** A picture in place of a line, for a surface that draws SVG: its markup, what it says, its height in pixels */
export type Drawing = { source: string; alt: string; height: number }
export type Line = Seg[]

const compact = (seconds: number) => Q.formatDuration(seconds).replace(/ /g, '')
const pctOf = (x: number) => Math.round(x * 100)
/** A quota's use as text, `~` before it when the host estimated it from its spend */
const usedOf = (row: Row, used: number) => `${row.reading?.estimated ? '~' : ''}${pctOf(used)}%`
const width = (segs: readonly Seg[]) => segs.reduce((n, x) => n + [...x.t].length, 0)

// ----------------------------------------------------------------------
// Colours
// ----------------------------------------------------------------------

const STATUS_COLOR: Record<Q.Status, string> = {
  under: 'success',
  onPace: 'text',
  over: 'warning',
  gassedOut: 'error',
  early: 'subtle',
}

function quotaColor(key: string): string {
  if (key === 'five_hour') return 'suggestion'
  if (isFable(key)) return 'merged'
  return 'ide'
}

const LEVEL: Record<RateVerdict['level'], { mark: string; color: string; word: string }> = {
  idle: { mark: '·', color: 'subtle', word: 'idle' },
  ok: { mark: '●', color: 'success', word: 'steady' },
  brisk: { mark: '▲', color: 'warning', word: 'brisk' },
  burst: { mark: '▲', color: 'warning', word: 'burst' },
  fast: { mark: '▲▲', color: 'error', word: 'too fast' },
}

/** A quota over pace with no per-prompt cost yet: rated `fast`, but nothing says the rate runs it out, so it is drawn calm */
const OVER_PACE = { mark: '▲', color: 'warning', word: 'over pace' }

const uncosted = (v: RateVerdict) => v.level === 'fast' && v.pctAtReset == null && v.emptyIn == null

/** How a rate is drawn: its level's mark, color and word, or over pace while a fast rate has no cost behind it */
const levelLook = (v: RateVerdict) => (uncosted(v) ? OVER_PACE : LEVEL[v.level])

const SUGGESTION_COLOR: Record<Suggestion['level'], string> = { urgent: 'error', warn: 'warning', info: 'suggestion' }

const LAYER_COLOR: Record<Layer, string | undefined> = { actual: undefined, projection: 'warning', ideal: 'subtle', empty: undefined }

/** The semantic colours as CSS colours, for an SVG: mid-tones that read on a light or a dark page */
const CSS: Record<string, string> = {
  success: '#3fb950', warning: '#d29922', error: '#f85149', text: '#8b949e', subtle: '#8b949e', suggestion: '#4c8dff', merged: '#a371f7', ide: '#2fb5a8',
}

/** Pixels an SVG chart takes across a cell and down a row of the braille one it stands for */
const CELL_PX = { width: 8, height: 18 }

const ANSI: Record<string, string> = {
  success: '32', warning: '33', error: '31', text: '37', subtle: '90', suggestion: '34', merged: '35', ide: '36',
}

/** A line as ANSI-coloured text, for a status-line command or a terminal of its own */
export function toAnsi(segs: readonly Seg[]): string {
  return segs
    .map(s => {
      const codes = [s.bold && '1', s.dim && '2', s.color && ANSI[s.color]].filter(Boolean)
      return codes.length ? `\x1b[${codes.join(';')}m${s.t}\x1b[0m` : s.t
    })
    .join('')
}

// ----------------------------------------------------------------------
// Pieces of a row
// ----------------------------------------------------------------------

function barSegs(cells: readonly Cell[], key: string, status: Q.Status): Seg[] {
  const fill = status === 'gassedOut' ? 'error' : quotaColor(key)
  const look = (k: Cell['kind']): Seg => {
    switch (k) {
      case 'used': return { t: '█', color: fill }
      case 'ahead': return { t: '█', color: status === 'gassedOut' ? 'error' : 'warning' }
      case 'margin': return { t: '░', color: 'success' }
      case 'tick': return { t: '│', color: 'text' }
      case 'empty': return { t: '░', dim: true }
    }
  }
  const runs: { kind: Cell['kind']; n: number }[] = []
  for (const c of cells) {
    const last = runs[runs.length - 1]
    if (last?.kind === c.kind) last.n += 1
    else runs.push({ kind: c.kind, n: 1 })
  }
  return runs.map(r => {
    const l = look(r.kind)
    return { ...l, t: l.t.repeat(r.n), bar: true }
  })
}

/** A quota in one row: label, bar, percent used, status and the time to reset */
function quotaLine(row: Row, labelW: number, barWidth: number, wide: boolean, packed = false): Line {
  const out: Line = [{ t: `${row.short.padEnd(labelW)} `, dim: true }]
  if (row.view.kind !== 'pace') return [...out, { t: Q.viewSummary(row.view), dim: true }]
  const p = row.view.pace
  const status = p.status
  if (barWidth > 0) out.push(...barSegs(bar(p.used, p.elapsed, barWidth), row.key, status), { t: ' ' })
  out.push({ t: packed ? usedOf(row, p.used) : usedOf(row, p.used).padStart(4), color: STATUS_COLOR[status], bold: true })
  out.push({ t: ` ${packed ? Q.statusLabel(status) : Q.statusLabel(status).padEnd(11)}`, color: STATUS_COLOR[status] })
  if (wide) out.push({ t: ` ↻ ${compact(p.resetIn).padEnd(6)}`, dim: true })
  return out
}

/**
 * Where the rate takes a quota: when it runs out, if before the reset, else the percent it lands at by the reset
 * (`→ 71% at reset`). Null until a prompt's cost is known.
 */
function landingText(v: RateVerdict, wide: boolean): string | null {
  if (v.emptyIn != null && v.resetIn != null && v.emptyIn < v.resetIn) return `out in ${compact(v.emptyIn)}`
  if (v.pctAtReset == null) return null
  return `→ ${Math.round(v.pctAtReset)}%${wide ? ' at reset' : ''}`
}

/** The prompting rate against a quota, as where it takes the quota: idle, the percent at reset, or when it runs out */
function rateSegs(v: RateVerdict, wide: boolean): Seg[] {
  const l = LEVEL[v.level]
  const fast = v.level === 'fast'
  const out: Seg[] = [{ t: `${l.mark} `, color: l.color, pulse: fast }]
  if (v.level === 'idle') return [...out, { t: l.word, dim: true }]
  if (uncosted(v)) return [{ t: `${OVER_PACE.mark} `, color: OVER_PACE.color }, { t: OVER_PACE.word, color: OVER_PACE.color }, { t: ' · no cost yet', dim: true }]
  // A burst is the recent rate, not the window so far: say so, so it does not read against an under-pace status
  const landing = landingText(v, wide)
  if (v.level === 'burst' && landing) return [...out, { t: l.word, color: l.color }, { t: ' · ' }, { t: `${landing} at this rate`, bold: true }]
  out.push({ t: landing ?? `→ —${wide ? ' at reset' : ''}`, bold: true })
  if (fast) out.push({ t: ' too fast', color: 'error', bold: true, pulse: true })
  else if (v.level === 'burst' || v.level === 'brisk') out.push({ t: ` ${l.word}`, color: 'warning' })
  return out
}

/** Time left on the cache: minutes for an hour's TTL, minutes and seconds under five */
function clockLeft(seconds: number): string {
  if (seconds >= 300) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`
}

/** Tokens, and their dollars where the replies priced them: `≈18k tk · $0.03` */
const costText = (tokens: number, price: number | null | undefined) =>
  `≈${formatTokens(tokens)} tk${price != null ? ` · ${formatUsd(tokens * price)}` : ''}`

/** The cache in one row, as a quota's: label, a bar of the TTL left, the time left, the context and the next prompt's cost */
function cacheLine(cache: PaceCacheInfo | null, now: number, labelW: number, barWidth: number, wide: boolean, price?: number | null): Line {
  const out: Line = [{ t: `${'cache'.padEnd(labelW)} `, dim: true }]
  if (!cache) return [...out, { t: 'warms with the next reply', dim: true }]
  const left = cacheLeft(cache, now)
  const frac = left / ttlSeconds(cache.ttl)
  const color = left === 0 ? 'error' : frac < 0.25 ? 'warning' : 'success'
  if (barWidth > 0) {
    const n = Math.round(frac * barWidth)
    if (n) out.push({ t: '█'.repeat(n), color, bar: true })
    if (barWidth - n) out.push({ t: '░'.repeat(barWidth - n), dim: true, bar: true })
    out.push({ t: ' ' })
  }
  const cost = nextCost(cache.tokens, cache.ttl)
  out.push({ t: (left ? clockLeft(left) : 'cold').padStart(4), color, bold: true })
  out.push({ t: ` ${formatTokens(cache.tokens)} ctx`.padEnd(12), dim: true })
  if (wide) out.push(left ? { t: `next ${costText(cost.warm, price)}` } : { t: `next ${costText(cost.cold, price)}`, color: 'error' })
  return out
}

// ----------------------------------------------------------------------
// The band and the status line
// ----------------------------------------------------------------------

const SEP: Seg = { t: '  │  ', dim: true }

const usdOf = (usd: number) => `$${usd.toFixed(2)}`

/**
 * A host that estimates its quotas before it knows what a window holds: each window's spend since it opened and its
 * reset, then the dollars an hour, and when the percent comes
 */
function spendLines(s: Snapshot, now: number, wide: boolean): Line[] {
  const windows = spentWindows(s.spend ?? [], s.prompts, now)
  const labelW = Math.max(5, ...windows.map(w => Q.shortName(w.key).length))
  return [
    ...windows.map(w => [
      { t: `${Q.shortName(w.key).padEnd(labelW)} `, dim: true },
      { t: `${usdOf(w.usd)} spent`, bold: true },
      ...(wide && w.resetsAt != null ? [{ t: `  ↻ ${compact((w.resetsAt - now) / 1000)}`, dim: true }] : []),
    ]),
    [{ t: `${usdOf(usdPerHour(s.spend ?? [], now))}/h · % after a limit is reached`, dim: true }],
  ]
}

/** The band above the prompt: one row per quota with the prompting rate against it, then the cache with the top suggestion */
export function bandLines(s: Snapshot, now: number, cols: number): Line[] {
  const rows = rowsOf(s.samples, now)
  const shown = bandRows(rows, s.model, cols)
  const wide = cols >= 70
  const top = adviceOf(s, now)[0]
  const labelW = Math.max(5, ...shown.map(r => r.short.length))
  const advice: Line = top ? [{ t: `⚑ ${top.short}`, color: SUGGESTION_COLOR[top.level], pulse: top.level === 'urgent' }] : []
  // A host with no prompt cache keeps the row for the advice alone, and drops it when there is none
  const cacheRow = (barWidth: number): [Line, Line][] =>
    s.noCache ? (top ? [[[], advice]] : []) : [[cacheLine(s.cache, now, labelW, barWidth, wide, s.price), advice]]
  if (!shown.length && s.estimated) return spendLines(s, now, wide)
  if (!shown.length) {
    return columns([[[{ t: 'usage appears after the first reply', dim: true }], rateSegs(verdictOf(s, rows, now), wide)], ...cacheRow(0)])
  }
  const rated = ratedOf(s, rows, now, cols)
  const lay = (barWidth: number): [Line, Line][] => [
    ...rated.map(({ row, r }): [Line, Line] => [quotaLine(row, labelW, barWidth, wide), rateSegs(r, wide)]),
    ...cacheRow(barWidth),
  ]
  // The bar takes what the widest row's words leave, the bar's own trailing space included
  const room = cols - Math.max(...columns(lay(0)).map(width)) - 1
  const modes = modesLine(s, now)
  return [...columns(lay(room >= 8 ? Math.min(48, room) : 0)), ...(modes ? [modes] : [])]
}

/**
 * Auto mode's run or on pace mode, in a row under the band; none while both are off. `extra` goes after the mode's
 * own figures, before the command that turns it off: the `/pace` command, or under `keyed` the window's key for it.
 */
function modesLine(s: Snapshot, now: number, extra: readonly Seg[] = [], keyed = false): Line | null {
  const a = s.auto
  const mode = a?.ultra ? 'ultra' : 'auto'
  const hint = (cmd: string, key: string): Seg => ({ t: ` · ${keyed ? key : `/pace ${cmd}`}`, dim: true })
  const off = hint(`${mode} off`, `[${mode[0]}] off`)
  const ignoring = ignoringSegs(a)
  if (a?.paused) return [{ t: `${mode.padEnd(5)} ⏸ paused`, color: 'warning', bold: true }, { t: ` · ${a.plan}`, dim: true }, ...ignoring, ...extra, hint(`${mode} resume`, '[a] resume')]
  if (a?.heldUntil != null) {
    return [
      { t: `${mode.padEnd(5)} ⏸ held until ${Q.clockAt(a.heldUntil, a.heldUntil - now >= 86400_000)}`, color: 'warning', bold: true },
      { t: ` · ${a.why ?? ''}`, dim: true },
      ...ignoring,
      ...extra,
      off,
    ]
  }
  if (a?.ultra) {
    const u = a.ultra
    const tense = notchName(u.gear) === 'ease' || u.checkFails > 0
    return [
      { t: 'ultra ▶ ', color: tense ? 'warning' : 'success', bold: true, aura: true },
      { t: `${gearText(u.gear)} · turn ${a.turns}/${a.max}`, dim: true },
      ...ultraCheck(a),
      ...ignoring,
      ...extra,
      off,
    ]
  }
  if (a) return [{ t: 'auto  ▶ ', color: 'success', bold: true }, { t: `${a.plan} · turn ${a.turns}/${a.max}`, dim: true }, ...ignoring, ...extra, off]
  if (s.onPace) return [{ t: 'on pace ●', color: 'success' }, { t: ' compacts heavy contexts, keeps the cache warm', dim: true }, ...extra, hint('off', '[p] off')]
  return null
}

/** The models whose own weeks a run ignores, after its figures: ` · ignoring fable wk`; nothing while it ignores none */
const ignoringSegs = (a: PaceAuto | null | undefined): Seg[] => (a?.ignore?.length ? [{ t: ` · ignoring ${a.ignore.join(', ')} wk`, dim: true }] : [])

/** An ultra run's failed checks in a row, in the warning color; nothing while none failed */
const ultraCheck = (a: PaceAuto): Seg[] => (a.ultra?.checkFails ? [{ t: ` · check failed ${a.ultra.checkFails}×`, color: 'warning' }] : [])

/** Rows of [figures, rate or suggestion], the figures padded to one width so the separators stack in a column */
function columns(rows: readonly [Line, Line][]): Line[] {
  const left = Math.max(...rows.map(([l]) => width(l)))
  return rows.map(([l, r]) => [...l, ...(width(l) < left ? [{ t: ' '.repeat(left - width(l)) }] : []), SEP, ...r])
}

/** The status-line row: the band's quotas on one line, each with the rate scored against it, short bars */
export function statusRow(s: Snapshot, now: number, cols: number): Line {
  const rows = rowsOf(s.samples, now)
  const barWidth = cols >= 110 ? 14 : cols >= 85 ? 8 : 0
  const rated = ratedOf(s, rows, now, cols)
  if (!rated.length) return [{ t: 'usage appears after the first reply', dim: true }, SEP, ...rateSegs(verdictOf(s, rows, now), cols >= 70)]
  return rated.flatMap(({ row, r }, i) => [...(i ? [SEP] : []), ...quotaLine(row, row.short.length, barWidth, false, true), { t: ' ' }, ...rateSegs(r, false)])
}

/** Plain text of a drawn line */
const plainOf = (l: Line) => l.map(x => x.t).join('')

/** The status-line entry: each quota's percent and the band's own rate cell, in plain text */
export function lineText(s: Snapshot, now: number): string {
  const rows = rowsOf(s.samples, now)
  const rated = ratedOf(s, rows, now)
  if (!rated.length && s.estimated) return spentWindows(s.spend ?? [], s.prompts, now).map(w => `${Q.shortName(w.key)} ${usdOf(w.usd)}`).join(' │ ')
  const a = s.auto
  // An ultra run at work says its gear after the quotas
  const ultra = a?.ultra && !a.paused && a.heldUntil == null ? [`ultra · ${gearText(a.ultra.gear)}${plainOf(ultraCheck(a))}`] : []
  if (!rated.length) return [plainOf(rateSegs(verdictOf(s, rows, now), false)), ...ultra].join(' │ ')
  return [...rated.map(({ row, r }) => {
    const u = Q.viewUsed(row.view)
    return u == null ? `${row.short} —` : `${row.short} ${usedOf(row, u)} ${plainOf(rateSegs(r, false))}`
  }), ...ultra].join(' │ ')
}

// ----------------------------------------------------------------------
// The pane and the window
// ----------------------------------------------------------------------

/** A time on a chart's axis: the hour for a short window, the weekday, day of month and hour for a week */
function clock(at: number, W: number): string {
  const d = new Date(at)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return W > 86400 ? `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getDate()} ${hm}` : hm
}

/**
 * A window's burn-up chart: y-axis percents on the left, the braille plot, a time axis with the clock's tick; under
 * `svg` the plot and its axes as one picture, then the times
 */
function chartLines(s: Snapshot, row: Row, p: Q.Pace, w: number, h: number, svg = false): Line[] {
  const r = row.reading?.resetsAt
  const series = r == null ? null : Q.trajectoryOf(row.key, r, s.samples, row.window)
  if (svg) {
    const end = r ?? p.now + p.resetIn * 1000
    const from = clock(end - row.window * 1000, row.window)
    const to = clock(end, row.window)
    const width = (w + 5) * CELL_PX.width
    const height = h * CELL_PX.height
    const colors = { actual: CSS[quotaColor(row.key)]!, projection: CSS.warning!, ideal: CSS.subtle!, axis: CSS.subtle! }
    const source = chartSvg(series, p, { width, height, colors })
    const alt = `${row.name}: ${pctOf(p.used)}% used with ${pctOf(p.elapsed)}% of the window gone`
    return [[{ t: '', svg: { source, alt, height } }], [{ t: '     ' + from + ' '.repeat(Math.max(1, w - from.length - to.length)) + to, dim: true }]]
  }
  const gutter = (i: number) => (i === 0 ? '100%┤' : i === h - 1 ? '  0%┤' : i === Math.floor((h - 1) / 2) ? ' 50%┤' : '    │')
  const lines: Line[] = chart(series, p, w, h).map((runs, i) => [
    { t: gutter(i), dim: true },
    ...runs.map(run => {
      const color = run.layer === 'actual' ? quotaColor(row.key) : LAYER_COLOR[run.layer]
      return color ? { t: run.t, color } : { t: run.t }
    }),
  ])
  const tick = Math.min(w - 1, Math.floor(p.elapsed * w))
  const end = r ?? p.now + p.resetIn * 1000
  const from = clock(end - row.window * 1000, row.window)
  const to = clock(end, row.window)
  return [
    ...lines,
    [{ t: '    └' + '─'.repeat(tick) + '┴' + '─'.repeat(Math.max(0, w - tick - 1)), dim: true }],
    [{ t: '     ' + from + ' '.repeat(Math.max(1, w - from.length - to.length)) + to, dim: true }],
  ]
}

/** Words of `text` in lines of at most `w` columns, each after `lead` (the first) or as many spaces */
function wrapped(lead: Seg, text: string, w: number, seg: Omit<Seg, 't'> = {}): Line[] {
  const room = Math.max(10, w - [...lead.t].length)
  const out: string[] = []
  let cur = ''
  for (const word of text.split(' ')) {
    if (cur && [...cur].length + 1 + [...word].length > room) { out.push(cur); cur = word }
    else cur = cur ? `${cur} ${word}` : word
  }
  if (cur) out.push(cur)
  return out.map((t, i) => [i === 0 ? lead : { t: ' '.repeat([...lead.t].length) }, { ...seg, t }])
}

export type PaneLayout = {
  /** Columns the lines may take */
  cols: number
  /** Cells across a chart's plot */
  chartWidth: number
  /** Rows of a chart's plot, by quota */
  chartHeight: (row: Row) => number
  /** The /pace commands under it; the window has its own */
  prefs?: PacePrefs
  /** The window's keys named in place of the /pace commands they send */
  keyed?: boolean
  /** The charts drawn as SVG pictures, for a surface that draws them, in place of braille */
  svg?: boolean
}

export const chartHeight = (row: Row) => (row.window > 86400 ? 6 : 5)

/** One quota's block: its name and reset, its chart, its figures, a blank line */
function quotaBlock(s: Snapshot, row: Row, o: PaneLayout): Line[] {
  const head: Seg = { t: row.name, bold: true, color: quotaColor(row.key) }
  if (row.view.kind !== 'pace') return [[head], [{ t: Q.viewSummary(row.view), dim: true }], []]
  const p = row.view.pace
  const status = p.status
  const fc = Q.outlook(p)
  return [
    [head, { t: `  resets in ${Q.formatDuration(p.resetIn)}`, dim: true }],
    ...chartLines(s, row, p, o.chartWidth, o.chartHeight(row), o.svg),
    [
      { t: `${pctOf(p.used)}%`, bold: true, color: STATUS_COLOR[status] },
      { t: ` used · ${pctOf(p.elapsed)}% elapsed · `, dim: true },
      { t: Q.statusLabel(status), color: STATUS_COLOR[status] },
    ],
    ...wrapSegs([{ t: `${Q.paceSummary(p)}${fc ? ` · ${fc}` : ''}${p.ratio != null ? ` · ${p.ratio.toFixed(2)}× even pace` : ''}`, dim: true }], o.cols),
    [],
  ]
}

const LEGEND: Line = [
  { t: '⣿', color: 'text' }, { t: ' usage  ', dim: true },
  { t: '⠒⠂', color: 'warning' }, { t: ' projection  ', dim: true },
  { t: '⠊⠁', color: 'subtle' }, { t: ' even pace  ┴ now', dim: true },
]

/** No readings yet, and how to ask for them: the command, or under `keyed` the window's key */
const noUsage = (keyed = false): Line[] => [[{ t: `No usage yet: figures appear after the first reply, or ${keyed ? 'press r' : 'run /pace refresh'}.`, dim: true }], []]

/** The pane: every quota's chart and figures, the prompting rate against each, the cache, suggestions */
export function paneLines(s: Snapshot, now: number, o: PaneLayout): Line[] {
  const rows = rowsOf(s.samples, now)
  const out: Line[] = rows.length ? rows.flatMap(row => quotaBlock(s, row, o)) : noUsage(o.keyed)
  return [...out, ...restLines(s, now, o)]
}

/** Everything under the charts: their legend, the prompting rate, the cache, suggestions, the commands */
function restLines(s: Snapshot, now: number, o: PaneLayout): Line[] {
  const rows = rowsOf(s.samples, now)
  const v = verdictOf(s, rows, now)
  const out: Line[] = []
  const blank = () => out.push([])
  if (rows.some(r => r.view.kind === 'pace')) {
    if (!o.svg) out.push(...wrapSegs(LEGEND, o.cols))
    blank()
  }

  // Prompting: the rate, then against each quota, the worst one's advice last
  const rated = ratedOf(s, rows, now)
  const worst = worstOf(rated)?.row
  const labelW = Math.max(0, ...rated.map(q => q.row.short.length))
  const l = levelLook(v)
  out.push([{ t: 'Prompting', bold: true }])
  out.push(...wrapSegs([{ t: `${v.perHour} prompts/h`, bold: true }, { t: `  · ${v.last15} in the last 15m, every session`, dim: true }], o.cols))
  const spend = s.spend ?? []
  const sessions = sessionsOf(spend, now)
  if (v.usdPerHour != null) {
    const perPrompt = usdPerPrompt(spend, s.prompts, now)
    out.push(...wrapSegs([
      { t: rateText(v), bold: true },
      { t: `  · across ${sessions} session${sessions === 1 ? '' : 's'}${perPrompt != null ? ` · ${formatUsd(perPrompt)} a prompt` : ''}`, dim: true },
    ], o.cols))
  }
  for (const { row, r } of rated) {
    const ql = levelLook(r)
    const figures = [
      landingText(r, true) ?? 'lands —',
      r.costPerPrompt != null ? `~${r.costPerPrompt.toFixed(r.costPerPrompt < 1 ? 2 : 1)}% per prompt` : 'no per-prompt cost yet',
      budgetText(r) ? `budget ${budgetText(r)}` : '',
      r.emptyIn != null && r.resetIn != null && r.emptyIn < r.resetIn ? `out in ${compact(r.emptyIn)}` : '',
    ].filter(Boolean)
    out.push(...wrapSegs([{ t: `${row.short.padEnd(labelW)} `, dim: true }, { t: `${ql.mark} ${ql.word}`, color: ql.color, bold: true, whole: true }, { t: `  · ${figures.join(' · ')}`, dim: true }], o.cols))
  }
  const promptBuckets = buckets(s.prompts, now, Math.min(20, Math.max(4, o.cols - 28)), 15 * MIN)
  // Sized to the columns rather than wrapped: its leading blanks are the quiet quarter-hours
  out.push([{ t: sparkline(promptBuckets), color: l.color }, { t: `  prompts per 15m, last ${(promptBuckets.length * 15) / 60}h`, dim: true }])
  const advice = (() => {
    const name = worst ? Q.theName(worst.name) : 'the 5-hour window'
    const Name = name[0]!.toUpperCase() + name.slice(1)
    if ((v.level === 'fast' || v.level === 'burst') && v.emptyIn != null && v.resetIn != null) {
      const slow = budgetText(v) ? ` Slow to ≤${budgetText(v)}` : ''
      return v.level === 'fast'
        ? `At ${scoreText(v)} ${name} runs out in ${Q.formatDuration(v.emptyIn)}, ${Q.formatDuration(v.resetIn - v.emptyIn)} before it resets, and it is already over pace.${slow}.`
        : `A burst: at ${scoreText(v)} ${name} would run out in ${Q.formatDuration(v.emptyIn)}, though its average is on pace. Fine for a short run.${slow ? `${slow} if it keeps up.` : ''}`
    }
    if (v.level === 'fast') return `${Name} is ahead of the clock: ease off until it falls back under pace.`
    if (v.level === 'brisk' && budgetText(v)) return `Close to the budget of ${budgetText(v)} for ${name}.`
    if (rated.some(q => q.r.costPerPrompt == null)) return 'A per-prompt cost appears after 3 prompts and half an hour of readings.'
    return null
  })()
  if (advice) out.push(...wrapped({ t: '' }, advice, o.cols, { color: v.level === 'ok' || v.level === 'idle' ? 'subtle' : l.color }))
  blank()

  // Cache & tokens, where the host has a prompt cache
  if (!s.noCache) {
    out.push([{ t: 'Cache & tokens', bold: true }])
    const c = s.cache
    if (c) {
      const left = cacheLeft(c, now)
      const cost = nextCost(c.tokens, c.ttl)
      const size = c.window > 0 ? `${formatTokens(c.tokens)} of ${formatTokens(c.window)} (${Math.round((c.tokens / c.window) * 100)}%)` : formatTokens(c.tokens)
      const barWidth = Math.max(10, Math.min(40, o.cols - 34))
      out.push(...wrapSegs([
        ...cacheLine(c, now, 5, barWidth, false).map(x => ({ ...x, whole: true })),
        { t: left ? ` left of ${c.ttl}` : ` · lapsed ${Q.formatDuration((now - c.at) / 1000 - ttlSeconds(c.ttl))} ago`, dim: true },
      ], o.cols))
      const usd = (tokens: number) => (s.price != null ? ` (${formatUsd(tokens * s.price)})` : '')
      out.push(...wrapSegs([{ t: `context ${size} · next prompt ≈${formatTokens(cost.warm)} tk${usd(cost.warm)} warm, ≈${formatTokens(cost.cold)}${usd(cost.cold)} cold (${Math.round(cost.cold / Math.max(1, cost.warm))}×)`, dim: true }], o.cols))
    } else out.push([{ t: 'The cache timer starts with the next reply.', dim: true }])
    const warm = s.warm ?? 'off'
    out.push(...wrapSegs([{ t: 'warm mode ', dim: true }, warm === 'off' ? { t: 'off', dim: true } : { t: warm, color: 'success', bold: true }, { t: `  · ${warm === 'off' ? '' : 'acts under 10m left, while idle · '}${o.keyed ? '[w] steps it' : warm === 'off' ? '/pace warm compact | ping' : '/pace warm off'}`, dim: true }], o.cols))
    blank()
  }

  const advices = adviceOf(s, now)
  if (advices.length) {
    out.push([{ t: 'Suggestions', bold: true }])
    for (const x of advices.slice(0, 4)) out.push(...wrapped({ t: `${x.level === 'info' ? '•' : '⚑'} `, color: SUGGESTION_COLOR[x.level] }, x.text, o.cols))
    blank()
  }
  if (o.prefs) {
    out.push(...wrapSegs([{ t: `/pace refresh · /pace window · /pace ${o.prefs.onPace ? 'off' : 'on'} (on pace mode) · /pace auto <plan> · /pace ${o.prefs.band ? 'hide' : 'show'} band · /pace line ${o.prefs.line ? 'off' : 'on'}`, dim: true }], o.cols))
  }
  return out
}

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

const NO_STEPS = 'No checklist in this plan yet: write its steps as - [ ] items and auto mode ticks them off as it goes.'

/** What auto mode is doing on the plan, in a few words */
function runText(a: PaceAuto | null, now: number): Seg {
  if (!a) return { t: 'auto mode off', dim: true }
  if (a.paused) return { t: `paused · ${a.why ?? '/pace auto resume picks it back up'}`, color: 'warning' }
  if (a.heldUntil != null) return { t: `holding until ${Q.clockAt(a.heldUntil, a.heldUntil - now >= 86400_000)} · ${a.why ?? ''}`, color: 'warning' }
  if (a.waitingUntil != null) return { t: `${a.why ?? 'Waiting'} · until ${Q.clockAt(a.waitingUntil, false)}`, color: 'subtle' }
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

/**
 * Styled segments in lines of at most `room` columns, broken between words (a `whole` run is one word, its leading
 * spaces dropped at a break); a word longer than a line is cut, and no line starts with a space
 */
function wrapSegs(segs: readonly Seg[], room: number): Line[] {
  const out: Line[] = [[]]
  let used = 0
  const pieces = (s: Seg) => (s.whole ? (/^\s/.test(s.t) ? [s.t.match(/^\s+/)![0], s.t.trimStart()] : [s.t]) : s.t.split(/(\s+)/).filter(Boolean))
  for (const s of segs) {
    for (const piece of pieces(s)) {
      const space = /^\s/.test(piece)
      let chars = [...piece]
      if (space && (used === 0 || used + chars.length >= room)) continue
      if (!space && used > 0 && used + chars.length > room) {
        const last = out[out.length - 1]!
        if (last.length && /^\s+$/.test(last[last.length - 1]!.t)) last.pop()
        out.push([])
        used = 0
      }
      while (chars.length) {
        if (used >= room) { out.push([]); used = 0 }
        const take = chars.slice(0, room - used)
        out[out.length - 1]!.push({ ...s, t: take.join('') })
        used += take.length
        chars = chars.slice(take.length)
      }
    }
  }
  return out
}

/** A node's line wrapped to `cols`: its text's later rows under its first, on `rail`, the line down to the next node */
function wrapNode(line: Line, rail: Seg, cols: number): Line[] {
  const [indent, mark, gap, ...body] = line
  const rows = wrapSegs(body, Math.max(8, cols - 5))
  return rows.map((r, i) => (i ? [{ t: '  ' }, rail, { t: '  ' }, ...r] : [indent!, mark!, gap ?? { t: '  ' }, ...r]))
}

/** The steps from `lo` to `hi` drawn as a timeline, with folds for the steps either side of them */
function timeline(steps: readonly Step[], lo: number, hi: number, cols: number, marks?: RunMarks): Line[] {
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

/** A button on the screen: its label at column `x`, row `y` (both 1-based), `w` wide, and the key it stands for */
export type Hit = { x: number; y: number; w: number; label: string; key: string }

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
    : a.heldUntil != null ? { t: `⏸ held until ${Q.clockAt(a.heldUntil, a.heldUntil - now >= 86400_000)} · `, color: 'warning', bold: true }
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
function planBlock(f: Feed, now: number, cols: number): Line[] {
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

// ----------------------------------------------------------------------
// The fleet: every host's agents, by the provider they draw on
// ----------------------------------------------------------------------


const ROOM: Record<Headroom, Seg> = {
  push: { t: 'room to push', color: 'success' },
  cruise: { t: 'on pace', color: 'text' },
  ease: { t: 'ease off', color: 'warning' },
  hold: { t: 'hold off', color: 'error', bold: true },
}

/** A context this full is close to a compaction */
const CONTEXT_WARN = 80

/** What an agent is doing, where its host knows: the status its pane reports */
export type AgentStatus = 'working' | 'blocked' | 'done' | 'idle'

export const STATUS_LOOK: Record<AgentStatus, Partial<Seg>> = {
  working: { color: 'success' },
  blocked: { color: 'warning', bold: true },
  done: { color: 'text' },
  idle: { dim: true },
}

/**
 * An agent in one line: its host, its folder, its tmux pane, its context, its age once a minute old, and
 * what it is doing when the host says
 */
export function agentLine(a: FleetAgent, now: number, status?: AgentStatus): Line {
  const dot: Seg = { t: ' · ', dim: true }
  const folder = a.cwd.split('/').filter(Boolean).pop() ?? a.cwd
  const out: Line = [{ t: a.host, bold: true }, dot, { t: folder }]
  if (a.terminal) out.push(dot, { t: a.terminal, dim: true })
  if (a.context) {
    const pct = Math.round(a.context.percent)
    out.push(dot, { t: `ctx ${pct}%`, ...(pct >= CONTEXT_WARN ? { color: 'warning' } : { dim: true }) })
  }
  const age = Math.floor((now - a.at) / 1000)
  if (age >= 60) out.push(dot, { t: `${compact(age)} ago`, dim: true })
  if (status) out.push(dot, { t: status, ...STATUS_LOOK[status] })
  return out
}

/** One provider of the fleet: its name and the room it leaves, then its quotas as the band draws them */
export function providerLines(f: FleetRow, now: number, cols: number): Line[] {
  const indent: Seg = { t: '  ' }
  const rated = ratedOf(f.snapshot, rowsOf(f.snapshot.samples, now), now)
  const labelW = Math.max(5, ...rated.map(({ row }) => row.short.length))
  const wide = cols >= 70
  const lay = (barWidth: number) => columns(rated.map(({ row, r }): [Line, Line] => [[indent, ...quotaLine(row, labelW, barWidth, wide)], rateSegs(r, wide)]))
  const room = rated.length ? cols - Math.max(...lay(0).map(width)) - 1 : 0
  return [
    [{ t: f.name, bold: true }, { t: ' · ', dim: true }, ROOM[f.headroom]],
    ...(rated.length ? lay(room >= 8 ? Math.min(32, room) : 0) : [[indent, { t: 'no reading yet', dim: true }]]),
  ]
}

/** What the fleet says with no feed yet */
export const NO_FLEET: Line = [{ t: 'No agents yet: pace shows each one here once it reports', dim: true }]

/** The fleet: each provider, the one with the most room first, with its quotas as the band draws them and its agents */
export function fleetLines(fleet: readonly FleetRow[], now: number, cols: number): Line[] {
  if (!fleet.length) return [NO_FLEET]
  return fleet.flatMap((f, i): Line[] => [
    ...(i ? [[] as Line] : []),
    ...providerLines(f, now, cols),
    ...f.agents.map(a => [{ t: '  ' }, ...agentLine(a, now)]),
  ])
}

/** The pane's usual layout at `cols`: charts as wide as the room allows up to 72 cells, at their usual heights */
export const paneLayout = (cols: number, prefs?: PacePrefs): PaneLayout =>
  ({ cols, chartWidth: Math.max(16, Math.min(72, cols - 6)), chartHeight, ...(prefs ? { prefs } : {}) })

/** A pane `rows` tall: the charts grow to share the rows the rest leaves, each between its usual height and 16 rows */
export function fittedLayout(s: Snapshot, now: number, cols: number, rows: number, prefs?: PacePrefs): PaneLayout {
  const base = paneLayout(cols, prefs)
  const at = (h: number) => paneLines(s, now, { ...base, chartHeight: () => h }).length
  const fixed = at(0)
  const charts = at(1) - fixed
  if (charts <= 0) return base
  const h = Math.min(16, Math.floor((rows - fixed) / charts))
  return { ...base, chartHeight: (row: Row) => Math.max(chartHeight(row), h) }
}

// ----------------------------------------------------------------------
// Activity (.agents/decisions/0025-activity.md): stacked bars of a metric over a range, each group in its colour,
// a legend and every metric's total; and chips as text, each where a terminal can click it.
// ----------------------------------------------------------------------

/** Each group's colour, in order; `other` is subtle */
const SERIES = ['suggestion', 'success', 'merged', 'warning', 'ide', 'error', 'text']
const EIGHTHS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']

/** A measure short: 999, 1.2k, 4.2M, 3.4B; dollars with cents, or short past a thousand */
export function compactOf(v: number, metric: Metric): string {
  const one = (x: number) => x.toFixed(1).replace(/\.0$/, '')
  const short = (x: number) => (x < 1000 ? String(Math.round(x)) : x < 1e6 ? `${one(x / 1e3)}k` : x < 1e9 ? `${one(x / 1e6)}M` : `${one(x / 1e9)}B`)
  return metric === 'usd' ? (v < 1000 ? `$${v.toFixed(2)}` : `$${short(v)}`) : short(v)
}

const colourOf = (g: { value: string }, i: number) => (g.value === '…' ? 'subtle' : SERIES[i % SERIES.length]!)

/** Activity drawn in `cols` by up to `rows`: what it shows, the bars, their labels, the legend and the totals */
export function activityLines(r: ActivityResult, o: { cols: number; rows: number }): Line[] {
  const q = r.query
  const title: Line = [
    { t: `${METRIC_NAME[q.metric]} · ${RANGE_NAME[q.range]} · by ${DIM_NAME[q.by]}`, bold: true },
    { t: `  ${compactOf(r.total, q.metric)}`, color: 'success', bold: true },
  ]
  if (!r.groups.length) return [title, [], [{ t: 'No activity in this range: pick another, or fewer filters', dim: true }]]
  const sums = r.bins.map((_, i) => r.groups.reduce((n, g) => n + g.values[i]!, 0))
  const peak = Math.max(...sums)
  const axis = Math.max(compactOf(peak, q.metric).length, 1) + 1
  const plot = Math.max(8, o.cols - axis - 1)
  const n = r.bins.length
  // Each bar as wide as the room allows, a gap between them while there is room for one
  const step = Math.max(1, Math.floor(plot / n))
  const bar = step > 2 ? step - 1 : step
  const legend = legendLines(r, o.cols)
  const height = Math.max(3, Math.min(16, o.rows - 6 - legend.length))
  // A cell's colour: the group holding most of it; its block: how much of it the bar fills, in eighths
  const columns = r.bins.map((_, i) => {
    const fill = peak > 0 ? Math.round((sums[i]! / peak) * height * 8) : 0
    let at = 0
    const bounds = r.groups.map((g, k) => {
      at += g.values[i]!
      return { k, top: sums[i]! > 0 ? Math.round((at / sums[i]!) * fill) : 0 }
    })
    return { fill, bounds }
  })
  const out: Line[] = [title, []]
  for (let row = height - 1; row >= 0; row--) {
    const lo = row * 8
    const label = row === height - 1 ? compactOf(peak, q.metric) : row === 0 ? '0' : ''
    const line: Line = [{ t: `${label.padStart(axis - 1)} `, dim: true }, { t: '│', dim: true }]
    for (const c of columns) {
      const cell = Math.min(8, Math.max(0, c.fill - lo))
      if (!cell) {
        line.push({ t: ' '.repeat(step) })
        continue
      }
      // The group whose share covers the middle of the filled part of the cell
      const mid = lo + cell / 2
      const g = c.bounds.find(b => b.top >= mid) ?? c.bounds.at(-1)!
      line.push({ t: EIGHTHS[cell - 1]!.repeat(bar), color: colourOf(r.groups[g.k]!, g.k) }, ...(step > bar ? [{ t: ' ' }] : []))
    }
    out.push(line)
  }
  out.push([{ t: `${' '.repeat(axis)}└${'─'.repeat(Math.min(plot, n * step))}`, dim: true }])
  // Labels under the bars, as many as fit without touching
  let labels = ' '.repeat(axis + 1)
  r.bins.forEach((b, i) => {
    const x = axis + 1 + i * step
    if (x >= labels.length && x + b.label.length <= o.cols) labels = labels.padEnd(x) + b.label + ' '
  })
  out.push([{ t: labels.trimEnd(), dim: true }], [], ...legend, [], ...totalsLines(r, o.cols))
  return out
}

/** Each group's swatch, name, measure and share, wrapped to the width */
function legendLines(r: ActivityResult, cols: number): Line[] {
  const lines: Line[] = [[]]
  let used = 0
  r.groups.forEach((g, i) => {
    const share = r.total > 0 ? Math.round((g.total / r.total) * 100) : 0
    const item: Line = [{ t: '■ ', color: colourOf(g, i) }, { t: g.label }, { t: ` ${compactOf(g.total, r.query.metric)} ${share}%   `, dim: true }]
    const w = item.reduce((n, s) => n + [...s.t].length, 0)
    if (used && used + w > cols) {
      lines.push([])
      used = 0
    }
    lines.at(-1)!.push(...item)
    used += w
  })
  return lines.map(l => (l.length ? [...l.slice(0, -1), { ...l.at(-1)!, t: l.at(-1)!.t.trimEnd() }] : l))
}

/** Every metric's total over the range, with the filters, wrapped to the width */
function totalsLines(r: ActivityResult, cols: number): Line[] {
  const t = r.totals
  const parts = [
    `in ${compactOf(t.input, 'input')}`, `out ${compactOf(t.output, 'output')}`, `cache read ${compactOf(t.cacheRead, 'cacheRead')}`,
    `cache write ${compactOf(t.cacheWrite, 'cacheWrite')}`, `reasoning ${compactOf(t.reasoning, 'reasoning')}`, compactOf(t.usd, 'usd'),
    `${t.prompts} prompts`, `${t.replies} replies`,
  ]
  const out: string[] = ['']
  for (const p of parts) {
    const next = `${out.at(-1)}${out.at(-1) ? ' · ' : ''}${p}`
    if ([...next].length <= cols || !out.at(-1)) out[out.length - 1] = next
    else out.push(p)
  }
  return out.map(t => [{ t, dim: true }])
}

/**
 * Chips as text, a row's title then its chips, wrapped to the width; each chip a Hit keyed `group:value`, the one in
 * `focus` (its place across the rows) in brackets
 */
export function chipLines(rows: readonly ChipRow[], cols: number, focus?: number): { lines: Line[]; hits: Hit[] } {
  let place = 0
  const lines: Line[] = []
  const hits: Hit[] = []
  const title = Math.max(...rows.map(r => r.title.length)) + 2
  for (const r of rows) {
    let line: Line = [{ t: r.title.padEnd(title), dim: true }]
    let x = title
    for (const c of r.chips) {
      const label = place++ === focus ? `[${c.label}]` : ` ${c.label} `
      if (x + label.length > cols && x > title) {
        lines.push(line)
        line = [{ t: ' '.repeat(title) }]
        x = title
      }
      hits.push({ x: x + 1, y: lines.length + 1, w: label.length, label: c.label, key: `${c.group}:${c.value}` })
      line.push(c.on ? { t: label, bold: true, color: 'suggestion' } : { t: label, dim: true })
      x += label.length
    }
    lines.push(line)
  }
  return { lines, hits }
}

/**
 * Activity's whole screen for a terminal: its chips (the one in `focus` in brackets), then the chart in the rows left;
 * the chips' hits where they are drawn
 */
export function activityScreen(rows: readonly ActivityRow[], q: ActivityQuery, o: { cols: number; rows: number; now: number; zone: number; focus?: number; accounts?: Accounts }): { lines: Line[]; hits: Hit[]; chips: ChipRow[] } {
  const chips = activityChips(rows, q, o.accounts ? { accounts: o.accounts } : {})
  const top = chipLines(chips, o.cols, o.focus)
  const result = activityQuery(rows, q, o.now, { zone: o.zone, ...(o.accounts ? { accounts: o.accounts } : {}) })
  return { lines: [...top.lines, [], ...activityLines(result, { cols: o.cols, rows: o.rows - top.lines.length - 1 })], hits: top.hits, chips }
}
