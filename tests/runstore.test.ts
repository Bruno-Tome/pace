// A run kept in run.json (ADR 0030): the durable part of the run is saved beside its plan file after each change, and read back whole from the file alone; the steps in it are the file's, which a tick
// (core/plan/planread.ts) writes. A save of a run that has not changed writes nothing, a file that is refused is never written over, and the plan's own check is kept under the plan's name for it.

import { describe, expect, test } from 'claude-code/testing'

import { sha256Hex } from '../core/pacing/account.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { tickPlan, type PlanIO } from '../core/plan/planread.ts'
import { readPlan } from '../core/plan/planfile.ts'
import { keepRun, recallRun } from '../core/run/runstore.ts'
import { idle, step, type Run } from '../core/run.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { SEEDS, events } from '../testing/run-sequences.ts'
import { planOf } from '../testing/planfixture.ts'

// A Markdown plan, which pace keeps no run for
const MARKDOWN = '# T\n\n## Goal\nShip it.\n\nDone when:\n- it builds\n\nCheck: true\n\n## Steps\n- [x] **Write the ADR.**\n- [ ] **Add the test.**\n- [ ] **Ship it.**\n'
const plan = planOf({ title: 'T', goal: 'Ship it.', doneWhen: ['it builds'], check: 'true', steps: ['Write the ADR.', 'Add the test.', 'Ship it.'] })
const JSON_TEXT = planText(plan)
const P = '.pace/plan.json'
const RUN_FILE = '.pace/run.json'
const BY = { session: 's1', host: 'claude', model: 'opus', agent: null }
const RUN: Run = { ...idle(), mode: 'auto', plan: P, phase: 'running', turns: 3, max: 50 }
const NOW = 5_000

/** A port over a map of files, that can say a file is there */
const disk = (files: Record<string, string>): { io: PlanIO; files: Record<string, string>; writes: string[] } => {
  const writes: string[] = []
  const io: PlanIO = {
    read: async p => files[p] ?? '',
    write: async (p, t) => { writes.push(p); files[p] = t },
    remove: async p => { delete files[p] },
    exists: async p => Object.hasOwn(files, p),
  }
  return { io, files, writes }
}
const withPlan = (extra: Record<string, string> = {}) => disk({ [P]: JSON_TEXT, ...extra })
const fileOf = (d: { files: Record<string, string> }) => JSON.parse(d.files[RUN_FILE]!)

describe('a run kept for a plan file whose models are another host\'s own ids', () => {
  const own = structuredClone(plan)
  own.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
  const text = planText(own)

  test('is kept and recalled as any run is: the store asks nothing of the ladder', async () => {
    const d = disk({ [P]: text })
    expect(await keepRun(d.io, P, RUN, NOW)).toMatchObject({ ok: true, wrote: true })
    const back = await recallRun(d.io, P)
    expect(back.kind).toBe('ok')
  })
})

