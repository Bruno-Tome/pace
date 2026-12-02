import { describe, expect, test } from 'claude-code/testing'

import type { Check } from '../core/checks.ts'
import { CLAUDE_LADDER } from '../core/pacing/gears.ts'
import { lineCheck } from '../core/checks.ts'
import { Plan, planProblems, readPlan, type Plan as PlanFile, type PlanContext } from '../core/plan/planfile.ts'
import { openObjects, validate, type Problem } from '../core/schema.ts'

// The plan as data: what a schema says of its shape (strict, each fault by its path), and the rules a schema cannot say, one test each with the path it names.

const check = (id: string, over: Partial<Check> = {}): Check => ({
  id, command: { argv: ['npm', 'test'] }, cwd: null, timeoutMinutes: 10, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0, ...over,
})
type Step = PlanFile['steps'][number]
const step = (id: string, over: Partial<Step> = {}): Step => ({
  id, title: 'Step ' + id, detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [], ...over,
})
const PLAN: PlanFile = {
  v: 1,
  title: 'Roadmap',
  goal: { text: 'pace owns what done means', doneWhen: ['a check passes'], reviewers: [] },
  checks: [lineCheck('sh scripts/goal-check.sh', 10), check('unit')],
  run: {
    mode: 'ultra', maxTurns: 300, finish: 'pace', subagents: { allowed: true, max: 3, model: 'sonnet' },
    models: { floor: 'sonnet', main: 'opus', ceiling: 'opus' }, effort: { floor: 'medium', ceiling: 'high' },
    reviewEvery: 5, checkFailLimit: 3, burst: false, ignoreWeeks: [], git: { commit: 'per-step', push: 'never' }, hosts: ['claude'],
  },
  rules: ['Red first'],
  neverAnswer: [],
  steps: [
    step('adr', { substeps: [{ id: 'write', title: 'Write it' }, { id: 'index', title: 'Index it' }] }),
    step('code', { needs: ['adr'], verify: 'unit' }),
    step('left', { needs: ['code'], parallel: 'tail', agent: { where: 'subagent', use: null, type: null, model: 'sonnet', effort: null, host: null } }),
    step('right', { needs: ['code'], parallel: 'tail' }),
    step('live', { owner: 'user', kind: 'observe', needs: ['left', 'right'] }),
  ],
  later: [],
  decisions: [{ at: '2026-11-24', text: 'TypeBox' }],
  revisions: [{ at: '2026-11-24', by: 'model', text: 'written' }],
}
const withSteps = (...steps: Step[]): PlanFile => ({ ...PLAN, steps })
const problems = (plan: PlanFile, o?: PlanContext): Problem[] => planProblems(plan, o)

