// The plan section: a plan file's title, its goal in a line, done/total and its steps, and under them its last five revisions, newest first, each with its
// date and who made it. The one field the window feed gains is the plan entry's revisions (at most five), read by the host from the plan it already reads.

import { describe, expect, test } from 'claude-code/testing'

import { planInfoOf } from '../core/plan/planread.ts'
import { planText } from '../core/plan/seed.ts'
import { viewLines, plainText } from '../core/run/hostkit.ts'
import { screenOf, type Feed } from '../core/view/screen.ts'
import { planOf } from '../testing/planfixture.ts'

const NOW = Date.UTC(2026, 10, 30, 12)
const plain = (t: string) => t.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')

const plan = planOf({ title: 'The run dashboard', goal: 'The window draws the run.', doneWhen: ['drawn'], steps: ['One.', 'Two.', 'Three.'] }) as any
plan.revisions = Array.from({ length: 7 }, (_, i) => ({ at: '2026-11-' + String(20 + i), by: i % 2 ? 'model' : 'user', text: 'Revision ' + (i + 1) }))
const TEXT = planText(plan)

describe('the plan section', () => {
  test('reads the title, the goal and the last five revisions, newest first', () => {
    const info = planInfoOf(TEXT)!
    expect(info.title).toBe('The run dashboard')
    expect(info.goal).toBe('The window draws the run.')
    expect(info.revisions.map(r => r.text)).toEqual(['Revision 7', 'Revision 6', 'Revision 5', 'Revision 4', 'Revision 3'])
    expect(info.revisions[0]).toEqual({ at: '2026-11-26', by: 'user', text: 'Revision 7' })
    expect(planInfoOf('not json')).toBe(null)
  })

  test('the window draws the title, the goal, the progress and the steps, and the revisions under them', () => {
    const info = planInfoOf(TEXT)!
    const steps = [{ text: 'One.', state: 'done', section: null }, { text: 'Two.', state: 'now', section: null }, { text: 'Three.', state: 'next', section: null }]
    const feed = { at: NOW, samples: [], prompts: [], cache: null, plan: { name: '.pace/plan.json', steps, ...info } } as unknown as Feed
    const text = plain(screenOf(feed, NOW, 120, 80).text)
    expect(text).toContain('The run dashboard')
    expect(text).toContain('The window draws the run.')
    expect(text).toContain('1 of 3')
    expect(text).toContain('Revisions')
    expect(text).toMatch(/2026-11-26 +user +Revision 7/)
    expect(text.indexOf('Revision 7')).toBeLessThan(text.indexOf('Revision 6'))
    expect(text).not.toContain('Revision 2')
  })

  test('a Node host draws the same section from the plan text it reads', () => {
    const feed = { v: 1, snapshot: { samples: [], prompts: [], cache: null, auto: null } } as any
    const text = plainText(viewLines('plan', { feed, others: [], now: NOW, cols: 100, plans: [{ plan: '.pace/plan.json', text: TEXT, run: '' }] } as any))
    expect(text).toContain('The run dashboard')
    expect(text).toContain('Revision 7')
    expect(text).not.toContain('Revision 2')
  })
})

test('with an ultra run on the plan the goal is said by the summary and the timeline, not a third time by the section', () => {
  const info = planInfoOf(TEXT)!
  const steps = [{ text: 'One.', state: 'done', section: null }, { text: 'Two.', state: 'now', section: null }]
  const ultra = { goal: 'The window draws the run.', check: null, phase: 'work', models: { floor: 'sonnet', ceiling: 'opus' }, gear: { model: 'opus', effort: 'high', subagents: 1, subagentModel: null, fanout: false }, sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0 }
  const feed = { at: NOW, samples: [], prompts: [], cache: null, plan: { name: '.pace/plan.json', steps, ...info }, auto: { plan: '.pace/plan.json', turns: 2, max: 40, ultra } } as unknown as Feed
  const text = plain(screenOf(feed, NOW, 120, 90).text)
  expect(text.split('The window draws the run.').length - 1).toBe(2)
})
