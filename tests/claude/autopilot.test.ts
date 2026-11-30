import { expect, test } from 'claude-code/testing'

import { planFiles } from '../../testing/planfixture.ts'
import { withRun } from '../../testing/stored-run.ts'
import { BAND, H, iso, NOW, pricedReply, reply, shortCache, textOf, USAGE, world } from './world.ts'

const MINUTE = 60_000
/** The plan file the runs here start on, in /tmp: one step unless the test says, `done` of its steps ticked */
const putPlan = (files: Record<string, string>, spec: Parameters<typeof planFiles>[0] = { steps: ['a step'] }, done: string[] = [], dir = '/tmp/') => { for (const [p, text] of Object.entries(planFiles(spec, done))) files[dir + p] = text }
/** The fake world, with a plan file in its folder */
const planned = (...args: Parameters<typeof world>) => { const w = world(...args); putPlan(w.files); return w }
const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnEnds = ($: any, answer: string, more: object = {}) =>
  $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer', ...more } as any)
const tool = ($: any, name: string, input: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input } as any)
/** The model ticks a step off with pace_step_done: the run's progress */
const stepDone = ($: any, step: number) => tool($, 'pace_step_done', { step, evidence: 'x' })
const THREE = { steps: ['step one', 'step two', 'step three'] }
const usage = ($: any, percent: number, resetsAt = NOW + 2 * H) =>
  $.session.measure({ context: { window: 1_000_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: percent, resetsAt: iso(resetsAt) }], changed: ['rateLimits'] } as any)

/** Accepts auto mode's onboarding, the first time, by its Start button, and lets its first prompt go out */
async function onboard($: any, clock: any): Promise<void> {
  const pane = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
  await pane.press({ key: 'pace-auto-start' })
  await clock.advance(1)
}

test('warns once per window as a quota nears its end and when it is gassed out, in a toast and a notification', async ($, on) => {
  const { notices, toasts } = planned(on)
  await start($)
  await usage($, 82)
  await usage($, 83)
  expect(notices.filter(n => n.includes('risk getting gassed out')).length).toBe(1)
  await usage($, 100)
  expect(notices.some(n => n.startsWith('Gassed out: 5-hour window'))).toBe(true)
  expect(toasts.some(t => t.includes('Gassed out'))).toBe(true)
})

test('on pace mode compacts a heavy context after a turn while its cache is warm', async ($, on) => {
  const { commands } = planned(on)
  await start($)
  await pace($, 'on')
  await reply($, 300_000)
  await turnEnds($, 'done')
  expect(commands).toEqual([])
  await reply($, 650_000)
  await turnEnds($, 'done')
  expect(commands).toEqual(['compact'])
  // A subagent's turn is not the session's
  await reply($, 650_000)
  await turnEnds($, 'done', { agentId: 'a1' })
  expect(commands).toEqual(['compact'])
  await pace($, 'off')
  await turnEnds($, 'done')
  expect(commands).toEqual(['compact'])
})

test('on pace mode keeps an idle cache warm with no warm mode of your own', async ($, on) => {
  const { clock, forks } = planned(on)
  await start($)
  await pace($, 'on')
  await shortCache($)
  await reply($, 100_000)
  // Warm mode acts once half the 5-minute cache is gone (2.5 minutes), and pings once
  await clock.advance(3 * 60_000)
  expect(forks.length).toBe(1)
})

test('a subagent starting a turn of its own does not keep the cache from being kept warm', async ($, on) => {
  const { clock, forks } = planned(on)
  await start($)
  await pace($, 'on')
  await shortCache($)
  await reply($, 100_000)
  // A background subagent starts after the main turn ended; its turn ends without pace hearing of the main thread
  await $.turn.start({ turnId: 'sub', agentId: 'a1', prompt: 'search' } as any)
  await clock.advance(3 * 60_000)
  expect(forks.length).toBe(1)
})

