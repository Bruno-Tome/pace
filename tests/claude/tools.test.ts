import { expect, test } from 'claude-code/testing'

import { autoOfRun, idle, step, type RunEvent } from '../../core/api.ts'
import { planFiles } from '../../testing/planfixture.ts'
import { NOW, world } from './world.ts'

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnEnds = ($: any, answer: string) => $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const call = ($: any, name: string, input: object = {}, more: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input, ...more } as any)
const NAMES = ['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal', 'pace_check']
// The board's seven, registered after the seven (tests/claude/boardtools.test.ts)
const BOARD_NAMES = ['pace_say', 'pace_inbox', 'pace_delegate', 'pace_claim', 'pace_report', 'pace_board', 'pace_spawn']
const SPEC = { steps: ['one', 'two', 'three'] }
const PLAN_FILE = '/tmp/.pace/plan.json'
const putPlan = (w: ReturnType<typeof world>, ...spec: Parameters<typeof planFiles>) => { for (const [p, text] of Object.entries(planFiles(...spec))) w.files['/tmp/' + p] = text }
/** The ids of the steps the run file says are done */
const doneIn = (w: ReturnType<typeof world>): string[] => Object.entries(JSON.parse(w.files['/tmp/.pace/run.json']!).steps as Record<string, { state: string }>).filter(([, s]) => s.state === 'done').map(([id]) => id)

/** A run started on the plan file in /tmp, its first prompt out */
async function running($: any, w: ReturnType<typeof world>, plan = '.pace/plan.json') {
  w.stored.prefs = { band: true, line: true, onboarded: true }
  if (plan === '.pace/plan.json') putPlan(w, SPEC, ['one'])
  await start($)
  await pace($, 'auto ' + plan)
  await w.clock.advance(1)
}

test('the seven tools are registered at session start, listed from the first prompt, with the contract\'s schemas', async ($, on) => {
  const w = world(on)
  await start($)
  expect(w.registeredTools.map((t: any) => t.name)).toEqual([...NAMES, ...BOARD_NAMES])
  for (const t of w.registeredTools) {
    expect(t.isDeferred).toBe(false)
    expect(t.description.length).toBeGreaterThan(80)
    expect(t.inputSchema.type).toBe('object')
  }
})

test('with no run on, a call is refused with how to start one, and changes nothing', async ($, on) => {
  const w = world(on)
  putPlan(w, SPEC, ['one'])
  await start($)
  for (const name of NAMES) {
    const r: any = await call($, name, name === 'pace_step_done' ? { step: 2, evidence: 'x' } : name === 'pace_replan' ? { why: 'x' } : name === 'pace_wait' ? { items: [{ kind: 'time', max: 60 }] } : name === 'pace_block' ? { task: 't', why: 'x' } : name === 'pace_goal' ? { summary: 's' } : {})
    expect(r.deny).toContain('No pace run is on')
    expect(r.deny).toContain('/pace auto')
  }
  expect(w.files[PLAN_FILE]).toBe(planFiles(SPEC)['.pace/plan.json'])
  expect(doneIn(w)).toEqual(['one'])
})

test('pace_step_done ticks the step in the run file and says what is next', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_step_done', { step: 'two', evidence: 'ran the suite' })
  expect(r.deny).toBeUndefined()
  expect(String(r.result)).toContain('Ticked step 2')
  expect(String(r.result)).toContain('Next: three')
  expect(doneIn(w)).toEqual(['one', 'two'])
  expect(w.files[PLAN_FILE]).toBe(planFiles(SPEC)['.pace/plan.json'])
  expect((w.stored['session:session-a'] as any).auto.run.done).toBe(2)
})

test('pace_step_done is refused for a step the plan does not have, and for a call the schema refuses', async ($, on) => {
  const w = world(on)
  await running($, w)
  expect(((await call($, 'pace_step_done', { step: 'nine', evidence: 'x' })) as any).deny).toContain('No step of the plan starts with "nine"')
  expect(((await call($, 'pace_step_done', { step: 2 })) as any).deny).toContain('evidence is required')
  expect(doneIn(w)).toEqual(['one'])
})

