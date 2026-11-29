import { describe, expect, test } from 'claude-code/testing'

import type { PaceFeed } from '../core/pacing/host.ts'
import {
  agentOptionOf, agentStatusOf, commandLine, paneOfEnv, focusCommands, listPanesCommand, PANE_FORMAT, paneExistsCommand, killPaneCommand, parsePanes,
  setOptionCommand, shellQuote, splitCommand, viewPaneOf, VIEW_OPTION, windowCommand,
} from '../core/fleet/tmux.ts'

const NOW = 1_000_000_000_000
const TAB = '\t'
/** A pane as `list-panes -F PANE_FORMAT` prints it, on made-up values */
const line = (id: string, cwd: string, title: string, agent = '', view = '', win = '@1', session = 'main', dead = '0') => [id, cwd, title, agent, view, win, session, dead].join(TAB)

describe('the pane a session runs in', () => {
  test('is $TMUX_PANE when it names a pane, and nothing else: no tmux, an empty value or another tool\'s terminal id', () => {
    expect(paneOfEnv('%12')).toBe('%12')
    expect(paneOfEnv(undefined)).toBeUndefined()
    expect(paneOfEnv('')).toBeUndefined()
    expect(paneOfEnv('t5')).toBeUndefined()
    expect(paneOfEnv('%3; rm -rf x')).toBeUndefined()
  })
})

describe('a view found again', () => {
  // The claude pane, the viewer pace opened for it, and the activity view, as `list-panes` lists them
  const panes = parsePanes([line('%1', '/r/a', 'claude'), line('%7', '/r/a', 'pace', '', 'pane:s1'), line('%8', '/r/a', 'pace', '', 'activity')].join('\n'))

  test('is the pane whose @pace_view is the view\'s key', () => {
    expect(VIEW_OPTION).toBe('@pace_view')
    expect(viewPaneOf(panes, 'pane:s1')?.id).toBe('%7')
    expect(viewPaneOf(panes, 'activity')?.id).toBe('%8')
  })

  test('is none when no pane carries the key, a key that is only a prefix of another\'s, or none at all', () => {
    expect(viewPaneOf(panes, 'pane:s2')).toBeUndefined()
    expect(viewPaneOf(panes, 'pane:s')).toBeUndefined()
    // %1 has no view option: an empty key must not find it
    expect(viewPaneOf(panes, '')).toBeUndefined()
    expect(viewPaneOf([], 'activity')).toBeUndefined()
  })

  test('is never a pane whose program ended: focusing it would show a dead pane, and /pace would say the view is open', () => {
    const gone = line('%6', '/r/a', 'pace', '', 'pane:s3', '@1', 'main', '1')
    const alive = line('%7', '/r/a', 'pace', '', 'pane:s3')
    expect(viewPaneOf(parsePanes(gone), 'pane:s3')).toBeUndefined()
    expect(viewPaneOf(parsePanes([gone, alive].join('\n')), 'pane:s3')?.id).toBe('%7')
  })
})

describe('the commands pace runs in tmux', () => {
  test('a split: beside or below, the size, which pane it is beside, detached, its pane id printed, then what it runs', () => {
    expect(splitCommand({ direction: 'right', size: '45%', beside: '%3', detached: true, print: true, run: 'exec viewer' })).toEqual(
      ['tmux', 'split-window', '-h', '-d', '-l', '45%', '-t', '%3', '-P', '-F', '#{pane_id}', 'exec viewer'])
    expect(splitCommand({ direction: 'down', run: 'x' })).toEqual(['tmux', 'split-window', '-v', 'x'])
    expect(splitCommand({ direction: 'right', size: '64', run: 'x' })).toEqual(['tmux', 'split-window', '-h', '-l', '64', 'x'])
  })

  test('a window: named, in a folder, the program and its arguments as separate arguments, never one string', () => {
    expect(windowCommand({ name: 'work', cwd: '/r/a', argv: ['claude', 'fix the tests; rm -rf x'], detached: true, print: true })).toEqual(
      ['tmux', 'new-window', '-d', '-n', 'work', '-c', '/r/a', '-P', '-F', '#{pane_id}', 'claude', 'fix the tests; rm -rf x'])
    expect(windowCommand({ name: 'w', cwd: '/r', argv: ['codex'] })).toEqual(['tmux', 'new-window', '-n', 'w', '-c', '/r', 'codex'])
  })

  test('a window in a session of tmux the fleet names: the session\'s name and a colon, so that a name with a dot or a digit is not read as a window', () => {
    expect(windowCommand({ name: 'w', cwd: '/r', argv: ['codex'], session: 'agents' })).toEqual(['tmux', 'new-window', '-t', 'agents:', '-n', 'w', '-c', '/r', 'codex'])
    expect(windowCommand({ name: 'w', cwd: '/r', argv: ['codex'], session: '0' })).toEqual(['tmux', 'new-window', '-t', '0:', '-n', 'w', '-c', '/r', 'codex'])
  })

  test('a pane option is set on one pane', () => {
    expect(setOptionCommand('%3', '@pace_view', 'pane:claude')).toEqual(['tmux', 'set-option', '-p', '-t', '%3', '@pace_view', 'pane:claude'])
  })

  test('focusing a pane selects its window and the pane, and brings its client to it', () => {
    expect(focusCommands('%3')).toEqual([
      ['tmux', 'select-window', '-t', '%3'],
      ['tmux', 'select-pane', '-t', '%3'],
      ['tmux', 'switch-client', '-t', '%3'],
    ])
  })

  test('asking whether a pane is there, and closing it', () => {
    expect(paneExistsCommand('%3')).toEqual(['tmux', 'display-message', '-p', '-t', '%3', '#{pane_id}'])
    expect(killPaneCommand('%3')).toEqual(['tmux', 'kill-pane', '-t', '%3'])
  })

  test('a command line for tmux to run quotes every word: a space, a quote or a semicolon never splits one', () => {
    expect(shellQuote('plain')).toBe("'plain'")
    expect(shellQuote("it's")).toBe("'it'\\''s'")
    expect(commandLine(['node', '/p a/th.ts', 'a;b', '$(x)'])).toBe("'node' '/p a/th.ts' 'a;b' '$(x)'")
  })
})

