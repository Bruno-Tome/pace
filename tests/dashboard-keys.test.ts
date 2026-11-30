// The window's own keys for the run dashboard (core/view/screen.ts press, core/view/rundash.ts): c opens the run's config, captured at its start. No /pace
// command: these keys are the window's, as the numbers that focus a chart are.

import { describe, expect, test } from 'claude-code/testing'

import { press, screenOf, type Feed } from '../core/view/screen.ts'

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

  test('lists what the run captured at its start, each from its policy, and says a plan edit changes nothing for it', () => {
    const text = plain(screenOf(FEED, NOW, 120, 80, { open: 'config' }).text)
    for (const said of ['floor sonnet', 'main opus', 'ceiling opus', 'effort low..high', 'up to 2 on sonnet', 'every 4 steps', '5 failed checks in a row', 'commit per-step', 'push never', 'finish: pace', 'turns 300', 'a plan edit changes nothing'])
      expect(text).toContain(said)
  })

  test('is closed by default, and the bar names the key while a run is on', () => {
    const text = plain(screenOf(FEED, NOW, 120, 80, {}).text)
    expect(text).not.toContain('a plan edit changes nothing')
    expect(text).toContain('[c] config')
  })
})
