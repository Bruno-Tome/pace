// How a run reads the plan it follows, whichever its kind (ADR 0030): a Markdown plan by its text and a JSON plan by plan.json and the run file beside it. The steps a run is given, the facts a start
// reads (goal, checks, what is never answered, what the plan lacks), whether a turn moved the plan, and the tick: a Markdown plan has its line ticked, a JSON plan is left as it is and run.json says the step is done.

import { describe, expect, test } from 'claude-code/testing'

import { sha256Hex } from '../core/pacing/account.ts'
import { convertMarkdown, planText, seedRun } from '../core/plan/planconvert.ts'
import { patchPlan, guardPlanText, isJsonPlan, planFacts, lacksOf, planMoved, planPutBack, planState, runFileOf, tickPlan, goalOfPlan, stepsOfPlan, underway, type PlanIO } from '../core/plan/planread.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { stepsOf } from '../core/plan.ts'
import { readPlan } from '../core/plan/planfile.ts'
import { sealed } from '../core/plan/seal.ts'
import { planLines } from '../core/view.ts'

const TOY = `# Toy roadmap

## Goal
Ship it.

Done when:
- it builds
- it is documented

Check: sh scripts/check.sh
Check timeout: 20m
Reviewers: code-reviewer
Never auto-answer: pricing and licence

## Steps

### A. First group
- [x] **Write the ADR.** No code.
- [ ] **Add the test.** *(review)*
- [ ] **Bump plugin.json** (parallel)
- [ ] **Move Unreleased** (parallel)

## Revisions
- 2026-11-24 · the plan written
- 2026-11-25 · a step added: why
`;
const { plan, done } = convertMarkdown(TOY)
const JSON_TEXT = planText(plan)
const BY = { session: 's1', host: 'claude', model: 'opus', agent: null }

/** A port over a map of files; '' is a file that is not there */
const memory = (files: Record<string, string>): { io: PlanIO; files: Record<string, string>; writes: string[] } => {
  const writes: string[] = []
  return { files, writes, io: { read: async p => files[p] ?? '', write: async (p, t) => { writes.push(p); files[p] = t }, remove: async p => { delete files[p] } } }
}
const withRun = (ids: string[], at = 1, rev = 1) => JSON.stringify(seedRun(plan, ids, at, rev, sha256Hex(JSON_TEXT)), null, 2) + '\n'

describe('which file is the plan', () => {
  test('a path that ends in .json is a JSON plan; the run file is in the same folder', () => {
    expect([isJsonPlan('.pace/plan.json'), isJsonPlan('PLAN.JSON'), isJsonPlan('ROADMAP.md'), isJsonPlan('docs/plan.json.md')]).toEqual([true, true, false, false])
    expect([runFileOf('.pace/plan.json'), runFileOf('plan.json'), runFileOf('/a/b/plan.json'), runFileOf('x/my-plan.json')]).toEqual(['.pace/run.json', 'run.json', '/a/b/run.json', 'x/run.json'])
  })
})

describe('the steps of a plan file that go to the fleet', () => {
  test('carry their id and the agent, a step for the fleet only: the others are as they were', () => {
    const fleet = { ...plan, steps: plan.steps.map((s, i) => (i === 1 ? { ...s, agent: { where: 'fleet', use: 'impl', type: null, model: null, effort: null, host: null } } : i === 2 ? { ...s, agent: { where: 'subagent', use: null, type: 'Explore', model: null, effort: null, host: null } } : s)) } as typeof plan
    const steps = stepsOfPlan(fleet, null)
    expect(steps[1]).toEqual({ text: 'Add the test.', state: 'next', section: 'A. First group', id: 'add-the-test', agent: { where: 'fleet', use: 'impl' } })
    expect('agent' in steps[2]!).toBe(false)
    expect(steps[0]).toEqual({ text: 'Write the ADR.', state: 'next', section: 'A. First group' })
  })

  test('carry the check that verifies them when the plan names one, and no key when it names none', () => {
    const agent = { where: 'fleet', use: 'impl', type: null, model: null, effort: null, host: null }
    const checked = { ...plan, steps: plan.steps.map((s, i) => (i === 1 ? { ...s, agent, verify: 'tests' } : i === 2 ? { ...s, agent } : s)) } as typeof plan
    const steps = stepsOfPlan(checked, null)
    expect(steps[1]).toEqual({ text: 'Add the test.', state: 'next', section: 'A. First group', id: 'add-the-test', agent: { where: 'fleet', use: 'impl' }, verify: 'tests' })
    expect('verify' in steps[2]!).toBe(false)
  })
})

