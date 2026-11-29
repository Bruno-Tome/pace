import { describe, expect, test } from 'claude-code/testing'

import * as planCore from '../core/plan.ts'
import { goalOf } from '../core/plan.ts'
import { fanoutPrompt, ultraProtocol } from '../core/run/ultra.ts'

// What ultra pace decides is in tests/run.test.ts, through the machine; this holds its prompts' fixed text and what a plan's goal says of its Check and its reviewers.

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
    for (const m of ['pace_step_done', 'pace_wait', 'pace_goal', 'pace_replan', 'pace_block', 'PACE: GOAL', '## Revisions', '(parallel)', '.pace/handoff.md']) {
      expect(ultraProtocol()).toContain(m)
    }
  })
})


describe("a goal's Check timeout", () => {
  // A Check of 11m40s failed twice with no defect: the engine's 10 minutes was the only limit, and the plan could not say
  const goal = (...lines: string[]) => goalOf(['## Goal', 'Ship it.', 'Done when:', '- CI is green', 'Check: `claude plugin test .`', ...lines, '## Steps', '- [ ] a'].join('\n'))

  test('reads the line as plans write it, and keeps it out of the goal\'s text', () => {
    expect((goal('Check timeout: 20m') as any)?.checkTimeout).toBe(20)
    expect(goal('Check timeout: 20m')?.text).toBe('Ship it.')
    expect(goal('Check timeout: 20m')?.check).toBe('claude plugin test .')
  })

  test('reads trailing words, other units and other spellings', () => {
    expect((goal('Check timeout: 10m (the Check runs in about 2 minutes on this machine)') as any)?.checkTimeout).toBe(10)
    expect((goal('check TIMEOUT: 15M') as any)?.checkTimeout).toBe(15)
    expect((goal('Check timeout: 25 minutes') as any)?.checkTimeout).toBe(25)
    expect((goal('Check timeout: 30min') as any)?.checkTimeout).toBe(30)
    expect((goal('Check timeout: 1h') as any)?.checkTimeout).toBe(60)
    expect((goal('Check timeout: 90s') as any)?.checkTimeout).toBe(1.5)
    expect((goal('Check timeout: 12.5m') as any)?.checkTimeout).toBe(12.5)
    expect(goal('Check timeout: 20m')?.text).not.toContain('timeout')
    expect(goal('Check timeout: 10m (about 2 minutes)')?.text).toBe('Ship it.')
  })

  test('is at most 60 minutes', () => {
    expect((planCore as any).CHECK_MAX_MINUTES).toBe(60)
    for (const line of ['Check timeout: 61m', 'Check timeout: 3h', 'Check timeout: 90m', 'Check timeout: 100000m']) expect((goal(line) as any)?.checkTimeout).toBe(60)
  })

  test('is the default when the plan says none, or says nothing a person could mean', () => {
    expect((goal() as any)?.checkTimeout).toBeUndefined()
    for (const line of ['Check timeout: soon', 'Check timeout:', 'Check timeout: 0m', 'Check timeout: -5m', 'Check timeout: m20']) expect((goal(line) as any)?.checkTimeout).toBeUndefined()
    const checkMinutes = (planCore as any).checkMinutes as (m?: number) => number
    expect((planCore as any).CHECK_DEFAULT_MINUTES).toBe(10)
    expect(checkMinutes(undefined)).toBe(10)
    expect(checkMinutes(20)).toBe(20)
    expect(checkMinutes(500)).toBe(60)
  })

  test('a goal with no Check: line can still carry a timeout, and a Check: line is not a timeout', () => {
    const g = goalOf('## Goal\nShip it.\nCheck timeout: 20m\n## Steps')
    expect(g).toMatchObject({ text: 'Ship it.', check: null, checkTimeout: 20 })
    expect(goalOf('## Goal\nShip it.\nCheck: `sh run.sh --timeout 20m`\n## Steps')).toMatchObject({ check: 'sh run.sh --timeout 20m' })
    expect(goalOf('## Goal\nShip it.\nCheck: `sh run.sh --timeout 20m`\n## Steps')?.checkTimeout).toBeUndefined()
  })
})

describe("a goal's Reviewers", () => {
  const goal = (...lines: string[]) => goalOf(['## Goal', 'Ship it.', 'Done when:', '- CI is green', 'Check: `claude plugin test .`', ...lines, '## Steps', '- [ ] a'].join('\n')) as any

  test('reads the subagent types on the line, and keeps it out of the goal\'s text', () => {
    expect(goal('Reviewers: code-reviewer, security-review').reviewers).toEqual(['code-reviewer', 'security-review'])
    expect(goal('Reviewers: code-reviewer, security-review').text).toBe('Ship it.')
  })

  test('reads them as plans write them: in code marks, with "and", a plugin\'s name, words in parentheses', () => {
    expect(goal('Reviewers: `code-reviewer` and `security-review`').reviewers).toEqual(['code-reviewer', 'security-review'])
    expect(goal('reviewers: pr-review-toolkit:code-reviewer; security-review (inline at ease)').reviewers).toEqual(['pr-review-toolkit:code-reviewer', 'security-review'])
    expect(goal('Reviewers: code-reviewer, code-reviewer').reviewers).toEqual(['code-reviewer'])
  })

  test('is none when the plan names none, or names nothing', () => {
    expect(goal().reviewers).toBeUndefined()
    expect(goal('Reviewers:').reviewers).toBeUndefined()
    expect(goal('Reviewers: ,').reviewers).toBeUndefined()
  })
})

