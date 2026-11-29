// Words for numbers, once: durations, dollars, token counts and clock times. Every module that says one of these imports it from here
// (testing/format-once.node-test.ts holds that).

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
