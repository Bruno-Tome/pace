import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto } from '../types'
import type { Step } from '../core/plan.ts'
import { stepsOfFiles, underway } from '../core/plan/planread.ts'
import { planFiles } from '../testing/planfixture.ts'
import { idle } from '../core/run.ts'
import { followOffset, nowRow } from '../core/view/timeline.ts'
import { planLines, type Line } from '../core/view.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const RUN: PaceAuto = { plan: 'PLAN.md', turns: 5, max: 40 }
/** The steps of a plan file of n steps, the first `done` of them done in its run file, the first one left marked under way */
const plan = (n: number, done: number): Step[] => {
  const titles = Array.from({ length: n }, (_, i) => `Step ${i + 1}`)
  const files = planFiles({ steps: titles }, titles.slice(0, done).map((_, i) => `step-${i + 1}`))
  return underway(stepsOfFiles(files['.pace/plan.json']!, files['.pace/run.json']!), true)
}
const linesOf = (steps: Step[]): Line[] => planLines(steps, { plan: 'PLAN.md', auto: RUN, cols: 80, now: NOW, rows: Infinity })
const textOf = (lines: Line[]) => lines.map(l => l.map(s => s.t).join('')).join('\n')
const window = (lines: Line[], rows: number) => textOf(lines.slice(followOffset(lines, rows), followOffset(lines, rows) + rows))

describe('following the plan', () => {
  test('with every step done, the window shows the end of the plan: the last step done', () => {
    const lines = linesOf(plan(30, 30))
    expect(nowRow(lines)).toBe(lines.length - 1)
    expect(window(lines, 12)).toContain('Step 30')
    expect(followOffset(lines, 12)).toBe(lines.length - 12)
  })

  test('with none done, the window starts at the top: the title and the first step under way', () => {
    const lines = linesOf(plan(30, 0))
    expect(textOf([lines[nowRow(lines)]!])).toContain('Step 1 · under way')
    expect(followOffset(lines, 12)).toBe(0)
    expect(window(lines, 12)).toContain('PLAN.md')
  })

  test('a plan shorter than the window never scrolls, whichever step is under way', () => {
    for (const done of [0, 2, 4]) {
      const lines = linesOf(plan(4, done))
      expect(followOffset(lines, 40)).toBe(0)
    }
  })

  test('a plan with no steps has a row to follow and nothing to scroll', () => {
    const lines = linesOf([])
    expect(nowRow(lines)).toBeGreaterThanOrEqual(0)
    expect(followOffset(lines, 12)).toBe(0)
  })
})

describe('the checks on the timeline, under the goal', () => {
  const ultra = { goal: 'ship it.', check: 'npm test', phase: 'work' as const, sinceReview: 0, quietReviews: 0, checkFails: 0, models: { floor: 'sonnet', ceiling: 'opus' }, headroomStreak: 0, gear: { model: 'opus', effort: 'high' as const, subagents: 2, subagentModel: 'sonnet', fanout: false } }
  const last = (result: 'pass' | 'fail') => ({ result, revision: 1, ticks: 0, attempt: 1, at: NOW, output: '' })
  const auto = (checks?: NonNullable<PaceAuto['run']>['checks']): PaceAuto => ({ ...RUN, ultra, run: { ...idle(), mode: 'ultra' as const, plan: 'PLAN.md', phase: 'running' as const, ...(checks ? { checks } : {}) } })
  const lines = (a: PaceAuto) => planLines(plan(3, 1), { plan: 'PLAN.md', auto: a, cols: 80, now: NOW, rows: Infinity })

  test('say each check\'s last result, in the warning color when it is no pass', () => {
    const l = lines(auto({ goal: { last: last('fail'), running: null, runs: 2, streak: 2 } }))
    const row = l.find(r => textOf([r]).startsWith('check  '))!
    expect(textOf([row])).toBe('check  goal failed 2× in a row')
    expect(row.some(s => s.color === 'warning' && s.t.includes('failed'))).toBe(true)
    expect(l.findIndex(r => textOf([r]).startsWith('check  '))).toBe(l.findIndex(r => textOf([r]).startsWith('goal  ')) + 1)
  })

  test('say what is running, with how long', () => {
    const l = lines(auto({ goal: { last: null, running: { startedAt: NOW - 2 * 60_000, revision: 1, ticks: 0 }, runs: 0, streak: 0 } }))
    expect(textOf(l)).toContain('check  goal running 2m')
  })

  test('say nothing before a check has run, or for a run with no ultra pace', () => {
    expect(textOf(lines(auto()))).not.toContain('check  ')
    expect(textOf(linesOf(plan(3, 1)))).not.toContain('check  ')
  })
})

describe('a step with sub-steps on the timeline', () => {
  const sub = (id: string, title: string, state: 'done' | 'next') => ({ id, title, state })
  const STEPS: Step[] = [
    { text: 'Read the feed', state: 'done', section: null },
    { text: 'Draw the band', state: 'now', section: null, substeps: [sub('bars', 'Draw the bars', 'done'), sub('sheen', 'Draw the sheen', 'next'), sub('sparks', 'Draw the sparks', 'next')] },
    { text: 'Ship it', state: 'next', section: null, substeps: [sub('a', 'Tag it', 'next'), sub('b', 'Say so', 'next')] },
    { text: 'Rest', state: 'next', section: null },
  ]
  const drawn = (steps: readonly Step[], cols = 120) => textOf(planLines(steps, { plan: 'PLAN.md', auto: RUN, cols, now: NOW, rows: Infinity }))

  test('the step under way says how many of its sub-steps are done and which it is on', () => {
    expect(drawn(STEPS)).toContain('Draw the band · under way · 1 of 3 sub-steps · now Draw the sheen')
  })

  test('a step up next or further on says how many of its sub-steps are done, and a step with none says nothing of them', () => {
    const text = drawn(STEPS)
    expect(text).toContain('Ship it · up next · 0 of 2 sub-steps')
    expect(text).not.toContain('Rest ·')
    expect(drawn(STEPS.filter(s => !s.substeps))).not.toContain('sub-step')
  })

  test('a step done says nothing of its sub-steps, and the count of steps done is still of steps', () => {
    const all = STEPS.map((s, i) => (i === 1 ? { ...s, state: 'done' as const, substeps: s.substeps!.map(x => ({ ...x, state: 'done' as const })) } : s))
    const text = drawn(all)
    expect(text).not.toContain('3 of 3 sub-steps')
    expect(text).toContain('2 of 4 steps done')
  })
})