describe('listing the panes', () => {
  test('asks for every pane of every session, in the format the parse reads', () => {
    expect(listPanesCommand()).toEqual(['tmux', 'list-panes', '-a', '-F', PANE_FORMAT])
    for (const f of ['#{pane_id}', '#{pane_current_path}', '#{pane_title}', '#{@brnt_agent}', '#{@pace_view}', '#{pane_dead}']) expect(PANE_FORMAT).toContain(f)
  })

  test('each pane once, whatever its window is linked into twice; blank and broken lines skipped', () => {
    const out = [
      line('%1', '/work/a', 'claude', 'state=working:app=claude-code', 'band:%1', '@1', 'main'),
      line('%2', '/work/b', 'codex'),
      line('%1', '/work/a', 'claude', 'state=working:app=claude-code', 'band:%1', '@1', 'other'),
      '',
      'not a pane',
      '%4\t/work/c',
    ].join('\n')
    expect(parsePanes(out)).toEqual([
      { id: '%1', cwd: '/work/a', title: 'claude', agent: 'state=working:app=claude-code', view: 'band:%1', window: '@1', session: 'main', dead: false },
      { id: '%2', cwd: '/work/b', title: 'codex', agent: '', view: '', window: '@1', session: 'main', dead: false },
      { id: '%4', cwd: '/work/c', title: '', agent: '', view: '', window: '', session: '', dead: false },
    ])
  })

  test('a pane whose program ended is listed as dead: tmux keeps it under remain-on-exit', () => {
    const [alive, gone] = parsePanes([line('%1', '/work/a', 'claude'), line('%2', '/work/a', 'claude', 'state=done', '', '@1', 'main', '1')].join('\n'))
    expect(alive!.dead).toBe(false)
    expect(gone!.dead).toBe(true)
  })
})

describe('what a pane\'s agent says of itself', () => {
  test('@brnt_agent is key=value pairs joined by colons: the state, the app and the pid; the host is never kept', () => {
    const r = agentOptionOf('state=done:app=claude-code:pid=2408:host=made-up-host')
    expect(r).toEqual({ state: 'done', app: 'claude-code', pid: 2408 })
    expect('host' in r).toBe(false)
  })

  test('unknown keys, a state pace does not draw, a pid that is no number and a word with no = are ignored', () => {
    expect(agentOptionOf('state=sleeping:colour=red:pid=x:stray:app=codex')).toEqual({ app: 'codex' })
    expect(agentOptionOf('')).toEqual({})
    expect(agentOptionOf('state=blocked')).toEqual({ state: 'blocked' })
  })
})

describe('an agent\'s status from its pane', () => {
  const pane = (agent: string, id = '%1') => ({ id, cwd: '/w', title: '', agent, view: '', window: '@1', session: 's', dead: false })
  const feed = (terminal: string, over: Partial<PaceFeed['snapshot']> = {}, at = NOW): PaceFeed => ({
    version: 1, host: 'claude', provider: 'claude', session: 's', cwd: '/w', at, terminal,
    snapshot: { samples: [], prompts: [], cache: null, ...over },
  })

  test('what the pane says first', () => {
    expect(agentStatusOf(pane('state=blocked'), [feed('%1', { prompts: [NOW - 5_000] })], NOW)).toBe('blocked')
  })

  test('with no word from the pane, the agent\'s own feed: working while it is prompted or replying, idle after a quiet minute or two', () => {
    expect(agentStatusOf(pane(''), [feed('%1', { prompts: [NOW - 30_000] })], NOW)).toBe('working')
    expect(agentStatusOf(pane(''), [feed('%1', { prompts: [NOW - 600_000], spend: [{ t: NOW - 20_000, id: 'a', usd: 1 }] })], NOW)).toBe('working')
    expect(agentStatusOf(pane(''), [feed('%1', { prompts: [NOW - 600_000], spend: [{ t: NOW - 300_000, id: 'a', usd: 1 }] })], NOW)).toBe('idle')
    expect(agentStatusOf(pane(''), [feed('%1')], NOW)).toBe('idle')
  })

  test('the newest feed of the pane is the one read, and another pane\'s feed is no one\'s', () => {
    const old = feed('%1', { prompts: [NOW - 30_000] }, NOW - 500_000)
    const fresh = feed('%1', { prompts: [NOW - 900_000] }, NOW)
    expect(agentStatusOf(pane(''), [old, fresh], NOW)).toBe('idle')
    expect(agentStatusOf(pane(''), [fresh, old], NOW)).toBe('idle')
    expect(agentStatusOf(pane('', '%9'), [fresh], NOW)).toBeUndefined()
  })
})