test('auto mode asks first: the onboarding pane says what it does and that it spends quota on its own', async ($, on) => {
  const { opens, submitted, clock, files } = planned(on)
  // A second plan beside the roadmap: a plan that is not there is refused, so it is there for the run it starts at the end
  putPlan(files, { steps: ['a step'] }, [], '/tmp/second/')
  await start($)
  await pace($, 'auto .pace/plan.json')
  expect(opens.map(o => o.id)).toContain('pace-auto')
  expect(submitted).toEqual([])
  const pane = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
  const text = textOf(await pane.drawn())
  expect(text).toContain('.pace/plan.json')
  expect(text).toMatch(/spends? quota/)
  expect(text).toContain('gassed out')
  await pane.press({ key: 'pace-auto-start' })
  await clock.advance(1)
  expect(submitted[0]).toContain('.pace/plan.json')
  // Accepted once, it starts at once next time
  await pace($, 'auto off')
  await pace($, 'auto second/.pace/plan.json')
  await clock.advance(1)
  expect(submitted[1]).toContain('second/.pace/plan.json')
})

test('auto mode\'s first prompt goes out only once /pace auto has returned, however long opening the sidebar takes', async ($, on) => {
  const w = planned(on, { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%3' })
  // Opening the tmux sidebar takes real time, during which timers fire
  w.slow.split = 5
  w.stored.prefs = { band: true, line: true, onboarded: true }
  await start($)
  await pace($, 'auto .pace/plan.json')
  expect(w.runs.some(r => r[1] === 'split-window')).toBe(true)
  // Nothing sent while the command's hook still held the turn
  expect(w.submitted).toEqual([])
  await w.clock.advance(1)
  expect(w.submitted[0]).toContain('.pace/plan.json')
})

test('auto mode works through the plan turn by turn, its instructions in the system prompt, and stops when done', async ($, on) => {
  const { submitted, notices, clock, files } = planned(on)
  putPlan(files, { steps: ['step one', 'step two'] })
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  const composed: any = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as any)
  expect(composed.sections.map((s: any) => s.id)).toEqual(['intro', 'pace:auto'])
  await stepDone($, 1)
  await turnEnds($, 'step one')
  expect(submitted.length).toBe(2)
  expect(submitted[1]).toContain('Continue with the next unfinished step of .pace/plan.json')
  await stepDone($, 2)
  await turnEnds($, 'all of it')
  expect(submitted.length).toBe(2)
  expect(notices.some(n => n.includes('Plan done'))).toBe(true)
  const after: any = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as any)
  expect(after.sections.map((s: any) => s.id)).toEqual(['intro'])
})

test('auto mode answers questions itself with the recommended option', async ($, on) => {
  const { clock } = planned(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which?', header: 'h', multiSelect: false, options: [{ label: 'A' }, { label: 'B (Recommended)' }] }] } as any)
  expect(r.result.answers).toEqual({ 'Which?': 'B (Recommended)' })
})

test('auto mode hands a heavy context off: /clear, then a prompt that resumes from the handoff file', async ($, on) => {
  const { submitted, commands, clock, files } = planned(on)
  putPlan(files, THREE)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await reply($, 650_000)
  await stepDone($, 1)
  await turnEnds($, 'step one')
  expect(commands).toEqual(['clear'])
  expect(submitted[1]).toContain('.pace/handoff.md')
})

test('auto mode holds while a quota is gassed out and picks the plan back up after the reset', async ($, on) => {
  const { submitted, clock, notices, files } = planned(on)
  putPlan(files, THREE)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  // The window resets in 5 minutes: the hold is as long as the wait for the reset, which is what is under test
  await usage($, 100, NOW + 5 * MINUTE)
  await stepDone($, 1)
  await turnEnds($, 'step one')
  expect(submitted.length).toBe(1)
  expect(notices.some(n => n.includes('holding'))).toBe(true)
  const ui = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'AbovePrompt', props: BAND as any })
  expect(textOf(await ui.drawn({ in: 'pace-band' }))).toMatch(/auto.*held/)
  await clock.advance(2 * MINUTE)
  expect(submitted.length).toBe(1)
  await usage($, 0, NOW + 6 * H)
  await clock.advance(5 * MINUTE)
  expect(submitted.length).toBe(2)
})

