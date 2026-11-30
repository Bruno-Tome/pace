// The fleet and the runs its agents carry: each agent's run joined from its feed by session, drawn with the run's one line (core/view/rundash.ts runLine).

import { describe, expect, test } from 'claude-code/testing'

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
