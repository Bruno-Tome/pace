// A patch to the plan file reaches both files (ADR 0030): the plan, then the run file whose records follow the plan's steps by id, both or neither. reseedRun is the run file's part (a hand
// edit of the plan is re-seeded the same way), patchPlan the whole through a port.

import { describe, expect, test } from 'claude-code/testing'

import { sha256Hex } from '../core/pacing/account.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planOf } from '../testing/planfixture.ts'
import { applyPatch } from '../core/plan/planpatch.ts'
import { patchPlan, planState, runFileOf, type PlanIO } from '../core/plan/planread.ts'
import { readRunFile, reseedRun } from '../core/plan/runfile.ts'
import type { PlanPatch } from '../core/run/tools.ts'

const AT = Date.UTC(2026, 10, 24, 12)
/** A Markdown plan, which a patch refuses with a word that says so */
const MD = '# P\n\n## Goal\nship\n\nDone when:\n- shipped\n\n## Steps\n- [x] **One.**\n- [ ] **Two.**\n- [ ] **Three.**\n- [ ] **Four.**\n'
const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.', 'Three.', 'Four.'] })
const done = ['one']
const TEXT = planText(plan)
const run = seedRun(plan, done, AT, 3, sha256Hex(TEXT))
const WHY = 'the plan was missing a step'
const patched = (patch: PlanPatch) => {
  const r = applyPatch(plan, patch, run, { why: WHY, at: AT })
  if (!r.ok) throw new Error('refused: ' + r.problems.map(p => p.path + ' ' + p.message).join('; '))
  return r.plan
}

describe('the run file after the plan changed', () => {
  test('keeps the record of a step the plan still has, with who finished it and how, starts a new step open, and says the plan\'s new hash and revision', () => {
    const next = patched([{ kind: 'add', title: 'Five' }])
    const sha = sha256Hex(planText(next))
    const out = reseedRun(run, next, { at: AT + 1, sha256: sha, rev: 4 })
    expect(out.rev).toBe(4)
    expect(out.plan).toEqual({ path: run.plan.path, sha256: sha, revision: next.revisions.length })
    expect(out.steps.one).toEqual(run.steps.one)
    expect(out.steps.five).toEqual({ state: 'todo', substeps: {}, attempts: 0, done: null, assignee: null })
    expect(Object.keys(out.steps)).toEqual(next.steps.map(s => s.id))
    // pace writes it, and it is read back against the new plan
    expect(readRunFile(JSON.stringify(out), next).ok).toBe(true)
  })

  test('takes the record of a dropped step out of the steps and puts it in the log, and counts the drop as a move of the plan', () => {
    const next = patched([{ kind: 'remove', id: 'three' }])
    const out = reseedRun(run, next, { at: AT + 1, sha256: sha256Hex(planText(next)), rev: 4 })
    expect(Object.keys(out.steps)).toEqual(['one', 'two', 'four'])
    expect(out.log.at(-1)).toEqual({ at: AT + 1, event: 'step dropped', step: 'three', detail: 'dropped from the plan at revision ' + next.revisions.length })
    expect(out.ticks).toBe((run.ticks ?? 0) + 1)
    expect(readRunFile(JSON.stringify(out), next).ok).toBe(true)
  })

  test('keeps the log to its newest 500, and a run that was done with every step is not, once the plan has a step that is open', () => {
    const full = { ...run, log: Array.from({ length: 500 }, (_, i) => ({ at: i, event: 'x', step: null, detail: '' })) }
    const next = patched([{ kind: 'remove', id: 'three' }])
    const out = reseedRun(full, next, { at: AT, sha256: sha256Hex(planText(next)), rev: 4 })
    expect(out.log.length).toBe(500)
    expect(out.log.at(-1)!.step).toBe('three')
    const finished = { ...run, phase: 'done' as const, steps: Object.fromEntries(Object.entries(run.steps).map(([id, s]) => [id, { ...s, state: 'done' as const, done: run.steps.one!.done }])) }
    const more = patched([{ kind: 'add', title: 'Five' }])
    expect(reseedRun(finished, more, { at: AT, sha256: sha256Hex(planText(more)), rev: 4 }).phase).toBe('idle')
  })
})

/** A port over a map of files; '' is a file that is not there, and a path in \`failing\` cannot be written */
const memory = (files: Record<string, string>, failing: string[] = []): { io: PlanIO; files: Record<string, string>; writes: string[] } => {
  const writes: string[] = []
  return {
    files, writes,
    io: {
      read: async p => files[p] ?? '',
      write: async (p, t) => { if (failing.includes(p)) throw new Error('disk full: ' + p); writes.push(p); files[p] = t },
      remove: async p => { delete files[p] },
    },
  }
}
const PLAN_PATH = '.pace/plan.json'
const RUN_PATH = runFileOf(PLAN_PATH)
const withRun = () => JSON.stringify(run, null, 2) + '\n'
const PATCH: PlanPatch = [{ kind: 'add', title: 'Five' }, { kind: 'remove', id: 'three' }]