describe('the steps of a plan file', () => {
  test('are its titles, in order, done when the run says so (and skipped too), with the group a step is in and whether it is parallel', () => {
    const run = seedRun(plan, ['write-the-adr'], 1)
    expect(stepsOfPlan(plan, run)).toEqual([
      { text: 'Write the ADR.', state: 'done', section: 'A. First group' },
      { text: 'Add the test.', state: 'next', section: 'A. First group' },
      { text: 'Bump plugin.json', state: 'next', section: 'A. First group', parallel: true },
      { text: 'Move Unreleased', state: 'next', section: 'A. First group', parallel: true },
    ])
    const skipped = { ...run, steps: { ...run.steps, 'add-the-test': { ...run.steps['add-the-test']!, state: 'skipped' as const } } }
    expect(stepsOfPlan(plan, skipped)[1]!.state).toBe('done')
    expect(stepsOfPlan(plan, null).every(s => s.state === 'next')).toBe(true)
  })
})

describe('the state of the plan a run follows', () => {
  test('of a Markdown plan: its steps as stepsOf reads them, the lines under its revisions, and its text as the mark', async () => {
    const m = memory({ 'PLAN.md': TOY })
    const s = await planState(m.io, 'PLAN.md')
    expect(s.kind).toBe('markdown')
    expect(s.steps).toEqual(stepsOf(TOY, false))
    expect([s.revision, s.mark, s.text]).toEqual([2, TOY, TOY])
  })

  test('of a JSON plan with no run file yet: every step to do, the plan\'s revisions, and the two files as the mark', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT })
    const s = await planState(m.io, '.pace/plan.json')
    expect(s.kind).toBe('json')
    expect(s.steps.map(x => x.state)).toEqual(['next', 'next', 'next', 'next'])
    expect([s.revision, s.text]).toEqual([2, ''])
    expect(s.mark).toBe(JSON_TEXT + '\0')
  })

  test('of a JSON plan with a run file: the steps it says are done, and a mark that moves with either file', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': withRun(['write-the-adr']) })
    const a = await planState(m.io, '.pace/plan.json')
    expect(a.steps.map(x => x.state)).toEqual(['done', 'next', 'next', 'next'])
    m.files['.pace/run.json'] = withRun(['write-the-adr', 'add-the-test'], 1, 2)
    const b = await planState(m.io, '.pace/plan.json')
    expect(b.steps.filter(x => x.state === 'done').length).toBe(2)
    expect(b.mark).not.toBe(a.mark)
    m.files['.pace/plan.json'] = JSON_TEXT.replace('Toy roadmap', 'Another')
    expect((await planState(m.io, '.pace/plan.json')).mark).not.toBe(b.mark)
  })

  test('of a plan that is not there, or a JSON plan that is not valid: no steps and no revision, as a Markdown plan that is not there has none', async () => {
    const none = await planState(memory({}).io, '.pace/plan.json')
    expect([none.steps, none.revision]).toEqual([[], 0])
    const bad = await planState(memory({ '.pace/plan.json': JSON_TEXT.replace('"v": 1', '"v": 2') }).io, '.pace/plan.json')
    expect([bad.steps, bad.revision]).toEqual([[], 0])
    expect((await planState(memory({}).io, 'PLAN.md')).steps).toEqual([])
  })
})