describe('the plan file, its shape', () => {
  test('a plan as written here reads, as the value it is, and every object of its schema is closed', () => {
    const r = validate(Plan, PLAN)
    expect(r.ok && r.value === PLAN).toBe(true)
    expect(openObjects(Plan)).toEqual([])
    expect(problems(PLAN)).toEqual([])
  })

  test('a check is the checks module\'s: the line of a Check: reads, and so does an argv', () => {
    expect(validate(Plan, { ...PLAN, checks: [lineCheck('npm test', 20)] }).ok).toBe(true)
    expect(validate(Plan, { ...PLAN, checks: [check('x', { command: { argv: [] } })] }).ok).toBe(false)
  })

  test('an unknown key is an error that names its path, in the plan, a step, a sub-step and the policy', () => {
    const paths = (v: unknown) => { const r = validate(Plan, v); return r.ok ? [] : r.problems.map(p => p.path + ' ' + p.message) }
    expect(paths({ ...PLAN, extra: 1 })).toEqual(['$.extra unknown key'])
    expect(paths(withSteps({ ...step('a'), extra: 1 } as Step))).toEqual(['$.steps[0].extra unknown key'])
    expect(paths(withSteps(step('a', { substeps: [{ id: 'b', title: 'B', extra: 1 } as never] })))).toEqual(['$.steps[0].substeps[0].extra unknown key'])
    expect(paths({ ...PLAN, run: { ...PLAN.run, turbo: true } })).toEqual(['$.run.turbo unknown key'])
  })

  test('a missing key is an error that names its path: nothing is defaulted', () => {
    const { finish: _f, ...run } = PLAN.run
    const r = validate(Plan, { ...PLAN, run })
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.run.finish', message: 'missing' }])
    const { verify: _v, ...noVerify } = step('a')
    const s = validate(Plan, withSteps(noVerify as Step))
    expect(s.ok ? [] : s.problems).toEqual([{ path: '$.steps[0].verify', message: 'missing' }])
  })

  test('a wrong value is an error that names its path and what it could be', () => {
    const one = (v: unknown) => { const r = validate(Plan, v); return r.ok ? [] : r.problems }
    expect(one({ ...PLAN, run: { ...PLAN.run, mode: 'turbo' } })).toEqual([{ path: '$.run.mode', message: 'must be one of: auto, ultra' }])
    expect(one({ ...PLAN, run: { ...PLAN.run, maxTurns: 5000 } })).toEqual([{ path: '$.run.maxTurns', message: 'must be <= 2000' }])
    expect(one({ ...PLAN, run: { ...PLAN.run, git: { commit: 'per-step', push: 'always' } } })).toEqual([{ path: '$.run.git.push', message: 'must be one of: never, branch' }])
    expect(one({ ...PLAN, run: { ...PLAN.run, git: { commit: 'per-step', push: 'branch', merge: { into: '' } } } }).map(p => p.path)).toEqual(['$.run.git.merge.into'])
    expect(one({ ...PLAN, run: { ...PLAN.run, git: { commit: 'per-step', push: 'branch', merge: { into: 'main' } } } })).toEqual([])
    expect(one({ ...PLAN, run: { ...PLAN.run, git: { commit: 'per-step', push: 'never', merge: { into: 'main', squash: true } } } }).map(p => p.path)).toEqual(['$.run.git.merge.squash'])
    expect(one(withSteps(step('a', { verify: 4 as never })))).toEqual([{ path: '$.steps[0].verify', message: 'must be string or null' }])
    expect(one({ ...PLAN, steps: [] })).toEqual([{ path: '$.steps', message: 'must not have fewer than 1 items' }])
    expect(one({ ...PLAN, decisions: [{ at: 'yesterday', text: 'x' }] }).map(p => p.path)).toEqual(['$.decisions[0].at'])
  })

  test('a fault inside a step\'s agent is named where it is, not on the agent', () => {
    const agent = { where: 'bogus' as never, use: null, type: null, model: null, effort: null, host: null }
    const r = validate(Plan, withSteps(step('a', { agent })))
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.steps[0].agent.where', message: 'must be one of: subagent, fleet' }])
  })

  test('an id is a short name: lower case, digits and dashes, which is what pace_step_done names', () => {
    for (const id of ['Adr', 'a b', '-a', '', 'a'.repeat(49), 'a_b']) {
      const r = validate(Plan, withSteps(step(id)))
      expect(r.ok).toBe(false)
      expect(r.ok ? '' : r.problems[0]!.path).toBe('$.steps[0].id')
    }
    expect(validate(Plan, withSteps(step('a'.repeat(48)))).ok).toBe(true)
  })

  test('the plan\'s revisions say who made them, and only a person or the model may', () => {
    const r = validate(Plan, { ...PLAN, revisions: [{ at: '2026-11-24', by: 'robot', text: 'x' }] })
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.revisions[0].by', message: 'must be one of: user, model' }])
  })
})

