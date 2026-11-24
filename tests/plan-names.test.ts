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

// One resolver for every host: the folder listing is the host's (`list`), the walk and the names are the core's.

type Resolved = { plan: string } | { error: string }
const resolver = (p: typeof plan) => (p as unknown as { resolvePlan: (list: (dir: string) => Promise<string[]>, cwd: string, typed: string) => Promise<Resolved> }).resolvePlan

/** A disk of these files: a folder's listing is the first name under it of each file */
const disk = (files: string[]) => async (dir: string) => {
  const prefix = dir.endsWith('/') ? dir : `${dir}/`
  return [...new Set(files.filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length).split('/')[0]!))]
}
const FILES = ['/repo/ROADMAP.md', '/repo/PLAN.md', '/repo/docs/Plan.md', '/repo/docs/notes.txt', '/repo/old/plan.md', '/repo/old/PLAN.md']

test('a plan is its name on disk, in whatever case it was typed', async () => {
  const resolvePlan = resolver(plan)
  for (const typed of ['ROADMAP.md', 'ROADMAP.MD', 'roadmap.md', 'Roadmap.Md']) {
    expect(await resolvePlan(disk(FILES), '/repo', typed)).toEqual({ plan: 'ROADMAP.md' })
  }
})

test('every folder of the path is named as it is on disk, and the path stays as typed', async () => {
  const resolvePlan = resolver(plan)
  expect(await resolvePlan(disk(FILES), '/repo', 'DOCS/plan.md')).toEqual({ plan: 'docs/Plan.md' })
  expect(await resolvePlan(disk(FILES), '/repo', './docs/PLAN.MD')).toEqual({ plan: './docs/Plan.md' })
  expect(await resolvePlan(disk(FILES), '/repo/docs', '../roadmap.md')).toEqual({ plan: '../ROADMAP.md' })
  expect(await resolvePlan(disk(FILES), '/elsewhere', '/repo/Docs/NOTES.txt')).toEqual({ plan: '/repo/docs/notes.txt' })
})

test('a plan that is not there is refused, with where it looked and what it could mean', async () => {
  const resolvePlan = resolver(plan)
  const missing = await resolvePlan(disk(FILES), '/repo', 'ROADMAP') as { error: string }
  expect(missing.error).toContain('No such plan file: ROADMAP')
  expect(missing.error).toContain('/repo')
  expect(missing.error).toContain('Did you mean ROADMAP.md?')
  const nothing = await resolvePlan(disk(FILES), '/repo', 'GOAL.md') as { error: string }
  expect(nothing.error).toContain('No such plan file: GOAL.md')
  expect(nothing.error).not.toContain('Did you mean')
  // A folder that is not there is the missing part, and it names no guess for the file
  const folder = await resolvePlan(disk(FILES), '/repo', 'nodocs/Plan.md') as { error: string }
  expect(folder.error).toContain('No such plan file: nodocs/Plan.md')
  expect(folder.error).not.toContain('Did you mean')
  expect('plan' in (await resolvePlan(disk([]), '/repo', 'ROADMAP.md'))).toBe(false)
})

test('two files that differ only in case are not guessed between: the exact spelling is the plan, another is refused', async () => {
  const resolvePlan = resolver(plan)
  expect(await resolvePlan(disk(FILES), '/repo', 'old/plan.md')).toEqual({ plan: 'old/plan.md' })
  expect(await resolvePlan(disk(FILES), '/repo', 'old/PLAN.md')).toEqual({ plan: 'old/PLAN.md' })
  expect('error' in (await resolvePlan(disk(FILES), '/repo', 'old/Plan.md'))).toBe(true)
})

test('a listing that fails is a plan that is not there', async () => {
  const resolvePlan = resolver(plan)
  const r = await resolvePlan(async () => { throw new Error('EACCES') }, '/repo', 'ROADMAP.md')
  expect('error' in r).toBe(true)
})

// The plan a run follows can be a JSON file in the .pace folder (ADR 0030): found by the same walk, in any case, and the default plan when the Markdown default is not there.

test('finds the plan file of the .pace folder, typed in full or in another case', async () => {
  const resolvePlan = resolver(plan)
  const files = ['/repo/.pace/plan.json', '/repo/.pace/run.json', '/repo/ROADMAP.md']
  expect(await resolvePlan(disk(files), '/repo', '.pace/plan.json')).toEqual({ plan: '.pace/plan.json' })
  expect(await resolvePlan(disk(files), '/repo', '.PACE/Plan.JSON')).toEqual({ plan: '.pace/plan.json' })
  expect(await resolvePlan(disk(files), '/repo/docs', '../.pace/plan.json')).toEqual({ plan: '../.pace/plan.json' })
})

test('a bare plan.json that only the .pace folder has is a plan that is not there, and says where it is', async () => {
  const resolvePlan = resolver(plan)
  const r = await resolvePlan(disk(['/repo/.pace/plan.json']), '/repo', 'plan.json') as { error: string }
  expect(r.error).toContain('No such plan file: plan.json')
  expect(r.error).toContain('Did you mean .pace/plan.json?')
})

test('the default plan is .pace/plan.json when the Markdown default is not there, and a ROADMAP.md that is there stays the default', async () => {
  const resolvePlan = resolver(plan)
  expect(await resolvePlan(disk(['/repo/.pace/plan.json']), '/repo', 'ROADMAP.md')).toEqual({ plan: '.pace/plan.json' })
  expect(await resolvePlan(disk(['/repo/.pace/plan.json', '/repo/ROADMAP.md']), '/repo', 'ROADMAP.md')).toEqual({ plan: 'ROADMAP.md' })
  // Only the default gives way: a name typed that is not there is still not there, and with neither file the refusal is today's
  expect('error' in (await resolvePlan(disk(['/repo/.pace/plan.json']), '/repo', 'PLAN.md'))).toBe(true)
  const none = await resolvePlan(disk(['/repo/notes.txt']), '/repo', 'ROADMAP.md') as { error: string }
  expect(none.error).toContain('No such plan file: ROADMAP.md')
})
