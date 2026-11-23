import { describe, expect, test } from 'claude-code/testing'

import { paceViewOf, viewKey } from '../core/viewspec.ts'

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
