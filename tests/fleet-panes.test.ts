import { describe, expect, test } from 'claude-code/testing'

import { fleetModel, liveAgentsOf, type QlSession } from '../core/fleet.ts'
import { FEED_STALE, type PaceFeed } from '../core/host.ts'
import { parsePanes } from '../core/tmux.ts'

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0)
const MIN = 60_000
const H = 60 * MIN
const DAY = 24 * H
const TAB = '\t'

/** A pane as `list-panes` prints it (core/tmux.ts's PANE_FORMAT), on made-up values */
const line = (id: string, cwd: string, title: string, agent = '', view = '', dead = '0') => [id, cwd, title, agent, view, '@1', 'main', dead].join(TAB)
const listing = (...lines: string[]) => parsePanes(lines.join('\n'))

const feed = (over: Partial<PaceFeed>): PaceFeed => ({
  version: 1, host: 'claude', provider: 'claude', session: 's1', cwd: '/work/api', at: NOW, terminal: '%1',
  snapshot: { samples: [{ at: NOW, quotas: { five_hour: { percent: 30, resetsAt: NOW + 2.5 * H }, seven_day: { percent: 30, resetsAt: NOW + 3.5 * DAY } } }], prompts: [], cache: null },
  ...over,
})

const ql = (over: Partial<QlSession>): QlSession => ({
  host: 'codex', session: 'q1', terminal: '%1', cwd: '/work/api', at: NOW, state: 'working', since: NOW - 5 * MIN, repo: 'me/api', tree: 'api', edited: 0, read: 0, ...over,
})

/** The folders whose branch was asked for, in order */
const asked: string[] = []
const agentsOf = (panes: ReturnType<typeof listing>, over: { pace?: PaceFeed[]; ql?: QlSession[]; branches?: Record<string, string> } = {}) =>
  liveAgentsOf(panes, { pace: over.pace ?? [], ql: over.ql ?? [], branchOf: cwd => { asked.push(cwd); return over.branches?.[cwd] }, now: NOW })

/** The fleet's rows for a listing and its feeds, as the fleet reads them */
const rowsOf = (panes: ReturnType<typeof listing>, over: { pace?: PaceFeed[]; ql?: QlSession[]; branches?: Record<string, string> } = {}) =>
  fleetModel({ pace: over.pace ?? [], ql: over.ql ?? [], agents: agentsOf(panes, over), now: NOW }).agents