describe('whether a turn moved the plan', () => {
  test('a Markdown plan: a step ticked is a tick, and a ticked step reopened with no revision logged breaks the lock', async () => {
    const before = await planState(memory({ 'PLAN.md': TOY }).io, 'PLAN.md')
    const ticked = await planState(memory({ 'PLAN.md': TOY.replace('- [ ] **Add the test.**', '- [x] **Add the test.**') }).io, 'PLAN.md')
    expect(planMoved(before, ticked)).toEqual({ ticked: true, lock: [] })
    const reopened = await planState(memory({ 'PLAN.md': TOY.replace('- [x] **Write the ADR.**', '- [ ] **Write the ADR.**') }).io, 'PLAN.md')
    expect(planMoved(before, reopened).lock).toEqual(['Write the ADR. No code.'])
    expect(planMoved(null, ticked)).toEqual({ ticked: false, lock: [] })
  })

  test('a JSON plan: a step the run now says is done is a tick, and there is no lock to break: only a tool changes the plan', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': withRun(['write-the-adr']) })
    const before = await planState(m.io, '.pace/plan.json')
    m.files['.pace/run.json'] = withRun(['write-the-adr', 'add-the-test'], 1, 2)
    const after = await planState(m.io, '.pace/plan.json')
    expect(planMoved(before, after)).toEqual({ ticked: true, lock: [] })
    expect(planMoved(after, after)).toEqual({ ticked: false, lock: [] })
  })
})

describe('the goal of a plan file', () => {
  test('is its text and Done when lines, the goal check as the shell line the run keeps with its limit, and its reviewers', () => {
    expect(goalOfPlan(plan)).toEqual({ text: 'Ship it.', criteria: ['it builds', 'it is documented'], check: 'sh scripts/check.sh', checkTimeout: 20, reviewers: ['code-reviewer'] })
  })

  test('with a check given as an argv, is that argv as a shell line, each word quoted that needs it; with no goal check, has none', () => {
    const argv = { ...plan, checks: [{ ...plan.checks[0]!, command: { argv: ['node', 'a b.js', "it's", '--x=1'] } }] }
    expect(goalOfPlan(argv).check).toBe("node 'a b.js' 'it'\\''s' --x=1")
    const none = goalOfPlan({ ...plan, checks: [], goal: { ...plan.goal, reviewers: [] } })
    expect(none.check).toBeNull()
    expect('checkTimeout' in none).toBe(false)
    expect('reviewers' in none).toBe(false)
  })
})

describe('the facts a start reads', () => {
  test('of a Markdown plan: what goalOf, checksOf and neverAutoAnswerOf read', async () => {
    const r = await planFacts(memory({ 'PLAN.md': TOY }).io, 'PLAN.md')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.facts.kind).toBe('markdown')
    expect(r.facts.goal?.check).toBe('sh scripts/check.sh')
    expect(r.facts.checks.map(c => c.id)).toEqual(['goal'])
    expect(r.facts.neverAnswer).toEqual(['pricing', 'licence'])
    expect(r.facts.steps.length).toBe(4)
  })

  test('of a JSON plan: its goal, its checks as the plan states them, what it never answers, and its steps with the run\'s ticks', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': withRun(done) })
    const r = await planFacts(m.io, '.pace/plan.json')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.facts.kind).toBe('json')
    expect(r.facts.goal?.text).toBe('Ship it.')
    expect(r.facts.checks).toEqual(plan.checks)
    expect(r.facts.neverAnswer).toEqual(['pricing', 'licence'])
    expect(r.facts.steps.map(s => s.state)).toEqual(['done', 'next', 'next', 'next'])
  })

  test('of a JSON plan that is not there, is not valid, or has a run file that is refused: why, with the paths', async () => {
    const missing = await planFacts(memory({}).io, '.pace/plan.json')
    expect(missing.ok ? '' : missing.error).toContain('.pace/plan.json')
    const bad = await planFacts(memory({ '.pace/plan.json': JSON_TEXT.replace('"v": 1', '"v": 2') }).io, '.pace/plan.json')
    expect(bad.ok ? '' : bad.error).toContain('$.v')
    const handEdited = JSON.stringify({ ...JSON.parse(withRun(['write-the-adr'])), turns: 99 }, null, 2)
    const refused = await planFacts(memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': handEdited }).io, '.pace/plan.json')
    expect(refused.ok ? '' : refused.error).toContain('.pace/run.json')
    expect(refused.ok ? '' : refused.error).toContain('edited by hand')
  })
})

