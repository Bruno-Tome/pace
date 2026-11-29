import { expect, test } from 'claude-code/testing'

import { sha256Hex } from '../../core/pacing/account.ts'
import { lineCheck } from '../../core/checks.ts'
import { convertMarkdown, planText, seedRun } from '../../core/plan/planconvert.ts'
import { readRunFile } from '../../core/plan/runfile.ts'
import { world } from './world.ts'

// The unattended finish on a plan file (Done-when 1): with run.finish 'pace' (the default) the last tick starts the goal checks, and the run ends on a pass at the plan's current
// revision with no model claiming it: no pace_goal is called in any of these tests. The model ticks and ends its turn; the checks run detached and their end wakes the session

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const call = ($: any, name: string, input: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input } as any)
const turnEnds = ($: any, answer: string) => $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const mountOnboarding = ($: any) => $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'Pane', requestId: 'pace-auto', props: { bodyColumns: 80 } as any } as any)
/** The run as the session keeps it: null once it has ended and its closing report was sent */
const runOf = (w: ReturnType<typeof world>) => (w.stored['session:session-a'] as any)?.auto ?? null
const fileOf = (w: ReturnType<typeof world>) => JSON.parse(w.files['/tmp/.pace/run.json']!)

const MD = ['## Goal', 'ship it.', 'Done when:', '- shipped', 'Check: sh scripts/check.sh', 'Check timeout: 20m', '## Steps', '- [ ] **One.**', '- [ ] **Two.**', '- [ ] **Three.**'].join('\n')
const { plan: base } = convertMarkdown(MD)
const LINT = { ...lineCheck('sh scripts/lint.sh', 5), id: 'lint', gate: 'goal' as const, when: 'last-step' as const }

/** A world whose folder holds `plan` and its run file, no step done */
function planWorld(on: any, plan: typeof base) {
  const w = world(on)
  w.stored.prefs = { band: true, line: true, onboarded: false }
  const text = planText(plan)
  w.files['/tmp/.pace/plan.json'] = text
  w.files['/tmp/.pace/run.json'] = JSON.stringify(seedRun(plan, [], 1, 1, sha256Hex(text)), null, 2) + '\n'
  return w
}
const ultra = async ($: any, w: ReturnType<typeof world>) => {
  await start($)
  await pace($, 'ultra .pace/plan.json')
  await (await mountOnboarding($)).press({ key: 'pace-auto-start' })
  await w.clock.advance(1)
}
const tick = async ($: any, w: ReturnType<typeof world>, step: number) => {
  const r: any = await call($, 'pace_step_done', { step, evidence: `did ${step}` })
  expect(r.deny).toBeUndefined()
  await w.clock.advance(1)
}
const closing = (w: ReturnType<typeof world>) => w.submitted.filter(p => p.includes('closing report')).length
const startedChecks = (w: ReturnType<typeof world>, text: string) => w.runs.filter(argv => argv[0] === 'sh' && argv.at(-1) === text).length

test('the default of a plan file is that pace ends the run: finish is pace', () => {
  expect(base.run.finish).toBe('pace')
})

test('the last tick starts every goal check, and the run ends on the last of them to pass, with no pace_goal: the closing report is sent, and the run file is one the plan accepts', async ($, on) => {
  const plan = { ...base, checks: [...base.checks, LINT] }
  const w = planWorld(on, plan)
  w.shell.by['sh scripts/lint.sh'] = { takes: 180_000 }
  await ultra($, w)
  for (const step of [1, 2, 3]) await tick($, w, step)
  await turnEnds($, 'All three are done.')
  const prompts = w.submitted.length
  await w.clock.advance(1000)
  expect(startedChecks(w, 'sh scripts/check.sh')).toBe(1)
  expect(startedChecks(w, 'sh scripts/lint.sh')).toBe(1)
  // the goal's own check has passed, the other has not: the goal is not reached
  expect(fileOf(w).checks.goal.last).toMatchObject({ result: 'pass' })
  expect(runOf(w)).not.toBeNull()
  expect(closing(w)).toBe(0)
  expect(fileOf(w).phase).not.toBe('done')
  // the pass of one wakes nobody while the other is out: no prompt reached the session in between
  expect(w.submitted.length).toBe(prompts)
  await w.clock.advance(4 * 60_000)
  expect(closing(w)).toBe(1)
  expect(w.submitted.length).toBe(prompts + 1)
  expect(runOf(w)).toBeNull()
  const file = fileOf(w)
  expect(file.phase).toBe('done')
  expect(file.checks.lint.last).toMatchObject({ result: 'pass' })
  expect(readRunFile(w.files['/tmp/.pace/run.json']!, plan).ok).toBe(true)
})

test('a pass on a plan that changed while the check ran is not the goal reached: the work goes on, and the last tick of what was added starts the check again, whose pass ends the run', async ($, on) => {
  const w = planWorld(on, base)
  w.shell.takes = 120_000
  await ultra($, w)
  for (const step of [1, 2, 3]) await tick($, w, step)
  expect(startedChecks(w, 'sh scripts/check.sh')).toBe(1)
  // the check is running; the plan gains a step, so its revision is no longer the one the check runs on
  const r: any = await call($, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })
  expect(r.deny).toBeUndefined()
  await turnEnds($, 'Added a step.')
  await w.clock.advance(3 * 60_000)
  expect(runOf(w)).not.toBeNull()
  expect(closing(w)).toBe(0)
  expect(fileOf(w).phase).not.toBe('done')
  await tick($, w, 4)
  expect(startedChecks(w, 'sh scripts/check.sh')).toBe(2)
  await turnEnds($, 'Shipped.')
  await w.clock.advance(3 * 60_000)
  expect(closing(w)).toBe(1)
  expect(runOf(w)).toBeNull()
  expect(fileOf(w).phase).toBe('done')
})