describe('keeping a run in run.json', () => {
  test('the first save makes the file: rev 1, the steps as the plan has them with none done, and the run\'s own phase, turns and limit; read back whole it is the run', async () => {
    const d = withPlan()
    expect(await keepRun(d.io, P, RUN, NOW)).toEqual({ ok: true, wrote: true })
    const file = fileOf(d)
    expect([file.rev, file.phase, file.turns, file.max, file.mode, Object.keys(file.steps)]).toEqual([1, 'running', 3, 50, 'auto', ['write-the-adr', 'add-the-test', 'ship-it']])
    expect(Object.values<{ state: string }>(file.steps).map(s => s.state)).toEqual(['todo', 'todo', 'todo'])
    const back = await recallRun(d.io, P)
    expect(back).toEqual({ kind: 'ok', run: { ...RUN, turn: null, sent: false, done: 0, total: 3, step: 'Write the ADR.' } })
  })

  test('a save of a run that has not changed writes nothing; one that has is one rev up, keeps the file before as .prev, and logs a change of phase', async () => {
    const d = withPlan()
    await keepRun(d.io, P, RUN, NOW)
    const before = d.files[RUN_FILE]
    d.writes.length = 0
    expect(await keepRun(d.io, P, RUN, NOW + 1)).toEqual({ ok: true, wrote: false })
    expect(d.writes).toEqual([])
    expect(d.files[RUN_FILE]).toBe(before)
    expect(await keepRun(d.io, P, { ...RUN, turns: 4 }, NOW + 2)).toEqual({ ok: true, wrote: true })
    expect(fileOf(d).rev).toBe(2)
    expect(d.files[RUN_FILE + '.prev']).toBe(before)
    expect(fileOf(d).log).toEqual([{ at: NOW, event: 'phase', step: null, detail: 'idle to running' }])
    await keepRun(d.io, P, { ...RUN, turns: 4, phase: 'paused' }, NOW + 3)
    expect(fileOf(d).log.map((l: { detail: string }) => l.detail)).toEqual(['idle to running', 'running to paused'])
  })

  test('a run that carries policy overrides logs each one, once, after the phase entry that starts it', async () => {
    const policy = { reviewEvery: 3, checkFailLimit: 2, subagents: { allowed: true, max: 4, model: null }, effort: { floor: 'low', ceiling: 'high' }, git: { commit: 'none' as const, push: 'never' as const }, overrides: ['max turns: the plan says 300, the command 50', 'effort: the command says max'] }
    const d = withPlan()
    await keepRun(d.io, P, { ...RUN, policy }, NOW)
    const phase = { at: NOW, event: 'phase', step: null, detail: 'idle to running' }
    expect(fileOf(d).log).toEqual([phase, { at: NOW, event: 'override', step: null, detail: policy.overrides[0] }, { at: NOW, event: 'override', step: null, detail: policy.overrides[1] }])
    await keepRun(d.io, P, { ...RUN, policy, turns: 4 }, NOW + 1)
    expect(fileOf(d).log.length).toBe(3)
    expect(fileOf(d).rev).toBe(2)
    const e = withPlan()
    await keepRun(e.io, P, { ...RUN, policy: { ...policy, overrides: undefined } }, NOW)
    expect(fileOf(e).log).toEqual([phase])
  })

  test('keeps what a tick wrote: the steps done, who finished them and the count of ticks are the file\'s, not the run\'s', async () => {
    const d = withPlan()
    await keepRun(d.io, P, RUN, NOW)
    expect(await tickPlan(d.io, P, 0, { at: NOW, evidence: 'ran it', by: BY })).toEqual({ ok: true })
    expect(await keepRun(d.io, P, { ...RUN, turns: 5 }, NOW + 1)).toEqual({ ok: true, wrote: true })
    const file = fileOf(d)
    expect([file.steps['write-the-adr'].state, file.steps['write-the-adr'].done.evidence, file.ticks, file.turns]).toEqual(['done', 'ran it', 1, 5])
    const back = await recallRun(d.io, P)
    expect(back.kind === 'ok' && [back.run.done, back.run.step]).toEqual([1, 'Add the test.'])
  })

  test('is a run file that is kept for a plan, not for another: the file says the plan\'s path, its sha256 and its revision', async () => {
    const d = withPlan()
    await keepRun(d.io, P, RUN, NOW)
    expect(fileOf(d).plan).toEqual({ path: P, sha256: sha256Hex(JSON_TEXT), revision: 0 })
  })

  test('is refused, and writes nothing, when the run file was edited by hand, when it is cut short, or when the plan is not a plan file', async () => {
    const good = withPlan()
    await keepRun(good.io, P, RUN, NOW)
    const edited = withPlan({ [RUN_FILE]: good.files[RUN_FILE]!.replace('"turns": 3', '"turns": 99') })
    const a = await keepRun(edited.io, P, RUN, NOW + 1)
    expect(a.ok ? '' : a.why).toContain(RUN_FILE + ' is refused')
    expect(edited.writes).toEqual([])
    const cut = withPlan({ [RUN_FILE]: '' })
    expect((await keepRun(cut.io, P, RUN, NOW + 1)).ok).toBe(false)
    expect(cut.writes).toEqual([])
    const none = disk({ [P]: '{ not a plan' })
    const c = await keepRun(none.io, P, RUN, NOW)
    expect(c.ok ? '' : c.why).toContain(P)
    expect(none.writes).toEqual([])
  })

  test('is not for a plan that is not a plan file: a Markdown plan has no run file', async () => {
    const d = disk({ 'PLAN.md': MARKDOWN })
    const r = await keepRun(d.io, 'PLAN.md', { ...RUN, plan: 'PLAN.md' }, NOW)
    expect(r.ok ? '' : r.why).toContain('not a plan file')
    expect(d.writes).toEqual([])
  })

  test('a run whose plan has a check under another name than goal keeps it under the plan\'s name, and reads it back as the run\'s goal check', async () => {
    const named = { ...plan, checks: plan.checks.map(c => ({ ...c, id: 'tests' })) }
    const text = planText(named)
    const d = disk({ [P]: text })
    const checks = { goal: { last: { result: 'fail' as const, revision: 0, ticks: 0, attempt: 1, at: 1, output: 'FAIL' }, running: null, runs: 1, streak: 1 } }
    expect(await keepRun(d.io, P, { ...RUN, checks }, NOW)).toEqual({ ok: true, wrote: true })
    expect(Object.keys(fileOf(d).checks)).toEqual(['tests'])
    const back = await recallRun(d.io, P)
    expect(back.kind === 'ok' && back.run.checks).toEqual(checks)
    expect(readPlan(text).ok).toBe(true)
  })
})