test('a hold that ends during a turn of your own sends nothing on top of it: the turn\'s end decides', async ($, on) => {
  const { submitted, clock, files } = planned(on)
  putPlan(files, THREE)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await usage($, 100, NOW + 5 * MINUTE)
  await stepDone($, 1)
  await turnEnds($, 'step one')
  expect(submitted.length).toBe(1)
  await usage($, 0, NOW + 6 * H)
  // You type a prompt while auto mode holds; the hold ends while that turn runs
  await $.turn.start({ turnId: 'mine', prompt: 'how is it going?' } as any)
  await clock.advance(7 * MINUTE)
  expect(submitted.length).toBe(1)
  await turnEnds($, 'It is going well.')
  expect(submitted.length).toBe(2)
})

test('auto mode parks the run on pace_block and says what it needs from you', async ($, on) => {
  const { submitted, stored, clock } = planned(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await tool($, 'pace_block', { task: 't1', why: 'Add DEPLOY_TOKEN to .env' })
  await turnEnds($, 'The deploy needs a token.')
  await clock.advance(60_000)
  expect(submitted.length).toBe(1)
  expect((stored['session:session-a'] as any).auto).toMatchObject({ paused: true })
  expect((stored['session:session-a'] as any).auto.why).toContain('Add DEPLOY_TOKEN to .env')
})

test('/pace auto burst lets a pacing hold go at once and keeps the run from holding for pace; off brings holds back', async ($, on) => {
  const { submitted, stored, clock } = planned(on)
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: withRun({ plan: '.pace/plan.json', turns: 5, max: 40, heldUntil: NOW + 15 * 60_000, why: 'Pacing: at this rate 5-hour window gasses out in 1h 26m' }) }
  await start($)
  await pace($, 'auto burst')
  await clock.advance(1)
  expect((stored['session:session-a'] as any).auto).toMatchObject({ burst: true })
  expect((stored['session:session-a'] as any).auto.heldUntil).toBeUndefined()
  expect(submitted.length).toBe(1)
  await pace($, 'auto burst off')
  expect((stored['session:session-a'] as any).auto.burst).toBeUndefined()
})

test('an interrupt pauses auto mode until /pace auto resume', async ($, on) => {
  const { submitted, clock } = planned(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await turnEnds($, '', { isAborted: true, reason: 'aborted' })
  expect(submitted.length).toBe(1)
  await pace($, 'auto resume')
  await clock.advance(1)
  expect(submitted.length).toBe(2)
})

test('auto mode sends nothing while Claude waits on background work, and picks up when it reports', async ($, on) => {
  const { submitted, clock, files } = planned(on)
  putPlan(files, { steps: ['step one', 'step two'] })
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await tool($, 'pace_wait', { items: [{ kind: 'time', max: 600 }] })
  await turnEnds($, 'Started the suite.')
  expect(submitted.length).toBe(1)
  // The run reports when the wait is over: one prompt says so, and the turn it starts moves the plan
  await clock.advance(600_000)
  expect(submitted.length).toBe(2)
  expect(submitted[1]).toContain('is up')
  await stepDone($, 1)
  await turnEnds($, 'Suite green, step one done.')
  expect(submitted.length).toBe(3)
  expect(submitted[2]).toContain('Continue with the next unfinished step')
})

test('auto mode checks in on background work that has not reported in 15 minutes', async ($, on) => {
  const { submitted, clock } = planned(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await tool($, 'pace_wait', { items: [{ kind: 'time', max: 900 }] })
  await turnEnds($, 'Started the test run.')
  await clock.advance(14 * 60_000)
  expect(submitted.length).toBe(1)
  await clock.advance(60_000)
  expect(submitted.length).toBe(2)
})


test('auto mode stops prompting turns that make no progress on a plan file, and backs off', async ($, on) => {
  const { submitted, clock, files } = world(on)
  putPlan(files, { steps: ['step one'] })
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await turnEnds($, 'Still waiting on the test run.')
  expect(submitted.length).toBe(2)
  // A second turn in a row with the plan, its steps and the handoff file unchanged: no third prompt, though pace rewrote its run file
  await turnEnds($, 'Still waiting.')
  expect(submitted.length).toBe(2)
  await clock.advance(5 * 60_000)
  expect(submitted.length).toBe(3)
  // Still nothing: twice as long this time
  await turnEnds($, 'Still waiting.')
  await clock.advance(5 * 60_000)
  expect(submitted.length).toBe(3)
  await clock.advance(5 * 60_000)
  expect(submitted.length).toBe(4)
})

const compose = ($: any) => $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as any)

test('auto mode stays in the session that started it: a run stored where every session reads it drives none', async ($, on) => {
  const { submitted, stored } = planned(on, {}, USAGE, 'session-b')
  // Another session's run, kept the old way in the prefs every session shares
  stored.prefs = { band: true, line: true, warm: 'off', onPace: true, auto: { plan: 'Roadmap.md', turns: 25, max: 40 } }
  await start($)
  await turnEnds($, 'done')
  expect(submitted).toEqual([])
  expect(((await compose($)) as any).sections.map((s: any) => s.id)).toEqual(['intro'])
})

test('starting auto mode stores the run under the session alone', async ($, on) => {
  const { stored, clock } = planned(on)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  expect((stored['session:session-a'] as any).auto).toMatchObject({ plan: '.pace/plan.json' })
  expect((stored.prefs as any).auto).toBeUndefined()
  expect((stored.prefs as any).onPace).toBeUndefined()
})

test('a resumed session picks its own run back up', async ($, on) => {
  const { submitted, stored } = planned(on)
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: withRun({ plan: '.pace/plan.json', turns: 5, max: 40 }) }
  await start($)
  await turnEnds($, 'step five')
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toContain('.pace/plan.json')
})

