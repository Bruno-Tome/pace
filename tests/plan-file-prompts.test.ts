import { describe, expect, test } from 'claude-code/testing'

import { protocol } from '../core/run/auto.ts'
import { closingPrompt, integratePrompt, planPrompt, reviewPrompt, ultraProtocol, verifyPrompt, workPrompt } from '../core/run/ultra.ts'

// The plan is the plan file, and the run speaks of it alone: no prompt tells the model to write under a Markdown heading, to tick a checkbox,
// or to put a Goal, Check or Reviewers line in a file.

const FILE = '.pace/plan.json'
const MARKDOWN = /## (Steps|Revisions|Goal)|checkbox|Check:|`Reviewers:`|Never auto-answer:|\(parallel\)|Check timeout:|Markdown|unticking/i

describe('what the run says is about the plan file', () => {
  const said: Record<string, string> = {
    plan: planPrompt(FILE),
    work: workPrompt(FILE, ['code-reviewer']),
    review: reviewPrompt(FILE, 'the Check failed', 'tail'),
    integrate: integratePrompt(FILE, ['One', 'Two']),
    closing: closingPrompt(FILE, 'the goal', ['goal ok']),
    verify: verifyPrompt(FILE),
    ultra: ultraProtocol(),
    auto: protocol(),
  }

  for (const [name, text] of Object.entries(said)) {
    test(`the ${name} prompt names no Markdown heading, checkbox or line`, () => {
      expect(MARKDOWN.exec(text)?.[0] ?? null).toBeNull()
    })
  }

  test('the plan and the review prompts change the steps with pace_replan, and the integrate prompt ticks with pace_step_done', () => {
    expect(said.plan).toContain('pace_replan')
    expect(said.review).toContain('pace_replan')
    expect(said.integrate).toContain('pace_step_done')
  })

  test('the instructions say who edits what: pace_replan changes the steps, pace ticks them, a done step is never changed', () => {
    for (const text of [said.ultra!]) {
      expect(text).toContain('pace_replan')
      expect(text).toContain('pace_step_done')
      expect(text).toContain('timeoutMinutes')
      expect(text).toContain('neverAnswer')
    }
  })

  test('a prompt is the same for any plan name given: only a plan file is a plan', () => {
    expect(planPrompt('docs/other.json')).toContain('docs/other.json')
    expect(planPrompt('docs/other.json')).toContain('pace_replan')
  })
})
