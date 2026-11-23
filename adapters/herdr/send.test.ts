import { describe, expect, test } from 'claude-code/testing'

import { openSendPane } from './send.ts'

describe('opening Send work as a pane', () => {
  test('splits the focused pane with the fleet mod\'s Send work, to stay open', () => {
    expect(openSendPane({}, [])).toEqual(['pane.split', { direction: 'right', mod: 'fleet', props: { view: 'send' } }])
  })

  test('focuses the one already open instead', () => {
    expect(openSendPane({ p5: 'send' }, ['p1', 'p5'])).toEqual(['pane.focus', { pane: 'p5' }])
  })

  test('opens another when the one recorded is gone', () => {
    expect(openSendPane({ p5: 'send' }, ['p1'])[0]).toBe('pane.split')
  })
})