test('a resumed session whose stored run has no machine state drops it, says so once and starts nothing', async ($, on) => {
  const { submitted, stored, toasts } = planned(on)
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: { plan: '.pace/plan.json', turns: 5, max: 40 } }
  await start($)
  await pace($, 'status')
  await turnEnds($, 'step five')
  expect(submitted).toEqual([])
  expect(toasts.filter(t => t.includes('older shape')).length).toBe(1)
})

test('a resumed session whose run was holding picks the plan back up when the hold ends', async ($, on) => {
  const { submitted, stored, clock } = planned(on)
  // Held for 10 more minutes when the session was resumed
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: withRun({ plan: '.pace/plan.json', turns: 5, max: 40, heldUntil: NOW + 10 * 60_000, why: 'Pacing' }) }
  await start($)
  expect(submitted).toEqual([])
  await clock.advance(11 * 60_000)
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toContain('.pace/plan.json')
})

test('a run that was waiting when pace reloaded waits on, and decides when the wait ends', async ($, on) => {
  const { submitted, stored, clock } = planned(on)
  // A reload fires session.start again; the wait it cancelled must come back from the stored run
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: withRun({ plan: '.pace/plan.json', turns: 5, max: 40, waitingUntil: NOW + 10 * 60_000, why: 'Waiting on the test run' }) }
  await start($)
  expect(submitted).toEqual([])
  await clock.advance(11 * 60_000)
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toContain('.pace/plan.json')
})

test('a session\'s own modes are forgotten a month after it was last used', async ($, on) => {
  const { stored } = planned(on)
  stored['session:old'] = { at: NOW - 31 * 24 * H, onPace: true }
  stored['session:recent'] = { at: NOW - 24 * H, onPace: true }
  await start($)
  expect(stored['session:old']).toBeUndefined()
  expect(stored['session:recent']).toBeDefined()
})

test('/pace auto with no name works through the plan file', async ($, on) => {
  const { submitted, clock } = planned(on)
  await start($)
  await pace($, 'auto')
  await onboard($, clock)
  expect(submitted[0]).toContain('.pace/plan.json')
})

const PLAN_SPEC = { steps: ['Set up the repo', 'Draw the timeline', 'Animate the steps'] }
const SET_UP = ['set-up-the-repo']
const planPane = ($: any) => $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-plan', props: { bodyColumns: 80 } as any } as any)