describe('the fleet\'s agents from tmux\'s panes', () => {
  test('an agent that says it is one is a row, joined to its feed by its pane: host, state, folder, branch and context', () => {
    const rows = rowsOf(
      listing(line('%1', '/work/api', 'claude', 'state=working:app=claude-code')),
      { pace: [feed({ terminal: '%1', context: { tokens: 50_000, window: 200_000 } })], branches: { '/work/api': 'feature-x' } },
    )
    expect(rows.length).toBe(1)
    expect(rows[0]).toMatchObject({ key: '%1', terminal: '%1', host: 'claude', provider: 'claude', state: 'working', cwd: '/work/api', branch: 'feature-x', context: 25 })
  })

  test('the branch is asked of the lookup for an agent\'s folder only: a shell\'s is never looked up', () => {
    asked.length = 0
    agentsOf(listing(line('%1', '/work/api', 'claude', 'state=idle:app=claude-code'), line('%2', '/work/shell', 'zsh'), line('%3', '/work/gone', 'claude', 'state=done:app=claude-code', '', '1')))
    expect(asked).toEqual(['/work/api'])
  })

  test('a folder whose branch is not known has none, and no label of the pane gives the context: only the feed does', () => {
    const [bare] = rowsOf(listing(line('%1', '/work/api', 'claude', 'state=idle:app=claude-code')))
    expect(bare).toMatchObject({ branch: null, context: null })
    expect(agentsOf(listing(line('%1', '/work/api', 'claude', 'state=idle:app=claude-code')))[0]).toMatchObject({ ctx: null })
  })

  test('a pane that is no agent has no row: a shell, one whose program ended even when its agent said so', () => {
    const rows = rowsOf(listing(
      line('%3', '/work/api', 'zsh'),
      line('%5', '/work/api', 'claude', 'state=done:app=claude-code', '', '1'),
      line('%6', '/work/api', 'codex', 'state=idle:app=codex'),
    ))
    expect(rows.map(r => r.key)).toEqual(['%6'])
  })

  test('each pane once: a window linked into two sessions lists its panes twice', () => {
    const twice = [line('%1', '/work/api', 'claude', 'state=working:app=claude-code'), line('%1', '/work/api', 'claude', 'state=working:app=claude-code')]
    expect(rowsOf(listing(...twice)).length).toBe(1)
  })

  test('an agent with nothing to say is read from its feed: working while it prompted a moment ago, idle after', () => {
    const agents = agentsOf(
      listing(line('%2', '/work/web', 'codex'), line('%3', '/work/web', 'codex')),
      { pace: [feed({ terminal: '%2', session: 'a', snapshot: { samples: [], prompts: [NOW - 30_000], cache: null } }), feed({ terminal: '%3', session: 'b', snapshot: { samples: [], prompts: [NOW - 10 * MIN], cache: null } })] },
    )
    expect(agents.map(a => [a.terminal, a.status])).toEqual([['%2', 'working'], ['%3', 'idle']])
  })

  test('what the pane says comes before ql\'s state, and ql\'s state before the feed\'s guess; a ql state not yet said is no word', () => {
    const recent = (terminal: string, session: string) => feed({ terminal, session, snapshot: { samples: [], prompts: [NOW - 20_000], cache: null } })
    const agents = agentsOf(
      listing(line('%1', '/w', 'a', 'state=done:app=codex'), line('%2', '/w', 'b'), line('%3', '/w', 'c')),
      { pace: [recent('%1', 'a'), recent('%2', 'b'), recent('%3', 'c')], ql: [ql({ terminal: '%1', session: 'qa', state: 'blocked' }), ql({ terminal: '%2', session: 'qb', state: 'blocked' }), ql({ terminal: '%3', session: 'qc', state: '' })] },
    )
    expect(agents.map(a => [a.terminal, a.status])).toEqual([['%1', 'done'], ['%2', 'blocked'], ['%3', 'working']])
  })

  test('a pane only a ql feed names is an agent too, with ql\'s state; a feed too old to count, pace\'s or ql\'s, names none', () => {
    const rows = rowsOf(
      listing(line('%6', '/work/api', 'zsh'), line('%7', '/work/api', 'zsh'), line('%8', '/work/api', 'zsh')),
      { ql: [ql({ terminal: '%6', host: 'claude', state: 'done' }), ql({ terminal: '%8', session: 'old', at: NOW - FEED_STALE - MIN })], pace: [feed({ terminal: '%7', at: NOW - FEED_STALE - MIN })] },
    )
    expect(rows.map(r => [r.key, r.host, r.state])).toEqual([['%6', 'claude', 'done']])
  })

  test('its host is what the pane says it is, else its feed\'s, else ql\'s; its title is the pane\'s, else the host', () => {
    const rows = rowsOf(
      listing(line('%1', '/w', 'fix the tests', 'app=claude-code'), line('%2', '/w', ''), line('%3', '/w', 'zsh'), line('%4', '/w', 'zsh')),
      { pace: [feed({ terminal: '%2', host: 'pi', provider: 'codex', session: 'p' }), feed({ terminal: '%4', host: 'pi', provider: 'codex', session: 'r' })], ql: [ql({ terminal: '%3', host: 'codex' }), ql({ terminal: '%4', session: 'q4', host: 'codex' })] },
    )
    expect(rows.map(r => [r.key, r.host, r.title])).toEqual([['%1', 'claude', 'fix the tests'], ['%2', 'pi', 'pi'], ['%3', 'codex', 'zsh'], ['%4', 'pi', 'zsh']])
  })

  test('an agent that names only its app, and has no feed, is idle; one that names only its state has that state', () => {
    expect(rowsOf(listing(line('%1', '/w', 'codex', 'app=codex')))[0]).toMatchObject({ state: 'idle', host: 'codex' })
    expect(rowsOf(listing(line('%1', '/w', 'agent', 'state=blocked')))[0]).toMatchObject({ state: 'blocked' })
  })
})