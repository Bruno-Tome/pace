import { expect, test } from 'claude-code/testing'

import { world } from './world.ts'

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnEnds = ($: any, answer: string) => $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const call = ($: any, name: string, input: object = {}, more: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input, ...more } as any)
const NAMES = ['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal']
const PLAN = '- [x] one\n- [ ] two\n- [ ] three'

/** A run started on /tmp/ROADMAP.md, its first prompt out */
async function running($: any, w: ReturnType<typeof world>) {
  w.stored.prefs = { band: true, line: true, onboarded: true }
  w.files['/tmp/ROADMAP.md'] = PLAN
  await start($)
  await pace($, 'auto ROADMAP.md')
  await w.clock.advance(1)
}

test('the six tools are registered at session start, listed from the first prompt, with the contract\'s schemas', async ($, on) => {
  const w = world(on)
  await start($)
  expect(w.registeredTools.map((t: any) => t.name)).toEqual(NAMES)
  for (const t of w.registeredTools) {
    expect(t.isDeferred).toBe(false)
    expect(t.description.length).toBeGreaterThan(80)
    expect(t.inputSchema.type).toBe('object')
  }
})

test('with no run on, a call is refused with how to start one, and changes nothing', async ($, on) => {
  const w = world(on)
  w.files['/tmp/ROADMAP.md'] = PLAN
  await start($)
  for (const name of NAMES) {
    const r: any = await call($, name, name === 'pace_step_done' ? { step: 2, evidence: 'x' } : name === 'pace_replan' ? { why: 'x' } : name === 'pace_wait' ? { items: [{ kind: 'time', max: 60 }] } : name === 'pace_block' ? { task: 't', why: 'x' } : name === 'pace_goal' ? { summary: 's' } : {})
    expect(r.deny).toContain('No pace run is on')
    expect(r.deny).toContain('/pace auto')
  }
  expect(w.files['/tmp/ROADMAP.md']).toBe(PLAN)
})

test('pace_step_done ticks the step in the plan file itself and says what is next', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_step_done', { step: 'two', evidence: 'ran the suite' })
  expect(r.deny).toBeUndefined()
  expect(String(r.result)).toContain('Ticked step 2')
  expect(String(r.result)).toContain('Next: three')
  expect(w.files['/tmp/ROADMAP.md']).toBe('- [x] one\n- [x] two\n- [ ] three')
  expect((w.stored['session:session-a'] as any).auto.run.done).toBe(2)
})

test('pace_step_done is refused for a step the plan does not have, and for a call the schema refuses', async ($, on) => {
  const w = world(on)
  await running($, w)
  expect(((await call($, 'pace_step_done', { step: 'nine', evidence: 'x' })) as any).deny).toContain('No step of the plan starts with "nine"')
  expect(((await call($, 'pace_step_done', { step: 2 })) as any).deny).toContain('evidence is required')
  expect(w.files['/tmp/ROADMAP.md']).toBe(PLAN)
})

test('a step already ticked answers that and changes nothing', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_step_done', { step: 1, evidence: 'x' })
  expect(String(r.result)).toContain('already ticked')
  expect(w.files['/tmp/ROADMAP.md']).toBe(PLAN)
})

test('a subagent\'s call is refused: only the main loop moves the run', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_step_done', { step: 2, evidence: 'x' }, { agentId: 'agent-1' })
  expect(r.deny).toContain('report to the main conversation')
  expect(w.files['/tmp/ROADMAP.md']).toBe(PLAN)
})

test('pace_replan owes a review, which the next prompt carries with its why', async ($, on) => {
  const w = world(on)
  await running($, w)
  const r: any = await call($, 'pace_replan', { why: 'a step is missing' })
  expect(String(r.result)).toContain('review')
  await turnEnds($, 'Noted the gap.')
  expect(w.submitted.at(-1)).toContain('Review the plan in ROADMAP.md')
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
