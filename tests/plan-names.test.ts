import { expect, test } from 'claude-code/testing'

import * as plan from '../core/plan.ts'

// `/pace auto ROADMAP` started a run on a file that does not exist, and the prompts named one plan ROADMAP.md,
// ROADMAP.MD and roadmap.md: on a case-insensitive disk every spelling "exists". The name a run keeps is the one on disk.

const names = (p: typeof plan) => p as unknown as {
  nameOnDisk: (entries: readonly string[], typed: string) => string | undefined
  similarNames: (entries: readonly string[], typed: string) => string[]
}

test('a typed name is the entry on disk: exact, else the same name in another case', () => {
  const { nameOnDisk } = names(plan)
  const entries = ['ROADMAP.md', 'PLAN.md', 'notes.txt']
  expect(nameOnDisk(entries, 'ROADMAP.md')).toBe('ROADMAP.md')
  expect(nameOnDisk(entries, 'ROADMAP.MD')).toBe('ROADMAP.md')
  expect(nameOnDisk(entries, 'roadmap.md')).toBe('ROADMAP.md')
  expect(nameOnDisk(entries, 'Notes.TXT')).toBe('notes.txt')
})

test('a name that is not there is none, and one that is there twice in other cases is only itself', () => {
  const { nameOnDisk } = names(plan)
  expect(nameOnDisk(['ROADMAP.md'], 'ROADMAP')).toBeUndefined()
  expect(nameOnDisk(['ROADMAP.md'], 'ROADMAP.txt')).toBeUndefined()
  expect(nameOnDisk([], 'ROADMAP.md')).toBeUndefined()
  // On a case-sensitive disk two files can differ only in case: the one typed exactly, and no guess for another spelling
  expect(nameOnDisk(['plan.md', 'PLAN.md'], 'plan.md')).toBe('plan.md')
  expect(nameOnDisk(['plan.md', 'PLAN.md'], 'Plan.md')).toBeUndefined()
})

test('a name typed without its extension, or in another case, suggests the files it could mean', () => {
  const { similarNames } = names(plan)
  const entries = ['ROADMAP.md', 'ROADMAP.old', 'PLAN.md', 'notes.txt']
  expect(similarNames(entries, 'ROADMAP')).toEqual(['ROADMAP.md', 'ROADMAP.old'])
  expect(similarNames(entries, 'plan')).toEqual(['PLAN.md'])
  expect(similarNames(entries, 'roadmap.mdx')).toEqual([])
  expect(similarNames(entries, 'nothing')).toEqual([])
})
