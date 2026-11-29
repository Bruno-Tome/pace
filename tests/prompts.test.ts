import { describe, expect, test } from 'claude-code/testing'

import type { PaceGear } from '../types'
import { HANDOFF_FILE, neverAnswerMessage, protocol } from '../core/run/auto.ts'
import { TOOLS } from '../core/run/tools.ts'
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
} from '../core/run/ultra.ts'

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

  test('the closing report names each check\'s last result, when it has any', () => {
    expect(closingPrompt(PLAN, 'All green.')).not.toContain('checks at the end')
    const p = closingPrompt(PLAN, 'All green.', ['goal passed', 'lint failed'])
    expect(p).toContain('The checks at the end: goal passed; lint failed.')
  })

  test('verifying asks for the PACE: GOAL line', () => {
    expect(verifyPrompt(PLAN)).toContain('pace_goal')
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

  test('they name the handoff file and every tool, the PACE lines as the fallback', () => {
    const p = ultraProtocol()
    expect(p).toContain(HANDOFF_FILE)
    for (const l of ['pace_step_done', 'pace_wait', 'pace_replan', 'pace_goal', 'pace_block', 'PACE: GOAL', 'PACE: REPLAN']) expect(p).toContain(l)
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

describe('the protocol is the tools', () => {
  const both = [['auto mode', protocol()], ['ultra pace', ultraProtocol()]] as const
  for (const [name, text] of both) {
    test(`${name}'s instructions say what to call when, with no file to look up`, () => {
      for (const t of ['pace_step_done', 'pace_wait', 'pace_block']) expect(text).toContain(t)
      expect(text).toMatch(/never .*sleep|sleep.*never/i)
      expect(text).toMatch(/polling loop|poll/i)
      expect(text).toMatch(/several pace calls|more than one pace call|one script/i)
      expect(text).toMatch(/markers? .*(deprecated|fallback)|fallback/i)
    })
  }
  test("ultra pace's instructions add replan, goal, room and the reviewers", () => {
    const t = ultraProtocol()
    for (const n of ['pace_replan', 'pace_goal', 'pace_room', 'Reviewers:']) expect(t).toContain(n)
  })
  test('declining a question points to pace_block, and the verify prompt to pace_goal', () => {
    expect(neverAnswerMessage('merge')).toContain('pace_block')
    expect(verifyPrompt(PLAN)).toContain('pace_goal')
  })
  test("a tool's description needs no file read: pace_wait says never to sleep, every one is a sentence or more", () => {
    const wait = TOOLS.find(t => t.name === 'pace_wait')!
    expect(wait.description).toMatch(/sleep/)
    for (const t of TOOLS) expect(t.description.length).toBeGreaterThan(80)
  })
})
describe('on a plan file the prompts speak its tools, not Markdown', () => {
  const FILE = '.pace/plan.json'
  const WRONG = ['## Steps', '## Revisions', 'under ##', 'Edit']

  test('the plan prompt checks the steps against the goal and changes them only with pace_replan', () => {
    const p = planPrompt(FILE)
    expect(p).toContain(FILE)
    expect(p).toContain('pace_replan')
    for (const w of WRONG) expect(p).not.toContain(w)
    expect(p).toContain('No production code this turn.')
    expect(planPrompt(PLAN)).toContain('under ## Steps')
    expect(planPrompt(PLAN)).toContain('under ## Revisions')
    expect(planPrompt(PLAN)).not.toContain('pace_replan')
  })

  test('the review prompt keeps its reason and tail, and changes steps with pace_replan, saying why in its why', () => {
    const p = reviewPrompt(FILE, 'five steps since the last review', '2 failed')
    expect(p).toContain('against its goal: five steps since the last review.')
    expect(p).toContain('pace_replan')
    expect(p).toContain('why')
    expect(p).toContain('```\n2 failed\n```')
    for (const w of WRONG) expect(p).not.toContain(w)
    expect(reviewPrompt(PLAN, 'x')).toContain('log each change under ## Revisions.')
    expect(reviewPrompt(PLAN, 'x')).not.toContain('pace_replan')
  })

  test('the integrate prompt ticks with pace_step_done and adds what is missing with pace_replan, and never tells the model to reopen a step: a done step of a plan file cannot be reopened by it', () => {
    const p = integratePrompt(FILE, ['write tests'])
    expect(p).toContain('"write tests"')
    expect(p).toContain(`${FANOUT_DIR}/`)
    expect(p).toContain('pace_step_done')
    expect(p).toContain('pace_replan')
    expect(p).toContain('stays open')
    expect(p).not.toContain('reopen')
    for (const w of WRONG) expect(p).not.toContain(w)
    expect(integratePrompt(PLAN, ['a'])).toContain('tick the steps that hold and reopen what does not.')
  })
})
