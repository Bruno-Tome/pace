import { expect, test } from 'claude-code/testing'

import { planFiles } from '../../testing/planfixture.ts'
import { world } from './world.ts'

// What pace never answers while it works alone: it declines, and tells Claude to give the user a task and keep working

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const ask = ($: any, question: string, ...labels: string[]): any =>
  $.tool.call({ tool: 'AskUserQuestion', questions: [{ question, header: 'h', multiSelect: false, options: (labels.length ? labels : ['A (Recommended)', 'B']).map(label => ({ label })) }] } as any)
const putPlan = (w: ReturnType<typeof world>, ...spec: Parameters<typeof planFiles>) => { for (const [p, text] of Object.entries(planFiles(...spec))) w.files['/tmp/' + p] = text }
const GOAL = { goal: 'Ship it.', doneWhen: ['CI is green'], check: 'claude plugin test .', neverAnswer: ['database'], mode: 'ultra' as const, steps: ['a step'] }

/** Auto mode on the plan file (one step unless the test put its own), the first-run pane accepted */
async function running($: any, w: ReturnType<typeof world>, args = 'auto .pace/plan.json'): Promise<void> {
  if (!w.files['/tmp/.pace/plan.json']) putPlan(w, { steps: ['a step'] })
  await start($)
  await pace($, args)
  const pane = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
  await pane.press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
}

const declined = (r: any, topic: string) => {
  expect(typeof r.deny).toBe('string')
  expect(r.deny).toContain(topic)
  expect(r.deny).toMatch(/give the user a task/i)
  expect(r.deny).toMatch(/keep working/i)
  expect(r.deny).toContain('pace_block')
  expect(r.deny).toMatch(/only (when|if) nothing else is left/i)
  expect(r.result).toBeUndefined()
}

test('a question about merging, secrets, credentials or a protected file is declined, not answered', async ($, on) => {
  const w = world(on)
  await running($, w)
  declined(await ask($, 'Who merges a PR that creates a database?'), 'merge')
  declined(await ask($, 'Accept the change to a protected file?'), 'protected file')
  declined(await ask($, 'Which secret should the deploy use?'), 'secret')
  declined(await ask($, 'Use the credentials in .env?'), 'credential')
})

test('any other question is answered with the recommended option, as before', async ($, on) => {
  const w = world(on)
  await running($, w)
  declined(await ask($, 'Who merges this?'), 'merge')
  const r = await ask($, 'Which colour?', 'Red', 'Blue (Recommended)')
  expect(r.result.answers).toEqual({ 'Which colour?': 'Blue (Recommended)' })
})

test('a plan names more under Never auto-answer:, and pace declines those too', async ($, on) => {
  const w = world(on)
  putPlan(w, { steps: ['a step'], neverAnswer: ['database', 'deploys'] })
  await running($, w)
  declined(await ask($, 'Which database engine?'), 'database')
  declined(await ask($, 'Ship the deploys tonight?'), 'deploys')
  expect((await ask($, 'Which colour?')).result.answers).toBeDefined()
})

test('with no such line, a database question is answered: only what a plan names is added', async ($, on) => {
  const w = world(on)
  await running($, w)
  expect((await ask($, 'Which database engine?', 'Postgres (Recommended)', 'SQLite')).result.answers).toEqual({ 'Which database engine?': 'Postgres (Recommended)' })
})

test('the topics are captured at the start, like the Check: an edited line changes nothing', async ($, on) => {
  const w = world(on)
  putPlan(w, { steps: ['a step'], neverAnswer: ['database'] })
  await running($, w)
  putPlan(w, { steps: ['a step'] })
  declined(await ask($, 'Which database engine?'), 'database')
})

test('ultra pace declines them too, from its plan\'s goal', async ($, on) => {
  const w = world(on)
  putPlan(w, GOAL)
  await running($, w, 'ultra .pace/plan.json')
  declined(await ask($, 'Which database engine?'), 'database')
  declined(await ask($, 'Merge the PR?'), 'merge')
})

test('a run that holds for pacing still declines: the topics are the run\'s, not a moment\'s', async ($, on) => {
  const w = world(on)
  putPlan(w, { steps: ['a step'], neverAnswer: ['database'] })
  await running($, w)
  await $.session.measure({ context: { window: 1_000_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 100, resetsAt: new Date(Date.UTC(2026, 9, 17, 12, 0, 0) + 3_600_000).toISOString() }], changed: ['rateLimits'] } as any)
  await $.turn.complete({ answer: 'Working on it', durationMs: 1000, isAborted: false, turnId: 'held', reason: 'answer' } as any)
  declined(await ask($, 'Which database engine?'), 'database')
})