test('a step already ticked answers that and changes nothing', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_step_done', { step: 1, evidence: 'x' })
  expect(String(r.result)).toContain('already ticked')
  expect(doneIn(w)).toEqual(['one'])
})

test('a subagent\'s call is refused: only the main loop moves the run', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_step_done', { step: 2, evidence: 'x' }, { agentId: 'agent-1' })
  expect(r.deny).toContain('report to the main conversation')
  expect(doneIn(w)).toEqual(['one'])
})

test('pace_replan owes a review, which the next prompt carries with its why', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_replan', { why: 'a step is missing' })
  expect(String(r.result)).toContain('review')
  await turnEnds($, 'Noted the gap.')
  expect(w.submitted.at(-1)).toContain('Review the plan in .pace/plan.json')
  expect(w.submitted.at(-1)).toContain('a step is missing')
})

test('pace_room answers from the room: the headroom, the context, the cache', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_room')
  expect(String(r.result)).toContain('Headroom:')
  expect(String(r.result)).toContain('Context:')
})

test('pace_wait returns at once with an id, and the run waits: no prompt follows the turn', async ($, on) => {
  const w = world(on)
  await running($, w)
  const before = w.submitted.length
  const r: any = await call($, 'pace_wait', { items: [{ kind: 'time', max: 90 }] })
  expect(String(r.result)).toContain('(w1)')
  expect(String(r.result)).toContain('End your turn')
  await turnEnds($, 'Waiting.')
  expect(w.submitted.length).toBe(before)
  // The time is up: one prompt says so
  await w.clock.advance(90_000)
  expect(w.submitted.length).toBe(before + 1)
  expect(w.submitted.at(-1)).toContain('is up')
})

test('pace_block parks the run on the task: no prompt after the turn', async ($, on) => {
  const w = world(on)
  await running($, w)
  const before = w.submitted.length
  const r: any = await call($, 'pace_block', { task: 't1', why: 'needs the key' })
  expect(String(r.result)).toContain('Parked on task t1')
  await turnEnds($, 'Parked.')
  expect(w.submitted.length).toBe(before)
})

test('pace_goal in auto mode is refused: it is ultra pace\'s', async ($, on) => {
  const w = world(on)
  await running($, w)
  expect(((await call($, 'pace_goal', { summary: 'done' })) as any).deny).toContain('ultra pace')
})

// What a wait can be on, in Claude Code, on the fake clock
const GH = (rows: { name: string; bucket: string }[]) => JSON.stringify(rows)
const waitCall = ($: any, items: object[], any = false) => call($, 'pace_wait', { items, any })
const sentSince = (w: ReturnType<typeof world>, n: number) => w.submitted.slice(n)

test('a wait on a process is polled until it is gone, then one prompt says so', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await waitCall($, [{ kind: 'process', pid: 4242, max: 3600 }])
  await turnEnds($, 'Waiting.')
  await w.clock.advance(60_000)
  expect(w.submitted.length).toBe(n)
  expect(w.runs.some(r => r[0] === 'ps' && r[2] === '4242')).toBe(true)
  w.probe.ps = 1
  await w.clock.advance(15_000)
  expect(sentSince(w, n).length).toBe(1)
  expect(w.submitted.at(-1)).toContain('process 4242 is gone')
})

test('a wait on a PR\'s checks finishes when none is pending, and says what did not pass', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  w.probe.gh = { code: 8, stdout: GH([{ name: 'ci', bucket: 'pending' }]) }
  await waitCall($, [{ kind: 'pr', pr: 12, max: 7200 }])
  await turnEnds($, 'Waiting.')
  await w.clock.advance(120_000)
  expect(w.submitted.length).toBe(n)
  expect(w.runs.some(r => r[0] === 'gh' && r.includes('12') && r.includes('--json'))).toBe(true)
  w.probe.gh = { code: 1, stdout: GH([{ name: 'ci', bucket: 'pass' }, { name: 'lint', bucket: 'fail' }]) }
  await w.clock.advance(60_000)
  expect(w.submitted.at(-1)).toContain("PR #12's checks finished: 1 passed, 1 did not pass (lint)")
})

