// The fleet and the runs its agents carry: each agent's run joined from its feed by session, drawn with the run's one line (core/view/rundash.ts runLine).

import { describe, expect, test } from 'claude-code/testing'

import { byRun, fleetScreen, memberLine, runCountLine, type FleetMember, type FleetModel } from '../core/fleet/fleet.ts'
import { fleetOf, type PaceFeed } from '../core/pacing/host.ts'
import type { Snapshot } from '../core/pacing/model.ts'
import { agentLine, fleetLines, type Line } from '../core/view.ts'

const NOW = Date.UTC(2026, 10, 30, 12)
const H = 3600_000
const text = (line: Line) => line.map(s => s.t).join('')
const quotas = (): Snapshot => ({ samples: [{ at: NOW, quotas: { five_hour: { percent: 40, resetsAt: NOW + 2.5 * H } } }], prompts: [], cache: null })
const ULTRA = { goal: 'Ship.', check: null, phase: 'work', models: { floor: 'sonnet', ceiling: 'opus' }, gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }, sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0 }
const auto = (phase: string, over: Record<string, unknown> = {}, ultra = false) => ({
  plan: '.pace/plan.json', turns: 7, max: 40, ...(ultra ? { ultra: ULTRA } : {}), ...(phase === 'paused' ? { paused: true } : {}),
  run: { phase, done: ultra ? 26 : 5, total: ultra ? 31 : 12, stalls: 0, wait: null, block: null, ...over },
})
const feed = (session: string, terminal: string, a?: unknown): PaceFeed => ({
  version: 1, host: 'claude', provider: 'claude', session, terminal, cwd: '/work/' + session, at: NOW, snapshot: { ...quotas(), ...(a ? { auto: a } : {}) },
} as unknown as PaceFeed)

describe('an agent in the fleet carries its run', () => {
  test('the run its feed holds is joined to the agent by session; an agent with no run is as it was', () => {
    const [row] = fleetOf([feed('a', '%1', auto('running', {}, true)), feed('b', '%2')], NOW)
    const a = row!.agents.find(x => x.session === 'a')!
    const b = row!.agents.find(x => x.session === 'b')!
    expect(a.run?.run?.phase).toBe('running')
    expect('run' in b).toBe(false)
  })

  test('a run that is idle or done is no run the fleet carries', () => {
    const [row] = fleetOf([feed('a', '%1', auto('idle')), feed('b', '%2', auto('done'))], NOW)
    expect(row!.agents.some(x => 'run' in x)).toBe(false)
  })

  test('the agent line says the run after the status, in the run\'s one line', () => {
    const [row] = fleetOf([feed('a', '%1', auto('running', {}, true)), feed('b', '%2', auto('parked', { block: { task: 't3', why: 'which schema?' } }))], NOW)
    const line = (s: string) => text(agentLine(row!.agents.find(x => x.session === s)!, NOW, 'working'))
    expect(line('a')).toContain('working · ultra ▶ 26/31 · work')
    expect(line('b')).toContain('auto ■ 5/12 · parked on t3 · asks: which schema?')
  })

  test('the fleet view draws it', () => {
    const t = fleetLines(fleetOf([feed('a', '%1', auto('waiting', { wait: { id: 'w1', items: [{ kind: 'pr', pr: 412, max: 1800 }], any: false, cleared: {}, at: NOW - 4 * 60_000 } }))], NOW), NOW, 140).map(text).join('\n')
    expect(t).toContain("auto ⏳ 5/12 · waiting on PR #412's checks")
  })
})


