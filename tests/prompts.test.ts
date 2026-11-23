import { describe, expect, test } from 'claude-code/testing'

import type { PaceGear } from '../types'
import { HANDOFF_FILE } from '../core/auto.ts'
import {
  closingPrompt,
  FANOUT_DIR,
  fanoutPrompt,
  gearNote,
  integratePrompt,
  planPrompt,
  reviewPrompt,
  ultraProtocol,
  verifyPrompt,
  workPrompt,
} from '../core/ultra.ts'

const PLAN = 'PLAN.md'
const GEAR: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }

describe('the prompts ultra pace sends', () => {
  test('each names the plan file it works from', () => {
    for (const p of [planPrompt(PLAN), workPrompt(PLAN), reviewPrompt(PLAN, 'why'), integratePrompt(PLAN, ['a']), verifyPrompt(PLAN), closingPrompt(PLAN, 'g')])
      expect(p).toContain(PLAN)
  })

  test('a review says why, and adds the check output only when there is one', () => {
    expect(reviewPrompt(PLAN, 'five turns since the last')).toContain('against its goal: five turns since the last.')
    expect(reviewPrompt(PLAN, 'x')).not.toContain('```')
    expect(reviewPrompt(PLAN, 'x', '')).not.toContain('```')
    expect(reviewPrompt(PLAN, 'x', '2 failed')).toContain('```\n2 failed\n```')
  })

  test('integrating quotes each step and points at the reports', () => {
    const p = integratePrompt(PLAN, ['write tests', 'fix bug'])
    expect(p).toContain('"write tests", "fix bug"')
    expect(p).toContain(`${FANOUT_DIR}/`)
  })

  test('the closing report carries the goal and its five headings', () => {
    const p = closingPrompt(PLAN, 'All green.')
    expect(p).toContain('All green.')
    for (const h of ['What got done', 'Why it stopped', 'What needs you', 'How to do it', 'The plan now']) expect(p).toContain(`**${h}**`)
  })

  test('verifying asks for the PACE: GOAL line', () => {
    expect(verifyPrompt(PLAN)).toContain('PACE: GOAL')
  })
})

describe('the prompt for a subagent on a fan-out', () => {
  test('it holds the goal, the one step and a report path numbered by step', () => {
    const p = fanoutPrompt('ship it', 'write tests', 3)
    expect(p).toContain('toward this goal: ship it')
    expect(p).toContain('Your step, and only this step: write tests')
    expect(p).toContain(`${FANOUT_DIR}/3.md`)
    expect(p).toContain('Do not tick the plan')
  })
})

describe('the gear in each prompt', () => {
  test('several subagents may take searches, reads and independent steps', () => {
    expect(gearNote(GEAR)).toBe(' Pace allows 2 subagents on sonnet: delegate searches, reads and independent steps.')
  })

  test('one subagent is singular and kept to searches and reads', () => {
    expect(gearNote({ ...GEAR, subagents: 1, subagentModel: 'haiku' })).toBe(' Pace allows 1 subagent on haiku: keep it to searches and reads, the rest inline.')
  })

  test('no subagents says none, and names no model', () => {
    const note = gearNote({ ...GEAR, subagents: 0 })
    expect(note).toContain('no subagents')
    expect(note).not.toContain('sonnet')
  })
})

describe('ultra pace\'s instructions', () => {
  test('they are fixed text, so the prompt cache keeps them', () => {
    expect(ultraProtocol()).toBe(ultraProtocol())
  })

  test('they name the handoff file and every PACE line', () => {
    const p = ultraProtocol()
    expect(p).toContain(HANDOFF_FILE)
    for (const l of ['PACE: NEXT', 'PACE: WAITING', 'PACE: REPLAN', 'PACE: GOAL', 'PACE: BLOCKED']) expect(p).toContain(l)
  })

  test('the work prompt names the reviewers a goal asks for, and says they are not counted against the gear', () => {
    const p = (workPrompt as (plan: string, reviewers?: readonly string[]) => string)(PLAN, ['code-reviewer', 'security-review'])
    expect(p).toContain('code-reviewer')
    expect(p).toContain('security-review')
    expect(p).toMatch(/not counted/i)
    // With none named it is the prompt it was
    expect((workPrompt as (plan: string, reviewers?: readonly string[]) => string)(PLAN, undefined)).toBe(workPrompt(PLAN))
    expect((workPrompt as (plan: string, reviewers?: readonly string[]) => string)(PLAN, [])).toBe(workPrompt(PLAN))
    expect(workPrompt(PLAN)).not.toMatch(/reviewer/i)
  })

  test('they say which questions pace does not answer, so a declined one is no surprise', () => {
    const p = ultraProtocol()
    for (const word of ['merging', 'secrets', 'credentials', 'protected files', 'Never auto-answer:']) expect(p).toContain(word)
  })

  test('they tell the planner to time the Check and set its limit, and say what the limits are', () => {
    // A Check of 11m40s was stopped at ten minutes with no defect: the plan says how long its Check may run
    const p = ultraProtocol()
    expect(p).toMatch(/time the Check/i)
    expect(p).toContain('Check timeout:')
    expect(p).toContain('10 minutes')
    expect(p).toContain('60')
  })
})
