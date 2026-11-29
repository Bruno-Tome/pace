// A patch to the plan file (pace_replan, ADR 0030): ops over the steps that are not done, by their ids, taken or refused entire. A step that is done is never touched, the plan after it is
// valid or there is no plan after it, and a revision says what was done and why.

import { describe, expect, test } from 'claude-code/testing'

import { convertMarkdown, seedRun } from '../core/plan/planconvert.ts'
import { applyPatch, type Patched } from '../core/plan/planpatch.ts'
import type { PlanPatch } from '../core/run/tools.ts'

const AT = Date.UTC(2026, 10, 24, 12)
const MD = '# P\n\n## Goal\nship\n\nDone when:\n- shipped\n\n## Steps\n- [x] **One.**\n- [ ] **Two.**\n- [ ] **Three.**\n- [ ] **Four.**\n'
const { plan, done } = convertMarkdown(MD)
const run = seedRun(plan, done, AT)
const WHY = 'the plan was missing a step'
const apply = (patch: PlanPatch, from = run): Patched => applyPatch(plan, patch, from, { why: WHY, at: AT })
const taken = (patch: PlanPatch) => {
  const r = apply(patch)
  if (!r.ok) throw new Error('refused: ' + r.problems.map(p => p.path + ' ' + p.message).join('; '))
  return r
}
const refused = (patch: PlanPatch) => {
  const r = apply(patch)
  if (r.ok) throw new Error('taken: ' + r.summary)
  return r.problems
}
const ids = (r: { plan: { steps: { id: string }[] } }) => r.plan.steps.map(s => s.id)

describe('a patch that adds a step', () => {
  test('puts it at the end with an id from its title, the defaults of a step, and a revision that says what and why', () => {
    const r = taken([{ kind: 'add', title: 'Five' }])
    expect(ids(r)).toEqual(['one', 'two', 'three', 'four', 'five'])
    expect(r.plan.steps[4]).toEqual({ id: 'five', title: 'Five', detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [] })
    expect(r.plan.revisions.length).toBe(plan.revisions.length + 1)
    expect(r.plan.revisions.at(-1)).toMatchObject({ at: '2026-11-24', by: 'model' })
    expect(r.plan.revisions.at(-1)!.text).toContain(WHY)
    expect(r.plan.revisions.at(-1)!.text).toContain('added five')
    expect(r.summary).toContain('added five')
  })

  test('a title seen again takes -2, and a new step goes after a step, first, or at the end, and keeps its text, needs and agent', () => {
    expect(ids(taken([{ kind: 'add', title: 'Two' }]))).toEqual(['one', 'two', 'three', 'four', 'two-2'])
    expect(ids(taken([{ kind: 'add', title: 'Five', after: 'two' }]))).toEqual(['one', 'two', 'five', 'three', 'four'])
    expect(ids(taken([{ kind: 'add', title: 'Five', first: true }]))).toEqual(['five', 'one', 'two', 'three', 'four'])
    const s = taken([{ kind: 'add', title: 'Five', detail: 'its text', needs: ['two'], agent: { where: 'subagent', model: 'sonnet' }, after: 'four' }]).plan.steps[4]!
    expect(s).toMatchObject({ detail: 'its text', needs: ['two'], agent: { where: 'subagent', use: null, type: null, model: 'sonnet', effort: null, host: null } })
  })

  test('does not change the plan it was given', () => {
    const before = JSON.stringify(plan)
    taken([{ kind: 'add', title: 'Five' }, { kind: 'remove', id: 'three' }])
    expect(JSON.stringify(plan)).toBe(before)
  })
})

