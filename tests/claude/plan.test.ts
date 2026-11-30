import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto } from '../../types'
import { stepsOfPlan, underway } from '../../core/plan/planread.ts'
import { followOffset, planFrame, scrollBy } from '../../core/view/timeline.ts'
import { planLines, type Line } from '../../core/view.ts'
import { idsOf, planOf, runOf } from '../../testing/planfixture.ts'
import type { Plan } from '../../core/plan/planfile.ts'
import { NOW } from './world.ts'

const PLAN = planOf({
  steps: [
    { title: 'Set up the repo', tags: ['Phase one'] },
    { title: 'Write the parser', tags: ['Phase one'] },
    { title: 'Draw the timeline', tags: ['Phase two'] },
    { title: 'Animate the steps', tags: ['Phase two'] },
    { title: 'Ship it', tags: ['Phase two'] },
  ],
})

const NAME = '.pace/plan.json'
const RUN: PaceAuto = { plan: NAME, turns: 5, max: 40 }

/** The steps of a plan as a run is shown them: the first ids done, the first not done under way when `active` */
const stepsOf = (plan: Plan, done: number, active: boolean) => underway(stepsOfPlan(plan, runOf(plan, idsOf(plan).slice(0, done))), active)
const PLAN_DONE = 2
/** A plan of N steps titled Step 1 to Step N */
const numbered = (n: number) => planOf({ steps: Array.from({ length: n }, (_, i) => `Step ${i + 1}`) })

const textOfLines = (lines: Line[]) => lines.map(l => l.map(s => s.t).join('')).join('\n')
const draw = (plan: Plan | null, auto: PaceAuto | null, more: { rows?: number } = {}) =>
  textOfLines(planLines(plan ? stepsOf(plan, PLAN_DONE, auto != null && !auto.paused) : [], { plan: NAME, auto, cols: 80, now: NOW, ...more }))

describe('the plan timeline', () => {
  test('reads the plan file as steps: done by the run file, the first not done under way while auto mode runs', () => {
    const steps = stepsOf(PLAN, PLAN_DONE, true)
    expect(steps.map(s => s.text)).toEqual(['Set up the repo', 'Write the parser', 'Draw the timeline', 'Animate the steps', 'Ship it'])
    expect(steps.map(s => s.state)).toEqual(['done', 'done', 'now', 'next', 'next'])
    expect(steps.map(s => s.section)).toEqual(['Phase one', 'Phase one', 'Phase two', 'Phase two', 'Phase two'])
  })

  test('with auto mode not running no step is under way', () => {
    expect(stepsOf(PLAN, PLAN_DONE, false).map(s => s.state)).toEqual(['done', 'done', 'next', 'next', 'next'])
  })

  test('draws the steps done, the one under way and the one up next, with the count done and the turn', () => {
    const text = draw(PLAN, RUN)
    expect(text).toContain(NAME)
    expect(text).toContain('2 of 5 steps done')
    expect(text).toContain('turn 5 of 40')
    expect(text).toMatch(/✔ +Set up the repo/)
    expect(text).toMatch(/◉ +Draw the timeline · under way/)
    expect(text).toMatch(/○ +Animate the steps · up next/)
    expect(text).toMatch(/○ +Ship it$/m)
  })

  test('a long plan folds the steps done long ago and the ones far ahead to fit its rows', () => {
    // 20 of 30 done: step 21 is under way
    const lines = planLines(stepsOf(numbered(30), 20, true), { plan: NAME, auto: RUN, cols: 80, now: NOW, rows: 20 })
    const text = textOfLines(lines)
    expect(lines.length).toBeLessThanOrEqual(20)
    expect(text).toMatch(/◉ +Step 21 · under way/)
    expect(text).toMatch(/✔ +Step 20$/m)
    expect(text).not.toMatch(/Step 1$/m)
    expect(text).toMatch(/✔ +\d+ earlier steps done/)
    expect(text).toMatch(/○ +\d+ more steps/)
  })

  test('a long step wraps under its own text in a narrow sidebar, the line down the left unbroken', () => {
    const plan = planOf({ steps: ['Set up the repository with its tooling and its tests', 'Draw the plan as a timeline in a sidebar beside Claude', 'Ship it'] })
    const steps = stepsOf(plan, 1, true)
    const lines = planLines(steps, { plan: NAME, auto: RUN, cols: 30, now: NOW })
    const rows = lines.map(l => l.map(s => s.t).join(''))
    for (const r of rows) expect([...r].length).toBeLessThanOrEqual(30)
    // The text column, right of the 5-column gutter that holds the marks and the line
    const text = rows.slice(3).map(r => [...r].slice(5).join('')).join(' ')
    expect(text.replace(/\s+/g, ' ')).toContain('Draw the plan as a timeline in a sidebar beside Claude · under way')
    // The done step's second row sits on the line down to the next step; the step under way's on the dotted one ahead
    expect(rows.some(r => /^  │  +\S/.test(r))).toBe(true)
    expect(rows.some(r => /^  ┆  +\S/.test(r))).toBe(true)
    // A wrapped row starts at the text column, and a step's tag is never split across rows
    for (const r of rows.slice(3)) expect(r).not.toMatch(/^  \S   /)
    for (const width of [24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 40, 44, 46]) {
      const at = planLines(steps, { plan: NAME, auto: RUN, cols: width, now: NOW }).map(l => l.map(s => s.t).join(''))
      for (const r of at.slice(3)) expect(r).not.toMatch(/^  \S   /)
      expect(at.some(r => r.includes('· under way'))).toBe(true)
      expect(at.some(r => r.includes('· up next'))).toBe(true)
    }
  })

  test('says why auto mode is not moving: holding, waiting, paused or off', () => {
    expect(draw(PLAN, { ...RUN, heldUntil: NOW + 3600_000, why: 'Gassed out' })).toContain('holding until')
    expect(draw(PLAN, { ...RUN, waitingUntil: NOW + 900_000, why: 'Waiting on CI' })).toContain('Waiting on CI')
    expect(draw(PLAN, { ...RUN, paused: true, why: 'You interrupted' })).toContain('paused')
    expect(draw(PLAN, null)).toContain('auto mode off')
  })

  test('a plan with no steps says how to write them', () => {
    expect(draw(null, null)).toContain('write them in .pace/plan.json (the pace-plans skill says how)')
  })
})

