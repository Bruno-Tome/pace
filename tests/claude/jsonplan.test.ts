import { expect, test } from 'claude-code/testing'

import { sha256Hex } from '../../core/pacing/account.ts'
import { emptyBoard } from '../../core/fleet/board.ts'
import { lineCheck } from '../../core/checks.ts'
import { planText, seedRun } from '../../core/plan/planconvert.ts'
import { planOf } from '../../testing/planfixture.ts'
import { sealed } from '../../core/plan/seal.ts'
import { NOW, textOf, world } from './world.ts'

// A plan file, JSON, works where a Markdown plan does (ADR 0030): .pace/plan.json says what the steps are and .pace/run.json beside it which are done

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnEnds = ($: any, answer: string) => $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const call = ($: any, name: string, input: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input } as any)
const mountOnboarding = ($: any) => $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
const runOf = (w: ReturnType<typeof world>) => (w.stored['session:session-a'] as any)?.auto

const plan = planOf({
  title: 'Plan', mode: 'ultra', run: { maxTurns: 80 },
  goal: 'pace ships 1.0 with CI green.', doneWhen: ['CI runs on every push'], check: 'sh scripts/check.sh', checkTimeout: 20, reviewers: ['code-reviewer'],
  steps: [{ title: 'Write the ADR.', detail: 'No code.' }, 'Add the test.', 'Bump the version.'],
})
const PLAN_TEXT = planText(plan)
const ids = plan.steps.map(s => s.id)
const runText = (done: string[], text = PLAN_TEXT) => JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n'
/** A world whose folder holds the JSON plan and its run file, the first `done` steps done */
function jsonWorld(on: any, done = 0, onboarded = true) {
  const w = world(on)
  w.stored.prefs = { band: true, line: true, onboarded }
  w.files['/tmp/.pace/plan.json'] = PLAN_TEXT
  w.files['/tmp/.pace/run.json'] = runText(ids.slice(0, done))
  return w
}

test('/pace auto on a plan file starts a run on it: the first prompt names it', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  expect(w.submitted[0]).toContain('.pace/plan.json')
  expect(runOf(w)).toMatchObject({ plan: '.pace/plan.json', turns: 1 })
})

test('/pace ultra on a plan file carries its goal, Check, the Check\'s limit and reviewers, and the pane names the Check', async ($, on) => {
  const w = jsonWorld(on, 0, false)
  await start($)
  await pace($, 'ultra .pace/plan.json')
  const pane = await mountOnboarding($)
  const text = textOf(await pane.drawn())
  expect(text).toContain('pace ships 1.0 with CI green.')
  expect(text).toContain('sh scripts/check.sh')
  await pane.press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  expect(runOf(w)).toMatchObject({
    plan: '.pace/plan.json',
    ultra: { goal: 'pace ships 1.0 with CI green.', check: 'sh scripts/check.sh', checkTimeout: 20, reviewers: ['code-reviewer'] },
  })
})

test('the onboarding pane says the plan\'s own numbers: a review every 4 steps and 5 failed checks for a plan that says so, 5 and 3 for one that says nothing', async ($, on) => {
  const own = JSON.parse(PLAN_TEXT)
  own.run.reviewEvery = 4
  own.run.checkFailLimit = 5
  const ownText = JSON.stringify(own, null, 2) + '\n'
  const w = jsonWorld(on, 0, false)
  w.files['/tmp/.pace/plan.json'] = ownText
  w.files['/tmp/.pace/run.json'] = runText([], ownText)
  await start($)
  await pace($, 'ultra .pace/plan.json')
  const text = textOf(await (await mountOnboarding($)).drawn())
  expect(text).toContain('reviews the plan every 4 steps')
  expect(text).toContain('5 failed checks')
  expect(text).toContain('3 reviews in a row')
})

test('the onboarding pane of a plan file that says nothing of them says the defaults: a review every 5 steps, 3 failed checks', async ($, on) => {
  const w = jsonWorld(on, 0, false)
  await start($)
  await pace($, 'ultra .pace/plan.json')
  expect(w.files['/tmp/.pace/plan.json']).toBe(PLAN_TEXT)
  const text = textOf(await (await mountOnboarding($)).drawn())
  expect(text).toContain('reviews the plan every 5 steps')
  expect(text).toContain('3 failed checks')
})

