// The run in one line (core/view/rundash.ts runLine): the band's modes line and /pace status say the run through it, and the window's summary says its state
// with the same glyph and word, so there is no second copy of the words.

import { describe, expect, test } from 'claude-code/testing'

import { modesLine } from '../core/view/band.ts'
import { runLine, runSummary } from '../core/view/rundash.ts'
import { statusText } from '../core/view/status.ts'

const NOW = Date.UTC(2026, 10, 30, 12)
const text = (segs: readonly { t: string }[] | null) => (segs ?? []).map(s => s.t).join('')

const ULTRA = { goal: 'Ship.', check: null, phase: 'work', models: { floor: 'sonnet', ceiling: 'opus' }, gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }, sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0 }
const auto = (phase: string, over: Record<string, unknown> = {}, ultra = false): any => ({
  plan: '.pace/plan.json', turns: 7, max: 40, ...(ultra ? { ultra: ULTRA } : {}), ...(phase === 'paused' ? { paused: true } : {}),
  run: { phase, done: ultra ? 26 : 5, total: ultra ? 31 : 12, stalls: 0, wait: null, block: null, ...over },
})

describe('the run in one line', () => {
  test('says the mode, the state as a glyph, the steps done of the plan and what it is doing', () => {
    expect(text(runLine(auto('running', {}, true), NOW))).toBe('ultra ▶ 26/31 · work')
    const waiting = auto('waiting', { wait: { id: 'w1', items: [{ kind: 'pr', pr: 412, max: 1800 }], any: false, cleared: {}, at: NOW } })
    expect(text(runLine(waiting, NOW))).toBe("auto ⏳ 5/12 · waiting on PR #412's checks")
    expect(text(runLine(auto('parked', { block: { task: 't3', why: 'which schema?' } }), NOW))).toBe('auto ■ 5/12 · parked on t3')
    expect(text(runLine(auto('paused'), NOW))).toBe('auto ⏸ 5/12 · paused')
    expect(text(runLine(auto('done'), NOW))).toBe('auto ✓ 5/12 · done')
  })

  test('the band says the run through it: a parked run is not drawn as running', () => {
    const band = text(modesLine({ auto: auto('parked', { block: { task: 't3', why: 'which schema?' } }, true) } as any, NOW))
    expect(band).toContain('ultra ■ 26/31 · parked on t3')
    expect(band).not.toContain('▶')
  })

  test('/pace status says it, then the rest', () => {
    const a = auto('waiting', { wait: { id: 'w1', items: [{ kind: 'pr', pr: 412, max: 1800 }], any: false, cleared: {}, at: NOW } })
    expect(statusText(a, { now: NOW }).startsWith("auto ⏳ 5/12 · waiting on PR #412's checks")).toBe(true)
  })

  test("the window's summary says the state with the same glyph and word", () => {
    const head = text(runSummary({ auto: auto('parked', { block: { task: 't3', why: 'x' } }) }, NOW, 90)[0]!)
    expect(head).toContain('■ parked')
  })
})
