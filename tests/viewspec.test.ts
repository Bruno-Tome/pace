import { describe, expect, test } from 'claude-code/testing'

import { paceViewOf, splitKeyOf, viewKey } from '../core/viewspec.ts'

describe('what /pace opens', () => {
  test('the harness\'s charts alone; its band, or the fleet, by name', () => {
    expect(paceViewOf('', 'codex', 't4')).toEqual({ view: 'pane', provider: 'codex' })
    expect(paceViewOf('band', 'codex', 't4')).toEqual({ view: 'band', terminal: 't4' })
    expect(paceViewOf('fleet', 'claude', 't4')).toEqual({ view: 'panel' })
    expect(paceViewOf('activity', 'claude', 't4')).toEqual({ view: 'activity' })
  })

  test('pane and window open the charts too: a view the terminal shows goes through it first', () => {
    expect(paceViewOf('pane', 'claude', 't4')).toEqual({ view: 'pane', provider: 'claude' })
    expect(paceViewOf('window', 'codex', 't4')).toEqual({ view: 'pane', provider: 'codex' })
  })

  test('nothing for an argument that is not a view', () => {
    expect(paceViewOf('auto plan.md', 'claude', 't4')).toBeNull()
  })
})

describe('a view that may already be open', () => {
  test('each view has one key: a harness\'s charts, an agent\'s band, the fleet', () => {
    expect(viewKey({ view: 'pane', provider: 'codex' })).toBe('pane:codex')
    // Two accounts on one provider are two panes
    expect(viewKey({ view: 'pane', provider: 'codex', account: '1233abcd5678ef90' })).toBe('pane:codex:1233abcd5678ef90')
    expect(paceViewOf('', 'codex', 't4', '1233abcd5678ef90')).toEqual({ view: 'pane', provider: 'codex', account: '1233abcd5678ef90' })
    expect(viewKey({ view: 'band', terminal: 't8' })).toBe('band:t8')
    expect(viewKey({ view: 'panel' })).toBe('panel')
    expect(viewKey({ view: 'activity' })).toBe('activity')
  })
})

describe('the key a tmux split carries while it shows a view', () => {
  test('the fleet and activity are one for every session: one open serves them all', () => {
    expect(splitKeyOf('fleet', 's1')).toBe('panel')
    expect(splitKeyOf('fleet', 's2')).toBe('panel')
    expect(splitKeyOf('activity', 's1')).toBe('activity')
  })

  test('the charts, the band and the plan are one session\'s: another session\'s is not found for this one', () => {
    expect(splitKeyOf('pane', 's1')).toBe('pane:s1')
    expect(splitKeyOf('band', 's1')).toBe('band:s1')
    expect(splitKeyOf('plan', 's1')).toBe('plan:s1')
    expect(splitKeyOf('pane', 's2')).not.toBe(splitKeyOf('pane', 's1'))
  })

  test('a session id with a space, a tab or a colon is made safe: the listing is tab-separated', () => {
    expect(splitKeyOf('pane', 'a b\tc:d')).toBe('pane:a_b_c_d')
  })
})
