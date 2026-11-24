import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto } from '../types'
import { stepsOf } from '../core/plan.ts'
import { idle } from '../core/run.ts'
import { followOffset, nowRow } from '../core/timeline.ts'
import { planLines, type Line } from '../core/view.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const RUN: PaceAuto = { plan: 'PLAN.md', turns: 5, max: 40 }
const plan = (n: number, done: number) => Array.from({ length: n }, (_, i) => `- [${i < done ? 'x' : ' '}] Step ${i + 1}`).join('\n')
const linesOf = (md: string): Line[] => planLines(stepsOf(md, true), { plan: 'PLAN.md', auto: RUN, cols: 80, now: NOW, rows: Infinity })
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

  test('a plan with no checklist has a row to follow and nothing to scroll', () => {
    const lines = linesOf('# Ideas\nJust prose.')
    expect(nowRow(lines)).toBeGreaterThanOrEqual(0)
    expect(followOffset(lines, 12)).toBe(0)
  })
})

describe('the checks on the timeline, under the goal', () => {
  const ultra = { goal: 'ship it.', check: 'npm test', phase: 'work' as const, sinceReview: 0, quietReviews: 0, checkFails: 0, models: { floor: 'sonnet', ceiling: 'opus' }, headroomStreak: 0, gear: { model: 'opus', effort: 'high' as const, subagents: 2, subagentModel: 'sonnet', fanout: false } }
  const last = (result: 'pass' | 'fail') => ({ result, revision: 1, ticks: 0, attempt: 1, at: NOW, output: '' })
  const auto = (checks?: NonNullable<PaceAuto['run']>['checks']): PaceAuto => ({ ...RUN, ultra, run: { ...idle(), mode: 'ultra' as const, plan: 'PLAN.md', phase: 'running' as const, ...(checks ? { checks } : {}) } })
  const lines = (a: PaceAuto) => planLines(stepsOf(plan(3, 1), true), { plan: 'PLAN.md', auto: a, cols: 80, now: NOW, rows: Infinity })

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
