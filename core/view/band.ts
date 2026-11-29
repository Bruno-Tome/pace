// The band above the prompt and the status line. Pure; times in ms.

import type { PaceAuto } from '../../types'
import { adviceOf, bandRows, ratedOf, rowsOf, verdictOf, type Snapshot } from '../pacing/model.ts'
import * as Q from '../pacing/quota.ts'
import { clockAt } from '../format.ts'
import { spentWindows } from '../pacing/estimate.ts'
import { usdPerHour } from '../pacing/spend.ts'
import { gearText, notchName } from '../pacing/gearing.ts'
import { type Line, SEP, SUGGESTION_COLOR, type Seg, cacheLine, columns, compact, quotaLine, rateSegs, usedOf, width } from './shared.ts'

// ----------------------------------------------------------------------
// The band and the status line
// ----------------------------------------------------------------------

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
export function modesLine(s: Snapshot, now: number, extra: readonly Seg[] = [], keyed = false): Line | null {
  const a = s.auto
  const mode = a?.ultra ? 'ultra' : 'auto'
  const hint = (cmd: string, key: string): Seg => ({ t: ` · ${keyed ? key : `/pace ${cmd}`}`, dim: true })
  const off = hint(`${mode} off`, `[${mode[0]}] off`)
  const ignoring = ignoringSegs(a)
  if (a?.paused) return [{ t: `${mode.padEnd(5)} ⏸ paused`, color: 'warning', bold: true }, { t: ` · ${a.plan}`, dim: true }, ...ignoring, ...extra, hint(`${mode} resume`, '[a] resume')]
  if (a?.heldUntil != null) {
    return [
      { t: `${mode.padEnd(5)} ⏸ held until ${clockAt(a.heldUntil, a.heldUntil - now >= 86400_000)}`, color: 'warning', bold: true },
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