test('pace_step_done ticks run.json, who and with what evidence, and leaves plan.json as it was', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const r: any = await call($, 'pace_step_done', { step: 1, evidence: 'wrote it' })
  expect(r.deny).toBeUndefined()
  expect(w.files['/tmp/.pace/plan.json']).toBe(PLAN_TEXT)
  const run = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(run.steps[ids[0]!]).toMatchObject({ state: 'done', done: { evidence: 'wrote it', by: { host: 'claude', session: 'session-a' } } })
  expect(run.steps[ids[1]!].state).not.toBe('done')
})

test('pace_step_done ticks a sub-step in run.json and the step with its last, and refuses a whole tick of a step with sub-steps left', async ($, on) => {
  const withSubs = structuredClone(plan)
  withSubs.steps[1]!.substeps = [{ id: 'red', title: 'Write the red test' }, { id: 'green', title: 'Make it green' }]
  const text = planText(withSubs)
  const w = world(on)
  w.stored.prefs = { band: true, line: true, onboarded: true }
  w.files['/tmp/.pace/plan.json'] = text
  w.files['/tmp/.pace/run.json'] = JSON.stringify(seedRun(withSubs, [ids[0]!], 1, 1, sha256Hex(text)), null, 2) + '\n'
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const stepOf = () => JSON.parse(w.files['/tmp/.pace/run.json']!).steps[ids[1]!]
  const whole: any = await call($, 'pace_step_done', { step: 2, evidence: 'all of it' })
  expect(whole.deny).toContain('sub-step')
  expect(stepOf().state).not.toBe('done')
  const first: any = await call($, 'pace_step_done', { step: 2, substep: 'red', evidence: 'the test fails' })
  expect(first.deny).toBeUndefined()
  expect([stepOf().state, stepOf().substeps]).toEqual(['todo', { red: 'done', green: 'todo' }])
  const last: any = await call($, 'pace_step_done', { step: 2, substep: 2, evidence: 'it passes' })
  expect(last.deny).toBeUndefined()
  expect(stepOf()).toMatchObject({ state: 'done', substeps: { red: 'done', green: 'done' }, done: { evidence: 'it passes', by: { host: 'claude', session: 'session-a' } } })
  expect(w.files['/tmp/.pace/plan.json']).toBe(text)
})

test('pace_replan with a patch edits plan.json and run.json at once, and the review it owes says what came of it', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const r: any = await call($, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })
  expect(r.deny).toBeUndefined()
  const next = JSON.parse(w.files['/tmp/.pace/plan.json']!)
  expect(next.steps.map((s: any) => s.id)).toEqual([...ids, 'ship-it'])
  expect(next.revisions.at(-1)).toMatchObject({ by: 'model' })
  const run = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(Object.keys(run.steps)).toEqual([...ids, 'ship-it'])
  expect(run.plan.revision).toBe(next.revisions.length)
  await turnEnds($, 'Noted.')
  await w.clock.advance(1)
  expect(w.submitted.at(-1)).toContain('Your patch was applied: added ship-it')
})

test('a plan file edited by hand between turns is followed: the step added is one pace_step_done ticks, and run.json goes on for the new plan', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const edited = JSON.parse(PLAN_TEXT)
  edited.steps.push({ id: 'ship-it', title: 'Ship it', detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [] })
  w.files['/tmp/.pace/plan.json'] = JSON.stringify(edited, null, 2) + '\n'
  const r: any = await call($, 'pace_step_done', { step: 4, evidence: 'shipped' })
  expect(r.deny).toBeUndefined()
  const run = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(Object.keys(run.steps)).toEqual([...ids, 'ship-it'])
  expect(run.steps['ship-it'].state).toBe('done')
})

