// The window's own keys for the run dashboard (core/view/screen.ts press, core/view/rundash.ts): c opens the run's config, captured at its start. No /pace
// command: these keys are the window's, as the numbers that focus a chart are.

import { describe, expect, test } from 'claude-code/testing'

import { stepsOfPlan } from '../core/plan/planread.ts'
import { press, screenOf, type Feed } from '../core/view/screen.ts'
import { planOf } from '../testing/planfixture.ts'

const NOW = Date.UTC(2026, 10, 30, 12)
const plain = (t: string) => t.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')

const ULTRA = {
  goal: 'Ship the dashboard.', check: 'sh scripts/goal-check.sh', phase: 'work', models: { floor: 'sonnet', ceiling: 'opus' }, finish: 'pace',
  gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }, sinceReview: 1, quietReviews: 0, checkFails: 0, headroomStreak: 0,
}
const POLICY = { reviewEvery: 4, checkFailLimit: 5, subagents: { allowed: true, max: 2, model: 'sonnet' }, effort: { floor: 'low', ceiling: 'high' }, git: { commit: 'per-step', push: 'never' }, overrides: ['turns 300'] }

const FEED = {
  at: NOW, samples: [], prompts: [], cache: null,
  auto: {
    plan: '.pace/plan.json', turns: 28, max: 300, ultra: ULTRA,
    run: { v: 1, mode: 'ultra', ultra: ULTRA, plan: '.pace/plan.json', phase: 'running', turns: 28, max: 300, turn: null, ticked: false, sent: false, stalls: 0, wait: null, waitSeq: 0, wake: null, block: null, check: null, reviews: 0, done: 12, total: 31, step: 'Draw', policy: POLICY },
  },
} as unknown as Feed

describe('key c: the run config', () => {
  test('opens and closes the config, and esc closes it', () => {
    const open = press({}, 'c', FEED).ui
    expect(open.open).toBe('config')
    expect(press(open, 'c', FEED).ui.open).toBeUndefined()
    expect(press(open, '\x1b', FEED).ui.open).toBeUndefined()
  })

  test('says the push and the ref the run may merge into, when its plan allows them', () => {
    const f = structuredClone(FEED) as any
    f.auto.run.policy.git = { commit: 'per-step', push: 'branch', merge: { into: 'release/2' } }
    expect(plain(screenOf(f, NOW, 120, 80, { open: 'config' }).text)).toContain('commit per-step · push branch · merge into release/2')
  })

  test('lists what the run captured at its start, each from its policy, and says a plan edit changes nothing for it', () => {
    const text = plain(screenOf(FEED, NOW, 120, 80, { open: 'config' }).text)
    for (const said of ['floor sonnet', 'main opus', 'ceiling opus', 'low..high', 'up to 2 on sonnet', 'every 4 steps', '5 failed checks in a row', 'commit per-step', 'push never', 'finish: pace', 'turns 300', 'a plan edit changes nothing'])
      expect(text).toContain(said)
  })

  test('is closed by default, and the bar names the key while a run is on', () => {
    const text = plain(screenOf(FEED, NOW, 120, 80, {}).text)
    expect(text).not.toContain('a plan edit changes nothing')
    expect(text).toContain('[c] config')
  })
})

describe('key e: the steps', () => {
  const STEPS = [
    { text: 'Write the ADR', state: 'done', section: null, commit: 'b977276' },
    { text: 'Draw the summary', state: 'now', section: null },
    { text: 'Port the band', state: 'next', section: null, id: 'band', agent: { where: 'fleet', use: 'impl' }, by: 'fleet impl (codex)' },
    { text: 'Try it live', state: 'next', section: null, owner: 'user' },
    { text: 'Review', state: 'next', section: null, by: 'subagent on sonnet' },
  ]
  const feed = (over: Record<string, unknown> = {}) => ({ ...FEED, plan: { name: '.pace/plan.json', steps: STEPS }, auto: { ...(FEED.auto as object), run: { ...((FEED.auto as any).run), ...over } } }) as unknown as Feed

  test('opens and closes the steps, and esc closes them; s is still burst', () => {
    const open = press({}, 'e', feed()).ui
    expect(open.open).toBe('steps')
    expect(press(open, 'e', feed()).ui.open).toBeUndefined()
    expect(press(open, '\x1b', feed()).ui.open).toBeUndefined()
    expect(press({}, 's', feed()).send).toBe('auto burst')
  })

  test('lists each step with its state, its owner or agent, and the commit it was ticked at', () => {
    const text = plain(screenOf(feed(), NOW, 120, 80, { open: 'steps' }).text)
    expect(text).toMatch(/✔ +1 +Write the ADR.*b977276/)
    expect(text).toMatch(/◉ +2 +Draw the summary.*under way/)
    expect(text).toMatch(/3 +Port the band.*fleet impl \(codex\)/)
    expect(text).toMatch(/4 +Try it live.*you/)
    expect(text).toMatch(/5 +Review.*subagent on sonnet/)
  })

  test('a step at the fleet says it waits on the agent, then that it is being verified', () => {
    const asked = plain(screenOf(feed({ fleet: { step: 'Port the band', id: 'band', use: 'impl', asked: true } }), NOW, 120, 80, { open: 'steps' }).text)
    expect(asked).toMatch(/Port the band.*waiting/)
    const verifying = plain(screenOf(feed({ fleet: { step: 'Port the band', id: 'band', use: 'impl', verify: 'tests', verifying: true } }), NOW, 120, 80, { open: 'steps' }).text)
    expect(verifying).toMatch(/Port the band.*verifying/)
  })

  test('a long plan keeps the step under way in view, folding the steps done long ago', () => {
    const long = Array.from({ length: 40 }, (_, i) => ({ text: 'Step ' + (i + 1), state: i < 30 ? 'done' : i === 30 ? 'now' : 'next', section: null }))
    const text = plain(screenOf({ ...feed(), plan: { name: '.pace/plan.json', steps: long } } as unknown as Feed, NOW, 120, 80, { open: 'steps' }).text)
    expect(text).toContain('Step 31')
    expect(text).not.toMatch(/✔ +1 +Step 1\b/)
    expect(text).toMatch(/\d+ done/)
  })

  test('the plan file gives the view each step\'s owner, its agent in words and its commit', () => {
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.', 'Three.'] }) as any
    plan.steps[1].owner = 'user'
    plan.steps[2].agent = { where: 'subagent', use: null, type: null, model: 'sonnet', effort: null, host: null }
    const run = { steps: { [plan.steps[0].id]: { state: 'done', substeps: {}, done: { at: 1, evidence: 'x', commit: 'abc1234', by: { session: 's', host: 'claude', model: null, agent: null } } } } } as any
    const steps = stepsOfPlan(plan, run)
    expect(steps[0]!.commit).toBe('abc1234')
    expect(steps[1]!.owner).toBe('user')
    expect(steps[2]!.by).toBe('subagent on sonnet')
    expect('agent' in steps[2]!).toBe(false)
  })
})
