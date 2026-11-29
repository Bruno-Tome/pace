import { describe, expect, test } from 'claude-code/testing'

import { harnessLines } from '../core/fleet/fleet.ts'
import { fleetOf, type PaceFeed } from '../core/pacing/host.ts'
import type { Line } from '../core/view.ts'

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0)
const H = 3600_000
const DAY = 24 * H

const quotas = (five: number, week: number) => ({
  samples: [
    { at: NOW - H, quotas: { five_hour: { percent: five / 2, resetsAt: NOW + 1.5 * H }, seven_day: { percent: week / 2, resetsAt: NOW + 3.5 * DAY } } },
    { at: NOW, quotas: { five_hour: { percent: five, resetsAt: NOW + 2.5 * H }, seven_day: { percent: week, resetsAt: NOW + 3.5 * DAY } } },
  ],
  prompts: [NOW - 600_000, NOW - 300_000], cache: null,
})
const feed = (over: Partial<PaceFeed>): PaceFeed => ({ version: 1, host: 'codex', provider: 'codex', session: 'a', cwd: '/work/api', at: NOW, snapshot: quotas(40, 20), ...over })
const textOf = (lines: readonly Line[]) => lines.map(l => l.map(s => s.t).join(''))
const pane = (feeds: PaceFeed[], o: { provider?: 'claude' | 'codex'; account?: string; rows?: number } = {}) =>
  harnessLines(fleetOf(feeds, NOW), { provider: o.provider ?? 'codex', ...(o.account ? { account: o.account } : {}), now: NOW, cols: 100, rows: o.rows ?? 40 })

describe('a harness\'s pane: every live session of it together', () => {
  test('names the harness and how many sessions are live on it, and none of another harness\'s', () => {
    const lines = textOf(pane([feed({ session: 'a' }), feed({ session: 'b', terminal: '%2' }), feed({ host: 'claude', provider: 'claude', session: 'c' })]))
    expect(lines[0]).toBe('Codex · 2 sessions')
    expect(lines.join('\n')).not.toContain('Claude')
  })

  test('one session is a session, not sessions', () => {
    expect(textOf(pane([feed({})]))[0]).toBe('Codex · 1 session')
  })

  test('draws the charts of the quota under its title', () => {
    const lines = textOf(pane([feed({}), feed({ session: 'b', terminal: '%2' })]))
    expect(lines[1]).toBe('')
    expect(lines.length).toBeGreaterThan(8)
  })

  test('with none live it says so and draws nothing else', () => {
    expect(textOf(pane([feed({ host: 'claude', provider: 'claude' })]))).toEqual(['Codex · none live yet'])
    expect(textOf(pane([]))).toEqual(['Codex · none live yet'])
  })

  test('grows its charts to fill the rows it has', () => {
    const feeds = [feed({})]
    expect(pane(feeds, { rows: 60 }).length).toBeGreaterThan(pane(feeds, { rows: 20 }).length)
  })

  test('fills the rows it has, title and blank line included, no more: where the charts can still grow, as many lines as rows', () => {
    for (const rows of [40, 50]) expect(pane([feed({})], { rows }).length).toBe(rows)
  })

  test('two accounts of one harness are two panes: the one asked for, with its own sessions', () => {
    const a = 'aaaa1111aaaa1111'
    const b = 'bbbb2222bbbb2222'
    const feeds = [feed({ account: a, session: 'a1' }), feed({ account: a, session: 'a2', terminal: '%2' }), feed({ account: b, session: 'b1', terminal: '%3' })]
    const rows = fleetOf(feeds, NOW)
    const name = (account: string) => rows.find(r => r.account === account)!.name
    expect(textOf(pane(feeds, { account: a }))[0]).toBe(`${name(a)} · 2 sessions`)
    expect(textOf(pane(feeds, { account: b }))[0]).toBe(`${name(b)} · 1 session`)
  })
})