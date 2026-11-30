import { expect, test } from 'claude-code/testing'

import { planFiles } from '../../testing/planfixture.ts'
import { world } from './world.ts'

// One mode at a time: auto mode and ultra pace are one run in the prefs, and starting the one while the other ran queued
// both prompts with no turn between them. Starting one stops the other first, and says so.

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnEnds = ($: any, answer: string) =>
  $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const PLAN = '.pace/plan.json'
/** The one plan file of the folder: an ultra plan with a Check, which an auto run reads as its steps too */
const hold = (w: ReturnType<typeof world>): void => {
  delete w.files['/tmp/ROADMAP.md']
  for (const [name, text] of Object.entries(planFiles({ mode: 'ultra', goal: 'Ship it.', doneWhen: ['CI is green'], check: 'claude plugin test .', steps: ['a step', 'another step'] }))) w.files[`/tmp/${name}`] = text
}
const runOf = (w: ReturnType<typeof world>) => (w.stored['session:session-a'] as any)?.auto

/** The first-run pane accepted for what a command just opened: the run starts, its first prompt waiting to go out */
async function accept($: any): Promise<void> {
  const pane = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
  await pane.press({ key: 'pace-auto-start' })
}

/** A run of `first` ('auto' or 'ultra') started and its first prompt let out; onboarding done, as it is from the second run on */
async function running($: any, w: ReturnType<typeof world>, first: 'auto' | 'ultra'): Promise<void> {
  hold(w)
  await start($)
  await pace($, `${first} ${PLAN}`)
  await accept($)
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(1)
}

test('starting auto mode while ultra pace runs stops ultra pace first, and says so', async ($, on) => {
  const w = world(on)
  await running($, w, 'ultra')
  await pace($, `auto ${PLAN}`)
  await w.clock.advance(1)
  expect(runOf(w)?.plan).toBe(PLAN)
  expect(runOf(w)?.ultra).toBeUndefined()
  expect(w.toasts.some(t => /Ultra pace stopped/.test(t) && /Auto mode on/.test(t))).toBe(true)
})

test('starting ultra pace while auto mode runs stops auto mode first, and says so', async ($, on) => {
  const w = world(on)
  await running($, w, 'auto')
  await pace($, `ultra ${PLAN}`)
  await w.clock.advance(1)
  expect(runOf(w)?.plan).toBe(PLAN)
  expect(runOf(w)?.ultra).toBeDefined()
  expect(w.toasts.some(t => /Auto mode stopped/.test(t) && /Ultra pace on/.test(t))).toBe(true)
  // The Check runs through sh when the goal is claimed: the answer names it
  expect(w.toasts.some(t => t.includes('Ultra pace on: .pace/plan.json (Check: claude plugin test .)'))).toBe(true)
})

test('a run replaced by another of its own mode is not "stopped": there is still one mode', async ($, on) => {
  const w = world(on)
  await running($, w, 'auto')
  await pace($, 'auto ${PLAN}')
  await w.clock.advance(1)
  expect(runOf(w)?.plan).toBe(PLAN)
  expect(w.toasts.some(t => /stopped/i.test(t))).toBe(false)
})

test('the first prompt of a run replaced before it went out is taken back: one prompt, the new run\'s', async ($, on) => {
  const w = world(on)
  hold(w)
  await start($)
  await pace($, `ultra ${PLAN}`)
  await accept($)
  // Not a moment has passed: ultra pace's first prompt is waiting to go out when auto mode starts
  await pace($, `auto ${PLAN}`)
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(1)
  expect(w.submitted[0]).toContain(PLAN)
  expect(w.submitted[0]).not.toMatch(/ultra/i)
})

test('/pace auto off takes back a first prompt that has not gone out', async ($, on) => {
  const w = world(on)
  hold(w)
  await start($)
  await pace($, `auto ${PLAN}`)
  await accept($)
  await pace($, 'auto off')
  await w.clock.advance(1)
  expect(w.submitted).toEqual([])
})

test('a run started while a turn is under way sends nothing on top of it: the turn\'s end decides', async ($, on) => {
  const w = world(on)
  await running($, w, 'ultra')
  // Ultra pace\'s turn is under way when auto mode starts
  await $.turn.start({ turnId: 'under-way', prompt: 'the plan prompt' } as any)
  await pace($, `auto ${PLAN}`)
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(1)
  expect(w.toasts.some(t => /Ultra pace stopped/.test(t))).toBe(true)
  await turnEnds($, 'Working on it.')
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(2)
  expect(w.submitted[1]).toContain(PLAN)
})

test('a run started during a turn of your own waits for that turn to end', async ($, on) => {
  const w = world(on)
  hold(w)
  await start($)
  await $.turn.start({ turnId: 'mine', prompt: 'how is it going?' } as any)
  await pace($, `auto ${PLAN}`)
  await accept($)
  await w.clock.advance(1)
  expect(w.submitted).toEqual([])
  await turnEnds($, 'Working on it.')
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(1)
})