describe('what a plan lacks', () => {
  test('a Markdown plan lacks what planLacks says; a JSON plan has a goal always, and an auto run needs a step not done', async () => {
    const md = await planFacts(memory({ 'PLAN.md': '# T\n\n## Steps\n- [x] **A.**\n' }).io, 'PLAN.md')
    expect(md.ok && lacksOf('auto', md.facts, 'PLAN.md')).toContain('has no unticked step')
    expect(md.ok && lacksOf('ultra', md.facts, 'PLAN.md')).toContain('has no ## Goal')
    const all = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': withRun(plan.steps.map(s => s.id)) })
    const json = await planFacts(all.io, '.pace/plan.json')
    expect(json.ok && lacksOf('auto', json.facts, '.pace/plan.json')).toContain('has no step left to do')
    expect(json.ok && lacksOf('ultra', json.facts, '.pace/plan.json')).toBeNull()
    const some = await planFacts(memory({ '.pace/plan.json': JSON_TEXT }).io, '.pace/plan.json')
    expect(some.ok && lacksOf('auto', some.facts, '.pace/plan.json')).toBeNull()
  })
})

describe('ticking a step', () => {
  const TICK = { at: 5_000, evidence: 'ran the test', by: BY }

  test('in a Markdown plan ticks its line and nothing else', async () => {
    const m = memory({ 'PLAN.md': TOY })
    expect(await tickPlan(m.io, 'PLAN.md', 1, TICK)).toEqual({ ok: true })
    expect(m.files['PLAN.md']).toBe(TOY.replace('- [ ] **Add the test.**', '- [x] **Add the test.**'))
    const again = await tickPlan(m.io, 'PLAN.md', 1, TICK)
    expect(again.ok).toBe(false)
    expect((await tickPlan(m.io, 'PLAN.md', 9, TICK)).ok).toBe(false)
  })

  test('in a JSON plan leaves plan.json as it is and says in run.json that the step is done, with when, how it is known and by whom', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': withRun(done) })
    expect(await tickPlan(m.io, '.pace/plan.json', 1, TICK)).toEqual({ ok: true })
    expect(m.files['.pace/plan.json']).toBe(JSON_TEXT)
    expect(m.writes).toEqual(['.pace/run.json.prev', '.pace/run.json'])
    const run = readRunFile(m.files['.pace/run.json']!, plan)
    expect(run.ok).toBe(true)
    if (!run.ok) return
    expect(run.value.rev).toBe(2)
    expect(run.value.steps['add-the-test']).toEqual({ state: 'done', substeps: {}, attempts: 0, done: { at: 5_000, evidence: 'ran the test', commit: null, by: BY }, assignee: null })
    expect(run.value.steps['write-the-adr']!.state).toBe('done')
    expect(run.value.steps['move-unreleased']!.state).toBe('todo')
    expect((await planState(m.io, '.pace/plan.json')).steps.map(s => s.state)).toEqual(['done', 'done', 'next', 'next'])
  })

  test('with no run file starts one, at rev 1, for the plan file as it is on disk', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT })
    expect(await tickPlan(m.io, '.pace/plan.json', 0, TICK)).toEqual({ ok: true })
    expect(m.writes).toEqual(['.pace/run.json'])
    const run = readRunFile(m.files['.pace/run.json']!, plan)
    expect(run.ok && [run.value.rev, run.value.plan.sha256, run.value.steps['write-the-adr']!.state]).toEqual([1, sha256Hex(JSON_TEXT), 'done'])
  })

  test('says why and writes nothing for a step already done, a step the plan has not, a plan that is not valid and a run file edited by hand', async () => {
    const m = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': withRun(done) })
    expect((await tickPlan(m.io, '.pace/plan.json', 0, TICK))).toEqual({ ok: false, why: 'Write the ADR. is already done' })
    expect((await tickPlan(m.io, '.pace/plan.json', 7, TICK)).ok).toBe(false)
    const bad = memory({ '.pace/plan.json': JSON_TEXT.replace('"v": 1', '"v": 2') })
    const refusedPlan = await tickPlan(bad.io, '.pace/plan.json', 0, TICK)
    expect(refusedPlan.ok ? '' : refusedPlan.why).toContain('$.v')
    const hand = memory({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': JSON.stringify({ ...JSON.parse(withRun(done)), turns: 99 }, null, 2) })
    const refusedRun = await tickPlan(hand.io, '.pace/plan.json', 1, TICK)
    expect(refusedRun.ok ? '' : refusedRun.why).toContain('edited by hand')
    expect([m.writes, bad.writes, hand.writes]).toEqual([[], [], []])
  })

  test('a step with sub-steps is done with every sub-step done: ticked one by one, since a whole tick of a step with any open is refused', async () => {
    const withSubs = { ...plan, steps: plan.steps.map((s, i) => (i === 1 ? { ...s, substeps: [{ id: 'red', title: 'red' }, { id: 'green', title: 'green' }] } : s)) }
    const text = planText(withSubs)
    const m = memory({ '.pace/plan.json': text, '.pace/run.json': JSON.stringify(seedRun(withSubs, done, 1, 1, sha256Hex(text)), null, 2) + '\n' })
    expect((await tickPlan(m.io, '.pace/plan.json', 1, TICK)).ok).toBe(false)
    expect(await tickPlan(m.io, '.pace/plan.json', 1, TICK, 'red')).toEqual({ ok: true })
    expect(await tickPlan(m.io, '.pace/plan.json', 1, TICK, 'green')).toEqual({ ok: true })
    const run = readPlan(text)
    expect(run.ok).toBe(true)
    const file = readRunFile(m.files['.pace/run.json']!, withSubs)
    expect(file.ok && file.value.steps['add-the-test']!.substeps).toEqual({ red: 'done', green: 'done' })
    expect(file.ok && file.value.steps['add-the-test']!.state).toBe('done')
  })
})

