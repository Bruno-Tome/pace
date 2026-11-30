// `node scripts/plan.ts --check` in a scratch worktree and a scratch home: a plan file that is valid passes, one that is not fails with its path, a run file edited by hand fails.
// Run by Node: `node --test scripts/plan.node-test.ts`.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { saveSealed } from '../adapters/filestore.ts'
import { seedRun } from '../core/plan/seed.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { planFiles, planOf } from '../testing/planfixture.ts'

const ROOT = join(import.meta.dirname, '..')
const PLAN = planOf({ title: 'Toy roadmap', goal: 'Ship it.', doneWhen: ['it builds'], check: 'true', steps: ['Write the ADR.', 'Add the test.', 'Try it live.'] })

/** A scratch worktree holding a plan file and its run file, and a scratch home, under one folder */
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), 'pace-plan-cli-'))
  const worktree = join(root, 'worktree')
  const home = join(root, 'home')
  mkdirSync(join(worktree, '.pace'), { recursive: true })
  mkdirSync(home)
  for (const [path, text] of Object.entries(planFiles(PLAN))) writeFileSync(join(worktree, path), text)
  return { root, worktree, home }
}
const run = (w: { worktree: string; home: string }, ...args: string[]) =>
  spawnSync('node', [join(ROOT, 'scripts/plan.ts'), ...args], { cwd: w.worktree, env: { ...process.env, HOME: w.home }, encoding: 'utf8' })
/** The run file saved again with these steps done: one more rev, sealed, as pace would write it */
const tick = (w: { worktree: string }, ids: string[]) => {
  const saved = saveSealed(join(w.worktree, '.pace/run.json'), text => readRunFile(text, PLAN), rev => seedRun(PLAN, ids, 5, rev))
  expect(saved.ok).toBe(true)
}
const editJson = (path: string, change: (f: Record<string, unknown>) => void) => {
  const f = JSON.parse(readFileSync(path, 'utf8'))
  change(f)
  writeFileSync(path, JSON.stringify(f, null, 2))
}

describe('plan.ts --check', () => {
  test('passes on a valid plan file with its run file, and on one with no run file yet', () => {
    const w = scratch()
    const r = run(w, '--check')
    expect([r.status, r.stderr]).toEqual([0, ''])
    rmSync(join(w.worktree, '.pace/run.json'))
    rmSync(join(w.worktree, '.pace/run.json.prev'), { force: true })
    expect(run(w, '--check').status).toBe(0)
  })

  test('--dir names the folder to work in', () => {
    const w = scratch()
    const r = spawnSync('node', [join(ROOT, 'scripts/plan.ts'), '--check', '--dir', w.worktree], { cwd: w.root, env: { ...process.env, HOME: w.home }, encoding: 'utf8' })
    expect([r.status, r.stderr]).toEqual([0, ''])
  })

  test('fails with usage when it is not asked to --check', () => {
    const r = run(scratch(), 'convert', 'plan.md')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('Use: node scripts/plan.ts --check')
  })

  test('fails on a plan file that is not there, naming the path', () => {
    const w = scratch()
    rmSync(join(w.worktree, '.pace/plan.json'))
    const r = run(w, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('.pace/plan.json is not there')
  })

  test('fails on a plan file that is not valid, naming the path', () => {
    const w = scratch()
    editJson(join(w.worktree, '.pace/plan.json'), f => { f.extra = true })
    const r = run(w, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('.pace/plan.json')
    expect(r.stderr).toContain('$.extra')
  })

  test('passes on a plan a person moved since the run file was written, which is followed to it as every reader does: a step added, the run file is not refused', () => {
    const w = scratch()
    tick(w, ['write-the-adr'])
    editJson(join(w.worktree, '.pace/plan.json'), f => { const steps = f.steps as Record<string, unknown>[]; steps.push({ ...steps[1], id: 'one-more', title: 'One more' }) })
    const r = run(w, '--check')
    expect([r.status, r.stderr]).toEqual([0, ''])
  })

  test('fails on a run file edited by hand', () => {
    const w = scratch()
    editJson(join(w.worktree, '.pace/run.json'), f => { f.turns = 99 })
    const r = run(w, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('.pace/run.json')
    expect(r.stderr).toContain('edited by hand')
  })
})
