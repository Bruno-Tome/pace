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

describe('a run that is not moving says why and what clears it', () => {
  const text = (f: Feed, cols = 120) => plain(runSummary(f, NOW, cols)).join('\n')

  test('waiting: what it waits on, how long it has waited against its limit', () => {
    const wait = { id: 'w1', items: [{ kind: 'pr', pr: 412, max: 1800 }, { kind: 'task', task: 's7', max: 600 }], any: true, cleared: {}, at: NOW - 4 * 60_000 }
    const t = text(feedIn('waiting', { wait }))
    expect(t).toContain("PR #412's checks")
    expect(t).toContain('4 min of 30 min')
    expect(t).toContain('or')
    expect(t).toContain('task s7')
  })

  test('waiting with no wait set: the turns made no progress, and when pace looks again', () => {
    const t = text(feedIn('waiting', { stalls: 3, until: NOW + 10 * 60_000 }))
    expect(t).toContain('no progress in 3 turns')
    expect(t).toMatch(/again at \d\d:\d\d/)
  })

  test('held: the clock it ends at and why', () => {
    const t = text(feedIn('held', { hold: { until: NOW + 30 * 60_000, why: 'the 5h window is at 92%' } }))
    expect(t).toMatch(/until \d\d:\d\d/)
    expect(t).toContain('the 5h window is at 92%')
  })

  test('parked: the task and its question, and that the answer clears it', () => {
    const t = text(feedIn('parked', { block: { task: 't3', why: 'which schema?' } }))
    expect(t).toContain('t3')
    expect(t).toContain('which schema?')
    expect(t).toContain('your answer')
  })

  test('paused: by the cap or by an interrupt, as the run says, and how to go on', () => {
    expect(text(feedIn('paused', { why: 'Reached 300 turns: /pace ultra resume for more' }))).toContain('Reached 300 turns')
    expect(text(feedIn('paused', { why: 'You interrupted: /pace auto resume picks the plan back up' }))).toContain('You interrupted')
  })

  test('the reason takes the goal line, so the height stays, and the resume and stop buttons stay in the bar', () => {
    const paused = feedIn('paused', { why: 'You interrupted' })
    expect(runSummary(paused, NOW, 90).length).toBe(SUMMARY_LINES)
    const screen = screenOf(paused, NOW, 100, 60).text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    expect(screen).toContain('[a] resume')
    expect(screen).toContain('[x] stop')
  })
})

describe('the Checks line', () => {
  const line = (over: Record<string, unknown>) => plain(runSummary(feedIn('running', over), NOW, 120))[4]!
  const ran = (result: string, revision: number, streak = 1) => ({ last: { result, revision, ticks: 3, attempt: 1, at: NOW - 60_000, output: '' }, running: null, runs: streak, streak })

  test('says which check passed at which revision and which failed, how often', () => {
    const l = line({ checks: { goal: ran('pass', 6), lint: ran('fail', 7, 2) } })
    expect(l).toContain('goal ✓ rev 6')
    expect(l).toContain('lint ✗ rev 7 · 2× in a row')
  })

  test('says a check under way', () => {
    expect(line({ checks: { goal: { last: null, running: { startedAt: NOW - 30_000, revision: 7, ticks: 3 }, runs: 0, streak: 0 } } })).toContain('goal running')
  })

  test('says the goal check failures against the limit the policy sets', () => {
    const f = feedIn('running', { checks: { goal: ran('fail', 7, 2) }, policy: { reviewEvery: 4, checkFailLimit: 5, subagents: { allowed: true, max: 2, model: null }, effort: { floor: 'low', ceiling: 'high' }, git: { commit: 'per-step', push: 'never' } } })
    ;(f.auto as any).ultra = { ...ULTRA, checkFails: 2 }
    expect(plain(runSummary(f, NOW, 120))[4]).toContain('2 of 5 failures')
  })

  test('says when the next review is due, and a review owed with its reason', () => {
    expect(line({})).toContain('review in 4 steps')
    expect(line({ reviews: 1, due: { reason: 'the check goal failed' } })).toContain('review owed: the check goal failed')
  })
})