describe('the step under way', () => {
  const steps = stepsOfPlan(plan, seedRun(plan, ['write-the-adr'], 1))

  test('is the first step not done, while the plan is being worked on, as stepsOf marks it, and none when it is not', () => {
    expect(underway(steps, true).map(s => s.state)).toEqual(['done', 'now', 'next', 'next'])
    expect(underway(steps, false).map(s => s.state)).toEqual(['done', 'next', 'next', 'next'])
    // The same marks as a Markdown plan with the same ticks gets (the text of a step differs: a Markdown step is its whole first line)
    expect(underway(steps, true).map(s => s.state)).toEqual(stepsOf(TOY, true).map(s => s.state))
  })

  test('is none when every step is done, and the steps given are not changed', () => {
    const all = stepsOfPlan(plan, seedRun(plan, plan.steps.map(s => s.id), 1))
    expect(underway(all, true).map(s => s.state)).toEqual(['done', 'done', 'done', 'done'])
    expect(steps.map(s => s.state)).toEqual(['done', 'next', 'next', 'next'])
  })
})

describe('a run file that is there but reads empty', () => {
  /** A port that can say a file is there, as the hosts' ports do: a file a crash cut short is there and holds nothing */
  const onDisk = (files: Record<string, string>) => {
    const m = memory(files)
    return { ...m, io: { ...m.io, exists: async (path: string) => Object.hasOwn(m.files, path) } }
  }
  const P = '.pace/plan.json'
  const good = withRun(['write-the-adr', 'add-the-test'], 1, 3)

  test('is a refused run file, not a run not yet started: a tick says why and writes nothing, the .prev stays, and the steps are the .prev\'s', async () => {
    const m = onDisk({ [P]: JSON_TEXT, '.pace/run.json': '', '.pace/run.json.prev': good })
    const r = await tickPlan(m.io, P, 2, { at: 9, evidence: 'ran it', by: BY })
    expect(r.ok ? '' : r.why).toContain('.pace/run.json is refused')
    expect(m.writes).toEqual([])
    expect(m.files['.pace/run.json.prev']).toBe(good)
    expect(m.files['.pace/run.json']).toBe('')
    const s = await planState(m.io, P)
    expect(s.steps.map(x => x.state)).toEqual(['done', 'done', 'next', 'next'])
    expect(s.refused).toContain('.pace/run.json')
  })

  test('with no .prev is refused too: the facts say so, the state says it is refused, and a tick writes nothing', async () => {
    const m = onDisk({ [P]: JSON_TEXT, '.pace/run.json': '' })
    const f = await planFacts(m.io, P)
    expect(f.ok ? '' : f.error).toContain('.pace/run.json is refused')
    expect((await planState(m.io, P)).refused).toContain('.pace/run.json')
    expect((await tickPlan(m.io, P, 1, { at: 9, evidence: 'ran it', by: BY })).ok).toBe(false)
    expect(m.writes).toEqual([])
  })

  test('a run file that is fine is not refused, and neither is a Markdown plan', async () => {
    expect((await planState(memory({ [P]: JSON_TEXT, '.pace/run.json': good }).io, P)).refused).toBeNull()
    expect((await planState(memory({ 'PLAN.md': TOY }).io, 'PLAN.md')).refused).toBeNull()
  })

  test('a turn that began on a refused run file and ended on a good one ticked nothing, and a turn that ticked a step still did', async () => {
    const before = await planState(onDisk({ [P]: JSON_TEXT, '.pace/run.json': '' }).io, P)
    const now = await planState(memory({ [P]: JSON_TEXT, '.pace/run.json': good }).io, P)
    expect(planMoved(before, now).ticked).toBe(false)
    expect(planMoved(now, before).ticked).toBe(false)
    const later = await planState(memory({ [P]: JSON_TEXT, '.pace/run.json': withRun(['write-the-adr', 'add-the-test', 'bump-plugin-json'], 1, 4) }).io, P)
    expect(planMoved(now, later).ticked).toBe(true)
  })
})

