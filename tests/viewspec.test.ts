import { describe, expect, test } from 'claude-code/testing'

import { hostKeyOf, splitKeyOf, splitOf } from '../core/view/viewspec.ts'

describe('the key a tmux split carries while it shows a view', () => {
  test('the fleet and activity are one for every session: one open serves them all', () => {
    expect(splitKeyOf('fleet', 's1')).toBe('panel')
    expect(splitKeyOf('fleet', 's2')).toBe('panel')
    expect(splitKeyOf('activity', 's1')).toBe('activity')
  })

  test('the charts, the band and the plan are one session\'s: another session\'s is not found for this one', () => {
    // The charts of one session are Claude Code's viewer: its key says so, so it is never a harness's pane
    expect(splitKeyOf('pane', 's1')).toBe('viewer:s1')
    expect(splitKeyOf('band', 's1')).toBe('band:s1')
    expect(splitKeyOf('plan', 's1')).toBe('plan:s1')
    expect(splitKeyOf('pane', 's2')).not.toBe(splitKeyOf('pane', 's1'))
  })

  test('a session id with a space, a tab or a colon is made safe: the listing is tab-separated', () => {
    expect(splitKeyOf('pane', 'a b\tc:d')).toBe('viewer:a_b_c_d')
  })
})

describe('the key a Node host\'s split carries', () => {
  const who = { session: 's1', provider: 'codex' as const }

  test('the charts are one harness\'s for every session: its provider, and its account when it has one', () => {
    expect(hostKeyOf('pane', who)).toBe('pane:codex')
    expect(hostKeyOf('pane', { ...who, session: 's2' })).toBe('pane:codex')
    expect(hostKeyOf('pane', { ...who, account: '1233abcd5678ef90' })).toBe('pane:codex:1233abcd5678ef90')
  })

  test('the rest as every host has them: the band and the plan one session\'s, the fleet and activity everyone\'s', () => {
    expect(hostKeyOf('band', who)).toBe('band:s1')
    expect(hostKeyOf('plan', who)).toBe('plan:s1')
    expect(hostKeyOf('fleet', who)).toBe('panel')
    expect(hostKeyOf('activity', who)).toBe('activity')
  })

  test('a harness\'s pane is never found for a session\'s viewer, or the reverse, even for a session named as a harness', () => {
    expect(hostKeyOf('pane', who)).toBe('pane:codex')
    expect(splitKeyOf('pane', 'codex')).toBe('viewer:codex')
    expect(hostKeyOf('pane', { session: 'codex', provider: 'codex' })).not.toBe(splitKeyOf('pane', 'codex'))
  })
})

describe('where a view\'s split goes', () => {
  test('the band is short and under the session; every other view is beside it, 64 columns wide', () => {
    expect(splitOf('band')).toEqual({ direction: 'down', size: '8' })
    for (const view of ['pane', 'fleet', 'activity', 'plan'] as const) expect(splitOf(view)).toEqual({ direction: 'right', size: '64' })
  })
})
