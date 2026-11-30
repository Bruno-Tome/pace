import { expect, test } from 'claude-code/testing'

import { planFiles } from '../../testing/planfixture.ts'
import { world } from './world.ts'

// A plan file that is there, by its real name; a start on one that is not there says which file and where, and a resume says so by the name the run kept

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const PLAN = '.pace/plan.json'
const auto = (done: string[] = []) => planFiles({ steps: ['a step', 'another step'] }, done)
const ultra = (done: string[] = []) => planFiles({ mode: 'ultra', check: 'true', steps: ['a step', 'another step'] }, done)
const runOf = (w: ReturnType<typeof world>) => (w.stored['session:session-a'] as any)?.auto

/** The folder holds these files, and nothing else a plan could be */
function hold(w: ReturnType<typeof world>, files: Record<string, string>): void {
  delete w.files['/tmp/ROADMAP.md']
  for (const [name, text] of Object.entries(files)) w.files[`/tmp/${name}`] = text
}

/** The command typed, the onboarding accepted, and the first prompt let out */
async function started($: any, w: ReturnType<typeof world>, args: string): Promise<void> {
  await start($)
  await pace($, args)
  if (w.opens.some(o => o.id === 'pace-auto')) {
    const pane = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
    await pane.press({ key: 'pace-auto-start' })
  }
  await w.clock.advance(1)
}

/** Nothing started: no run, no prompt, no onboarding pane, and a toast saying why */
function refused(w: ReturnType<typeof world>, said: RegExp): void {
  expect(runOf(w)).toBeUndefined()
  expect(w.submitted).toEqual([])
  expect(w.opens.map(o => o.id)).not.toContain('pace-auto')
  expect(w.toasts.some(t => said.test(t))).toBe(true)
}

test('a plan file that is not there is refused, and says which file and where', async ($, on) => {
  const w = world(on)
  hold(w, {})
  await start($)
  await pace($, `auto ${PLAN}`)
  await w.clock.advance(1)
  refused(w, /No such plan file: \.pace\/plan\.json.*\/tmp/)
})

test('ultra pace on a file that is not there says so', async ($, on) => {
  const w = world(on)
  hold(w, {})
  await start($)
  await pace($, `ultra ${PLAN}`)
  await w.clock.advance(1)
  refused(w, /No such plan file: \.pace\/plan\.json/)
})

// Resume, and a plan with nothing for a run to do

const turnEnds = ($: any, more: object = {}) =>
  $.turn.complete({ answer: '', durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer', ...more } as any)

/** A run started and then interrupted: paused, its first prompt sent */
async function pausedRun($: any, w: ReturnType<typeof world>, args: string): Promise<void> {
  await started($, w, args)
  await turnEnds($, { isAborted: true, reason: 'aborted' })
  expect(w.submitted.length).toBe(1)
  expect(runOf(w)?.paused).toBe(true)
}

/** Nothing resumed: the run is as it was, paused, and no prompt went out */
function notResumed(w: ReturnType<typeof world>, said: RegExp): void {
  expect(w.submitted.length).toBe(1)
  expect(runOf(w)?.paused).toBe(true)
  expect(w.toasts.some(t => said.test(t))).toBe(true)
}

test('auto resume on a plan that has gone says so, by the name the run kept, and resumes nothing', async ($, on) => {
  const w = world(on)
  hold(w, auto())
  await pausedRun($, w, `auto ${PLAN}`)
  hold(w, {})
  delete w.files['/tmp/.pace/plan.json']
  delete w.files['/tmp/.pace/run.json']
  await pace($, 'auto resume')
  await w.clock.advance(1)
  notResumed(w, /No such plan file: \.pace\/plan\.json/)
})

test('ultra resume on a plan that has gone says so too', async ($, on) => {
  const w = world(on)
  hold(w, ultra())
  await pausedRun($, w, `ultra ${PLAN}`)
  delete w.files['/tmp/.pace/plan.json']
  delete w.files['/tmp/.pace/run.json']
  await pace($, 'ultra resume')
  await w.clock.advance(1)
  notResumed(w, /No such plan file: \.pace\/plan\.json/)
})

test('a plan that is there and has a step left resumes, as before', async ($, on) => {
  const w = world(on)
  hold(w, auto())
  await pausedRun($, w, `auto ${PLAN}`)
  await pace($, 'auto resume')
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(2)
})

test('ultra pace starts on a plan file whose steps are all done: its goal is what it works toward', async ($, on) => {
  const w = world(on)
  const ids = JSON.parse(ultra()[PLAN]!).steps.map((s: any) => s.id)
  hold(w, ultra(ids))
  await started($, w, `ultra ${PLAN}`)
  expect(runOf(w)?.plan).toBe(PLAN)
  expect(w.submitted.length).toBe(1)
})