describe('the timeline\'s animation', () => {
  const lines = planLines(stepsOf(PLAN, PLAN_DONE, true), { plan: NAME, auto: RUN, cols: 80, now: NOW })
  const glyphs = (ls: Line[]) => textOfLines(ls)

  test('the lines come in from the top, one a frame', () => {
    expect(planFrame(lines, 0, null).filter(l => l.length).length).toBe(1)
    expect(planFrame(lines, 3, null).filter(l => l.length).length).toBe(lines.slice(0, 4).filter(l => l.length).length)
    expect(glyphs(planFrame(lines, 100, null))).toContain('Draw the timeline')
  })

  test('the step under way spins and a dot runs down the line into it', () => {
    const frames = new Set(Array.from({ length: 24 }, (_, f) => glyphs(planFrame(lines, 100 + f, null))))
    expect(frames.size).toBeGreaterThan(3)
    expect([...frames].some(t => t.includes('●'))).toBe(true)
    expect([...frames].some(t => /[◐◓◑◒] +Draw the timeline/.test(t))).toBe(true)
  })

  test('the step ticked off last pops into its check, then stays one', () => {
    const at = (f: number) => glyphs(planFrame(lines, 100 + f, 100))
    expect(Array.from({ length: 12 }, (_, f) => at(f)).some(t => /✱ +Write the parser/.test(t))).toBe(true)
    expect(at(40)).toMatch(/✔ +Write the parser/)
  })
})

describe('the timeline of an ultra run', () => {
  const RUN_U: PaceAuto = {
    plan: NAME, turns: 4, max: 80,
    ultra: {
      goal: 'pace ships 1.0 with CI green.', check: null, phase: 'review', sinceReview: 0, quietReviews: 0, checkFails: 0,
      models: { floor: 'sonnet', ceiling: 'opus' }, headroomStreak: 0,
      gear: { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true },
      fanout: { agentIds: ['a1'], steps: ['Move Unreleased'] },
    },
  }
  const plan = planOf({ steps: ['Write CI', 'Bump plugin.json', { title: 'Move Unreleased', parallel: 'fan' }, 'Tag it'] })

  test('says the goal under the title, the phase on the step under way, and marks the steps out on subagents', () => {
    const text = textOfLines(planLines(stepsOf(plan, 1, true), { plan: NAME, auto: RUN_U, cols: 80, now: NOW }))
    expect(text).toContain('goal  pace ships 1.0 with CI green.')
    expect(text).toMatch(/◉ +Bump plugin.json · review/)
    expect(text).toMatch(/Move Unreleased · with a subagent/)
  })
})

describe('scrolling the sidebar', () => {
  test('arrows and j/k move a row, page keys a screen less a row, Home and End to either end, kept within the plan', () => {
    // 50 lines in 20 rows: the window can start anywhere from 0 to 30
    expect(scrollBy(10, 'down', 50, 20)).toBe(11)
    expect(scrollBy(10, 'k', 50, 20)).toBe(9)
    expect(scrollBy(10, 'pagedown', 50, 20)).toBe(29)
    expect(scrollBy(25, 'pagedown', 50, 20)).toBe(30)
    expect(scrollBy(3, 'pageup', 50, 20)).toBe(0)
    expect(scrollBy(10, 'end', 50, 20)).toBe(30)
    expect(scrollBy(10, 'home', 50, 20)).toBe(0)
    // A plan that fits never moves
    expect(scrollBy(0, 'down', 10, 20)).toBe(0)
  })

  test('the window starts where the step under way shows, a few rows of what is done above it', () => {
    const lines = planLines(stepsOf(numbered(30), 20, true), { plan: NAME, auto: RUN, cols: 80, now: NOW, rows: Infinity })
    const at = followOffset(lines, 12)
    const shown = textOfLines(lines.slice(at, at + 12))
    expect(shown).toContain('Step 21 · under way')
    expect(shown).toContain('Step 20')
  })
})
