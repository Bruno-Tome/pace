import { expect, test } from 'claude-code/testing'

import * as auto from '../core/run/auto.ts'
import * as plan from '../core/plan.ts'

// pace answered "who merges a PR that creates a database" and "accept the change to a protected file" with the
// recommended option, in no time, while no one was at the keyboard. Some questions are the user's: the plan can name
// more of them (`Never auto-answer:`), and a few are always theirs.

const neverOf = (p: typeof plan) => (p as unknown as { neverAutoAnswerOf: (markdown: string) => string[] }).neverAutoAnswerOf
const askedAbout = (a: typeof auto) => (a as unknown as { askedAbout: (qs: readonly object[], extra?: readonly string[]) => string | undefined }).askedAbout
const q = (question: string, ...labels: string[]) => ({ question, header: 'h', multiSelect: false, options: (labels.length ? labels : ['A (Recommended)', 'B']).map(label => ({ label })) })

test('a plan names what pace never answers on a line, the way it names its Check', () => {
  const never = neverOf(plan)
  expect(never('## Goal\nShip it.\nNever auto-answer: database, deploys\n## Steps\n- [ ] a')).toEqual(['database', 'deploys'])
  expect(never('- [ ] a step\nNever auto-answer: payments')).toEqual(['payments'])
  expect(never('NEVER AUTO-ANSWER: Billing; the release and legal (always)')).toEqual(['billing', 'the release', 'legal'])
  expect(never('Never auto-answer: database, database,  , DATABASE')).toEqual(['database'])
  expect(never('- [ ] a step\nCheck: `true`')).toEqual([])
  expect(never('Never auto-answer:')).toEqual([])
  expect(never('')).toEqual([])
})

test('a few topics are always the user\'s: merging, secrets, credentials and protected files', () => {
  const asked = askedAbout(auto)
  expect(asked([q('Who merges a PR that creates a database?')])).toBe('merge')
  expect(asked([q('Accept the change to a protected file?')])).toBe('protected file')
  expect(asked([q('Which secret should the deploy use?')])).toBe('secret')
  expect(asked([q('Use the credentials in .env?')])).toBe('credential')
  expect(asked([q('Merging now or later?')])).toBe('merge')
  expect(asked([q('Rotate the secrets?')])).toBe('secret')
})

test('a topic is a word, in any case and any form of it, in the question, its header or its options', () => {
  const asked = askedAbout(auto)
  expect(asked([q('SHOULD I MERGE IT?')])).toBe('merge')
  expect(asked([q('What next?', 'Merge the branch', 'Wait')])).toBe('merge')
  expect(asked([{ ...q('What next?'), header: 'Credentials' }])).toBe('credential')
  // Not a word that merely holds one: emerge, mergers aside
  expect(asked([q('Does a new pattern emerge?')])).toBeUndefined()
  expect(asked([q('Is a file protected by the linter?')])).toBeUndefined()
})

test('questions that are the agent\'s to settle are not on the list', () => {
  const asked = askedAbout(auto)
  expect(asked([q('Which colour for the button?')])).toBeUndefined()
  expect(asked([q('Use tabs or spaces?')])).toBeUndefined()
  expect(asked([])).toBeUndefined()
})

test('a plan\'s own topics join them, a multi-word topic is a phrase, and the first question that touches one names it', () => {
  const asked = askedAbout(auto)
  expect(asked([q('Which database engine?')], ['database'])).toBe('database')
  expect(asked([q('Which database engine?')])).toBeUndefined()
  expect(asked([q('Release the build now?')], ['the release'])).toBeUndefined()
  expect(asked([q('Cut the release now?')], ['the release'])).toBe('the release')
  expect(asked([q('Is a file protected by the linter?')], ['the release'])).toBeUndefined()
  expect(asked([q('Which colour?'), q('Which database?'), q('Merge?')], ['database'])).toBe('database')
})