describe('recalling a run from run.json', () => {
  test('is none with no run file, and the run once there is one', async () => {
    expect(await recallRun(withPlan().io, P)).toEqual({ kind: 'none' })
    const seeded = withPlan({ [RUN_FILE]: JSON.stringify(seedRun(plan, ['write-the-adr'], 1, 1, sha256Hex(JSON_TEXT)), null, 2) + '\n' })
    const r = await recallRun(seeded.io, P)
    expect(r.kind === 'ok' && [r.run.phase, r.run.done, r.run.total, r.run.step]).toEqual(['idle', 1, 3, 'Add the test.'])
  })

  test('is refused, saying which file and why, for a file edited by hand and one cut short; a .prev that stands in for it is not read as the run', async () => {
    const good = withPlan()
    await keepRun(good.io, P, RUN, NOW)
    await keepRun(good.io, P, { ...RUN, turns: 4 }, NOW + 1)
    const edited = withPlan({ [RUN_FILE]: good.files[RUN_FILE]!.replace('"turns": 4', '"turns": 99'), [RUN_FILE + '.prev']: good.files[RUN_FILE + '.prev']! })
    const r = await recallRun(edited.io, P)
    expect(r.kind === 'refused' && r.why).toContain(RUN_FILE + ' is refused')
    const cut = withPlan({ [RUN_FILE]: '' })
    expect((await recallRun(cut.io, P)).kind).toBe('refused')
  })

  // This test used to say a run file the plan contradicts is refused, with a step dropped from the plan as its example. A plan a person edits is no contradiction (ADR 0030, the step "The two files
  // move together"): the run file is followed to it, so it is read back with the plan's steps; the refusals that are left are a file edited by hand and one cut short, above.
  test('follows a plan a person edited: a step dropped from it is dropped from the run read back', async () => {
    const good = withPlan()
    await keepRun(good.io, P, RUN, NOW)
    const other = { ...plan, steps: plan.steps.slice(0, 2) }
    const followed = disk({ [P]: planText(other), [RUN_FILE]: good.files[RUN_FILE]! })
    const r = await recallRun(followed.io, P)
    expect(r.kind === 'ok' && r.run.total).toBe(2)
  })
})

describe('the run of the seeded sequences, kept after each event and read back', () => {
  // In parts, each well inside the engine's 5 s limit for a test on a loaded machine: a save reads, checks, hashes and writes a file
  for (const part of [0, 1, 2, 3, 4, 5]) test('is the run, but for the turn and the prompt in flight and the progress the file works out from its steps (part ' + (part + 1) + ' of 6)', async () => {
    const first = part * 3 + 1
    const last = part * 3 + 3
    expect(last).toBeLessThanOrEqual(SEEDS)
    let kept = 0
    for (let seed = first; seed <= last; seed++) {
      const d = withPlan()
      let state: Run = idle()
      for (const { e, room } of events(seed)) {
        state = { ...step(state, e, room).state }
        if (state.phase === 'idle') continue
        // The sequences run on a plan of their own; the plan file here is a plan of three steps, and a run is done only when the plan's steps are
        const run: Run = { ...state, plan: P }
        if (run.phase === 'done') continue
        const r = await keepRun(d.io, P, run, NOW)
        if (!r.ok) throw new Error('seed ' + seed + ': ' + r.why)
        const back = await recallRun(d.io, P)
        if (back.kind !== 'ok') throw new Error('seed ' + seed + ': ' + JSON.stringify(back))
        const want = { ...run, turn: null, sent: false, last: undefined, done: back.run.done, total: back.run.total, step: back.run.step }
        expect(JSON.parse(JSON.stringify(back.run))).toEqual(JSON.parse(JSON.stringify(want)))
        expect(readRunFile(d.files[RUN_FILE]!, plan).ok).toBe(true)
        kept++
      }
    }
    expect(kept).toBeGreaterThan((last - first + 1) * 10)
  })
})
