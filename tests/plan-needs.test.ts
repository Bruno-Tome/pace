import { expect, test } from 'claude-code/testing'

import * as plan from '../core/plan.ts'

// A run needs something of its plan: auto mode a checklist with a step left, ultra pace a goal. A plan that lacks it is
// refused with what it needs, not started and left to idle.

const lacks = (p: typeof plan) => (p as unknown as { planLacks: (kind: 'auto' | 'ultra', markdown: string, plan: string) => string | null }).planLacks

const GOAL = ['## Goal', 'Ship it.', 'Done when:', '- CI is green', 'Check: `claude plugin test .`', '## Steps'].join('\n')

test('auto mode needs a step not yet ticked', () => {
  const planLacks = lacks(plan)
  expect(planLacks('auto', '- [ ] one\n- [x] two', 'ROADMAP.md')).toBeNull()
  expect(planLacks('auto', '- [x] one\n- [x] two', 'ROADMAP.md')).toContain('ROADMAP.md has no unticked step')
  expect(planLacks('auto', '# Notes\nJust prose.', 'ROADMAP.md')).toContain('ROADMAP.md has no unticked step')
  expect(planLacks('auto', '', 'ROADMAP.md')).toContain('no unticked step')
})

test('what auto mode needs is said: a checklist of - [ ] steps', () => {
  expect(lacks(plan)('auto', '# Notes', 'PLAN.md')).toContain('- [ ]')
})

test('a step in the goal block or the revision log is not a step to work on', () => {
  const md = [GOAL, '- [x] only step', '## Revisions', '- [ ] not a step: the log is prose'].join('\n')
  expect(lacks(plan)('auto', md, 'PLAN.md')).toContain('no unticked step')
})

test('ultra pace needs a goal, and no step', () => {
  const planLacks = lacks(plan)
  expect(planLacks('ultra', `${GOAL}\n- [x] done`, 'PLAN.md')).toBeNull()
  expect(planLacks('ultra', GOAL, 'PLAN.md')).toBeNull()
  expect(planLacks('ultra', '- [ ] a step', 'PLAN.md')).toBe('PLAN.md has no ## Goal: ultra pace works toward one. Add the goal, its Done when lines and a Check: command')
  expect(planLacks('ultra', '', 'PLAN.md')).toContain('has no ## Goal')
})
