import { describe, expect, test } from 'claude-code/testing'

import { byRepo, fleetModel, fleetScreen, type LiveAgent, type QlSession } from '../core/fleet.ts'
import type { PaceFeed } from '../core/host.ts'
import type { Line } from '../core/view.ts'

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0)
const MIN = 60_000
const H = 60 * MIN
const DAY = 24 * H

const quotas = (five: number, week: number) => ({
  samples: [{ at: NOW, quotas: { five_hour: { percent: five, resetsAt: NOW + 2.5 * H }, seven_day: { percent: week, resetsAt: NOW + 3.5 * DAY } } }],
  prompts: [], cache: null,
})
const pace = (over: Partial<PaceFeed>): PaceFeed => ({ version: 1, host: 'claude', provider: 'claude', session: 's', cwd: '/work/api', at: NOW, snapshot: quotas(30, 30), ...over })
const live = (over: Partial<LiveAgent>): LiveAgent => ({ terminal: '%1', status: 'working', app: 'claude-code', title: 'claude', cwd: '/work/api', branch: 'feature-x', ctx: null, ...over })
const ql = (over: Partial<QlSession>): QlSession => ({ host: 'codex', session: 'q', terminal: '%2', cwd: '/work/web', at: NOW, state: 'working', since: NOW - 5 * MIN, repo: 'me/web', tree: 'web', edited: 2, read: 3, ...over })

/** Claude with room and one agent, Codex running low with one agent that ql says is blocked */
const model = fleetModel({
  pace: [
    pace({ terminal: '%1', context: { tokens: 50_000, window: 200_000 } }),
    pace({ host: 'codex', provider: 'codex', session: 'x', terminal: '%2', cwd: '/work/web', snapshot: quotas(70, 40) }),
  ],
  ql: [ql({})],
  agents: [live({}), live({ terminal: '%2', app: 'codex', status: 'blocked', cwd: '/work/web', branch: 'main' })],
  now: NOW,
})

const frame = (o: Partial<Parameters<typeof fleetScreen>[1]> = {}) => fleetScreen(model, { tab: 'provider', cols: 100, rows: 40, now: NOW, ...o })
const textOf = (lines: readonly Line[]) => lines.map(l => l.map(s => s.t).join(''))
const at = (lines: readonly string[], part: string) => lines.findIndex(l => l.includes(part))

describe('the fleet\'s screen: the tabs', () => {
  test('are chips on the first line, the view shown lit, and each a hit that stands for the tab', () => {
    const s = frame({ tab: 'urgency' })
    expect(s.chips.length).toBe(1)
    expect(s.chips[0]!.chips.map(c => [c.value, c.on])).toEqual([['provider', false], ['repo', false], ['urgency', true]])
    const first = textOf(s.lines)[0]!
    for (const label of ['By provider', 'By repo', 'By urgency']) expect(first).toContain(label)
    expect(s.hits.map(h => h.key)).toEqual(['tab:provider', 'tab:repo', 'tab:urgency'])
  })

  test('with a focus, the one in focus is in brackets', () => {
    expect(textOf(frame({ focus: 1 }).lines)[0]).toContain('[By repo]')
    expect(textOf(frame().lines)[0]).not.toContain('[')
  })
})

describe('the fleet\'s screen: what it shows under the tabs', () => {
  test('the recommendation comes first, in words', () => {
    const lines = textOf(frame().lines)
    expect(lines.some(l => l.includes(`Send work to ${model.recommended!.why}`))).toBe(true)
    expect(at(lines, 'Send work to')).toBeLessThan(at(lines, 'feature-x'))
  })

  test('by provider: each provider\'s quotas, the one with the most room first, then its agents a line each', () => {
    const lines = textOf(frame().lines)
    const claude = at(lines, 'Claude')
    const codex = at(lines, 'Codex')
    expect(claude).toBeGreaterThan(-1)
    expect(codex).toBeGreaterThan(claude)
    // An empty line sets one group off from the one before
    expect(lines[codex - 1]).toBe('')
    expect(lines.filter(l => l.includes('claude') && l.includes('feature-x')).length).toBe(1)
    expect(lines.filter(l => l.includes('blocked') && l.includes('codex')).length).toBe(1)
  })

  test('by repo: a group for each repo and branch, with its agents', () => {
    const lines = textOf(frame({ tab: 'repo' }).lines)
    for (const g of byRepo(model)) expect(lines.some(l => l.includes(g.title))).toBe(true)
  })

  test('by urgency: what is blocked first', () => {
    const lines = textOf(frame({ tab: 'urgency' }).lines)
    expect(at(lines, 'Blocked')).toBeGreaterThan(-1)
    expect(at(lines, 'Blocked')).toBeLessThan(at(lines, 'Working'))
    expect(lines[at(lines, 'Blocked') + 1]).toContain('codex')
  })

  test('with no agent and no reading it says there is none to recommend, and still draws the tabs', () => {
    const empty = fleetModel({ pace: [], ql: [], agents: [], now: NOW })
    const lines = textOf(fleetScreen(empty, { tab: 'provider', cols: 100, rows: 40, now: NOW }).lines)
    expect(lines[0]).toContain('By provider')
    expect(lines.some(l => l.includes('No provider has a live reading yet'))).toBe(true)
  })
})

describe('the fleet\'s screen: the rows it has', () => {
  const many = fleetModel({
    pace: [pace({ terminal: '%1' })],
    ql: [],
    agents: Array.from({ length: 20 }, (_, i) => live({ terminal: `%${i + 1}`, cwd: `/work/r${i}`, branch: 'main' })),
    now: NOW,
  })

  test('never more lines than rows: what does not fit is counted in a last line, not cut without a word', () => {
    const s = fleetScreen(many, { tab: 'provider', cols: 100, rows: 12, now: NOW })
    expect(s.lines.length).toBe(12)
    // The 11 lines kept, the rest of the whole screen counted
    const whole = fleetScreen(many, { tab: 'provider', cols: 100, rows: 100, now: NOW }).lines.length
    expect(textOf(s.lines).at(-1)).toBe(`… ${whole - 11} more lines`)
  })

  test('with the rows it needs, nothing is counted as cut', () => {
    const s = fleetScreen(many, { tab: 'provider', cols: 100, rows: 100, now: NOW })
    expect(textOf(s.lines).some(l => /more lines/.test(l))).toBe(false)
    expect(textOf(s.lines).filter(l => l.includes('claude') && l.includes('main')).length).toBe(20)
    expect(s.lines.length).toBeLessThan(100)
  })
})