test('a wait on a file clears when it is there', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await waitCall($, [{ kind: 'file', path: 'out/done.txt', max: 3600 }])
  await turnEnds($, 'Waiting.')
  await w.clock.advance(30_000)
  expect(w.submitted.length).toBe(n)
  w.files['/tmp/out/done.txt'] = 'x'
  await w.clock.advance(15_000)
  expect(w.submitted.at(-1)).toContain('out/done.txt is there')
})

test('a wait that reaches its maximum says it timed out; with all items, the wake waits for the last', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await waitCall($, [{ kind: 'process', pid: 7, max: 60 }, { kind: 'time', max: 20 }])
  await turnEnds($, 'Waiting.')
  await w.clock.advance(20_000)
  expect(w.submitted.length).toBe(n)
  await w.clock.advance(40_000)
  expect(w.submitted.at(-1)).toContain('process 7 (timed out)')
  expect(w.submitted.at(-1)).toContain('20 s is up')
})

test('with any, the first item to clear wakes the session', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await waitCall($, [{ kind: 'process', pid: 7, max: 3600 }, { kind: 'time', max: 30 }], true)
  await turnEnds($, 'Waiting.')
  await w.clock.advance(30_000)
  expect(sentSince(w, n).length).toBe(1)
})

test('a new wait replaces the one set: the old one\'s late wake is dropped', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await waitCall($, [{ kind: 'time', max: 30 }])
  const r: any = await waitCall($, [{ kind: 'time', max: 90 }])
  expect(String(r.result)).toContain('(w2)')
  await turnEnds($, 'Waiting.')
  await w.clock.advance(30_000)
  expect(w.submitted.length).toBe(n)
  await w.clock.advance(60_000)
  expect(sentSince(w, n).length).toBe(1)
})

test('a wake that comes while a turn is under way is held to its end, and said once', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await $.turn.start({ turnId: 't9' } as any)
  await waitCall($, [{ kind: 'time', max: 30 }])
  await w.clock.advance(30_000)
  expect(w.submitted.length).toBe(n)
  await turnEnds($, 'Done for now.')
  expect(sentSince(w, n).length).toBe(1)
  expect(w.submitted.at(-1)).toContain('30 s is up')
})

test('a subagent\'s item clears on its report, by id, whatever it reports; one that reported before the wait was set clears at once', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await waitCall($, [{ kind: 'subagent', agent: 'a1', max: 3600 }])
  await turnEnds($, 'Waiting on the subagent.')
  await $.turn.complete({ answer: 'other', durationMs: 1, isAborted: false, turnId: 'x', reason: 'answer', agentId: 'a2' } as any)
  expect(w.submitted.length).toBe(n)
  await $.turn.complete({ answer: 'report', durationMs: 1, isAborted: false, turnId: 'y', reason: 'error', agentId: 'a1' } as any)
  expect(w.submitted.at(-1)).toContain('subagent a1 reported')
  // A report heard before the wait is set
  await $.turn.complete({ answer: 'report', durationMs: 1, isAborted: false, turnId: 'z', reason: 'answer', agentId: 'a3' } as any)
  const m = w.submitted.length
  await $.turn.start({ turnId: 't1' } as any)
  await waitCall($, [{ kind: 'subagent', agent: 'a3', max: 3600 }])
  await turnEnds($, 'Done.')
  expect(w.submitted.length).toBe(m + 1)
  expect(w.submitted.at(-1)).toContain('subagent a3 reported')
})

test('a task or a shell clears on the turn Claude Code starts for it, and pace sends no prompt of its own on that turn', async ($, on) => {
  const w = world(on)
  await running($, w)
  await waitCall($, [{ kind: 'task', task: 't1', max: 3600 }, { kind: 'shell', shell: 'b1', max: 3600 }])
  await turnEnds($, 'Waiting.')
  const n = w.submitted.length
  await $.prompt.submit({ text: 'Task t1 finished', origin: { kind: 'task-notification' } } as any)
  const m = w.submitted.length
  await $.turn.start({ turnId: 'tn' } as any)
  expect((w.stored['session:session-a'] as any).auto.run.wait).toBe(null)
  expect(w.submitted.length).toBe(m)
  await turnEnds($, 'The task is answered, going on.\nPACE: NEXT')
  // Only the next step's prompt, not one that says the wait cleared
  expect(w.submitted.length).toBe(m + 1)
  expect(w.submitted.at(-1)).toContain('Continue with the next unfinished step')
  expect(n).toBeLessThanOrEqual(m)
})

