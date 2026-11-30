import { expect, test } from 'claude-code/testing'

import { withRun } from '../../testing/stored-run.ts'
import { planFiles, planTextOf, type PlanSpec } from '../../testing/planfixture.ts'
import { H, iso, NOW, reply, shortCache, textOf, world } from './world.ts'

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnEnds = ($: any, answer: string) =>
  $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const tool = ($: any, name: string, input: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input } as any)
/** The model's closing claim: pace_goal, which starts the Check */
const claimGoal = ($: any) => tool($, 'pace_goal', { summary: 'every line holds' })
/** The plan turn's answer: the model replans in the plan phase, which is that turn's work */
const planned = ($: any) => tool($, 'pace_replan', { why: 'wrote the steps' })
const usage = ($: any, percent: number, resetsAt = NOW + 2 * H) =>
  $.session.measure({ context: { window: 1_000_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: percent, resetsAt: iso(resetsAt) }], changed: ['rateLimits'] } as any)
const compose = ($: any) => $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as any)
const mountOnboarding = ($: any) => $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)

const PF = '.pace/plan.json'
const GOAL = 'pace ships 1.0 with CI green.'
const BASE: PlanSpec = {
  mode: 'ultra', run: { maxTurns: 80 }, goal: GOAL, doneWhen: ['CI runs on every push'], check: 'claude plugin test .',
  steps: ['Write the CI workflow', 'Tag 1.0.0'],
}

/** The plan file and its run file in the folder of the test, the plan being BASE with what a test changes */
function putPlan(w: ReturnType<typeof world>, over: Partial<PlanSpec> = {}, done: string[] = []): void {
  for (const [name, text] of Object.entries(planFiles({ ...BASE, ...over }, done))) w.files['/tmp/' + name] = text
}

/** The ids of BASE's steps: a plan with every step done is one a claimed goal can end */
const ALL = ['write-the-ci-workflow', 'tag-1-0-0']

/** Ultra pace started on the plan file, its onboarding accepted and its first prompt sent */
async function ultra($: any, w: ReturnType<typeof world>, args = 'ultra ' + PF, done: string[] = []): Promise<void> {
  putPlan(w, {}, done)
  await start($)
  await pace($, args)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
}

const runOf = (w: ReturnType<typeof world>) => (w.stored['session:session-a'] as any)?.auto

test('ultra pace asks first, says it works toward the goal and spends faster while there is room, then plans', async ($, on) => {
  const w = world(on)
  putPlan(w)
  await start($)
  await pace($, 'ultra ' + PF)
  const pane = await mountOnboarding($)
  const text = textOf(await pane.drawn())
  expect(text).toContain(GOAL)
  expect(text).toContain('claude plugin test .')
  expect(text).toMatch(/spends? quota/)
  await pane.press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  expect(w.submitted[0]).toContain('Read the goal in .pace/plan.json')
  expect(runOf(w)).toMatchObject({
    plan: PF, turns: 1, max: 80,
    ultra: { goal: GOAL, check: 'claude plugin test .', phase: 'plan', models: { floor: 'sonnet' } },
  })
})

test('ultra pace takes a turn cap and model bounds', async ($, on) => {
  const w = world(on)
  await ultra($, w, 'ultra ' + PF + ' 30 haiku..opus')
  expect(runOf(w)).toMatchObject({ max: 30, ultra: { models: { floor: 'haiku', ceiling: 'opus' } } })
})

test('ultra pace\'s instructions replace auto mode\'s in the system prompt', async ($, on) => {
  const w = world(on)
  await ultra($, w)
  const composed: any = await compose($)
  expect(composed.sections.map((s: any) => s.id)).toEqual(['intro', 'pace:ultra'])
  expect(composed.sections[1].text).toContain('pace_goal')
})

