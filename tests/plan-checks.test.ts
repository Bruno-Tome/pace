import { expect, test } from 'claude-code/testing'

import { checksOf } from '../core/plan.ts'

// Today's `Check:` line is one check (ADR 0028): a shell line that gates the goal and runs when the last step is done.

const PLAN = (goal: string) => '# Roadmap\n\n## Goal\n\nship it.\n\nDone when:\n- it works\n\n' + goal + '\n\n## Steps\n- [ ] one\n'

test('a Check: line is one shell check that gates the goal when the last step is done, and its backticks are not part of the command', () => {
  expect(checksOf(PLAN('Check: `sh scripts/goal-check.sh`'))).toEqual([{
    id: 'goal', command: { shell: 'sh scripts/goal-check.sh' }, cwd: null, timeoutMinutes: 10, env: [], pass: { exit: 0, contains: null },
    gate: 'goal', when: 'last-step', retries: 0,
  }])
})

test('the Check timeout: line is its limit in minutes, an hour at most, and ten when there is none', () => {
  expect(checksOf(PLAN('Check: npm test\nCheck timeout: 25m (about 12 on this machine)'))[0]!.timeoutMinutes).toBe(25)
  expect(checksOf(PLAN('Check: npm test\nCheck timeout: 3h'))[0]!.timeoutMinutes).toBe(60)
  expect(checksOf(PLAN('Check: npm test'))[0]!.timeoutMinutes).toBe(10)
})

test('a plan with no Check: line, or no goal, has no checks', () => {
  expect(checksOf(PLAN(''))).toEqual([])
  expect(checksOf('# Roadmap\n\n## Steps\n- [ ] one\n')).toEqual([])
})

test('a Check: line outside the goal section is no check', () => {
  expect(checksOf('## Goal\n\nship.\n\n## Notes\nCheck: rm -rf /\n')).toEqual([])
})
