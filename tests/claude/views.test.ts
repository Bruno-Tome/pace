import { expect, test } from 'claude-code/testing'

import { planFiles } from '../../testing/planfixture.ts'
import { world } from './world.ts'

const TMUX = { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%3' }

/** What focusing a pane runs: its window, the pane, the client */
const focus = (pane: string) => [['tmux', 'select-window', '-t', pane], ['tmux', 'select-pane', '-t', pane], ['tmux', 'switch-client', '-t', pane]]
const splits = (runs: string[][]) => runs.filter(r => r[1] === 'split-window')
const focused = (runs: string[][]) => runs.filter(r => r[1] === 'select-pane').map(r => r.at(-1))

const start = async ($: any) => { await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any) }
const pace = async ($: any, args: string) => { await $.command.run({ command: 'pace', args } as any) }

test('the viewer /pace opens in tmux carries @pace_view, the key of this session\'s charts', async ($, on) => {
  const { runs, panes } = world(on, TMUX)
  await start($)
  await pace($, '')
  expect(runs).toContainEqual(['tmux', 'set-option', '-p', '-t', '%7', '@pace_view', 'viewer:session-a'])
  expect([...panes]).toEqual([['%7', 'viewer:session-a']])
})

test('/pace again finds the viewer by its option and focuses it, opening no second split', async ($, on) => {
  const { runs, toasts } = world(on, TMUX)
  await start($)
  await pace($, '')
  expect(focused(runs)).toEqual([])
  await pace($, '')
  expect(splits(runs)).toHaveLength(1)
  for (const c of focus('%7')) expect(runs).toContainEqual(c)
  expect(toasts.at(-1)).toBe('Pace is already open in a tmux split')
})

test('a viewer opened before this process began is found by its option, not by what the process remembers', async ($, on) => {
  const { runs, panes, toasts } = world(on, TMUX)
  panes.set('%9', 'viewer:session-a')
  await start($)
  await pace($, 'split')
  expect(splits(runs)).toEqual([])
  expect(focused(runs)).toEqual(['%9'])
  expect(toasts.at(-1)).toBe('Pace is already open in a tmux split')
})

test('a viewer that was closed is opened again, and marked', async ($, on) => {
  const { runs, panes } = world(on, TMUX)
  await start($)
  await pace($, '')
  panes.delete('%7')
  await pace($, '')
  expect(splits(runs)).toHaveLength(2)
  expect(focused(runs)).toEqual([])
  expect([...panes]).toEqual([['%8', 'viewer:session-a']])
})

test('another session\'s viewer is not this session\'s: its charts are drawn from its own state', async ($, on) => {
  const { runs, panes } = world(on, TMUX)
  panes.set('%9', 'viewer:session-b')
  await start($)
  await pace($, '')
  expect(splits(runs)).toHaveLength(1)
  expect(focused(runs)).toEqual([])
  expect([...panes].map(([, view]) => view)).toEqual(['viewer:session-b', 'viewer:session-a'])
})

test('activity and the fleet are one for every session: one already open is focused whoever asks', async ($, on) => {
  const { runs, panes, toasts } = world(on, TMUX)
  panes.set('%9', 'activity')
  panes.set('%10', 'panel')
  await start($)
  await pace($, 'activity')
  await pace($, 'fleet')
  expect(splits(runs)).toEqual([])
  expect(focused(runs)).toEqual(['%9', '%10'])
  expect(toasts).toContain('Activity is already open in a tmux split')
  expect(toasts).toContain('Fleet is already open in a tmux split')
})

test('activity and the fleet, when none is open, are opened marked with their own keys', async ($, on) => {
  const { runs, panes, toasts } = world(on, TMUX)
  await start($)
  await pace($, 'activity')
  await pace($, 'fleet')
  expect(splits(runs)).toHaveLength(2)
  expect([...panes]).toEqual([['%7', 'activity'], ['%8', 'panel']])
  expect(toasts).toContain('Activity opened in a tmux split; q there closes it')
  expect(toasts).toContain('Fleet opened in a tmux split; q there closes it')
})

test('the plan\'s timeline in a sidebar is found again too, by this session\'s key', async ($, on) => {
  const { runs, files, panes } = world(on, TMUX)
  for (const [p, text] of Object.entries(planFiles({ steps: ['Write CI'] }))) files['/tmp/' + p] = text
  await start($)
  await pace($, 'plan')
  expect([...panes]).toEqual([['%7', 'plan:session-a']])
  await pace($, 'plan')
  expect(splits(runs)).toHaveLength(1)
  expect(focused(runs)).toEqual(['%7'])
  panes.delete('%7')
  await pace($, 'plan')
  expect(splits(runs)).toHaveLength(2)
})