test('a plan file that breaks mid-run is refused by name: pace_step_done answers with its paths, and the end of a turn says it once', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  w.files['/tmp/.pace/plan.json'] = PLAN_TEXT.replace('"v": 1', '"v": 2')
  const r: any = await call($, 'pace_step_done', { step: 1, evidence: 'x' })
  expect(r.deny).toContain('.pace/plan.json is refused')
  expect(r.deny).toContain('$.v')
  const said = () => w.toasts.filter(t => t.includes('.pace/plan.json is refused')).length
  await turnEnds($, 'Done.')
  await w.clock.advance(1)
  expect(said()).toBe(1)
  await turnEnds($, 'Again.')
  await w.clock.advance(1)
  expect(said()).toBe(1)
})

const raw = ($: any, tool: string, input: object) => $.tool.call({ tool, tool_use_id: 'u1', ...input } as any)
const turnStarts = ($: any) => $.turn.start({ turnId: `t${Math.random()}`, prompt: 'go' } as any)
const PLAN_FILE = '/tmp/.pace/plan.json'

test('an Edit, Write, MultiEdit or NotebookEdit of the plan file is refused while a run follows it, with pace_replan to use, and no other file is', async ($, on) => {
  const w = jsonWorld(on)
  // What the engine does with a tool call no plugin refuses: it goes ahead
  on('tool.call', (() => ({ result: 'allowed' })) as any)
  await start($)
  expect((await raw($, 'Edit', { file_path: PLAN_FILE, old_string: 'a', new_string: 'b' }))?.deny).toBeUndefined()
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const refused: [string, object][] = [
    ['Edit', { file_path: PLAN_FILE, old_string: 'a', new_string: 'b' }], ['Write', { file_path: PLAN_FILE, content: '{}' }], ['MultiEdit', { file_path: PLAN_FILE, edits: [] }],
    ['NotebookEdit', { notebook_path: PLAN_FILE, new_source: '' }], ['Edit', { file_path: '/tmp/.pace/../.pace/plan.json', old_string: 'a', new_string: 'b' }],
  ]
  for (const [tool, input] of refused) {
    const r: any = await raw($, tool, input)
    expect(r?.deny).toContain('.pace/plan.json changes only through pace_replan')
  }
  for (const [tool, input] of [['Edit', { file_path: '/tmp/notes.md', old_string: 'a', new_string: 'b' }], ['Write', { file_path: '/tmp/.pace/run.json', content: '{}' }], ['Edit', { file_path: '/tmp/other/plan.json', old_string: 'a', new_string: 'b' }]] as [string, object][]) {
    expect(((await raw($, tool, input)) as any)?.deny).toBeUndefined()
  }
})

test('a plan file a shell command rewrote during a turn is put back as the turn began, the edit is kept beside it, and the review says to use pace_replan', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await turnStarts($)
  const rewritten = PLAN_TEXT.replace('Add the test.', 'Add all the tests.')
  w.files[PLAN_FILE] = rewritten
  await turnEnds($, 'Done.')
  await w.clock.advance(1)
  expect(w.files[PLAN_FILE]).toBe(PLAN_TEXT)
  expect(w.files[PLAN_FILE + '.rejected']).toBe(rewritten)
  expect(w.toasts.some(t => t.includes('pace put it back'))).toBe(true)
  expect(w.submitted.at(-1)).toContain('pace_replan')
  expect(w.submitted.at(-1)).toContain('Review the plan')
})

test('a pace_replan after a shell rewrote the plan in the same turn is refused, and the rewrite is put back at the turn\'s end instead of being kept as the patch\'s own', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await turnStarts($)
  const rewritten = PLAN_TEXT.replace('Add the test.', 'Add all the tests.')
  w.files[PLAN_FILE] = rewritten
  const r: any = await call($, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })
  expect(w.files[PLAN_FILE]).toBe(rewritten)
  expect(r.deny).toBeUndefined()
  await turnEnds($, 'Done.')
  await w.clock.advance(1)
  expect(w.submitted.at(-1)).not.toContain('Your patch was applied')
  expect(w.submitted.at(-1)).toContain('pace put it back as the turn began')
  expect(w.files[PLAN_FILE]).toBe(PLAN_TEXT)
  expect(w.files[PLAN_FILE + '.rejected']).toBe(rewritten)
})

