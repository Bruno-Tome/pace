import { expect, test } from 'claude-code/testing'

import { world } from './world.ts'

// A plan file that is there, by its real name: `/pace auto ROADMAP` started a run on a file that does not exist, and the
// prompts named one plan ROADMAP.md, ROADMAP.MD and roadmap.md (on a case-insensitive disk every spelling exists).

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const GOAL = ['## Goal', 'pace ships 1.0 with CI green.', 'Done when:', '- CI runs on every push', 'Check: `claude plugin test .`', '## Steps', '- [ ] a step'].join('\n')
const runOf = (w: ReturnType<typeof world>) => (w.stored['session:session-a'] as any)?.auto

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
  delete w.files['/tmp/ROADMAP.md']
  await start($)
  await pace($, 'auto ROADMAP.md')
  await w.clock.advance(1)
  refused(w, /No such plan file: ROADMAP\.md.*\/tmp/)
})

test('a name without its extension is refused, with the file it could mean', async ($, on) => {
  const w = world(on)
  w.files['/tmp/ROADMAP.md'] = '- [ ] a step'
  await start($)
  await pace($, 'auto ROADMAP')
  await w.clock.advance(1)
  refused(w, /No such plan file: ROADMAP\b.*Did you mean ROADMAP\.md\?/)
})

for (const typed of ['ROADMAP.md', 'ROADMAP.MD', 'roadmap.md', 'Roadmap.Md']) {
  test(`auto mode keeps the plan by its name on disk: ${typed} is ROADMAP.md`, async ($, on) => {
    const w = world(on)
    w.files['/tmp/ROADMAP.md'] = '- [ ] a step'
    await started($, w, `auto ${typed}`)
    expect(runOf(w)?.plan).toBe('ROADMAP.md')
    expect(w.submitted.length).toBe(1)
    // Every prompt names the one plan, in the one case
    expect(w.submitted[0]).toContain('ROADMAP.md')
    expect(w.submitted[0]).not.toMatch(/roadmap\.md|ROADMAP\.MD|Roadmap\.Md/)
  })
}

for (const typed of ['PLAN.md', 'plan.MD', 'Plan.md']) {
  test(`ultra pace keeps the plan by its name on disk too: ${typed} is PLAN.md`, async ($, on) => {
    const w = world(on)
    w.files['/tmp/PLAN.md'] = GOAL
    await started($, w, `ultra ${typed}`)
    expect(runOf(w)?.plan).toBe('PLAN.md')
    expect(w.submitted.length).toBe(1)
    expect(w.submitted[0]).toContain('PLAN.md')
    expect(w.submitted[0]).not.toMatch(/plan\.MD|Plan\.md|plan\.md/)
  })
}

test('a folder in the path is named as it is on disk', async ($, on) => {
  const w = world(on)
  w.files['/tmp/docs/Plan.md'] = '- [ ] a step'
  await started($, w, 'auto DOCS/plan.md')
  expect(runOf(w)?.plan).toBe('docs/Plan.md')
})

test('an absolute path keeps its folders and takes the file as it is on disk', async ($, on) => {
  const w = world(on)
  w.files['/tmp/ROADMAP.md'] = '- [ ] a step'
  await started($, w, 'auto /tmp/roadmap.md')
  expect(runOf(w)?.plan).toBe('/tmp/ROADMAP.md')
})

test('ultra pace on a file that is not there says so, not that it has no goal', async ($, on) => {
  const w = world(on)
  await start($)
  await pace($, 'ultra PLAN.md')
  await w.clock.advance(1)
  refused(w, /No such plan file: PLAN\.md/)
  expect(w.toasts.some(t => t.includes('## Goal'))).toBe(false)
})

test('a file that is there with no goal is still the goal\'s refusal, by its real name', async ($, on) => {
  const w = world(on)
  w.files['/tmp/PLAN.md'] = '- [ ] a step'
  await start($)
  await pace($, 'ultra plan.md')
  await w.clock.advance(1)
  refused(w, /PLAN\.md has no ## Goal/)
})