test('ultra pace keeps its state through a hold', async ($, on) => {
  const w = world(on)
  await ultra($, w)
  await usage($, 100, NOW + H)
  await planned($)
  await turnEnds($, 'Planned.')
  expect(runOf(w).heldUntil).toBeGreaterThan(NOW)
  expect(runOf(w).ultra).toMatchObject({ goal: GOAL })
})

test('/pace ultra off stops it; /pace ultra resume picks it back up toward the goal', async ($, on) => {
  const w = world(on)
  await ultra($, w)
  const run = runOf(w)
  await pace($, 'ultra off')
  expect(runOf(w)).toBeNull()
  w.stored['session:session-a'] = { ...(w.stored['session:session-a'] as any), auto: { ...run, turns: 80, max: 80, run: { ...run.run, turns: 80, max: 80 } } }
  await start($)
  await pace($, 'ultra resume')
  await w.clock.advance(1)
  expect(w.submitted.at(-1)).toContain('goal in .pace/plan.json')
  expect(runOf(w).max).toBeGreaterThan(80)
  expect(runOf(w).ultra).toBeTruthy()
})

test('after the plan turn, ultra pace prompts the work toward the goal, with what the gear allows', async ($, on) => {
  const w = world(on)
  await ultra($, w)
  await planned($)
  await turnEnds($, 'Wrote the steps.')
  expect(w.submitted[1]).toContain('Work toward the goal in .pace/plan.json')
  expect(w.submitted[1]).toMatch(/Pace allows \d subagents? on/)
  expect(runOf(w).ultra.phase).toBe('work')
})

test('a claimed goal runs the check captured at the start; a pass stops the run and asks for the closing report', async ($, on) => {
  const w = world(on)
  await ultra($, w, undefined, ALL)
  await claimGoal($)
  await turnEnds($, 'Every line holds.')
  await w.clock.advance(1)
  expect(w.runs.some(r => r[0] === 'sh' && r.at(-1) === 'claude plugin test .')).toBe(true)
  expect(runOf(w)).toBeNull()
  expect(w.notices.some(n => n.includes('Goal reached'))).toBe(true)
  expect(w.submitted.at(-1)).toMatch(/closing report/)
})

test('a failed check is followed by a review carrying its output', async ($, on) => {
  const w = world(on)
  await ultra($, w)
  Object.assign(w.shell, { exitCode: 1, stdout: '(fail) the cache key\n1 fail\n' })
  await claimGoal($)
  await turnEnds($, 'Done, I think.')
  expect(runOf(w).ultra).toMatchObject({ phase: 'review', checkFails: 1 })
  expect(w.submitted.at(-1)).toContain('(fail) the cache key')
})

const PUSH = { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true }
const FAN: Partial<PlanSpec> = {
  steps: ['Pin Node', { title: 'Bump plugin.json', parallel: 'bumps' }, { title: 'Move Unreleased', parallel: 'bumps' }, 'Tag it'],
}

/** A run of this session's, stored as `claude --resume` finds it */
const stored = (ultra: object) => ({
  at: NOW - H, onPace: true,
  auto: withRun({ plan: PF, turns: 3, max: 80, ultra: {
    goal: GOAL, check: 'claude plugin test .', phase: 'work', sinceReview: 0, quietReviews: 0,
    checkFails: 0, models: { floor: 'sonnet', ceiling: 'opus' }, gear: PUSH, headroomStreak: 0, ...ultra,
  } } as any),
})

test('with room to push and a step just done, the parallel steps go to subagents on the gear\'s model', async ($, on) => {
  // No weekly reading from the endpoint: the 5-hour window and the week, both under pace
  const w = world(on, {}, { limits: [] })
  putPlan(w, FAN)
  w.stored['session:session-a'] = stored({})
  await start($)
  // 10% used with 40% of the window gone: under pace
  await usage($, 10, NOW + 3 * H)
  await turnEnds($, 'Looked around.')
  const before = w.submitted.length
  putPlan(w, FAN, ['pin-node'])
  await turnEnds($, 'Pinned Node.')
  expect(w.spawns.map(s => s.model)).toEqual(['sonnet', 'sonnet'])
  expect(w.spawns[0]!.prompt).toContain('Bump plugin.json')
  expect(w.spawns[1]!.prompt).toContain('.pace/fanout/2.md')
  // The main thread waits for their reports
  expect(w.submitted.length).toBe(before)
  expect(runOf(w).ultra).toMatchObject({ phase: 'fanout', fanout: { steps: ['Bump plugin.json', 'Move Unreleased'] } })
})