test('a run parked on a task waits, and the turn started for its answer resumes it', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await call($, 'pace_block', { task: 't1', why: 'needs the key' })
  await turnEnds($, 'Parked.')
  await w.clock.advance(3_600_000)
  expect(w.submitted.length).toBe(n)
  await $.prompt.submit({ text: 'The key is abc', origin: { kind: 'composer' } } as any)
  await $.turn.start({ turnId: 'u1' } as any)
  await turnEnds($, 'Got the key, carrying on.\nPACE: NEXT')
  // The user's own prompt, and pace's next one: the run is going on
  expect(w.submitted.length).toBe(n + 2)
  expect(w.submitted.at(-1)).toContain('Continue with the next unfinished step')
})

test('a wait stored before a reload is armed again with what was left of it; one past its maximum times out at once', async ($, on) => {
  const w = world(on)
  w.stored.prefs = { band: true, line: true, onboarded: true }
  putPlan(w, SPEC, ['one'])
  // A run that set a wait 300 seconds before the module loads: the time has 300 seconds left, the process is past its maximum
  const room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0, cache: null, cold: false, notes: '' } as const
  let run = idle()
  for (const e of [
    { at: NOW - 300_000, kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }, { at: NOW - 300_000, kind: 'turn.start', owner: 'pace' },
    { at: NOW - 300_000, kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 600 }, { kind: 'process', pid: 9, max: 100 }], any: false }, steps: [] },
    { at: NOW - 300_000, kind: 'turn.end', why: 'answer', running: false },
  ] as RunEvent[]) run = step(run, e, room as never).state
  w.stored['session:session-a'] = { at: NOW - 400_000, onPace: true, auto: autoOfRun(run) }
  await start($)
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(0)
  await w.clock.advance(299_000)
  expect(w.submitted.length).toBe(0)
  await w.clock.advance(2_000)
  expect(w.submitted.length).toBe(1)
  expect(w.submitted[0]).toContain('process 9 (timed out)')
  expect(w.submitted[0]).toContain('is up')
})


test('a compaction leaves the run as it was: no plan prompt, the next turn goes on', async ($, on) => {
  const w = world(on)
  await running($, w)
  await call($, 'pace_step_done', { step: 2, evidence: 'x' })
  await $.classic.PostCompact?.({ trigger: 'auto' } as any).catch(() => {})
  await turnEnds($, 'Ticked.')
  expect(w.submitted.some(s => s.includes('write the steps'))).toBe(false)
  expect(w.submitted.at(-1)).toContain('Continue with the next unfinished step')
})

const GOAL_PLAN = { goal: 'pace ships.', doneWhen: ['CI runs'], check: 'claude plugin test .', mode: 'ultra' as const, steps: ['one'] }
async function ultraRunning($: any, w: ReturnType<typeof world>) {
  w.stored.prefs = { band: true, line: true, onboarded: true }
  putPlan(w, GOAL_PLAN, ['one'])
  await start($)
  await pace($, 'ultra .pace/plan.json')
  await w.clock.advance(1)
}

test('pace_goal returns at once; the Check runs detached, and a pass wakes the session with the closing report', async ($, on) => {
  const w = world(on)
  await ultraRunning($, w)
  Object.assign(w.shell, { takes: 120_000 })
  const n = w.submitted.length
  const r: any = await call($, 'pace_goal', { summary: 'every line holds' })
  expect(String(r.result)).toContain('Check')
  await w.clock.advance(1000)
  expect(w.runs.some(x => x[0] === 'sh')).toBe(true)
  // A second claim while it runs answers with the one under way
  expect(((await call($, 'pace_goal', { summary: 'again' })) as any).deny).toContain('already running')
  await turnEnds($, 'Claimed.')
  expect(w.submitted.length).toBe(n)
  await w.clock.advance(125_000)
  expect(w.submitted.at(-1)).toContain('closing report')
  expect((w.stored['session:session-a'] as any)?.auto ?? null).toBeNull()
})