test('a person\'s edit between turns is accepted, and what pace_replan writes in a turn is no direct edit', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await turnStarts($)
  await turnEnds($, 'Done.')
  await w.clock.advance(1)
  // between turns: a person adds a step
  const edited = JSON.parse(PLAN_TEXT)
  edited.steps.push({ id: 'ship-it', title: 'Ship it', detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [] })
  const theirs = JSON.stringify(edited, null, 2) + '\n'
  w.files[PLAN_FILE] = theirs
  await turnStarts($)
  await call($, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Document it' }] })
  await turnEnds($, 'Noted.')
  await w.clock.advance(1)
  const now = JSON.parse(w.files[PLAN_FILE]!)
  expect(now.steps.map((s: any) => s.id)).toEqual([...ids, 'ship-it', 'document-it'])
  expect(w.files[PLAN_FILE + '.rejected']).toBeUndefined()
  expect(w.toasts.some(t => t.includes('pace put it back'))).toBe(false)
})

test('the steps of the run come from both files: /pace status counts what run.json says is done', async ($, on) => {
  const w = jsonWorld(on, 1)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await pace($, 'status')
  expect(w.toasts.at(-1)).toContain(`step: ${plan.steps[1]!.title.replace(/\.$/, '')} (1 of 3 done)`)
})

test('a valid edit of plan.json between turns breaks no lock: no review is owed for it', async ($, on) => {
  const w = jsonWorld(on, 1, false)
  await start($)
  await pace($, 'ultra .pace/plan.json')
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  await turnEnds($, 'Started.')
  const edited = planText({ ...plan, steps: plan.steps.map((s, i) => (i === 0 ? { ...s, title: `${s.title} (reworded)` } : s)) })
  w.files['/tmp/.pace/plan.json'] = edited
  w.files['/tmp/.pace/run.json'] = runText(ids.slice(0, 1), edited)
  await turnEnds($, 'Went on.')
  await w.clock.advance(1)
  expect(w.submitted.join('\n')).not.toContain('changed with no revision logged')
  expect(runOf(w).due).toBeUndefined()
})

test('a start is refused when run.json was edited by hand, and says which file', async ($, on) => {
  const w = jsonWorld(on)
  const run = JSON.parse(runText([]))
  w.files['/tmp/.pace/run.json'] = JSON.stringify({ ...run, rev: run.rev + 1 }, null, 2) + '\n'
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  expect(runOf(w)).toBeUndefined()
  expect(w.submitted).toEqual([])
  expect(w.toasts.some(t => t.includes('.pace/run.json') && t.includes('edited by hand'))).toBe(true)
})

test('the run is kept in run.json as it goes: a start says its mode, phase and turns, and the steps done stay done', async ($, on) => {
  const w = jsonWorld(on, 1)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const file = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect([file.mode, file.phase, file.turns, file.plan.path]).toEqual(['auto', 'running', 1, '.pace/plan.json'])
  expect(file.steps[ids[0]!].state).toBe('done')
  expect(file.rev).toBeGreaterThan(1)
})

test('/pace auto resume reads the run from run.json when the prefs hold none: the same plan, the same turns, the steps done', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await call($, 'pace_step_done', { step: 1, evidence: 'wrote it' })
  await turnEnds($, 'Step one is done.')
  await w.clock.advance(1)
  const kept = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(kept.phase).toBe('running')
  // A new session, or a store that was cleared: the run is in the file alone
  delete w.stored['session:session-a']
  w.stored.prefs = { band: true, line: true, onboarded: true }
  expect(runOf(w)).toBeUndefined()
  await pace($, 'auto resume')
  await w.clock.advance(1)
  expect(w.toasts.some(t => t.includes('resumed: .pace/plan.json'))).toBe(true)
  expect(runOf(w)).toMatchObject({ plan: '.pace/plan.json', turns: kept.turns, run: { done: 1, total: 3 } })
})

test('/pace auto resume does not start from a run file that was edited by hand, and says which file', async ($, on) => {
  const w = jsonWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const kept = JSON.parse(w.files['/tmp/.pace/run.json']!)
  w.files['/tmp/.pace/run.json'] = JSON.stringify({ ...kept, turns: kept.turns + 40 }, null, 2) + '\n'
  delete w.stored['session:session-a']
  w.stored.prefs = { band: true, line: true, onboarded: true }
  await pace($, 'auto resume')
  await w.clock.advance(1)
  expect(runOf(w)).toBeUndefined()
  expect(w.toasts.at(-1)).toContain('.pace/run.json is refused')
})