describe('the ticks of a plan', () => {
  const P = '.pace/plan.json'
  const TICK = { at: 9, evidence: 'ran it', by: BY }

  test('of a Markdown plan are the steps done, the stand-in the Markdown run has always had', async () => {
    expect((await planState(memory({ 'PLAN.md': TOY }).io, 'PLAN.md')).ticks).toBe(1)
  })

  test('of a plan file are its run file\'s count: seeded at the steps done, one more with each tick; none yet is none done', async () => {
    const m = memory({ [P]: JSON_TEXT, '.pace/run.json': withRun(['write-the-adr']) })
    expect((await planState(m.io, P)).ticks).toBe(1)
    await tickPlan(m.io, P, 1, TICK)
    expect((await planState(m.io, P)).ticks).toBe(2)
    await tickPlan(m.io, P, 2, TICK)
    expect((await planState(m.io, P)).ticks).toBe(3)
    const fresh = memory({ [P]: JSON_TEXT })
    expect((await planState(fresh.io, P)).ticks).toBe(0)
    await tickPlan(fresh.io, P, 0, TICK)
    expect((await planState(fresh.io, P)).ticks).toBe(1)
  })

  test('of a run file with no count (one written before there was one) are the steps done, and the next tick writes the count', async () => {
    const { sum: _sum, ticks: _ticks, ...bare } = JSON.parse(withRun(['write-the-adr', 'add-the-test']))
    const m = memory({ [P]: JSON_TEXT, '.pace/run.json': JSON.stringify(sealed(bare), null, 2) + '\n' })
    expect((await planState(m.io, P)).ticks).toBe(2)
    await tickPlan(m.io, P, 2, TICK)
    expect((await planState(m.io, P)).ticks).toBe(3)
    expect(JSON.parse(m.files['.pace/run.json']!).ticks).toBe(3)
  })
})

describe('a plan file changed in a turn by anything but pace', () => {
  const P = '.pace/plan.json'
  const EDIT = JSON_TEXT.replace('Write the ADR', 'Write the ADR, and more')
  test('is put back as the turn began, the edit kept beside it, and said (planPutBack)', async () => {
    const m = memory({ [P]: EDIT })
    const said = await guardPlanText(m.io, P, JSON_TEXT)
    expect(said).toBe(planPutBack(P))
    expect(m.files[P]).toBe(JSON_TEXT)
    expect(m.files[P + '.rejected']).toBe(EDIT)
  })

  test('is left alone when it is what the turn began with: nothing is written, nothing said', async () => {
    const m = memory({ [P]: JSON_TEXT })
    expect(await guardPlanText(m.io, P, JSON_TEXT)).toBeUndefined()
    expect(m.writes).toEqual([])
  })

  test('is put back when the turn deleted it, and the rejected file is empty', async () => {
    const m = memory({})
    expect(await guardPlanText(m.io, P, JSON_TEXT)).toBe(planPutBack(P))
    expect(m.files[P]).toBe(JSON_TEXT)
    expect(m.files[P + '.rejected']).toBe('')
  })
})

