import { describe, expect, test } from 'claude-code/testing'

import { stepLinesOf, stepsOf, tickStep } from '../core/plan.ts'

const PLAN = [
  '# Plan', '', '## Goal', '', '- [ ] not a step: the goal block', '', '## Steps', '',
  '- [x] **First.** done already', '  - [ ] a sub-item, not a step', '- [ ] **Second.** next', '- [ ] **Third.** (parallel)', '', '## Revisions', '', '- [ ] a revision line, not a step',
].join('\n')

describe('ticking a step in the plan file', () => {
  test('the nth step, counted as stepsOf counts them, is ticked and nothing else changes', () => {
    const out = tickStep(PLAN, 1)
    expect(out).toBe(PLAN.replace('- [ ] **Second.** next', '- [x] **Second.** next'))
    expect(stepsOf(out!, false).map(s => s.state)).toEqual(['done', 'done', 'next'])
  })

  test('a step already ticked, or one the plan has not, is left alone: null', () => {
    expect(tickStep(PLAN, 0)).toBe(null)
    expect(tickStep(PLAN, 3)).toBe(null)
    expect(tickStep(PLAN, -1)).toBe(null)
  })

  test('the goal block, the revision log and sub-items are not steps to tick', () => {
    expect(stepLinesOf(PLAN).length).toBe(stepsOf(PLAN, false).length)
    expect(tickStep(PLAN, 2)).toContain('- [x] **Third.** (parallel)')
    expect(tickStep(PLAN, 2)).toContain('- [ ] a revision line, not a step')
    expect(tickStep(PLAN, 2)).toContain('- [ ] not a step: the goal block')
  })

  test('numbered and starred lists, other indents and Windows line ends are kept as they were', () => {
    const md = '1. [ ] one\r\n2) [ ] two\r\n* [ ] three'
    expect(tickStep(md, 1)).toBe('1. [ ] one\r\n2) [x] two\r\n* [ ] three')
    expect(tickStep(md, 2)).toBe('1. [ ] one\r\n2) [ ] two\r\n* [x] three')
  })

  test('the step lines agree with stepsOf on plans of other shapes', () => {
    for (const md of ['', 'no steps here', '- [ ] a\n- [x] b', '\t- [ ] tabbed\n\t- [ ] two', '## Steps\n  - [ ] indented\n  - [x] two\n    - [ ] deeper']) {
      expect(stepLinesOf(md).length).toBe(stepsOf(md, false).length)
    }
  })
})