test('the Check of a plan file runs as data: through env -i with only the environment it lists (and the basics), as a shell line in one piece', async ($, on) => {
  const w = jsonWorld(on, 2, false)
  w.shell.stdout = 'ok'
  await start($)
  await pace($, 'ultra .pace/plan.json')
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  await call($, 'pace_step_done', { step: 3, evidence: 'done it' })
  await w.clock.advance(1)
  const ran = w.runs.find(argv => argv[0] === 'sh' && (argv[2] ?? '').includes('env -i'))
  expect(ran).toBeDefined()
  expect(ran!.slice(-3)).toEqual(['sh', '-c', 'sh scripts/check.sh'])
  expect(ran![2]).toContain('${PATH+"PATH=$PATH"}')
  expect(ran![2]).not.toContain('scripts/check.sh')
})

const LINT = { ...lineCheck('sh scripts/lint.sh', 5), id: 'lint', gate: 'step' as const, when: 'each-step' as const }
const PLAN2 = { ...plan, checks: [...plan.checks, LINT] }
const PLAN2_TEXT = planText(PLAN2)

test('a check that runs on each step starts with a tick, by its id, as data, and its end is kept in run.json; the goal\'s Check is not started by it', async ($, on) => {
  const w = jsonWorld(on, 0, false)
  w.files['/tmp/.pace/plan.json'] = PLAN2_TEXT
  w.files['/tmp/.pace/run.json'] = JSON.stringify(seedRun(PLAN2, [], 1, 1, sha256Hex(PLAN2_TEXT)), null, 2) + '\n'
  w.shell.stdout = 'ok'
  await start($)
  await pace($, 'ultra .pace/plan.json')
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  await call($, 'pace_step_done', { step: 1, evidence: 'wrote it' })
  await w.clock.advance(1)
  const lint = w.runs.filter(argv => argv[0] === 'sh' && (argv[2] ?? '').includes('env -i') && argv.at(-1) === 'sh scripts/lint.sh')
  expect(lint.length).toBe(1)
  expect(w.runs.some(argv => argv.at(-1) === 'sh scripts/check.sh')).toBe(false)
  const file = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(file.planChecks.map((c: { id: string }) => c.id)).toEqual(['goal', 'lint'])
  expect(file.checks.lint).toMatchObject({ running: null, runs: 1, last: { result: 'pass' } })
})

const POLICY = { ...plan, run: { ...plan.run, maxTurns: 300, finish: 'model' as const, burst: true, ignoreWeeks: ['fable'], subagents: { allowed: false, max: 2, model: 'haiku' }, effort: { floor: 'low' as const, ceiling: 'medium' as const }, reviewEvery: 2, checkFailLimit: 2 } }
const POLICY_TEXT = planText(POLICY)
function policyWorld(on: any) {
  const w = world(on)
  w.stored.prefs = { band: true, line: true, onboarded: true }
  w.files['/tmp/.pace/plan.json'] = POLICY_TEXT
  w.files['/tmp/.pace/run.json'] = JSON.stringify(seedRun(POLICY, [], 1, 1, sha256Hex(POLICY_TEXT)), null, 2) + '\n'
  return w
}

test('the plan file\'s policy drives the run: its turns, its burst and ignored weeks, who ends it, the gear within its limits, and what the run reads as it goes is kept', async ($, on) => {
  const w = policyWorld(on)
  await start($)
  await pace($, 'ultra .pace/plan.json')
  await w.clock.advance(1)
  expect(runOf(w)).toMatchObject({
    max: 300, burst: true, ignore: ['fable'], ultra: { finish: 'model', gear: { subagents: 0, fanout: false, effort: 'medium' } },
    run: { policy: { reviewEvery: 2, checkFailLimit: 2, subagents: { allowed: false }, git: { commit: 'per-step', push: 'never' } } },
  })
  // The plan's git policy rides on the prompt
  expect(w.submitted[0]).toContain("The plan's git policy: commit after each step")
  const file = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(file.policy.reviewEvery).toBe(2)
})