describe('sub-steps of a plan file', () => {
  const P = '.pace/plan.json'
  const TICK = { at: 7_000, evidence: 'ran it', by: BY }
  const withSubs = structuredClone(plan)
  withSubs.steps[1]!.substeps = [{ id: 'part-a', title: 'Part A' }, { id: 'part-b', title: 'Part B' }]
  const SUB_TEXT = planText(withSubs)
  const runOf = (ids: string[] = ['write-the-adr']) => JSON.stringify(seedRun(withSubs, ids, 1, 1, sha256Hex(SUB_TEXT)), null, 2) + '\n'
  const runIn = (m: { files: Record<string, string> }) => {
    const r = readRunFile(m.files['.pace/run.json']!, withSubs)
    if (!r.ok) throw new Error(JSON.stringify(r.problems))
    return r.value
  }

  test('are in the steps a run reads: each with its title and where the run file has it, and a step with none has no key', async () => {
    const m = memory({ [P]: SUB_TEXT, '.pace/run.json': runOf() })
    const steps = (await planState(m.io, P)).steps
    expect(steps[1]!.substeps).toEqual([{ id: 'part-a', title: 'Part A', state: 'next' }, { id: 'part-b', title: 'Part B', state: 'next' }])
    expect('substeps' in steps[0]!).toBe(false)
    const first = JSON.parse(runOf())
    first.steps['add-the-test'].substeps['part-a'] = 'done'
    const { sum: _sum, ...body } = first
    const half = memory({ [P]: SUB_TEXT, '.pace/run.json': JSON.stringify(sealed(body), null, 2) + '\n' })
    expect((await planState(half.io, P)).steps[1]!.substeps!.map(s => s.state)).toEqual(['done', 'next'])
  })

  test('are drawn on the timeline as the run file has them, and a run file written before the plan had any reads them as not done', async () => {
    const older = memory({ [P]: SUB_TEXT, '.pace/run.json': JSON.stringify(seedRun(plan, ['write-the-adr'], 1, 1, sha256Hex(JSON_TEXT)), null, 2) + '\n' })
    const steps = underway((await planState(older.io, P)).steps, true)
    expect(steps[1]!.substeps!.map(s => s.state)).toEqual(['next', 'next'])
    const drawn = planLines(steps, { plan: P, auto: null, cols: 120, now: 0, rows: Infinity }).map(l => l.map(s => s.t).join('')).join('\n')
    expect(drawn).toContain('Add the test. · under way · 0 of 2 sub-steps · now Part A')
  })

  test('a sub-step ticked is done in run.json and the step is not: the counters and the plan stand, the revision moves', async () => {
    const m = memory({ [P]: SUB_TEXT, '.pace/run.json': runOf() })
    expect(await tickPlan(m.io, P, 1, TICK, 'part-a')).toEqual({ ok: true })
    expect(m.files[P]).toBe(SUB_TEXT)
    const run = runIn(m)
    expect([run.rev, run.ticks, run.steps['add-the-test']!.state, run.steps['add-the-test']!.substeps, run.steps['add-the-test']!.done]).toEqual([2, 1, 'todo', { 'part-a': 'done', 'part-b': 'todo' }, null])
  })

  test('the last sub-step ticked ticks the step: its record says who and how, and the count of ticks moves once', async () => {
    const m = memory({ [P]: SUB_TEXT, '.pace/run.json': runOf() })
    await tickPlan(m.io, P, 1, TICK, 'part-a')
    expect(await tickPlan(m.io, P, 1, { ...TICK, at: 8_000, evidence: 'ran the rest' }, 'part-b')).toEqual({ ok: true })
    const run = runIn(m)
    expect([run.ticks, run.steps['add-the-test']!.state, run.steps['add-the-test']!.substeps]).toEqual([2, 'done', { 'part-a': 'done', 'part-b': 'done' }])
    expect(run.steps['add-the-test']!.done).toEqual({ at: 8_000, evidence: 'ran the rest', commit: null, by: BY })
    expect((await planState(m.io, P)).steps[1]!.state).toBe('done')
  })

  test('a step with sub-steps left is not ticked whole, with a run file or without one; nothing is written', async () => {
    const m = memory({ [P]: SUB_TEXT, '.pace/run.json': runOf() })
    const was = m.files['.pace/run.json']
    const whole = await tickPlan(m.io, P, 1, TICK)
    expect(whole.ok).toBe(false)
    expect(!whole.ok && whole.why).toContain('sub-step')
    expect(m.files['.pace/run.json']).toBe(was)
    const bare = memory({ [P]: SUB_TEXT })
    expect((await tickPlan(bare.io, P, 1, TICK)).ok).toBe(false)
    expect(bare.writes).toEqual([])
  })

  test('a sub-step the step has not, one already done and one of a Markdown plan are refused with why and write nothing', async () => {
    const m = memory({ [P]: SUB_TEXT, '.pace/run.json': runOf() })
    await tickPlan(m.io, P, 1, TICK, 'part-a')
    const was = m.files['.pace/run.json']
    const no = await tickPlan(m.io, P, 1, TICK, 'part-z')
    expect(!no.ok && no.why).toContain('part-z')
    const again = await tickPlan(m.io, P, 1, TICK, 'part-a')
    expect(!again.ok && again.why).toContain('already done')
    expect(m.files['.pace/run.json']).toBe(was)
    const md = memory({ 'PLAN.md': TOY })
    const text = await tickPlan(md.io, 'PLAN.md', 1, TICK, 'part-a')
    expect(!text.ok && text.why).toContain('no sub-steps')
    expect(md.files['PLAN.md']).toBe(TOY)
  })
})

