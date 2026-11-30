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

// One resolver for every host: the folder listing is the host's (`list`), the walk and the names are the core's. A plan is the plan file, so every name here is one.

type Resolved = { plan: string } | { error: string }
const resolver = (p: typeof plan) => (p as unknown as { resolvePlan: (list: (dir: string) => Promise<string[]>, cwd: string, typed: string) => Promise<Resolved> }).resolvePlan

/** A disk of these files: a folder's listing is the first name under it of each file */
const disk = (files: string[]) => async (dir: string) => {
  const prefix = dir.endsWith('/') ? dir : `${dir}/`
  return [...new Set(files.filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length).split('/')[0]!))]
}
const FILES = ['/repo/.pace/plan.json', '/repo/docs/Plan.json', '/repo/docs/notes.txt', '/repo/old/plan.json', '/repo/old/PLAN.json']

test('a plan is its name on disk, in whatever case it was typed', async () => {
  const resolvePlan = resolver(plan)
  for (const typed of ['.pace/plan.json', '.PACE/Plan.JSON', '.pace/PLAN.json']) {
    expect(await resolvePlan(disk(FILES), '/repo', typed)).toEqual({ plan: '.pace/plan.json' })
  }
})

test('every folder of the path is named as it is on disk', async () => {
  const resolvePlan = resolver(plan)
  expect(await resolvePlan(disk(FILES), '/repo', 'DOCS/plan.json')).toEqual({ plan: 'docs/Plan.json' })
})

test('a plan that is not there is refused, with where it looked', async () => {
  const resolvePlan = resolver(plan)
  const r = await resolvePlan(disk(FILES), '/repo', '.pace/missing.json')
  expect('error' in r && r.error).toContain('missing.json')
})

test('two files that differ only in case are not guessed between: the exact spelling is the plan, another is refused', async () => {
  const resolvePlan = resolver(plan)
  expect(await resolvePlan(disk(FILES), '/repo', 'old/plan.json')).toEqual({ plan: 'old/plan.json' })
  expect(await resolvePlan(disk(FILES), '/repo', 'old/PLAN.json')).toEqual({ plan: 'old/PLAN.json' })
  expect('error' in (await resolvePlan(disk(FILES), '/repo', 'old/Plan.json'))).toBe(true)
})

test('the default is the plan file of the .pace folder; with none it says to write one', async () => {
  const resolvePlan = resolver(plan)
  expect(await resolvePlan(disk(FILES), '/repo', 'ROADMAP.md')).toEqual({ plan: '.pace/plan.json' })
  const none = await resolvePlan(disk(['/repo/ROADMAP.md']), '/repo', 'ROADMAP.md')
  expect('error' in none && none.error).toContain('plan file')
})
