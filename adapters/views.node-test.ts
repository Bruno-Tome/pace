// The views a Node bridge opens in a tmux split (ACP, Hermes), against a tmux of the test's own: opened once, marked with the view it shows, and found again
// by that mark. Run by Node: `node --test adapters/views.node-test.ts`; not a *.test.ts, which Claude Code would load and cannot.

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { fakeTmux, type FakeTmux } from '../testing/fake-tmux.ts'
import type { PaceView } from '../core/api.ts'
import type { PaceFeed } from '../core/host.ts'
import { openView, type ViewContext } from './views.ts'

const NOW = Date.now()

/** Pace's view of one session, opened as a bridge opens it: on tmux's fake, in a home of the test's own */
function opener(session: string, tmux: FakeTmux) {
  const feed: PaceFeed = { version: 1, host: 'hermes', provider: 'codex', session, cwd: '/work/api', at: NOW, snapshot: { samples: [], prompts: [], cache: null, noCache: true } }
  const home = mkdtempSync(join(tmpdir(), 'pace-views-'))
  const c: ViewContext = { home, feed, feedPath: join(home, 'feed.json'), hostName: 'Hermes', others: () => [] }
  return (view: PaceView) => {
    const was = { PATH: process.env.PATH, FAKE_TMUX_DIR: process.env.FAKE_TMUX_DIR }
    Object.assign(process.env, tmux.env)
    try { return openView(c, { kind: 'open', view, surface: 'split' }) } finally { Object.assign(process.env, was) }
  }
}

const splits = (t: FakeTmux) => t.calls().filter(c => c[0] === 'split-window')
const focused = (t: FakeTmux) => t.calls().filter(c => c[0] === 'select-pane').map(c => c.at(-1))

describe('a view a Node bridge opens in a tmux split', () => {
  test('carries @pace_view, the key of this session\'s charts, and says where it opened', () => {
    const tmux = fakeTmux()
    expect(opener('h1', tmux)('pane')).toBe('Pace opened in a tmux split; q there closes it')
    expect(splits(tmux).length).toBe(1)
    expect(tmux.calls().map(c => c.join(' '))).toContain('set-option -p -t %20 @pace_view pane:h1')
    expect(tmux.panes()).toEqual([['%20', 'pane:h1']])
  })

  test('is found by its mark the next time and brought to the front, opening no second split', () => {
    const tmux = fakeTmux()
    const open = opener('h1', tmux)
    open('pane')
    expect(open('pane')).toBe('Pace is already open in a tmux split')
    expect(splits(tmux).length).toBe(1)
    expect(tmux.calls().filter(c => ['select-window', 'select-pane', 'switch-client'].includes(c[0]!))).toEqual([
      ['select-window', '-t', '%20'], ['select-pane', '-t', '%20'], ['switch-client', '-t', '%20'],
    ])
  })

  test('that was closed is opened again, and marked', () => {
    const tmux = fakeTmux()
    const open = opener('h1', tmux)
    open('pane')
    tmux.close('%20')
    expect(open('pane')).toBe('Pace opened in a tmux split; q there closes it')
    expect(splits(tmux).length).toBe(2)
    expect(tmux.panes()).toEqual([['%21', 'pane:h1']])
  })

  test('is not another session\'s: its charts and its band are drawn from its own feed', () => {
    const tmux = fakeTmux()
    tmux.seed('%30', 'pane:h2')
    tmux.seed('%31', 'band:h2')
    const open = opener('h1', tmux)
    open('pane')
    open('band')
    expect(splits(tmux).length).toBe(2)
    expect(focused(tmux)).toEqual([])
  })

  test('the fleet and activity are one for every session: the one open is focused', () => {
    const tmux = fakeTmux()
    tmux.seed('%30', 'panel')
    tmux.seed('%31', 'activity')
    const open = opener('h1', tmux)
    expect(open('fleet')).toBe('Pace is already open in a tmux split')
    expect(open('activity')).toBe('Pace is already open in a tmux split')
    expect(splits(tmux)).toEqual([])
    expect(focused(tmux)).toEqual(['%30', '%31'])
  })

  test('opened for the fleet, it runs bin/fleet.ts and carries the fleet\'s key', () => {
    const tmux = fakeTmux()
    opener('h1', tmux)('fleet')
    expect(tmux.panes()).toEqual([['%20', 'panel']])
    const split = tmux.calls().find(c => c[0] === 'split-window')!
    expect(split.at(-1)).toContain('bin/fleet.ts')
    expect(split.at(-1)).not.toContain('--fleet')
  })
})