describe('a plan file whose models are another host\'s own ids', () => {
  const P = '.pace/plan.json'
  const TICK = { at: 7_000, evidence: 'ran it', by: BY }
  const own = structuredClone(plan)
  own.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
  const OWN_TEXT = planText(own)
  const runOf = (ids: string[]) => JSON.stringify(seedRun(own, ids, 1, 1, sha256Hex(OWN_TEXT)), null, 2) + '\n'

  test('reads its steps and its run as any plan file does: a reader asks nothing of the ladder', async () => {
    const m = memory({ [P]: OWN_TEXT, '.pace/run.json': runOf(['write-the-adr']) })
    const state = await planState(m.io, P)
    expect(state.refused).toBeNull()
    expect(state.steps.map(s => s.state)).toEqual(['done', 'next', 'next', 'next'])
  })

  test('is ticked and patched, and the files it writes read back', async () => {
    const m = memory({ [P]: OWN_TEXT, '.pace/run.json': runOf(['write-the-adr']) })
    expect(await tickPlan(m.io, P, 1, TICK)).toEqual({ ok: true })
    const patched = await patchPlan(m.io, P, [{ kind: 'add', title: 'Three' }], { why: 'a step is missing', at: 8_000 })
    expect(patched.ok).toBe(true)
    const state = await planState(m.io, P)
    expect(state.refused).toBeNull()
    expect(state.steps.length).toBe(5)
    expect(state.steps[1]!.state).toBe('done')
  })

  test('is refused at a start under Claude\'s ladder, by the path of the model, and starts where the host ranks none', async () => {
    const m = memory({ [P]: OWN_TEXT })
    const claude = await planFacts(m.io, P)
    expect(claude.ok).toBe(false)
    expect(!claude.ok && claude.error).toContain('$.run.models.main')
    const host = await planFacts(m.io, P, { ladder: null })
    expect(host.ok).toBe(true)
    expect(host.ok && host.facts.policy?.models.main).toBe('gpt-5.6-sol')
  })
})