test('the turns of the command override the plan\'s, the answer says so, and the log of the run file keeps it', async ($, on) => {
  const w = policyWorld(on)
  await start($)
  await pace($, 'auto .pace/plan.json 50')
  await w.clock.advance(1)
  expect(runOf(w)).toMatchObject({ max: 50 })
  expect(w.toasts.some(t => t.includes('max turns: the plan says 300, the command 50'))).toBe(true)
  const file = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(file.log.map((l: { event: string; detail: string }) => [l.event, l.detail])).toContainEqual(['override', 'max turns: the plan says 300, the command 50'])
})


// A step of the plan that goes to the fleet is asked for through the Node bin, which can lock the board (bin/pace-board.ts): the answer is what the run waits on

/** The Node bin as the engine runs it: what each start was given, and what it answers */
function worldWithBin(on: any, answer: object) {
  const starts: { argv: string[]; cwd?: string; stdin?: string }[] = []
  const around = (event: string, ...rest: any[]) => {
    const handler = rest.pop()
    if (event !== 'process.run') return on(event, ...rest, handler)
    return on(event, ...rest, async (_$: unknown, e: any) => {
      if (e.argv[0] !== '/opt/node/bin/node') return handler(_$, e)
      starts.push({ argv: e.argv, cwd: e.init?.cwd, stdin: e.init?.stdin })
      return { value: { exitCode: 0, stdout: JSON.stringify(answer) + '\n', stderr: '' } }
    })
  }
  return { starts, w: world(around) }
}
const fleetPlan = (() => {
  const p = structuredClone(plan)
  p.steps[1]!.agent = { where: 'fleet', use: 'impl', type: null, model: null, effort: null, host: null } as never
  return planText(p)
})()
const fleetWorld = (on: any, answer: object) => {
  const { starts, w } = worldWithBin(on, answer)
  w.stored.prefs = { band: true, line: true, onboarded: true }
  w.files['/tmp/.pace/plan.json'] = fleetPlan
  w.files['/tmp/.pace/run.json'] = runText(ids.slice(0, 0), fleetPlan)
  return { starts, w }
}
const assignsOf = (starts: { argv: string[]; stdin?: string }[]) => starts.filter(s => s.argv.some(a => a.endsWith('pace-board.ts'))).map(s => JSON.parse(s.stdin ?? '{}')).filter(p => p.assign)

test('a step that is the fleet\'s is asked for through the Node bin once the step before it is done, and the run waits on the task the bin answers with', async ($, on) => {
  const { starts, w } = fleetWorld(on, { ok: true, text: 'The plan step is the task t3.', assigned: { task: 't3' } })
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  const r: any = await call($, 'pace_step_done', { step: 1, evidence: 'wrote it' })
  expect(String(r.result ?? r.deny)).toContain('Ticked step 1')
  await turnEnds($, 'Done with one.')
  await w.clock.advance(1)
  const asked = assignsOf(starts)
  expect(asked.length).toBe(1)
  expect(asked[0].assign).toMatchObject({ plan: '.pace/plan.json', id: ids[1], title: plan.steps[1]!.title, use: 'impl' })
  expect(asked[0].assign.brief).toContain('pace_report')
  expect(asked[0].who).toMatchObject({ host: 'claude', provider: 'claude', session: 'session-a' })
  expect(asked[0].cwd).toBe('/tmp')
  // The run waited on the task t3 (a wait on the board, which this world cannot read: it is cleared, and the run goes on with the step handed over)
  expect(runOf(w).run).toMatchObject({ waitSeq: 1, fleet: { id: ids[1], asked: true, answered: true } })
  expect(runOf(w).run.last.prompt).toContain('was handed to the fleet')
})

test('a refusal the bin answers with parks the step with its reason', async ($, on) => {
  const { starts, w } = fleetWorld(on, { ok: false, text: 'The plan step could not go to the fleet: the fleet is at its most: 4 agents. Nothing was changed.', assigned: { refused: 'the fleet is at its most: 4 agents' } })
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await call($, 'pace_step_done', { step: 1, evidence: 'wrote it' })
  await turnEnds($, 'Done with one.')
  await w.clock.advance(1)
  expect(assignsOf(starts).length).toBe(1)
  expect(runOf(w).run).toMatchObject({ phase: 'parked', block: { why: 'the fleet is at its most: 4 agents' } })
})