test('a failing Check wakes the session with its output and a review owed; a Check that timed out and one that could not start say so', async ($, on) => {
  const w = world(on)
  await ultraRunning($, w)
  Object.assign(w.shell, { exitCode: 1, stdout: '(fail) the cache key\n1 fail\n' })
  await call($, 'pace_goal', { summary: 'x' })
  await turnEnds($, 'Claimed.')
  await w.clock.advance(1000)
  expect(w.submitted.at(-1)).toContain('(fail) the cache key')
  expect((w.stored['session:session-a'] as any).auto.ultra.checkFails).toBe(1)
})

test('/pace status says a check under way with how long, and then its last result', async ($, on) => {
  const w = world(on)
  await ultraRunning($, w)
  Object.assign(w.shell, { takes: 120_000, exitCode: 1, stdout: '(fail) the cache key\n' })
  await call($, 'pace_check', {})
  await w.clock.advance(61_000)
  await pace($, 'status')
  expect(w.toasts.at(-1)).toContain('check goal running 1m')
  await w.clock.advance(65_000)
  await pace($, 'status')
  expect(w.toasts.at(-1)).toContain('check goal failed')
  expect(w.toasts.at(-1)).not.toContain('running')
})

const stop = ($: any, more: object) => $.classic.Stop({ stop_hook_active: false, ...more } as any)

test('a turn that ends with a script still running is waiting on it: no nudge, and its result\'s turn goes on', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await stop($, { background_tasks: [{ id: 's1', type: 'script', status: 'running', description: 'the build' }] })
  await turnEnds($, 'Started the build.')
  expect(w.submitted.length).toBe(n)
  await w.clock.advance(60_000)
  expect(w.submitted.length).toBe(n)
  // the script's result starts a turn that is not pace's; the run goes on at its end
  await $.turn.start({ turnId: 'r1', origin: { kind: 'task-notification' } } as any)
  await call($, 'pace_step_done', { step: 2, evidence: 'the build passed' })
  await turnEnds($, 'Ticked.')
  expect(w.submitted.at(-1)).toContain('Continue with the next unfinished step')
})

test('a turn that ends with a cron set is waiting on the cron: no nudge', async ($, on) => {
  const w = world(on)
  await running($, w)
  const n = w.submitted.length
  await stop($, { background_tasks: [], session_crons: [{ id: 'c1', schedule: '*/5 * * * *', recurring: false, prompt: 'check' }] })
  await turnEnds($, 'Will check later.')
  expect(w.submitted.length).toBe(n)
})

test('a turn that made no pace call is nudged once to say what it did, then read as no progress', async ($, on) => {
  const w = world(on)
  await running($, w)
  await turnEnds($, 'Thought about it.')
  expect(w.submitted.at(-1)).toContain('Say what you did with a pace tool')
  const n = w.submitted.length
  await turnEnds($, 'Still thinking.')
  expect(w.submitted.length).toBe(n)
})

test('a turn that ends with nothing in flight is nudged as before', async ($, on) => {
  const w = world(on)
  await running($, w)
  await stop($, { background_tasks: [], session_crons: [] })
  await turnEnds($, 'Thought.')
  expect(w.submitted.at(-1)).toContain('Say what you did with a pace tool')
})


for (const answer of ['all of it\nPACE: DONE', 'stuck\nPACE: BLOCKED a key is missing', 'more\nPACE: NEXT']) {
  test('a PACE: marker in an answer does nothing: auto mode moves on its tools alone (' + answer.split('\n')[1] + ')', async ($, on) => {
    const w = world(on)
    await running($, w)
    await turnEnds($, answer)
    // The turn made no pace call: it is nudged to say what it did with a tool, and the run goes on
    expect(w.submitted.at(-1)).toContain('Say what you did with a pace tool')
    expect([...w.notices, ...w.toasts].some((n: string) => /Plan done|Blocked/.test(n))).toBe(false)
  })
}