test('once every subagent out on the fan-out has reported, a turn integrates their work', async ($, on) => {
  const w = world(on)
  putPlan(w, FAN)
  w.stored['session:session-a'] = stored({ phase: 'fanout', fanout: { agentIds: ['agent-1', 'agent-2'], steps: ['Bump plugin.json', 'Move Unreleased'] } })
  await start($)
  // Each subagent's answer is its own turn's end
  await $.turn.complete({ answer: 'Bumped.', durationMs: 1, isAborted: false, turnId: 's1', reason: 'answer', agentId: 'agent-1' } as any)
  expect(w.submitted).toEqual([])
  await $.turn.complete({ answer: 'Moved.', durationMs: 1, isAborted: false, turnId: 's2', reason: 'answer', agentId: 'agent-2' } as any)
  expect(w.submitted.at(-1)).toMatch(/Integrate the subagents' work on "Bump plugin.json", "Move Unreleased"/)
  expect(runOf(w).ultra.phase).toBe('integrate')
})

const EASE = { model: 'sonnet', effort: 'medium', subagents: 1, subagentModel: 'haiku', fanout: false }

test('the main thread runs at the gear\'s effort, and on the gear\'s model once the cache is cold, as after a handoff', async ($, on) => {
  const w = world(on)
  const asked: { model: string; effort?: unknown }[] = []
  on('turn.step', async function* (_$: unknown, e: { turnId: string; index: number; model: string; effort?: unknown }) {
    asked.push({ model: e.model, effort: e.effort })
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as any
  })
  putPlan(w)
  w.stored['session:session-a'] = stored({ gear: EASE })
  await start($)
  const step = async () => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 } as any) as any) { /* drain the stream */ }
  }
  await shortCache($)
  await reply($, 100_000)
  await step()
  // On pace mode keeps the idle cache warm: the model holds
  await w.clock.advance(6 * 60_000)
  await step()
  // A handoff clears the context, and the cache with it
  await $.session.measure({ context: { window: 1_000_000 }, changed: ['context'] } as any)
  await step()
  // A reply on the new model warms the cache again
  await reply($, 30_000)
  await step()
  const opus = { model: 'claude-opus-5-5', effort: 'medium' }
  const sonnet = { model: 'sonnet', effort: 'medium' }
  // Once switched, it stays switched
  expect(asked).toEqual([opus, opus, sonnet, sonnet])
})

test('the Agent tool\'s subagents run on the gear\'s model, and no more of them at once than it allows', async ($, on) => {
  const w = world(on)
  putPlan(w)
  w.stored['session:session-a'] = stored({ gear: EASE })
  await start($)
  const first: any = await $.agent.spawn({ prompt: 'Search the repo for the parser.', model: 'opus' } as any)
  expect(w.spawns.at(-1)!.model).toBe('haiku')
  const second: any = await $.agent.spawn({ prompt: 'Read the tests.' } as any)
  expect(second.deny).toMatch(/1 subagent/)
  expect(w.spawns.length).toBe(1)
  // The first one's turn ends: room for another
  await $.turn.complete({ answer: 'Found it.', durationMs: 1, isAborted: false, turnId: 's1', reason: 'answer', agentId: first.agentId } as any)
  await $.agent.spawn({ prompt: 'Read the tests.' } as any)
  expect(w.spawns.length).toBe(2)
})