// The check of a step for the fleet, when the task it went as is back: run in the task's worktree (bin/pace-board.ts is only for the board's writes; this is read off the board file and run by the engine)

const COMMON = '/repo/.git'
const BOARD = `${COMMON}/pace/board.json`
const checkedPlan = (() => {
  const p = structuredClone(plan)
  p.steps[1]!.agent = { where: 'fleet', use: 'impl', type: null, model: null, effort: null, host: null } as never
  p.steps[1]!.verify = 'tests'
  p.checks.push({ id: 'tests', command: { shell: 'npm test' }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 } as never)
  return planText(p)
})()
/** The board with the step's task in `state`, held by the codex agent in its own worktree, from this session (a-claude-1) */
const boardWith = (state: 'open' | 'review' | 'failed') => {
  const b = emptyBoard({ root: '/repo', commonDir: COMMON })
  b.agents['a-claude-1'] = { host: 'claude', template: null, role: 'main', provider: 'claude', pane: null, session: 'session-a', worktree: '/tmp', branch: 'main', status: 'idle', task: null, parent: null, capabilities: [], seen: NOW }
  b.agents['a-codex-2'] = { host: 'codex', template: 'impl', role: 'implementer', provider: 'codex', pane: null, session: 's-x', worktree: '/w/codex', branch: 'feat', status: 'idle', task: null, parent: 'a-claude-1', capabilities: [], seen: NOW }
  b.tasks.t3 = { title: 'Add the test.', brief: 'b', from: 'a-claude-1', to: state === 'open' ? null : 'a-codex-2', role: 'implementer', step: { plan: '.pace/plan.json', id: ids[1]! }, needs: [], state, worktree: state === 'open' ? null : { path: '/w/codex', branch: 'feat' }, files: [], budget: null, result: state === 'open' ? null : { summary: 'wired the store', evidence: 'ran it', commit: null, artifacts: [] }, at: { created: NOW, claimed: state === 'open' ? null : NOW, finished: null } }
  b.rev = 3
  return JSON.stringify(sealed(b))
}
function checkWorld(on: any) {
  const spawned: any[] = []
  const starts: { stdin?: string }[] = []
  const around = (event: string, ...rest: any[]) => {
    const handler = rest.pop()
    if (event === 'process.spawn') return on(event, ...rest, async function* (_$: unknown, e: any) { spawned.push(e); return yield* handler(_$, e) })
    if (event !== 'process.run') return on(event, ...rest, handler)
    return on(event, ...rest, async (_$: unknown, e: any) => {
      if (e.argv[0] !== '/opt/node/bin/node') return handler(_$, e)
      starts.push({ stdin: e.init?.stdin })
      return { value: { exitCode: 0, stdout: JSON.stringify({ ok: true, text: 'The plan step is the task t3.', assigned: { task: 't3' } }) + '\n', stderr: '' } }
    })
  }
  const w = world(around)
  w.stored.prefs = { band: true, line: true, onboarded: true }
  w.git.commonDir = COMMON
  w.files['/tmp/.pace/plan.json'] = checkedPlan
  w.files['/tmp/.pace/run.json'] = runText(ids.slice(0, 0), checkedPlan)
  w.files[BOARD] = boardWith('open')
  return { w, spawned, starts }
}
/** The run on the plan whose second step is the fleet's, with the first ticked and its turn ended: asked, answered with t3 and waiting on it */
async function waitingOnTask($: any, w: ReturnType<typeof world>) {
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  await call($, 'pace_step_done', { step: 1, evidence: 'wrote it' })
  await turnEnds($, 'Done with one.')
  await w.clock.advance(1)
  expect(runOf(w).run).toMatchObject({ fleet: { id: ids[1], task: 't3', answered: true } })
}

