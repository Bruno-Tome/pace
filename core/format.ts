// Words for numbers, once: durations, dollars, token counts and clock times. Every module that says one of these imports it from here
// (testing/format-once.node-test.ts holds that).

import type { PaceWaitItem } from '../types'

/** `1d 21h`, `1h 30m`, `52m`: whole units, cut rather than rounded; under a minute `<1m` ("0m" would read as already) */
export function formatDuration(seconds: number): string {
  const s = Math.trunc(Math.abs(seconds))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d) return h ? `${d}d ${h}h` : `${d}d`
  if (h) return m ? `${h}h ${m}m` : `${h}h`
  return m ? `${m}m` : '<1m'
}

/** `2h 5m`, `52m`, `40s`: a short duration that counts seconds under a minute and rounds; a negative span is zero */
export function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}h ${m}m` : `${m}m`
}

const pad = (n: number) => String(n).padStart(2, '0')

/** `14:05`, or `Tue 14:05` a day or more away */
export function clockAt(at: number, withDay: boolean): string {
  const d = new Date(at)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return withDay ? `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${hm}` : hm
}

/** `$0.03`, `$1.20`, `<$0.01` */
export function formatUsd(usd: number): string {
  if (usd <= 0) return '$0.00'
  if (usd < 0.005) return '<$0.01'
  return `$${usd.toFixed(2)}`
}

/** `$1.3`, `$10`: one decimal under ten dollars, whole from ten up, for a rate */
export const formatUsdRough = (n: number): string => `$${n >= 10 ? Math.round(n) : n.toFixed(1)}`

export function formatTokens(n: number): string {
  // From 999.5k up, thousands would round to "1000k"
  if (n >= 999_500) return `${Number((n / 1_000_000).toFixed(1))}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(n)
}

/** `$0.50`, `$1234.50`: dollars with cents, as a band says its spend */
export const formatUsdCents = (usd: number): string => `$${usd.toFixed(2)}`

/** A measure short: 999, 1.2k, 4.2M, 3.4B */
export function formatCompact(x: number): string {
  const one = (n: number) => n.toFixed(1).replace(/\.0$/, '')
  return x < 1000 ? String(Math.round(x)) : x < 1e6 ? `${one(x / 1e3)}k` : x < 1e9 ? `${one(x / 1e6)}M` : `${one(x / 1e9)}B`
}

/** A time on a chart's axis: the hour for a short window, the weekday, day of month and hour for a week */
export function formatAxisTime(at: number, windowSeconds: number): string {
  const d = new Date(at)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return windowSeconds > 86400 ? `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getDate()} ${hm}` : hm
}

/** Time left on the cache: minutes for an hour's TTL, minutes and seconds under five */
export function formatCacheLeft(seconds: number): string {
  if (seconds >= 300) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 60)}m${pad(seconds % 60)}s`
}

/** Seconds as a person says them: 45 s, 5 min, 1 h 30 min */
export function spanText(seconds: number): string {
  if (seconds < 60) return seconds + ' s'
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60
  return [h ? h + ' h' : '', m ? m + ' min' : '', !h && s ? s + ' s' : ''].filter(Boolean).join(' ')
}

/** A percent: whole from ten up, one decimal from one, two under */
export const formatPct = (n: number): string => `${n >= 10 ? Math.round(n) : n >= 1 ? n.toFixed(1) : n.toFixed(2)}%`

/** A ratio to even pace, two decimals */
export const formatRatio = (n: number): string => n.toFixed(2)

/** What a prompt costs of a quota, in percent: two decimals under one, one from one */
export const formatCostPerPrompt = (n: number): string => n.toFixed(n < 1 ? 2 : 1)

/** An item in words: what it waits on (a time: how long) */
export function describeItem(item: PaceWaitItem): string {
  switch (item.kind) {
    case 'process': return 'process ' + item.pid
    case 'file': return item.path
    case 'pr': return 'PR #' + item.pr + "'s checks" + (item.repo ? ' in ' + item.repo : '')
    case 'time': return spanText(item.max)
    case 'task': return 'task ' + item.task
    case 'subagent': return 'subagent ' + item.agent
    case 'shell': return 'shell ' + item.shell
    case 'check': return item.check ? 'the Check ' + item.check : 'the Check'
    case 'message': return item.from ? 'a message from ' + item.from : 'a message'
    case 'delegated': return 'task ' + item.task + ' you delegated'
    case 'agent': return 'agent ' + item.agent
    case 'spawn': return 'spawn ' + item.spawn
  }
}