test('the plan pane draws every step, however few rows it has: the pane scrolls rather than folding steps away', async ($, on) => {
  const { files, clock } = planned(on)
  // 30 steps, 20 done, in a pane with room for 12 rows
  putPlan(files, { steps: Array.from({ length: 30 }, (_, i) => `Step ${i + 1}`) }, Array.from({ length: 20 }, (_, i) => `step-${i + 1}`))
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await pace($, 'plan')
  const pane: any = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-plan', props: { bodyColumns: 80, scroll: { offset: 0, bodyRows: 12 } } as any } as any)
  await pane.advance(5000)
  const text = textOf(await pane.drawn({ in: 'pace-plan' }))
  for (const n of [1, 21, 30]) expect(text).toContain(`Step ${n}`)
  expect(text).not.toMatch(/earlier steps done|more steps/)
})

test('/pace plan opens the plan\'s timeline: the steps done, the one under way and the next', async ($, on) => {
  const { files, opens, clock } = planned(on)
  putPlan(files, PLAN_SPEC, SET_UP)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await pace($, 'plan')
  expect(opens.map(o => o.id)).toContain('pace-plan')
  const pane = await planPane($)
  // The steps come in from the top, one a frame
  await pane.advance(2000)
  const text = textOf(await pane.drawn({ in: 'pace-plan' }))
  expect(text).toContain('.pace/plan.json')
  expect(text).toContain('1 of 3 steps done')
  expect(text).toContain('Draw the timeline · under way')
  expect(text).toContain('Animate the steps · up next')
})

test('the timeline moves on when a turn ticks a step off', async ($, on) => {
  const { files, clock } = planned(on)
  putPlan(files, PLAN_SPEC, SET_UP)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  const pane = await planPane($)
  await pane.advance(2000)
  putPlan(files, PLAN_SPEC, [...SET_UP, 'draw-the-timeline'])
  await turnEnds($, 'drew it')
  // The step just ticked off pops into its check
  const pops: string[] = []
  for (let i = 0; i < 12; i++) {
    await pane.advance(80)
    pops.push(JSON.stringify(await pane.drawn({ in: 'pace-plan' })))
  }
  expect(pops.some(f => f.includes('✱'))).toBe(true)
  expect(pops[pops.length - 1]).not.toContain('✱')
  const text = textOf(await pane.drawn({ in: 'pace-plan' }))
  expect(text).toContain('2 of 3 steps done')
  expect(text).toContain('Animate the steps · under way')
})

test('the timeline animates while its text stays the same', async ($, on) => {
  const { files, clock } = planned(on)
  putPlan(files, PLAN_SPEC, SET_UP)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  const pane = await planPane($)
  await pane.advance(2000)
  const frames = new Set<string>()
  for (let i = 0; i < 20; i++) {
    await pane.advance(80)
    const t = await pane.drawn({ in: 'pace-plan' })
    frames.add(JSON.stringify(t))
    expect(textOf(t)).toContain('Draw the timeline')
  }
  expect(frames.size).toBeGreaterThan(3)
})

test('starting auto mode opens the plan\'s timeline', async ($, on) => {
  const { opens, clock, files } = planned(on)
  putPlan(files)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  expect(opens.map(o => o.id)).toContain('pace-plan')
})

const TMUX = { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%1' }

test('inside tmux the plan\'s timeline opens as a sidebar: a narrow split on the right, fed the plan and the run', async ($, on) => {
  const { files, runs, opens, clock } = planned(on, TMUX)
  putPlan(files, PLAN_SPEC, SET_UP)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  const split = runs.find(r => r[1] === 'split-window')!
  expect(split).toBeDefined()
  expect(split).toContain('-h')
  expect(split.join(' ')).toContain('plan-viewer.ts')
  expect(opens.map(o => o.id)).not.toContain('pace-plan')
  const feed = JSON.parse(files['/home/u/.claude/pace-plan-session-a.json']!)
  expect(feed.path).toBe('/tmp/.pace/plan.json')
  expect(feed.auto.turns).toBe(1)
  // Each turn the sidebar hears of the run
  await stepDone($, 2)
  await turnEnds($, 'step')
  expect(JSON.parse(files['/home/u/.claude/pace-plan-session-a.json']!).auto.turns).toBe(2)
  // Asked again, the sidebar already open is kept
  await pace($, 'plan')
  expect(runs.filter(r => r[1] === 'split-window').length).toBe(1)
})

test('dollars a subagent on another model earned count toward that model, not the session\'s', async ($, on) => {
  const { stored } = planned(on)
  on('turn.step', async function* (_$: unknown, e: { turnId: string; index: number; model: string }) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 1, model: e.model } } as any
  })
  await start($)
  await pricedReply($, 100_000, 1)
  // Only a subagent on haiku answered before the next cost reading
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-haiku-5-5', messageCount: 1, agentId: 'a1' } as any) as any) { /* drain */ }
  await pricedReply($, 100_000, 1.5)
  const spend = stored.spend as { usd: number; m?: string }[]
  expect(spend.at(-1)).toMatchObject({ m: 'claude-haiku-5-5' })
})