describe('a patch that drops, moves or edits a step', () => {
  test('drops a step that is not done', () => {
    const r = taken([{ kind: 'remove', id: 'three' }])
    expect(ids(r)).toEqual(['one', 'two', 'four'])
    expect(r.plan.revisions.at(-1)!.text).toContain('dropped three')
  })

  test('moves a step after another, or first', () => {
    expect(ids(taken([{ kind: 'move', id: 'four', after: 'two' }]))).toEqual(['one', 'two', 'four', 'three'])
    expect(ids(taken([{ kind: 'move', id: 'four', first: true }]))).toEqual(['four', 'one', 'two', 'three'])
    expect(taken([{ kind: 'move', id: 'two' }]).plan.steps.map(s => s.id)).toEqual(['one', 'three', 'four', 'two'])
  })

  test('edits the first line, the text, the needs and the agent of a step, and leaves its id and the rest as they were', () => {
    const r = taken([{ kind: 'edit', id: 'four', title: 'Four, split', detail: 'now with text', needs: ['two'], agent: { where: 'subagent' } }])
    const four = r.plan.steps[3]!
    expect(four).toMatchObject({ id: 'four', title: 'Four, split', detail: 'now with text', needs: ['two'], agent: { where: 'subagent', use: null, model: null } })
    expect(four.kind).toBe(plan.steps[3]!.kind)
    expect(r.plan.revisions.at(-1)!.text).toContain('edited four')
  })

  test('applies the ops in order, and a step added by the patch can be placed by the next op through the id the earlier one gave', () => {
    const r = taken([{ kind: 'add', title: 'Five', first: true }, { kind: 'move', id: 'four', after: 'five' }])
    expect(ids(r)).toEqual(['five', 'four', 'one', 'two', 'three'])
  })
})

describe('a patch that is refused', () => {
  test('never touches a step that is done: each op that names one is refused by its path, and nothing comes of the rest', () => {
    expect(refused([{ kind: 'remove', id: 'one' }])).toEqual([{ path: '$[0].id', message: 'is a step that is done, which a patch never changes' }])
    expect(refused([{ kind: 'move', id: 'one', first: true }])[0]!.path).toBe('$[0].id')
    expect(refused([{ kind: 'edit', id: 'one', title: 'Uno' }])[0]!.path).toBe('$[0].id')
    // One bad op refuses the patch: the add before it is not kept
    expect(refused([{ kind: 'add', title: 'Five' }, { kind: 'edit', id: 'one', title: 'Uno' }])).toEqual([{ path: '$[1].id', message: 'is a step that is done, which a patch never changes' }])
  })

  test('says an id that is no step, and a place that names no step or the step itself, by the op that has it', () => {
    expect(refused([{ kind: 'remove', id: 'nine' }])).toEqual([{ path: '$[0].id', message: 'is no step of the plan' }])
    expect(refused([{ kind: 'add', title: 'Five', after: 'nine' }])).toEqual([{ path: '$[0].after', message: 'is no step of the plan' }])
    expect(refused([{ kind: 'move', id: 'two', after: 'two' }])).toEqual([{ path: '$[0].after', message: 'is the step being moved' }])
  })

  test('refuses a patch that leaves the plan invalid, with the plan\'s own paths: a need on a later step, a need on a step that is gone, no steps left', () => {
    expect(refused([{ kind: 'edit', id: 'two', needs: ['four'] }]).some(p => p.path.startsWith('$.steps'))).toBe(true)
    expect(refused([{ kind: 'remove', id: 'three' }, { kind: 'edit', id: 'four', needs: ['three'] }]).some(p => p.path.startsWith('$.steps'))).toBe(true)
    const only = convertMarkdown('# P\n\n## Goal\nship\n\nDone when:\n- shipped\n\n## Steps\n- [ ] **One.**\n').plan
    const r = applyPatch(only, [{ kind: 'remove', id: 'one' }], null, { why: WHY, at: AT })
    expect(r.ok).toBe(false)
  })

  test('with no run file yet no step is done, and a step that the run says is skipped is as done', () => {
    expect(applyPatch(plan, [{ kind: 'remove', id: 'one' }], null, { why: WHY, at: AT }).ok).toBe(true)
    const skipped = { ...run, steps: { ...run.steps, two: { ...run.steps.two!, state: 'skipped' as const } } }
    expect(apply([{ kind: 'edit', id: 'two', title: 'Dos' }], skipped).ok).toBe(false)
  })
})
