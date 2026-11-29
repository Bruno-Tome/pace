import { describe, expect, test } from 'claude-code/testing'

import { VIEWS } from '../core/view/registry.ts'
import { bandLines, fleetLines, paneLayout, paneLines } from '../core/view.ts'
import type { Feed } from '../core/view.ts'
import type { PaceView } from '../core/view/viewspec.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const H = 3600_000
const FEED: Feed = {
  samples: [{ at: NOW, quotas: { five_hour: { percent: 60, resetsAt: NOW + 2 * H } } }],
  prompts: [NOW - 60_000],
  at: NOW,
  cache: null,
  plan: { name: 'PLAN.md', steps: [{ text: 'First', state: 'next', section: null }] },
}
const text = (lines: readonly (readonly { t: string }[])[]) => lines.map(l => l.map(s => s.t).join('')).join('\n')

describe('the view registry', () => {
  test('every view pace opens is registered, under its own name', () => {
    const names: PaceView[] = ['pane', 'band', 'fleet', 'plan', 'activity']
    expect(Object.keys(VIEWS).sort()).toEqual([...names].sort())
    for (const n of names) expect(VIEWS[n].name).toBe(n)
  })

  test('a registered view draws what its own function draws', () => {
    expect(text(VIEWS.band.draw({ feed: FEED }, NOW, 100, 40))).toBe(text(bandLines(FEED, NOW, 100)))
    expect(text(VIEWS.pane.draw({ feed: FEED }, NOW, 100, 40))).toBe(text(paneLines(FEED, NOW, paneLayout(100))))
    expect(text(VIEWS.fleet.draw({ feed: FEED, fleet: [] }, NOW, 100, 40))).toBe(text(fleetLines([], NOW, 100)))
    expect(VIEWS.plan.draw({ feed: FEED }, NOW, 100, 40).length).toBeGreaterThan(0)
  })

  test('a view without its input draws nothing instead of throwing', () => {
    expect(VIEWS.activity.draw({ feed: FEED }, NOW, 100, 40)).toEqual([])
    expect(VIEWS.plan.draw({ feed: { ...FEED, plan: undefined } }, NOW, 100, 40)).toEqual([])
  })
})
