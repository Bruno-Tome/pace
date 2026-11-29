import { describe, expect, test } from 'claude-code/testing'

import { planProblems } from '../core/plan/planfile.ts'
import { idsOf, planFiles, planOf, planTextOf, runOf } from '../testing/planfixture.ts'

describe('the plan file a test builds', () => {
  test('a title alone is a step; the plan fits the plan file, and its ids come from the titles, each once', () => {
    const plan = planOf({ title: 'Ship it', steps: ['Write the ADR', 'Write the ADR', { title: 'Add the test', kind: 'review' }] })
    expect(planProblems(plan)).toEqual([])
    expect(idsOf(plan)).toEqual(['write-the-adr', 'write-the-adr-2', 'add-the-test'])
    expect(plan.steps[2]!.kind).toBe('review')
    expect(plan.steps[0]).toMatchObject({ owner: 'model', needs: [], agent: null, verify: null })
  })

  test('a goal check is the goal gate, run when the last step is done; none without one', () => {
    expect(planOf({ steps: ['a'] }).checks).toEqual([])
    const [check] = planOf({ steps: ['a'], check: 'sh check.sh', checkTimeout: 20 }).checks
    expect(check).toMatchObject({ id: 'goal', command: { shell: 'sh check.sh' }, timeoutMinutes: 20, gate: 'goal', when: 'last-step' })
  })

  test('the policy is the default one, and a test changes the part it is about', () => {
    expect(planOf({ steps: ['a'] }).run).toMatchObject({ mode: 'auto', git: { commit: 'per-step', push: 'never' } })
    expect(planOf({ steps: ['a'], mode: 'ultra', run: { subagents: { allowed: false, max: 0, model: null } } }).run).toMatchObject({ mode: 'ultra', subagents: { allowed: false, max: 0 } })
  })

  test('a plan that does not fit the plan file throws, with where', () => {
    let said = ''
    try { planOf({ steps: [{ title: 'a', needs: ['nothing-here'] }] }) } catch (e) { said = (e as Error).message }
    expect(said).toContain('does not fit the plan file')
  })

  test('the files of a worktree: the plan and a run file with the ticked steps done, sealed to the plan', () => {
    const plan = planOf({ steps: ['One', 'Two'] })
    const files = planFiles(plan, ['one'])
    expect(files['.pace/plan.json']).toBe(planTextOf(plan))
    const run = runOf(plan, ['one'])
    expect(Object.values(run.steps).map(s => s.state)).toEqual(['done', 'todo'])
    expect(JSON.parse(files['.pace/run.json']!).steps.one.state).toBe('done')
  })
})
