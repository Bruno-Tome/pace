// `node scripts/plan.ts convert plan.md` in a scratch worktree and a scratch home: the Markdown plan becomes .pace/plan.json and a seed .pace/run.json, what could not be converted is
// said, nothing is written outside the .pace folder, and a plan or a run that is there is not replaced without --force. Run by Node: `node --test scripts/plan.node-test.ts`.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { readPlan } from '../core/planfile.ts'
import { readRunFile } from '../core/runfile.ts'

const ROOT = join(import.meta.dirname, '..')
const MARKDOWN = `# Toy roadmap

A paragraph above the goal.

## Goal
Ship it.

Done when:
- it builds

Check: true
Check timeout: 5m

## Steps
- [x] **Write the ADR.** No code.
- [ ] **Add the test.**
- [ ] **Try it live** *(you)*.

## Revisions
- 2026-11-24 · written
`;

/** A scratch worktree holding plan.md, and a scratch home, under one folder */
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), 'pace-plan-cli-'))
  const worktree = join(root, 'worktree')
  const home = join(root, 'home')
  mkdirSync(worktree)
  mkdirSync(home)
  writeFileSync(join(worktree, 'plan.md'), MARKDOWN)
  return { root, worktree, home }
}
const run = (w: { worktree: string; home: string }, ...args: string[]) =>
  spawnSync('node', [join(ROOT, 'scripts/plan.ts'), ...args], { cwd: w.worktree, env: { ...process.env, HOME: w.home }, encoding: 'utf8' })
const walk = (dir: string, base = dir): string[] => readdirSync(dir).flatMap(name => {
  const full = join(dir, name)
  return statSync(full).isDirectory() ? walk(full, base) : [full.slice(base.length + 1)]
}).sort()

describe('plan.ts convert', () => {
  test('writes .pace/plan.json, a plan the plan file accepts, and a .pace/run.json holding the ticked steps as done', () => {
    const w = scratch()
    const r = run(w, 'convert', 'plan.md')
    expect(r.status).toBe(0)
    const plan = readPlan(readFileSync(join(w.worktree, '.pace/plan.json'), 'utf8'))
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.value.steps.map(s => s.id)).toEqual(['write-the-adr', 'add-the-test', 'try-it-live'])
    const seed = readRunFile(readFileSync(join(w.worktree, '.pace/run.json'), 'utf8'), plan.value)
    expect(seed.ok).toBe(true)
    if (!seed.ok) return
    expect(Object.entries(seed.value.steps).map(([id, s]) => [id, s.state])).toEqual([['write-the-adr', 'done'], ['add-the-test', 'todo'], ['try-it-live', 'todo']])
    expect(seed.value.steps['write-the-adr']!.done?.evidence).toBe('ticked in the Markdown plan')
    expect(seed.value.rev).toBe(1)
  })

  test('says how many steps and ticks it made, and lists each line it could not convert with its line number', () => {
    const w = scratch()
    const r = run(w, 'convert', 'plan.md')
    expect(r.stdout).toContain('plan.md: 3 steps, 1 ticked')
    expect(r.stdout).toContain('1 line not converted')
    expect(r.stdout).toContain('line 3: A paragraph above the goal.')
    expect(r.stdout).toContain('has no place in the plan file')
    expect(r.stdout).toContain('Wrote .pace/plan.json and .pace/run.json')
  })

  test('writes nothing but the two files in the .pace folder: the scratch home stays empty', () => {
    const w = scratch()
    run(w, 'convert', 'plan.md')
    expect(walk(w.root)).toEqual(['worktree/.pace/plan.json', 'worktree/.pace/run.json', 'worktree/plan.md'])
  })

  test('does not replace a plan or a run that is there, and says how; --force replaces both and starts the run again at rev 1', () => {
    const w = scratch()
    run(w, 'convert', 'plan.md')
    const before = readFileSync(join(w.worktree, '.pace/plan.json'), 'utf8')
    writeFileSync(join(w.worktree, 'plan.md'), MARKDOWN.replace('Write the ADR.', 'Write the ADR again.'))
    const refused = run(w, 'convert', 'plan.md')
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain('.pace/plan.json is there')
    expect(refused.stderr).toContain('--force')
    expect(readFileSync(join(w.worktree, '.pace/plan.json'), 'utf8')).toBe(before)
    const forced = run(w, 'convert', 'plan.md', '--force')
    expect(forced.status).toBe(0)
    expect(readFileSync(join(w.worktree, '.pace/plan.json'), 'utf8')).toContain('Write the ADR again.')
    expect(JSON.parse(readFileSync(join(w.worktree, '.pace/run.json'), 'utf8')).rev).toBe(1)
    expect(existsSync(join(w.worktree, '.pace/run.json.prev'))).toBe(false)
  })

  test('a plan that is not there, or none named, is said and writes nothing', () => {
    const w = scratch()
    const missing = run(w, 'convert', 'nope.md')
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('nope.md')
    const none = run(w, 'convert')
    expect(none.status).toBe(1)
    expect(none.stderr).toContain('Use')
    expect(existsSync(join(w.worktree, '.pace'))).toBe(false)
  })

  test('--dir names the folder to work in', () => {
    const w = scratch()
    const r = spawnSync('node', [join(ROOT, 'scripts/plan.ts'), 'convert', 'plan.md', '--dir', w.worktree], { cwd: w.home, env: { ...process.env, HOME: w.home }, encoding: 'utf8' })
    expect(r.status).toBe(0)
    expect(existsSync(join(w.worktree, '.pace/plan.json'))).toBe(true)
  })
})