describe('the plan file, what a schema cannot say', () => {
  test('ids are unique across steps and sub-steps, each repeat named', () => {
    expect(problems(withSteps(step('a'), step('b'), step('a')))).toEqual([{ path: '$.steps[2].id', message: 'repeats the id of $.steps[0].id' }])
    expect(problems(withSteps(step('a', { substeps: [{ id: 'b', title: 'B' }] }), step('b')))).toEqual([{ path: '$.steps[1].id', message: 'repeats the id of $.steps[0].substeps[0].id' }])
    expect(problems(withSteps(step('a', { substeps: [{ id: 'x', title: 'X' }] }), step('b', { substeps: [{ id: 'x', title: 'X' }] })))).toEqual([{ path: '$.steps[1].substeps[0].id', message: 'repeats the id of $.steps[0].substeps[0].id' }])
    expect(problems({ ...PLAN, checks: [...PLAN.checks, check('goal')] })).toEqual([{ path: '$.checks[2].id', message: 'repeats the id of $.checks[0].id' }])
  })

  test('an id may not be the one name every object has, which a lookup by id would find on any object', () => {
    expect(problems(withSteps(step('constructor')))).toEqual([{ path: '$.steps[0].id', message: 'is a name every object has' }])
    expect(problems(withSteps(step('a', { substeps: [{ id: 'constructor', title: 'C' }] })))).toEqual([{ path: '$.steps[0].substeps[0].id', message: 'is a name every object has' }])
    expect(problems({ ...PLAN, checks: [...PLAN.checks, check('constructor')] })).toEqual([{ path: '$.checks[2].id', message: 'is a name every object has' }])
  })

  test('a needs names an earlier step: one that is not a step, a later one and itself are each named', () => {
    expect(problems(withSteps(step('a', { needs: ['nope'] })))).toEqual([{ path: '$.steps[0].needs[0]', message: 'names no step' }])
    expect(problems(withSteps(step('a', { needs: ['b'] }), step('b')))).toEqual([{ path: '$.steps[0].needs[0]', message: 'names a step that does not come before this one' }])
    expect(problems(withSteps(step('a', { needs: ['a'] })))).toEqual([{ path: '$.steps[0].needs[0]', message: 'names a step that does not come before this one' }])
    expect(problems(withSteps(step('a'), step('b', { needs: ['a', 'a'] })))).toEqual([{ path: '$.steps[1].needs[1]', message: 'repeats the step $.steps[1].needs[0]' }])
  })

  test('so no cycle can be written: every order a needs allows is one that goes forward', () => {
    expect(problems(withSteps(step('a'), step('b', { needs: ['a'] }), step('c', { needs: ['a', 'b'] })))).toEqual([])
  })

  test('a parallel group\'s members do not need one another', () => {
    expect(problems(withSteps(step('a', { parallel: 'g' }), step('b', { parallel: 'g', needs: ['a'] })))).toEqual([{ path: '$.steps[1].needs[0]', message: 'needs a step of its own parallel group (g)' }])
    expect(problems(withSteps(step('a', { parallel: 'g' }), step('b', { parallel: 'h', needs: ['a'] })))).toEqual([])
  })

  test('a parallel group\'s members do not need one another through other steps either', () => {
    const through = withSteps(step('b', { parallel: 'g' }), step('x', { needs: ['b'] }), step('a', { parallel: 'g', needs: ['x'] }))
    expect(problems(through)).toEqual([{ path: '$.steps[2].needs[0]', message: 'needs, through x, a step of its own parallel group (g)' }])
    expect(problems(withSteps(step('b', { parallel: 'g' }), step('x', { needs: ['b'] }), step('a', { parallel: 'h', needs: ['x'] })))).toEqual([])
  })

  test('a step for the user has no agent', () => {
    const agent = { where: 'subagent' as const, use: null, type: null, model: null, effort: null, host: null }
    expect(problems(withSteps(step('a', { owner: 'user', agent })))).toEqual([{ path: '$.steps[0].agent', message: 'a step for the user has no agent' }])
  })

  test('a step for a host the plan does not list is refused: run.hosts is the hosts its agents may be on', () => {
    const on = (host: 'claude' | 'codex' | null) => ({ where: 'fleet' as const, use: 'implementer', type: null, model: null, effort: null, host })
    expect(problems({ ...PLAN, steps: [step('a', { agent: on('codex') })] })).toEqual([{ path: '$.steps[0].agent.host', message: 'names a host the plan does not list (run.hosts)' }])
    expect(problems({ ...PLAN, steps: [step('a', { agent: on('claude') })] })).toEqual([])
    expect(problems({ ...PLAN, steps: [step('a', { agent: on(null) })] })).toEqual([])
    expect(problems({ ...PLAN, run: { ...PLAN.run, hosts: ['claude', 'codex'] }, steps: [step('a', { agent: on('codex') })] })).toEqual([])
  })

  test('a plan that allows no subagent has no step that goes to one, and a step for the fleet is another matter', () => {
    const sub = { where: 'subagent' as const, use: null, type: null, model: null, effort: null, host: null }
    const noSub = { ...PLAN, run: { ...PLAN.run, subagents: { allowed: false, max: 0, model: null } } }
    expect(problems({ ...noSub, steps: [step('a', { agent: sub })] })).toEqual([{ path: '$.steps[0].agent.where', message: 'the plan allows no subagent (run.subagents.allowed)' }])
    expect(problems({ ...noSub, steps: [step('a', { agent: { ...sub, where: 'fleet', use: 'implementer' } })] })).toEqual([])
  })

  test('the models of the run go up the ladder: floor, main, ceiling', () => {
    const models = (floor: string, main: string, ceiling: string) => problems({ ...PLAN, run: { ...PLAN.run, models: { floor, main, ceiling } } })
    expect(models('haiku', 'sonnet', 'opus')).toEqual([])
    expect(models('sonnet', 'sonnet', 'sonnet')).toEqual([])
    expect(models('opus', 'sonnet', 'opus')).toEqual([{ path: '$.run.models.floor', message: 'is above main (sonnet) on the ladder' }])
    expect(models('haiku', 'opus', 'sonnet')).toEqual([{ path: '$.run.models.main', message: 'is above ceiling (sonnet) on the ladder' }])
    expect(models('claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5')).toEqual([])
    expect(models('haiku', 'llama', 'opus')).toEqual([{ path: '$.run.models.main', message: 'is not on the ladder' }])
  })

  test('and so do its efforts: floor no higher than ceiling', () => {
    const efforts = (floor: string, ceiling: string) => problems({ ...PLAN, run: { ...PLAN.run, effort: { floor: floor as never, ceiling: ceiling as never } } })
    expect(efforts('low', 'max')).toEqual([])
    expect(efforts('high', 'low')).toEqual([{ path: '$.run.effort.floor', message: 'is above ceiling (low) on the ladder' }])
  })

  test('an effort the ladder has not is said so, and not taken for the lowest', () => {
    const ladder = { models: CLAUDE_LADDER.models, efforts: ['low', 'medium', 'high', 'xhigh'] }
    const efforts = (floor: string, ceiling: string) => problems({ ...PLAN, run: { ...PLAN.run, effort: { floor: floor as never, ceiling: ceiling as never } } }, { ladder })
    expect(efforts('low', 'xhigh')).toEqual([])
    expect(efforts('low', 'max')).toEqual([{ path: '$.run.effort.ceiling', message: 'is not on the ladder' }])
    expect(efforts('max', 'xhigh')).toEqual([{ path: '$.run.effort.floor', message: 'is not on the ladder' }])
  })

  test('a ladder of null ranks no model: a plan whose models are another host\'s own ids has no problem there, and Claude\'s ladder, the default, refuses them with their paths', () => {
    const own: PlanFile = { ...PLAN, run: { ...PLAN.run, models: { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' } } }
    expect(problems(own).map(p => p.path).sort()).toEqual(['$.run.models.ceiling', '$.run.models.floor', '$.run.models.main'])
    expect(problems(own, { ladder: null })).toEqual([])
    const bad: PlanFile = { ...own, run: { ...own.run, effort: { floor: 'whatever' as never, ceiling: 'else' as never } } }
    expect(problems(bad, { ladder: null })).toEqual([])
    expect(readPlan(JSON.stringify(own)).ok).toBe(false)
    expect(readPlan(JSON.stringify(own), { ladder: null }).ok).toBe(true)
  })

  test('an ultra plan has a check that gates the goal, and an auto plan may have none', () => {
    const ultra = { ...PLAN, checks: [check('unit')] }
    expect(problems(ultra)).toEqual([{ path: '$.checks', message: 'an ultra plan needs a check that gates the goal' }])
    expect(problems({ ...ultra, run: { ...PLAN.run, mode: 'auto' }, steps: PLAN.steps.map(s => ({ ...s, verify: null })) })).toEqual([])
    expect(problems({ ...PLAN, checks: [lineCheck('npm test', 10)] })).toEqual([{ path: '$.steps[1].verify', message: 'names no check' }])
  })

  test('a verify names a check of the plan', () => {
    expect(problems(withSteps(step('a', { verify: 'nope' })))).toEqual([{ path: '$.steps[0].verify', message: 'names no check' }])
    expect(problems(withSteps(step('a', { verify: 'unit' })))).toEqual([])
  })

  test('a step for the fleet names the template it uses, and the template is one of the fleet\'s when they are known', () => {
    const fleet = (use: string | null) => withSteps(step('a', { agent: { where: 'fleet', use, type: null, model: null, effort: null, host: null } }))
    expect(problems(fleet(null))).toEqual([{ path: '$.steps[0].agent.use', message: 'a step for the fleet names the template it uses' }])
    expect(problems(fleet('implementer'))).toEqual([])
    expect(problems(fleet('implementer'), { templates: ['implementer'] })).toEqual([])
    expect(problems(fleet('ghost'), { templates: ['implementer'] })).toEqual([{ path: '$.steps[0].agent.use', message: 'names no template of the fleet' }])
  })

  test('every rule is told at once, by path in order', () => {
    const bad = withSteps(step('a', { needs: ['z'], verify: 'nope' }), step('a'))
    expect(problems(bad).map(p => p.path)).toEqual(['$.steps[0].needs[0]', '$.steps[0].verify', '$.steps[1].id'])
  })
})

describe('reading a plan from text', () => {
  test('a plan that holds is read; one that does not parse, or has the wrong shape, says so before any rule is asked', () => {
    const ok = readPlan(JSON.stringify(PLAN))
    expect(ok.ok && ok.value).toEqual(PLAN)
    const notJson = readPlan('{')
    expect(notJson.ok ? [] : notJson.problems[0]!.path).toBe('$')
    const shape = readPlan(JSON.stringify({ ...PLAN, steps: [step('a', { needs: ['z'] }), { nope: 1 }] }))
    expect(shape.ok ? [] : shape.problems.every(p => !p.message.includes('names no step'))).toBe(true)
  })

  test('a plan of the right shape that breaks a rule says which, by path', () => {
    const r = readPlan(JSON.stringify(withSteps(step('a', { needs: ['z'] }))), { templates: [] })
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.steps[0].needs[0]', message: 'names no step' }])
  })
})
