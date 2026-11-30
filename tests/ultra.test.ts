import { describe, expect, test } from 'claude-code/testing'

import { CHECK_DEFAULT_MINUTES, CHECK_MAX_MINUTES } from '../core/plan.ts'
import { fanoutPrompt, ultraProtocol } from '../core/run/ultra.ts'

// What ultra pace decides is in tests/run.test.ts, through the machine; this holds its prompts' fixed text and the limits of a goal's Check.

describe('ultra pace\'s prompts', () => {
  test('a subagent on a fan-out gets the goal, its one step, the rules, and where to write its report', () => {
    const text = fanoutPrompt('pace ships 1.0 with CI green.', 'Bump plugin.json', 2)
    expect(text).toContain('pace ships 1.0 with CI green.')
    expect(text).toContain('Bump plugin.json')
    expect(text).toContain('.pace/fanout/2.md')
    expect(text).toMatch(/red first/i)
    expect(text).toMatch(/do not tick/i)
  })

  test('its instructions are fixed text, so the system prompt stays cached, and name every marker', () => {
    expect(ultraProtocol()).toBe(ultraProtocol())
    for (const m of ['pace_step_done', 'pace_wait', 'pace_goal', 'pace_replan', 'pace_block', 'PACE: GOAL', 'parallel', '.pace/handoff.md']) {
      expect(ultraProtocol()).toContain(m)
    }
  })
})

describe("a goal's Check timeout", () => {
  test('is ten minutes unless the plan file says more, and at most 60', () => {
    expect(CHECK_DEFAULT_MINUTES).toBe(10)
    expect(CHECK_MAX_MINUTES).toBe(60)
  })
})