test('the task back in review, its step\'s check runs in the worktree the task is in, and a pass ticks the step as the agent that did it, with the check and its report as the evidence', async ($, on) => {
  const { w, spawned, starts } = checkWorld(on)
  await waitingOnTask($, w)
  w.files[BOARD] = boardWith('review')
  await w.clock.advance(30_000)
  const ran = spawned.filter(e => JSON.stringify(e).includes('npm test'))
  expect(ran.length).toBe(1)
  // the task is closed on the board by the session that delegated it, through the bin that can lock the board, once the check passed
  const closes = starts.map(s => JSON.parse(s.stdin ?? '{}')).filter(p => p.close)
  expect(closes.length).toBe(1)
  expect(closes[0]).toMatchObject({ close: { task: 't3' }, who: { host: 'claude', provider: 'claude', session: 'session-a' }, cwd: '/tmp' })
  expect(JSON.stringify(ran[0])).toContain('/w/codex')
  const file = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(file.steps[ids[1]!]).toMatchObject({ state: 'done', done: { by: { host: 'codex', agent: 'a-codex-2' } } })
  expect(file.steps[ids[1]!].done.evidence).toBe('the check tests passed in the worktree of task t3; a-codex-2 reported: wired the store')
  expect(runOf(w).run.fleet).toBeUndefined()
  expect(w.submitted.at(-1)).toContain('came back from a-codex-2 (task t3) and its check tests passed')
})

test('a check that fails ticks nothing: the session is told what it said and which agent has the step, and the step stays the fleet\'s', async ($, on) => {
  const { w, starts } = checkWorld(on)
  await waitingOnTask($, w)
  w.shell.exitCode = 1
  w.shell.stdout = 'expected 3, got 2'
  w.files[BOARD] = boardWith('review')
  await w.clock.advance(30_000)
  const file = JSON.parse(w.files['/tmp/.pace/run.json']!)
  expect(file.steps[ids[1]!].state).toBe('todo')
  // and the task stays in review: nothing is closed
  expect(starts.map(s => JSON.parse(s.stdin ?? '{}')).filter(p => p.close)).toEqual([])
  expect(w.submitted.at(-1)).toContain('was handed to a-codex-2 (task t3), but its check tests failed')
  expect(w.submitted.at(-1)).toContain('expected 3, got 2')
  expect(runOf(w).run.fleet).toMatchObject({ id: ids[1], verified: 'fail' })
})

test('a task that failed is not checked: the session is told it could not be, with the board\'s words, and no check is started', async ($, on) => {
  const { w, spawned } = checkWorld(on)
  await waitingOnTask($, w)
  w.files[BOARD] = boardWith('failed')
  await w.clock.advance(30_000)
  expect(spawned.filter(e => JSON.stringify(e).includes('npm test'))).toEqual([])
  expect(w.submitted.at(-1)).toContain('its check tests could not be run: task t3 is failed, not back for review')
})

test('a first step that is the fleet\'s is asked for through the Node bin at the start, before the session is prompted', async ($, on) => {
  const p = structuredClone(plan)
  p.steps[0]!.agent = { where: 'fleet', use: 'impl', type: null, model: null, effort: null, host: null } as never
  const text = planText(p)
  const { starts, w } = worldWithBin(on, { ok: true, text: 'The plan step is the task t3.', assigned: { task: 't3' } })
  w.stored.prefs = { band: true, line: true, onboarded: true }
  w.files['/tmp/.pace/plan.json'] = text
  w.files['/tmp/.pace/run.json'] = runText(ids.slice(0, 0), text)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await w.clock.advance(1)
  // The live trial: the start sent the first prompt and the session did the step itself in its first turn
  const asked = assignsOf(starts)
  expect(asked.length).toBe(1)
  expect(asked[0].assign).toMatchObject({ plan: '.pace/plan.json', id: ids[0], title: plan.steps[0]!.title, use: 'impl' })
  // The first prompt is the one for a step that was handed over (this world cannot read the board, so the wait clears at once), not the start's
  expect(w.submitted.length).toBe(1)
  expect(w.submitted[0]).toContain('was handed to the fleet')
  expect(w.submitted[0]).not.toContain('Start with its first unfinished step')
  expect(runOf(w).run).toMatchObject({ fleet: { id: ids[0], asked: true, answered: true } })
})
