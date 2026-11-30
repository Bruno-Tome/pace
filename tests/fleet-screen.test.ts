import { describe, expect, test } from 'claude-code/testing'

import { byRepo, fleetModel, fleetScreen, type FleetModel, type LiveAgent, type QlSession } from '../core/fleet/fleet.ts'
import type { PaceFeed } from '../core/pacing/host.ts'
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
const live = (over: Partial<LiveAgent>): LiveAgent => ({ terminal: '%1', status: 'working', app: 'claude-code', title: 'claude', cwd: '/work/api', branch: 'feature-x', ...over })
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
    // The tabs are the first row of chips (the agents\' rows follow)
    expect(s.chips[0]!.group).toBe('tab')
    expect(s.chips[0]!.chips.filter(c => c.group === 'tab').map(c => [c.value, c.on])).toEqual([['provider', false], ['repo', false], ['urgency', true], ['run', false]])
    const first = textOf(s.lines)[0]!
    for (const label of ['By provider', 'By repo', 'By urgency', 'By run']) expect(first).toContain(label)
    expect(s.hits.filter(h => h.key.startsWith('tab:')).map(h => h.key)).toEqual(['tab:provider', 'tab:repo', 'tab:urgency', 'tab:run'])
  })

  test('Send work is a chip after the tabs on the same line, not a view: it opens the form and shows nothing under it', () => {
    const s = frame()
    const send = s.chips[0]!.chips.at(-1)!
    expect(send).toEqual({ group: 'action', value: 'send', label: 'Send work', on: false })
    const first = textOf(s.lines)[0]!
    expect(first.indexOf('Send work')).toBeGreaterThan(first.indexOf('By urgency'))
    const hit = s.hits.find(h => h.key === 'action:send')!
    expect(hit.y).toBe(1)
    expect(first.slice(hit.x - 1, hit.x - 1 + hit.w)).toContain('Send work')
    expect(textOf(frame({ focus: 'action:send' }).lines)[0]).toContain('[Send work]')
    expect(frame({ focus: 'action:send' }).focus).toBe(4)
  })

  test('with a focus, the one in focus is in brackets', () => {
    expect(textOf(frame({ focus: 'tab:repo' }).lines)[0]).toContain('[By repo]')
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

/** Twenty agents with a pane each, on one provider: %1 to %20, in that order */
const crowd = fleetModel({
  pace: [pace({ terminal: '%1' })],
  ql: [],
  agents: Array.from({ length: 20 }, (_, i) => live({ terminal: `%${i + 1}`, cwd: `/work/r${i}`, branch: 'main' })),
  now: NOW,
})
const crowded = (o: Partial<Parameters<typeof fleetScreen>[1]> = {}) => fleetScreen(crowd, { tab: 'provider', cols: 100, rows: 12, now: NOW, ...o })
const agentHit = (s: ReturnType<typeof fleetScreen>, pane: string) => s.hits.find(h => h.key === `agent:${pane}`)

describe('the fleet\'s screen: the agents as things to move across and click', () => {
  test('the chips are the tabs, then a row for each agent that has a pane, in the order drawn', () => {
    const s = crowded({ rows: 100 })
    expect(s.chips.length).toBe(21)
    expect(s.chips[0]!.group).toBe('tab')
    expect(s.chips.slice(1).map(r => [r.group, r.chips.length, r.chips[0]!.value])).toEqual(Array.from({ length: 20 }, (_, i) => ['agent', 1, `%${i + 1}`]))
  })

  test('an agent outside tmux is drawn but has no pane to go to: no chip', () => {
    const outside = fleetModel({
      pace: [...model.agents.length ? [pace({ terminal: '%1' })] : [], pace({ host: 'pi', provider: 'codex', session: 'p' })],
      ql: [], agents: [live({})], now: NOW,
    })
    const s = fleetScreen(outside, { tab: 'provider', cols: 100, rows: 40, now: NOW })
    expect(outside.agents.length).toBe(2)
    expect(s.chips.slice(1).map(r => r.chips[0]!.value)).toEqual(['%1'])
  })

  test('the focus is a chip\'s key: an agent in focus has the marker, and the focus comes back as its place across the chips', () => {
    const s = frame({ focus: 'agent:%2' })
    const lines = textOf(s.lines)
    // Four tabs and Send work, then Claude\'s agent (%1), then Codex\'s (%2)
    expect(s.focus).toBe(6)
    expect(lines.find(l => l.includes('codex') && l.includes('blocked'))!.startsWith('▸ ')).toBe(true)
    expect(lines.find(l => l.includes('claude') && l.includes('feature-x'))!.startsWith('  ')).toBe(true)
  })

  test('a focus on nothing there (an agent gone, a key never drawn) falls to the first chip; no focus asked draws no marker', () => {
    const s = frame({ focus: 'agent:%99' })
    expect(s.focus).toBe(0)
    expect(textOf(s.lines)[0]).toContain('[By provider]')
    expect(textOf(frame().lines).some(l => l.includes('▸'))).toBe(false)
  })

  test('each agent line is a hit across the screen on its own row, keyed by its pane', () => {
    const s = frame()
    const lines = textOf(s.lines)
    expect(s.hits.filter(h => h.key.startsWith('agent:')).map(h => h.key)).toEqual(['agent:%1', 'agent:%2'])
    const claude = agentHit(s, '%1')!
    expect(lines[claude.y - 1]).toContain('feature-x')
    expect(claude.x).toBe(1)
    expect(claude.w).toBe(100)
    expect(lines[agentHit(s, '%2')!.y - 1]).toContain('codex')
  })
})

describe('the fleet\'s screen: scrolling to the agent in focus', () => {
  test('the focused agent is always on screen, under the tabs and the recommendation, with what is above and below counted', () => {
    const s = crowded({ focus: 'agent:%15' })
    const lines = textOf(s.lines)
    expect(lines.length).toBeLessThanOrEqual(12)
    expect(lines[0]).toContain('By provider')
    expect(lines[2]).toContain('Send work to')
    expect(s.scroll).toBeGreaterThan(0)
    const hit = agentHit(s, '%15')!
    expect(lines[hit.y - 1]!.startsWith('▸ ')).toBe(true)
    expect(lines.some(l => /^… \d+ lines above$/.test(l))).toBe(true)
    expect(lines.at(-1)).toMatch(/^… \d+ more lines$/)
  })

  test('every agent in turn is on screen when it is in focus, and the screen is never longer than its rows', () => {
    for (let i = 1; i <= 20; i++) {
      const s = crowded({ focus: `agent:%${i}` })
      expect(s.lines.length).toBeLessThanOrEqual(12)
      expect(agentHit(s, `%${i}`)).not.toBeUndefined()
    }
  })

  test('a focus already in view does not move the screen: only one that leaves it does', () => {
    const down = crowded({ focus: 'agent:%15' })
    expect(crowded({ focus: 'agent:%14', scroll: down.scroll }).scroll).toBe(down.scroll)
    // Out of view, above: as little as it takes to show it
    const above = crowded({ focus: 'agent:%5', scroll: down.scroll })
    expect(above.scroll).toBeLessThan(down.scroll)
    expect(agentHit(above, '%5')).not.toBeUndefined()
  })

  test('the first agent shows the top: its group\'s head and the tabs\' recommendation, not a screen that starts below them', () => {
    const down = crowded({ focus: 'agent:%15' })
    const first = crowded({ focus: 'agent:%1', scroll: down.scroll })
    expect(first.scroll).toBe(0)
    expect(textOf(first.lines).some(l => l.includes('Claude'))).toBe(true)
  })

  test('a scroll past the end is brought back, so the last agent is the last line; none above, none below', () => {
    const s = crowded({ focus: 'tab:provider', scroll: 999 })
    const lines = textOf(s.lines)
    expect(lines.length).toBeLessThanOrEqual(12)
    expect(lines.some(l => l.endsWith('more lines'))).toBe(false)
    expect(agentHit(s, '%20')).not.toBeUndefined()
    expect(lines.at(-1)!.length).toBeGreaterThan(5)
  })

  test('whatever the scroll, what is counted above, what is shown and what is counted below add up to the whole body: nothing is cut in silence', () => {
    const body = fleetScreen(crowd, { tab: 'provider', cols: 100, rows: 100, now: NOW }).lines.length - 3
    for (let scroll = 0; scroll <= 40; scroll++) {
      for (const rows of [8, 12, 15]) {
        const s = crowded({ focus: 'tab:provider', scroll, rows })
        const lines = textOf(s.lines)
        const count = (re: RegExp) => Number(lines.map(l => re.exec(l)?.[1]).find(Boolean) ?? 0)
        const above = count(/^… (\d+) lines above$/)
        const below = count(/^… (\d+) more lines$/)
        const markers = lines.filter(l => /^… \d+ (lines above|more lines)$/.test(l)).length
        expect(above + (lines.length - 3 - markers) + below).toBe(body)
        expect(s.scroll).toBe(above)
      }
    }
  })

  test('with the tabs in focus the scroll stays where it was', () => {
    const down = crowded({ focus: 'agent:%15' })
    expect(crowded({ focus: 'tab:repo', scroll: down.scroll }).scroll).toBe(down.scroll)
  })
})

describe('what waits for the person, on the fleet screen', () => {
  const waiting: FleetModel = {
    ...model,
    forYou: [
      { kind: 'question', id: 'm1', from: 'a-claude-1', text: 'Which branch?', answer: '/pace say a-claude-1 <text>' },
      { kind: 'spawn', id: 's1', from: 'a-codex-2', text: 'start an agent as reviewer: a second look', answer: '/pace approve s1 | /pace deny s1' },
      { kind: 'question', id: 'm2', from: null, text: 'Ship it?', answer: '/pace say <agent> <text>' },
    ],
  }
  const screen = (m: FleetModel, o: Partial<Parameters<typeof fleetScreen>[1]> = {}) => fleetScreen(m, { tab: 'provider', cols: 100, rows: 40, now: NOW, ...o })

  test('a For you title in bold right after the recommendation, then a line for each, the answer dim after a dot', () => {
    const s = screen(waiting)
    const lines = textOf(s.lines)
    const rec = at(lines, 'Send work to')
    expect(lines[rec + 1]).toBe('For you')
    expect(s.lines[rec + 1]![0]!.bold).toBe(true)
    expect(lines[rec + 2]).toBe('  a-claude-1 asks: Which branch? · /pace say a-claude-1 <text>')
    expect(s.lines[rec + 2]!.at(-1)!.dim).toBe(true)
    expect(lines[rec + 3]).toBe('  a-codex-2 asks to start an agent as reviewer: a second look · /pace approve s1 | /pace deny s1')
    expect(lines[rec + 4]).toBe('  the driver asks: Ship it? · /pace say <agent> <text>')
  })

  test('the rows, the hits and the tabs still line up under the section', () => {
    const s = screen(waiting)
    const lines = textOf(s.lines)
    expect(s.hits.filter(h => h.key.startsWith('tab:')).map(h => h.y)).toEqual([1, 1, 1, 1])
    const hit = agentHit(s, '%1')!
    expect(lines[hit.y - 1]).toContain('claude')
    expect(lines[hit.y - 1]).toContain('working')
    expect(textOf(screen(waiting, { rows: 12 }).lines).length).toBeLessThan(textOf(screen({ ...waiting, forYou: [] }, { rows: 12 }).lines).length + 6)
  })

  test('nothing, not even the title, when nothing waits', () => {
    expect(textOf(frame().lines).some(l => l.includes('For you'))).toBe(false)
    expect(textOf(screen({ ...waiting, forYou: [] }).lines)).toEqual(textOf(frame().lines))
  })

  test('a narrow width cuts the text, and the answer that does not fit goes on a dim line of its own', () => {
    const s = screen(waiting, { cols: 40 })
    const lines = textOf(s.lines)
    const rec = at(lines, 'Send work to')
    expect(lines[rec + 1]).toBe('For you')
    expect(lines[rec + 2]).toBe('  a-claude-1 asks: Which branch?')
    expect(lines[rec + 3]).toBe('  /pace say a-claude-1 <text>')
    expect(s.lines[rec + 3]![0]!.dim).toBe(true)
    expect(lines[rec + 4]!.length).toBeLessThanOrEqual(40)
    expect(lines[rec + 4]!.endsWith('…')).toBe(true)
    for (const l of lines.slice(rec + 1, rec + 8)) expect(l.length).toBeLessThanOrEqual(40)
  })
})