describe('a patch to the plan file, through a port', () => {
  test('writes the plan, then the run file with the .prev it replaces: a revision, the steps by id, the run file one write on', async () => {
    const m = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: withRun() })
    const r = await patchPlan(m.io, PLAN_PATH, PATCH, { why: WHY, at: AT })
    expect(r).toEqual({ ok: true, revision: plan.revisions.length + 1, summary: 'added five, dropped three' })
    expect(m.writes).toEqual([PLAN_PATH, RUN_PATH + '.prev', RUN_PATH])
    const next = patched(PATCH)
    expect(m.files[PLAN_PATH]).toBe(planText(next))
    const file = readRunFile(m.files[RUN_PATH]!, next)
    expect(file.ok).toBe(true)
    if (!file.ok) return
    expect(file.value.rev).toBe(4)
    expect(file.value.plan.sha256).toBe(sha256Hex(planText(next)))
    expect(file.value.steps.one!.state).toBe('done')
    expect(Object.keys(file.value.steps)).toEqual(['one', 'two', 'four', 'five'])
    // the run reads the plan as the patch left it
    const state = await planState(m.io, PLAN_PATH)
    expect(state.refused).toBeNull()
    expect(state.steps.map(s => s.text)).toEqual(['One.', 'Two.', 'Four.', 'Five'])
  })

  test('given the turn\'s baseline, refuses a plan the shell changed since, writing nothing; a plan as the baseline left it is patched as before', async () => {
    const m = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: withRun() })
    const same = await patchPlan(m.io, PLAN_PATH, PATCH, { why: WHY, at: AT, baseline: TEXT })
    expect(same.ok).toBe(true)
    const n = memory({ [PLAN_PATH]: TEXT.replace('One.', 'Uno.'), [RUN_PATH]: withRun() })
    const r = await patchPlan(n.io, PLAN_PATH, PATCH, { why: WHY, at: AT, baseline: TEXT })
    expect(r).toMatchObject({ ok: false })
    expect(r.ok ? '' : r.why).toContain('outside pace_replan')
    expect(n.writes).toEqual([])
  })

  test('with no run file yet writes the plan alone: the first tick starts the run file from the plan as it is', async () => {
    const m = memory({ [PLAN_PATH]: TEXT })
    expect((await patchPlan(m.io, PLAN_PATH, PATCH, { why: WHY, at: AT })).ok).toBe(true)
    expect(m.writes).toEqual([PLAN_PATH])
  })

  test('refuses and writes nothing: a step that is done, a plan that is not valid, a run file edited by hand, and a Markdown plan', async () => {
    const touch = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: withRun() })
    const done1 = await patchPlan(touch.io, PLAN_PATH, [{ kind: 'edit', id: 'one', title: 'Uno' }], { why: WHY, at: AT })
    expect(done1.ok ? '' : done1.why).toContain('$[0].id is a step that is done')
    const broken = memory({ [PLAN_PATH]: TEXT.replace('"v": 1', '"v": 2'), [RUN_PATH]: withRun() })
    const invalid = await patchPlan(broken.io, PLAN_PATH, PATCH, { why: WHY, at: AT })
    expect(invalid.ok ? '' : invalid.why).toContain('$.v')
    const hand = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: JSON.stringify({ ...JSON.parse(withRun()), turns: 99 }, null, 2) })
    const edited = await patchPlan(hand.io, PLAN_PATH, PATCH, { why: WHY, at: AT })
    expect(edited.ok ? '' : edited.why).toContain('edited by hand')
    const md = memory({ 'PLAN.md': MD })
    const markdown = await patchPlan(md.io, 'PLAN.md', PATCH, { why: WHY, at: AT })
    expect(markdown.ok ? '' : markdown.why).toContain('Markdown plan')
    expect([touch.writes, broken.writes, hand.writes, md.writes]).toEqual([[], [], [], []])
    expect(touch.files[PLAN_PATH]).toBe(TEXT)
  })

  test('leaves the plan as it was when the run file cannot be written: both files or neither', async () => {
    const m = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: withRun() }, [RUN_PATH])
    const r = await patchPlan(m.io, PLAN_PATH, PATCH, { why: WHY, at: AT })
    expect(r.ok ? '' : r.why).toContain('run.json')
    expect(m.files[PLAN_PATH]).toBe(TEXT)
  })

  test('says so when the plan could not be put back either, and does not claim it was left as it was', async () => {
    const m = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: withRun() }, [RUN_PATH])
    let planWrites = 0
    const write = m.io.write
    m.io.write = async (p, t) => { if (p === PLAN_PATH && ++planWrites > 1) throw new Error('disk full: ' + p); await write(p, t) }
    const r = await patchPlan(m.io, PLAN_PATH, PATCH, { why: WHY, at: AT })
    expect(r.ok ? '' : r.why).toContain('could not be put back')
    expect(r.ok ? '' : r.why).not.toContain('left as it was')
  })
})