test('/pace ultra preview plays push on the band for 20 seconds, whatever the quota says, then calms down', async ($, on) => {
  const w = world(on)
  await start($)
  await pace($, 'ultra preview')
  const band = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 6, bodyColumns: 120, scroll: {} } as any })
  const frames: string[] = []
  for (let i = 0; i < 20; i++) { await band.advance(80); frames.push(JSON.stringify(await band.drawn({ in: 'pace-band' }))) }
  expect(frames.some(f => f.includes('▓'))).toBe(true)
  expect(frames.some(f => f.includes('ultra') && f.includes('push'))).toBe(true)
  await w.clock.advance(21_000)
  await band.advance(80)
  const after = JSON.stringify(await band.drawn({ in: 'pace-band' }))
  expect(after.includes('▓') || after.includes('push')).toBe(false)
})

test('/pace plan shows the plan file\'s steps, counting how many the run file has done', async ($, on) => {
  const w = world(on)
  putPlan(w, { steps: ['a', 'b', 'c', 'd'] }, ['a'])
  w.stored['session:session-a'] = stored({})
  await start($)
  await pace($, 'plan')
  const pane: any = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-plan', props: { bodyColumns: 120 } as any } as any)
  await pane.advance(3000)
  const tree: any = await pane.drawn({ in: 'pace-plan' })
  const rows: string[] = (tree.children ?? []).map((r: any) => textOf(r))
  const head = rows.find(r => r.includes('plan.json'))!
  expect(head).toContain('1 of 4 steps done')
})

test('/pace plan takes two plan files, drawn side by side', async ($, on) => {
  const w = world(on)
  w.files['/tmp/a.json'] = planTextOf({ steps: ['one', 'two'] })
  w.files['/tmp/b.json'] = planTextOf({ steps: ['x', 'y', 'z'] })
  await start($)
  await pace($, 'plan a.json b.json')
  const pane: any = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-plan', props: { bodyColumns: 120 } as any } as any)
  await pane.advance(3000)
  const text = textOf(await pane.drawn({ in: 'pace-plan' }))
  expect(text).toContain('0 of 2 steps done')
  expect(text).toContain('0 of 3 steps done')
})