test('/pace auto ignore <model> ends a hold at once, keeps the run from holding for that week, and says so; off brings the week back', async ($, on) => {
  const { submitted, stored, toasts, clock } = planned(on)
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: withRun({ plan: '.pace/plan.json', turns: 5, max: 40, heldUntil: NOW + 15 * MINUTE, why: 'Pacing: at this rate Week · Fable gasses out in 1h 26m' }) }
  await start($)
  await pace($, 'auto ignore Fable')
  await clock.advance(1)
  const auto = () => (stored['session:session-a'] as any).auto
  expect(auto()).toMatchObject({ ignore: ['fable'] })
  expect(auto().heldUntil).toBeUndefined()
  expect(submitted.length).toBe(1)
  expect(toasts.some(t => t.includes('ignores the fable week'))).toBe(true)
  await pace($, 'auto ignore fable off')
  expect(auto().ignore).toBeUndefined()
  expect(toasts.some(t => t.includes('counts the fable week again'))).toBe(true)
})

test('a run keeps ignoring a week through its turns, auto mode\'s and ultra pace\'s', async ($, on) => {
  const { submitted, stored, clock, files } = planned(on)
  putPlan(files, THREE)
  await start($)
  await pace($, 'auto .pace/plan.json')
  await onboard($, clock)
  await pace($, 'auto ignore fable')
  await stepDone($, 1)
  await turnEnds($, 'step one')
  expect(submitted.length).toBe(2)
  expect((stored['session:session-a'] as any).auto).toMatchObject({ ignore: ['fable'], turns: 2 })
})

test('/pace auto ignore with no run under way says there is none', async ($, on) => {
  const { toasts, stored } = planned(on)
  await start($)
  await pace($, 'auto ignore fable')
  expect(toasts.some(t => t.includes('not running'))).toBe(true)
  expect((stored['session:session-a'] as any)?.auto ?? null).toBeNull()
})

test('/pace status with no run says how to start one', async ($, on) => {
  const { submitted, toasts } = planned(on)
  await start($)
  await pace($, 'status')
  expect(toasts.at(-1)).toBe('No run under way. /pace auto [plan file] [turns] starts auto mode; /pace ultra [plan file] [turns] [floor..ceiling] starts ultra pace')
  expect(submitted).toEqual([])
})

test('/pace status says where the run is: mode, plan, step, turn and how to stop it; it changes nothing', async ($, on) => {
  const { submitted, stored, toasts, files } = planned(on)
  putPlan(files, { steps: ['One', { title: 'Draw the band', detail: 'And its sheen' }, 'Three'] }, ['one'])
  const seeded = withRun({ plan: '.pace/plan.json', turns: 5, max: 40 })
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: seeded }
  await start($)
  await pace($, 'status')
  expect(toasts.at(-1)).toBe('auto ▶ · turn 5/40 · .pace/plan.json · step: Draw the band (1 of 3 done) · /pace auto off stops it')
  expect(submitted).toEqual([])
  expect((stored['session:session-a'] as any).auto).toEqual(seeded)
})

test('/pace status on a paused run says how to resume it', async ($, on) => {
  const { stored, toasts } = planned(on)
  stored['session:session-a'] = { at: NOW - H, onPace: true, auto: withRun({ plan: '.pace/plan.json', turns: 5, max: 40, paused: true, why: 'You interrupted' }) }
  await start($)
  await pace($, 'status')
  expect(toasts.at(-1)).toContain('auto ⏸ · paused')
  expect(toasts.at(-1)).toContain('/pace auto resume continues it, /pace auto off ends it')
})
