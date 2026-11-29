// The charts pane: a chart and the figures under it, laid out for its width and height. Pure; times in ms.

import type { PacePrefs } from '../../types'
import { cacheLeft, nextCost, ttlSeconds } from '../pacing/cache.ts'
import { chart, chartSvg } from '../chart.ts'
import { adviceOf, ratedOf, rowsOf, verdictOf, worstOf, type Row, type Snapshot } from '../pacing/model.ts'
import * as Q from '../pacing/quota.ts'
import { formatDuration, formatTokens, formatUsd } from '../format.ts'
import { budgetText, buckets, rateText, scoreText, sparkline } from '../pacing/rate.ts'
import { sessionsOf, usdPerPrompt } from '../pacing/spend.ts'
import { CELL_PX, CSS, LAYER_COLOR, type Line, MIN, STATUS_COLOR, SUGGESTION_COLOR, type Seg, cacheLine, compact, landingText, levelLook, pctOf, quotaColor, wrapSegs } from './shared.ts'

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
export function quotaBlock(s: Snapshot, row: Row, o: PaneLayout): Line[] {
  const head: Seg = { t: row.name, bold: true, color: quotaColor(row.key) }
  if (row.view.kind !== 'pace') return [[head], [{ t: Q.viewSummary(row.view), dim: true }], []]
  const p = row.view.pace
  const status = p.status
  const fc = Q.outlook(p)
  return [
    [head, { t: `  resets in ${formatDuration(p.resetIn)}`, dim: true }],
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
export const noUsage = (keyed = false): Line[] => [[{ t: `No usage yet: figures appear after the first reply, or ${keyed ? 'press r' : 'run /pace refresh'}.`, dim: true }], []]

/** The pane: every quota's chart and figures, the prompting rate against each, the cache, suggestions */
export function paneLines(s: Snapshot, now: number, o: PaneLayout): Line[] {
  const rows = rowsOf(s.samples, now)
  const out: Line[] = rows.length ? rows.flatMap(row => quotaBlock(s, row, o)) : noUsage(o.keyed)
  return [...out, ...restLines(s, now, o)]
}

/** Everything under the charts: their legend, the prompting rate, the cache, suggestions, the commands */
export function restLines(s: Snapshot, now: number, o: PaneLayout): Line[] {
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
        ? `At ${scoreText(v)} ${name} runs out in ${formatDuration(v.emptyIn)}, ${formatDuration(v.resetIn - v.emptyIn)} before it resets, and it is already over pace.${slow}.`
        : `A burst: at ${scoreText(v)} ${name} would run out in ${formatDuration(v.emptyIn)}, though its average is on pace. Fine for a short run.${slow ? `${slow} if it keeps up.` : ''}`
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
        { t: left ? ` left of ${c.ttl}` : ` · lapsed ${formatDuration((now - c.at) / 1000 - ttlSeconds(c.ttl))} ago`, dim: true },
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