describe("the fleet's run tab", () => {
  const member = (key: string, phase?: string) => ({
    key, terminal: key, host: 'claude', provider: 'claude', title: key, state: 'working', since: null, cwd: '/work/' + key, repo: key, branch: null,
    context: null, edited: 0, read: 0, stale: false, waitsOn: [], ...(phase ? { run: { plan: '.pace/plan.json', phase, done: 1, total: 3 } } : {}),
  }) as unknown as FleetMember
  const model = { agents: [member('%7'), member('%6', 'done'), member('%5', 'running'), member('%4', 'waiting'), member('%3', 'paused'), member('%2', 'held'), member('%1', 'parked')], providers: [], forYou: [], recommend: null } as unknown as FleetModel

  test('groups the agents by what their run needs from you: parked and held first, then paused, waiting, running and done, then no run', () => {
    expect(byRun(model).map(g => [g.title, g.agents.map(a => a.key)])).toEqual([
      ['■ parked', ['%1']], ['⏸ held', ['%2']], ['⏸ paused', ['%3']], ['⏳ waiting', ['%4']], ['▶ running', ['%5']], ['✓ done', ['%6']], ['No run', ['%7']],
    ])
  })

  test('leaves a group out when no agent is in it', () => {
    const few = { ...model, agents: [member('%5', 'running'), member('%7')] } as FleetModel
    expect(byRun(few).map(g => g.title)).toEqual(['▶ running', 'No run'])
  })

  test('is a tab of the fleet screen, with its chip', () => {
    const s = fleetScreen(model, { tab: 'run', cols: 120, rows: 60, now: NOW })
    const chips = s.chips.flatMap(r => r.chips.map(c => c.label))
    expect(chips).toContain('By run')
    const lines = s.lines.map(text)
    expect(lines.findIndex(l => l.startsWith('■ parked'))).toBeLessThan(lines.findIndex(l => l.startsWith('No run')))
  })
})


describe("the fleet's head says what needs you", () => {
  const member = (key: string, phase?: string) => ({
    key, terminal: key, host: 'claude', provider: 'claude', title: key, state: 'working', since: null, cwd: '/work/' + key, repo: key, branch: null,
    context: null, edited: 0, read: 0, stale: false, waitsOn: [], ...(phase ? { run: { plan: '.pace/plan.json', phase, done: 1, total: 3 } } : {}),
  }) as unknown as FleetMember
  const modelOf = (...agents: FleetMember[]) => ({ agents, providers: [], forYou: [], recommend: null }) as unknown as FleetModel

  test('one count line: the runs, those that need you (parked, held, paused), waiting and running', () => {
    const m = modelOf(member('%1', 'parked'), member('%2', 'paused'), member('%3', 'waiting'), member('%4', 'running'), member('%5'))
    expect(text(runCountLine(m)!)).toBe('4 runs · 2 need you · 1 waiting · 1 running')
    expect(text(runCountLine(modelOf(member('%1', 'held')))!)).toBe('1 run · 1 needs you')
  })

  test('is absent with no run, and sits over the tabs\' groups on every tab', () => {
    expect(runCountLine(modelOf(member('%1')))).toBe(null)
    const s = fleetScreen(modelOf(member('%1', 'parked'), member('%2')), { tab: 'provider', cols: 120, rows: 60, now: NOW })
    expect(s.lines.map(text)).toContain('1 run · 1 needs you')
  })

  test("the fleet app's agent line says the run in the run's one line", () => {
    const m = { ...member('%1', 'parked'), auto: { plan: '.pace/plan.json', turns: 3, max: 40, run: { phase: 'parked', done: 1, total: 3, block: { task: 't3', why: 'which schema?' } } } } as unknown as FleetMember
    expect(text(memberLine(m, NOW))).toContain('auto ■ 1/3 · parked on t3 · asks: which schema?')
  })
})

test('the run tab cuts each agent line to the columns, and titles its groups with the window\'s glyphs and words', () => {
  const member = (key: string, phase: string) => ({ key, terminal: key, host: 'claude', provider: 'claude', title: key, state: 'working', since: null, cwd: '/w', repo: 'a-long-repository-name', branch: 'a-long-branch-name', context: 55, edited: 12, read: 40, stale: false, waitsOn: [], run: { plan: 'p', phase, done: 1, total: 3 } }) as unknown as FleetMember
  const s = fleetScreen({ agents: [member('%1', 'waiting')], providers: [], forYou: [], recommend: null } as unknown as FleetModel, { tab: 'run', cols: 60, rows: 40, now: NOW })
  for (const l of s.lines.map(text)) expect([...l].length <= 60).toBe(true)
  expect(s.lines.map(text)).toContain('⏳ waiting')
})
