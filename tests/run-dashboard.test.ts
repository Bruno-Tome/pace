// The run dashboard's summary (core/view/rundash.ts): the state in words and a glyph, the steps, the turns and the gear, in the same number of lines for
// every state of one width, so the charts under it do not move.

import { describe, expect, test } from 'claude-code/testing'

import { runSummary, SUMMARY_LINES } from '../core/view/rundash.ts'
import { screenOf, type Feed } from '../core/view/screen.ts'

const NOW = Date.UTC(2026, 10, 30, 12)
const plain = (lines: { t: string }[][]) => lines.map(l => l.map(s => s.t).join(''))

const ULTRA = {
  goal: 'Ship the dashboard.', check: 'sh scripts/goal-check.sh', phase: 'work', models: { floor: 'sonnet', ceiling: 'opus' },
  gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }, sinceReview: 1, quietReviews: 0, checkFails: 0, headroomStreak: 0,
} as const

/** A feed whose run is in this phase: an ultra run 12 steps of 31 in, on step "Draw the summary" */
function feedIn(phase: string, over: Record<string, unknown> = {}): Feed {
  const run = {
    v: 1, mode: 'ultra', ultra: ULTRA, plan: '.pace/plan.json', phase, turns: 28, max: 300, turn: null, ticked: false, sent: false, stalls: 0, wait: null, waitSeq: 0, wake: null,
    block: null, check: null, reviews: 0, done: 12, total: 31, step: 'Draw the summary', seen: { revision: 7, ticks: 12 }, ...over,
  }
  return { at: NOW, samples: [], prompts: [], cache: null, auto: { plan: '.pace/plan.json', turns: 28, max: 300, ultra: ULTRA, run, ...(phase === 'paused' ? { paused: true } : {}) } } as unknown as Feed
}

const STATES: [string, string, string][] = [
  ['running', '▶', 'running'], ['waiting', '⏳', 'waiting'], ['held', '⏸', 'held'], ['parked', '■', 'parked'], ['paused', '⏸', 'paused'], ['done', '✓', 'done'],
]

describe('the run summary', () => {
  for (const cols of [60, 90, 120]) {
    test('at ' + cols + ' columns every state says its word beside its glyph, never color alone, in the same number of lines', () => {
      const heights = new Set<number>()
      for (const [phase, glyph, word] of STATES) {
        const lines = plain(runSummary(feedIn(phase), NOW, cols))
        heights.add(lines.length)
        expect(lines[0]).toContain(glyph + ' ' + word)
        for (const l of lines) expect([...l].length <= cols).toBe(true)
      }
      heights.add(plain(runSummary({ at: NOW, samples: [], prompts: [], cache: null } as unknown as Feed, NOW, cols)).length)
      expect([...heights]).toEqual([SUMMARY_LINES])
    })
  }

  test('says the steps as done/total with a bar and the step under way, the turns against the cap, and the gear', () => {
    const text = plain(runSummary(feedIn('running'), NOW, 120)).join('\n')
    expect(text).toContain('12/31')
    expect(text).toMatch(/[█░]{4,}/)
    expect(text).toContain('Draw the summary')
    expect(text).toContain('turn 28/300')
    expect(text).toContain('opus high')
    expect(text).toContain('2 agents')
  })

  test('no run is the empty state: the keys that start one and the plan file it would run', () => {
    const text = plain(runSummary({ at: NOW, samples: [], prompts: [], cache: null } as unknown as Feed, NOW, 90)).join('\n')
    expect(text).toContain('No run')
    expect(text).toContain('a auto mode')
    expect(text).toContain('u ultra pace')
    expect(text).toContain('.pace/plan.json')
  })

  test('the window draws it where the run block was', () => {
    const text = screenOf(feedIn('running'), NOW, 100, 60).text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    expect(text).toContain('▶ running')
    expect(text).toContain('12/31')
  })
})