test('a subagent\'s report heard before a reload still counts: the reports are kept with the run', async ($, on) => {
  const w = world(on)
  putPlan(w, FAN)
  // agent-1 reported, then the hooks module reloaded (a subagent edited it): only the stored run remembers
  w.stored['session:session-a'] = stored({ phase: 'fanout', fanout: { agentIds: ['agent-1', 'agent-2'], steps: ['Bump plugin.json', 'Move Unreleased'], reported: ['agent-1'] } })
  await start($)
  await $.turn.complete({ answer: 'Moved.', durationMs: 1, isAborted: false, turnId: 's2', reason: 'answer', agentId: 'agent-2' } as any)
  expect(w.submitted.at(-1)).toMatch(/Integrate the subagents' work/)
})

test('each report is stored with the run as it comes in', async ($, on) => {
  const w = world(on)
  putPlan(w, FAN)
  w.stored['session:session-a'] = stored({ phase: 'fanout', fanout: { agentIds: ['agent-1', 'agent-2'], steps: ['Bump plugin.json', 'Move Unreleased'] } })
  await start($)
  await $.turn.complete({ answer: 'Bumped.', durationMs: 1, isAborted: false, turnId: 's1', reason: 'answer', agentId: 'agent-1' } as any)
  expect(runOf(w).ultra.fanout.reported).toEqual(['agent-1'])
})

test('/pace ultra resume on a run waiting on its fan-out goes on to integrate what the subagents did', async ($, on) => {
  const w = world(on)
  putPlan(w, FAN)
  w.stored['session:session-a'] = stored({ phase: 'fanout', fanout: { agentIds: ['agent-1', 'agent-2'], steps: ['Bump plugin.json', 'Move Unreleased'] } })
  await start($)
  await pace($, 'ultra resume')
  await w.clock.advance(1)
  expect(w.submitted.at(-1)).toMatch(/Integrate the subagents' work on "Bump plugin.json", "Move Unreleased"/)
  expect(runOf(w).ultra.phase).toBe('integrate')
  expect(runOf(w).ultra.fanout).toBeUndefined()
})

// The Check's time limit comes from the plan: `Check timeout: 20m`, 10 minutes when it says none, 60 at most

const MIN = 60_000

/** The goal claimed while the check is still to run: the turn's end is not awaited, so the clock can move under the check */
const claiming = async ($: any) => { await claimGoal($); await turnEnds($, 'Claimed.') }

test('a check that takes 12 minutes passes under a limit of 20: the engine\'s ten are not its limit', async ($, on) => {
  const w = world(on)
  w.shell.takes = 12 * MIN
  putPlan(w, { checkTimeout: 20 }, ALL)
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  const ending = claiming($)
  await w.clock.advance(13 * MIN)
  await ending
  expect(w.notices.some(n => n.includes('Goal reached'))).toBe(true)
  expect(runOf(w)).toBeNull()
  expect(w.shell.stopped).toBe(false)
})

test('a check that outlasts the limit is stopped at it, and the review says it took longer than that', async ($, on) => {
  const w = world(on)
  w.shell.takes = 30 * MIN
  putPlan(w, { checkTimeout: 5 })
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  const ending = claiming($)
  // Past the limit and a minute more, for the child's next line: far short of the 30 minutes it would take
  await w.clock.advance(7 * MIN)
  await ending
  expect(runOf(w).ultra).toMatchObject({ phase: 'review', checkFails: 1 })
  expect(w.submitted.at(-1)).toContain('took longer than 5 minutes')
  expect(w.submitted.at(-1)).not.toContain('could not start')
  expect(w.shell.stopped).toBe(true)
})

test('with no limit in the plan the check is stopped at ten minutes', async ($, on) => {
  const w = world(on)
  w.shell.takes = 20 * MIN
  putPlan(w)
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  const ending = claiming($)
  await w.clock.advance(12 * MIN)
  await ending
  expect(w.submitted.at(-1)).toContain('took longer than 10 minutes')
})

test('the limit is captured at the start with the check: an edited line changes nothing', async ($, on) => {
  const w = world(on)
  w.shell.takes = 15 * MIN
  putPlan(w, { checkTimeout: 5 })
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  putPlan(w, { checkTimeout: 30 })
  const ending = claiming($)
  await w.clock.advance(7 * MIN)
  await ending
  expect(w.submitted.at(-1)).toContain('took longer than 5 minutes')
})

test('a check that could not start says why, not that it was slow', async ($, on) => {
  const w = world(on)
  w.shell.cannotStart = 'spawn sh ENOENT'
  await ultra($, w)
  await claimGoal($)
  await turnEnds($, 'Every line holds.')
  expect(runOf(w).ultra).toMatchObject({ phase: 'review', checkFails: 1 })
  expect(w.submitted.at(-1)).toContain('could not start')
  expect(w.submitted.at(-1)).toContain('ENOENT')
  expect(w.submitted.at(-1)).not.toContain('took longer')
})

test('a check that fails after a long run still hands its output to the review', async ($, on) => {
  const w = world(on)
  Object.assign(w.shell, { exitCode: 1, takes: 3 * MIN, stdout: '(fail) the cache key\n1 fail\n' })
  putPlan(w, { checkTimeout: 20 })
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  const ending = claiming($)
  await w.clock.advance(4 * MIN)
  await ending
  expect(runOf(w).ultra).toMatchObject({ phase: 'review', checkFails: 1 })
  expect(w.submitted.at(-1)).toContain('(fail) the cache key')
  expect(w.submitted.at(-1)).not.toContain('took longer')
})

test('the run keeps the limit it was given, and the goal\'s text is without the line', async ($, on) => {
  const w = world(on)
  putPlan(w, { checkTimeout: 20 })
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  expect(runOf(w).ultra.checkTimeout).toBe(20)
  expect(runOf(w).ultra.goal).not.toContain('timeout')
})

// Quality gates keep their reviewers: a subagent type the goal names under Reviewers: runs on the model it asks for
// and is not counted against the gear

const REVIEWERS = ['code-reviewer', 'security-review']

test('a reviewer the goal names runs at the ease gear: on the model it asks for, and without taking a worker\'s place', async ($, on) => {
  const w = world(on)
  putPlan(w)
  w.stored['session:session-a'] = stored({ gear: EASE, reviewers: REVIEWERS })
  await start($)
  // The gear's one slot is a worker's: the reviewer neither waits for it nor takes it
  const review: any = await $.agent.spawn({ prompt: 'Review the diff.', subagentType: 'code-reviewer', model: 'opus' } as any)
  expect(review.deny).toBeUndefined()
  expect(w.spawns.at(-1)!.model).toBe('opus')
  const worker: any = await $.agent.spawn({ prompt: 'Search the repo for the parser.', model: 'opus' } as any)
  expect(worker.deny).toBeUndefined()
  expect(w.spawns.at(-1)!.model).toBe('haiku')
  // The slot is taken by the worker: a second worker is refused, and a second reviewer is not
  expect(((await $.agent.spawn({ prompt: 'Read the tests.' } as any)) as any).deny).toMatch(/1 subagent/)
  const again: any = await $.agent.spawn({ prompt: 'Review for security.', subagentType: 'security-review' } as any)
  expect(again.deny).toBeUndefined()
  expect(w.spawns.length).toBe(3)
})

test('a plugin\'s reviewer by its short name, in any case, is one too', async ($, on) => {
  const w = world(on)
  putPlan(w)
  w.stored['session:session-a'] = stored({ gear: EASE, reviewers: REVIEWERS })
  await start($)
  await $.agent.spawn({ prompt: 'Search the repo for the parser.' } as any)
  const r: any = await $.agent.spawn({ prompt: 'Review.', subagentType: 'pr-review-toolkit:Code-Reviewer', model: 'sonnet' } as any)
  expect(r.deny).toBeUndefined()
  expect(w.spawns.at(-1)!.model).toBe('sonnet')
})

test('with no Reviewers: line, a reviewer is a worker like any: counted, and on the gear\'s model', async ($, on) => {
  const w = world(on)
  putPlan(w)
  w.stored['session:session-a'] = stored({ gear: EASE })
  await start($)
  await $.agent.spawn({ prompt: 'Search the repo for the parser.' } as any)
  const r: any = await $.agent.spawn({ prompt: 'Review.', subagentType: 'code-reviewer', model: 'opus' } as any)
  expect(r.deny).toMatch(/1 subagent/)
})

test('a subagent of another type is not a reviewer, whatever it is called', async ($, on) => {
  const w = world(on)
  putPlan(w)
  w.stored['session:session-a'] = stored({ gear: EASE, reviewers: REVIEWERS })
  await start($)
  await $.agent.spawn({ prompt: 'Search the repo for the parser.' } as any)
  const r: any = await $.agent.spawn({ prompt: 'Code review of the diff.', description: 'code-reviewer', subagentType: 'general-purpose' } as any)
  expect(r.deny).toMatch(/1 subagent/)
})

test('ultra pace captures the goal\'s reviewers at the start, and its work prompt names them', async ($, on) => {
  const w = world(on)
  putPlan(w, { reviewers: REVIEWERS })
  await start($)
  await pace($, 'ultra ' + PF)
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
  expect(runOf(w).ultra.reviewers).toEqual(REVIEWERS)
  expect(runOf(w).ultra.goal).not.toContain('Reviewers')
  await planned($)
  await turnEnds($, 'Wrote the steps.')
  expect(w.submitted.at(-1)).toContain('Work toward the goal in .pace/plan.json')
  expect(w.submitted.at(-1)).toContain('code-reviewer')
  expect(w.submitted.at(-1)).toContain('security-review')
  expect(w.submitted.at(-1)).not.toContain('nobody')
})
