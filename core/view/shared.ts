// Shared by every view: a styled segment, a line, the colours and the pieces of a quota row. Pure; times in ms.

import type { PaceCacheInfo } from '../../types'
import { cacheLeft, nextCost, ttlSeconds, type Suggestion } from '../pacing/cache.ts'
import { type Layer } from '../chart.ts'
import { isFable, type Row } from '../pacing/model.ts'
import * as Q from '../pacing/quota.ts'
import { formatDuration, formatTokens, formatUsd } from '../format.ts'
import { bar, type Cell, type RateVerdict } from '../pacing/rate.ts'

export const MIN = 60_000

/**
 * A run of styled text. For the band's animation, `bar` marks a bar's cells and `pulse` a warning that blinks; for
 * the plan's, `spin` marks the node of the step under way, `flow` the line into it and `pop` the step done last.
 * `whole` keeps a run on one row when its line wraps.
 */
export type Seg = { t: string; color?: string; dim?: boolean; bold?: boolean; bar?: boolean; pulse?: boolean; spin?: boolean; flow?: boolean; pop?: boolean; whole?: boolean; aura?: boolean; svg?: Drawing }

/** A picture in place of a line, for a surface that draws SVG: its markup, what it says, its height in pixels */
export type Drawing = { source: string; alt: string; height: number }
export type Line = Seg[]

export const compact = (seconds: number) => formatDuration(seconds).replace(/ /g, '')
export const pctOf = (x: number) => Math.round(x * 100)
/** A quota's use as text, `~` before it when the host estimated it from its spend */
export const usedOf = (row: Row, used: number) => `${row.reading?.estimated ? '~' : ''}${pctOf(used)}%`
export const width = (segs: readonly Seg[]) => segs.reduce((n, x) => n + [...x.t].length, 0)

// ----------------------------------------------------------------------
// Colours
// ----------------------------------------------------------------------

export const STATUS_COLOR: Record<Q.Status, string> = {
  under: 'success',
  onPace: 'text',
  over: 'warning',
  gassedOut: 'error',
  early: 'subtle',
}

export function quotaColor(key: string): string {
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
export const levelLook = (v: RateVerdict) => (uncosted(v) ? OVER_PACE : LEVEL[v.level])

export const SUGGESTION_COLOR: Record<Suggestion['level'], string> = { urgent: 'error', warn: 'warning', info: 'suggestion' }

export const LAYER_COLOR: Record<Layer, string | undefined> = { actual: undefined, projection: 'warning', ideal: 'subtle', empty: undefined }

/** The semantic colours as CSS colours, for an SVG: mid-tones that read on a light or a dark page */
export const CSS: Record<string, string> = {
  success: '#3fb950', warning: '#d29922', error: '#f85149', text: '#8b949e', subtle: '#8b949e', suggestion: '#4c8dff', merged: '#a371f7', ide: '#2fb5a8',
}

/** Pixels an SVG chart takes across a cell and down a row of the braille one it stands for */
export const CELL_PX = { width: 8, height: 18 }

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
export function quotaLine(row: Row, labelW: number, barWidth: number, wide: boolean, packed = false): Line {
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
export function landingText(v: RateVerdict, wide: boolean): string | null {
  if (v.emptyIn != null && v.resetIn != null && v.emptyIn < v.resetIn) return `out in ${compact(v.emptyIn)}`
  if (v.pctAtReset == null) return null
  return `→ ${Math.round(v.pctAtReset)}%${wide ? ' at reset' : ''}`
}

/** The prompting rate against a quota, as where it takes the quota: idle, the percent at reset, or when it runs out */
export function rateSegs(v: RateVerdict, wide: boolean): Seg[] {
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
export function cacheLine(cache: PaceCacheInfo | null, now: number, labelW: number, barWidth: number, wide: boolean, price?: number | null): Line {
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

export const SEP: Seg = { t: '  │  ', dim: true }

/** Rows of [figures, rate or suggestion], the figures padded to one width so the separators stack in a column */
export function columns(rows: readonly [Line, Line][]): Line[] {
  const left = Math.max(...rows.map(([l]) => width(l)))
  return rows.map(([l, r]) => [...l, ...(width(l) < left ? [{ t: ' '.repeat(left - width(l)) }] : []), SEP, ...r])
}

/**
 * Styled segments in lines of at most `room` columns, broken between words (a `whole` run is one word, its leading
 * spaces dropped at a break); a word longer than a line is cut, and no line starts with a space
 */
export function wrapSegs(segs: readonly Seg[], room: number): Line[] {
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

/** A button on the screen: its label at column `x`, row `y` (both 1-based), `w` wide, and the key it stands for */
export type Hit = { x: number; y: number; w: number; label: string; key: string }
