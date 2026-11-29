// `node scripts/plan.ts convert plan.md` in a scratch worktree and a scratch home: the Markdown plan becomes .pace/plan.json and a seed .pace/run.json, what could not be converted is
// said, nothing is written outside the .pace folder, and a plan or a run that is there is not replaced without --force. Run by Node: `node --test scripts/plan.node-test.ts`.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { saveSealed } from '../adapters/filestore.ts'
import { seedRun } from '../core/plan/planconvert.ts'
import { readPlan } from '../core/plan/planfile.ts'
import { readRunFile } from '../core/plan/runfile.ts'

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

  test('refuses a plan that comes to no valid plan file before it writes or removes anything: with --force too, the plan and the run that are there stay', () => {
    const w = scratch()
    expect(run(w, 'convert', 'plan.md').status).toBe(0)
    const files = ['.pace/plan.json', '.pace/run.json'].map(f => join(w.worktree, f))
    const before = files.map(f => readFileSync(f, 'utf8'))
    writeFileSync(join(w.worktree, 'bad.md'), '# T\n\n## Goal\nShip it.\n')
    const forced = run(w, 'convert', 'bad.md', '--force')
    expect(forced.status).not.toBe(0)
    expect(forced.stdout + forced.stderr).toContain('steps')
    expect(files.map(f => readFileSync(f, 'utf8'))).toEqual(before)
    const fresh = scratch()
    writeFileSync(join(fresh.worktree, 'bad.md'), '# T\n\n## Goal\nShip it.\n')
    expect(run(fresh, 'convert', 'bad.md').status).not.toBe(0)
    expect(existsSync(join(fresh.worktree, '.pace'))).toBe(false)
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

// The roadmap and the check

const converted = () => {
  const w = scratch()
  run(w, 'convert', 'plan.md')
  return w
}
const planOf = (w: { worktree: string }) => {
  const read = readPlan(readFileSync(join(w.worktree, '.pace/plan.json'), 'utf8'))
  if (!read.ok) throw new Error('the plan is not valid')
  return read.value
}
/** The run file saved again with these steps done: one more rev, sealed, as pace would write it */
const tick = (w: { worktree: string }, ids: string[]) => {
  const plan = planOf(w)
  const saved = saveSealed(join(w.worktree, '.pace/run.json'), text => readRunFile(text, plan), rev => seedRun(plan, ids, 5, rev))
  expect(saved.ok).toBe(true)
}
const editJson = (path: string, change: (f: Record<string, unknown>) => void) => {
  const f = JSON.parse(readFileSync(path, 'utf8'))
  change(f)
  writeFileSync(path, JSON.stringify(f, null, 2))
}
const roadmapOf = (w: { worktree: string }, out = '.pace/roadmap.md') => readFileSync(join(w.worktree, out), 'utf8')

describe('plan.ts render', () => {
  test('writes .pace/roadmap.md: the banner, the plan, and a tick for each step the run says is done', () => {
    const w = converted()
    tick(w, ['write-the-adr', 'add-the-test'])
    const r = run(w, 'render')
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('Wrote .pace/roadmap.md: 3 steps, 2 done')
    const text = roadmapOf(w)
    expect(text.startsWith('<!-- This roadmap is generated')).toBe(true)
    expect(text).toContain('- [x] **Write the ADR.**')
    expect(text).toContain('- [x] **Add the test.**')
    expect(text).toContain('- [ ] **Try it live.** *(you)*')
  })

  test('--out names the file, and writes nothing else', () => {
    const w = converted()
    expect(run(w, 'render', '--out', 'docs/ROADMAP.md').status).toBe(0)
    expect(existsSync(join(w.worktree, 'docs/ROADMAP.md'))).toBe(true)
    expect(existsSync(join(w.worktree, '.pace/roadmap.md'))).toBe(false)
    expect(walk(w.root)).toEqual(['worktree/.pace/plan.json', 'worktree/.pace/run.json', 'worktree/docs/ROADMAP.md', 'worktree/plan.md'])
  })

  test('says why and writes nothing when there is no plan, or the plan is not valid', () => {
    const none = scratch()
    const missing = run(none, 'render')
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('.pace/plan.json')
    expect(existsSync(join(none.worktree, '.pace'))).toBe(false)
    const bad = converted()
    editJson(join(bad.worktree, '.pace/plan.json'), f => { f.extra = true })
    const refused = run(bad, 'render')
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain('$.extra')
    expect(existsSync(join(bad.worktree, '.pace/roadmap.md'))).toBe(false)
  })

  test('does not render from a run file edited by hand: it says so, and writes nothing', () => {
    const w = converted()
    tick(w, ['write-the-adr'])
    editJson(join(w.worktree, '.pace/run.json'), f => { f.turns = 99 })
    const r = run(w, 'render')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('.pace/run.json')
    expect(r.stderr).toContain('edited by hand')
    expect(existsSync(join(w.worktree, '.pace/roadmap.md'))).toBe(false)
  })

  test('renders from a plan with no run file yet: nothing ticked', () => {
    const w = converted()
    rmSync(join(w.worktree, '.pace/run.json'))
    expect(run(w, 'render').status).toBe(0)
    expect(roadmapOf(w)).not.toContain('- [x]')
  })

  test('renders a plan a person moved since the run file was written, the step added open and the ones done still ticked', () => {
    const w = converted()
    tick(w, ['write-the-adr'])
    editJson(join(w.worktree, '.pace/plan.json'), f => { const steps = f.steps as Record<string, unknown>[]; steps.push({ ...steps[1], id: 'one-more', title: 'One more' }) })
    const r = run(w, 'render')
    expect([r.status, r.stderr]).toEqual([0, ''])
    expect(roadmapOf(w)).toContain('- [x] **Write the ADR.**')
    expect(roadmapOf(w)).toContain('- [ ] **One more**')
  })
})

describe('plan.ts --check', () => {
  test('passes, saying nothing, on a plan just converted and on one rendered', () => {
    const w = converted()
    const before = run(w, '--check')
    expect([before.status, before.stdout, before.stderr]).toEqual([0, '', ''])
    run(w, 'render')
    const after = run(w, '--check')
    expect([after.status, after.stdout, after.stderr]).toEqual([0, '', ''])
  })

  test('fails on a plan file that is not valid, naming the path', () => {
    const w = converted()
    editJson(join(w.worktree, '.pace/plan.json'), f => { f.extra = true })
    const r = run(w, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('.pace/plan.json')
    expect(r.stderr).toContain('$.extra')
  })

  test('fails when the roadmap is stale: the plan changed since, or the run ticked a step since', () => {
    const w = converted()
    run(w, 'render')
    tick(w, ['write-the-adr', 'add-the-test'])
    const ticked = run(w, '--check')
    expect(ticked.status).toBe(1)
    expect(ticked.stderr).toContain('.pace/roadmap.md is not what .pace/plan.json and .pace/run.json render')
    expect(ticked.stderr).toContain('node scripts/plan.ts render')
    run(w, 'render')
    expect(run(w, '--check').status).toBe(0)
    editJson(join(w.worktree, '.pace/plan.json'), f => { f.title = 'Another title' })
    expect(run(w, '--check').status).toBe(1)
  })

  test('with no run file the ticks are not held against the roadmap, and the rest of it still is', () => {
    const w = converted()
    tick(w, ['write-the-adr', 'add-the-test'])
    run(w, 'render')
    rmSync(join(w.worktree, '.pace/run.json'))
    rmSync(join(w.worktree, '.pace/run.json.prev'), { force: true })
    expect(run(w, '--check').status).toBe(0)
    editJson(join(w.worktree, '.pace/plan.json'), f => { f.title = 'Another title' })
    expect(run(w, '--check').status).toBe(1)
  })

  test('passes on a plan a person moved since the run file was written, which is followed to it as every reader does: a step added, the run file is not refused', () => {
    const w = converted()
    tick(w, ['write-the-adr'])
    editJson(join(w.worktree, '.pace/plan.json'), f => { const steps = f.steps as Record<string, unknown>[]; steps.push({ ...steps[1], id: 'one-more', title: 'One more' }) })
    const r = run(w, '--check')
    expect([r.status, r.stderr]).toEqual([0, ''])
  })

  test('fails on a run file edited by hand', () => {
    const w = converted()
    editJson(join(w.worktree, '.pace/run.json'), f => { f.turns = 99 })
    const r = run(w, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('.pace/run.json')
    expect(r.stderr).toContain('edited by hand')
  })

  test('fails on a Markdown plan of the folder that no longer converts, naming the file, and passes on the ones that do', () => {
    const w = converted()
    expect(run(w, '--check').status).toBe(0)
    writeFileSync(join(w.worktree, 'PLAN-broken.md'), '# Broken\n\n## Goal\nG.\n\nDone when:\n- one\n')
    const r = run(w, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('PLAN-broken.md')
    expect(r.stderr).toContain('$.steps')
    expect(r.stderr).not.toContain('plan.md:')
  })

  test('writes nothing, and --out says where the roadmap is', () => {
    const w = converted()
    run(w, 'render', '--out', 'R.md')
    const files = walk(w.root)
    expect(run(w, '--check', '--out', 'R.md').status).toBe(0)
    editJson(join(w.worktree, '.pace/plan.json'), f => { f.title = 'Another title' })
    expect(run(w, '--check', '--out', 'R.md').status).toBe(1)
    // No roadmap at the default place is no roadmap to be stale
    expect(run(w, '--check').status).toBe(0)
    expect(walk(w.root)).toEqual(files)
  })
})
