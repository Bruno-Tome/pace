// The fleet's I/O, against a scratch home and a tmux and a git of the test's own: tmux asked each time, the feeds and ql's read on only when their files
// changed, an agent's branch asked of git once a minute for each folder. Run by Node: `node --test adapters/fleet.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { board } from '../core/api.ts'
import { QL_FEEDS_DIR } from '../core/fleet/fleet.ts'
import { idle } from '../core/run.ts'
import { feedFile, type PaceFeed } from '../core/pacing/host.ts'
import { updateBoard } from './board-store.ts'
import { FleetReader, REAL, type FleetDeps } from './fleet.ts'
import { planFiles } from '../testing/planfixture.ts'

const MIN = 60_000
/** Ten seconds into a minute, so a test that moves the clock a few seconds stays in it */
const NOW = Math.floor(Date.now() / MIN) * MIN + 10_000

const feed = (session: string, over: Partial<PaceFeed> = {}): PaceFeed => ({
  version: 1, host: 'claude', provider: 'claude', session, cwd: '/work/api', at: NOW, terminal: '%1',
  snapshot: { samples: [{ at: NOW, quotas: { five_hour: { percent: 30, resetsAt: NOW + 2 * 3600_000 } } }], prompts: [], cache: null, noCache: true }, ...over,
})
const qlFeed = (session: string, state: string, terminal = '%2') => ({
  version: 1, host: 'codex', session, terminal, cwd: '/work/web', at: NOW,
  state: { state, since: NOW - 5 * MIN, repo: 'me/web', tree: 'web', files: {} },
})

/** A home with feeds written into it; `put` writes one again, differently, as a host would */
function world() {
  const home = mkdtempSync(join(tmpdir(), 'pace-fleet-'))
  const put = (path: string, value: unknown) => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, JSON.stringify(value))
  }
  return {
    home,
    paceFeed: (f: PaceFeed) => put(join(home, feedFile(f.host, f.session)), f),
    qlFeed: (name: string, v: unknown) => put(join(home, QL_FEEDS_DIR, name), v),
    junk: (name: string) => { mkdirSync(join(home, QL_FEEDS_DIR), { recursive: true }); writeFileSync(join(home, QL_FEEDS_DIR, name), '{not json') },
  }
}

/** tmux's listing of panes, a line each, in the format core/fleet/tmux.ts asks for; `tmux` counts how often it was asked */
const panes = (...lines: string[][]) => lines.map(l => l.join('\t')).join('\n')
const pane = (id: string, cwd: string, title: string, agent = '') => [id, cwd, title, agent, '', '@1', 'main', '0']

function deps(listing: () => string | null, branches: Record<string, string> = {}) {
  const calls = { tmux: 0, branch: [] as string[] }
  const d: FleetDeps = {
    tmux: () => { calls.tmux++; return listing() },
    branch: cwd => { calls.branch.push(cwd); return branches[cwd] ?? null },
  }
  return { d, calls }
}

describe('what the fleet reads', () => {
  test('tmux is asked each time (it cannot say when its panes change), the feeds only when a file changed: the same objects come back otherwise', () => {
    const w = world()
    w.paceFeed(feed('a'))
    w.qlFeed('codex-q.json', qlFeed('q', 'working'))
    const { d, calls } = deps(() => panes(pane('%1', '/work/api', 'claude', 'state=working:app=claude-code')))
    const reader = new FleetReader(w.home, d)
    const first = reader.read(NOW)
    const second = reader.read(NOW + 1000)
    expect(calls.tmux).toBe(2)
    expect(first.pace.length).toBe(1)
    expect(first.ql.length).toBe(1)
    expect(second.pace).toBe(first.pace)
    expect(second.ql).toBe(first.ql)
    // A host writes its feed again: read again, and only then
    w.paceFeed(feed('a', { at: NOW + 5000, cwd: '/work/api2' }))
    expect(reader.read(NOW + 2000).pace).not.toBe(first.pace)
    w.qlFeed('codex-q.json', qlFeed('q', 'blocked'))
    const third = reader.read(NOW + 3000)
    expect(third.ql[0]!.state).toBe('blocked')
  })

  test('the minute turning reads them again: what a feed shows ages by the minute', () => {
    const w = world()
    w.paceFeed(feed('a'))
    const { d } = deps(() => '')
    const reader = new FleetReader(w.home, d)
    const first = reader.read(NOW)
    const later = reader.read(NOW + 2 * MIN)
    expect(first.pace.length).toBe(1)
    expect(later.pace.length).toBe(1)
    expect(later.pace).not.toBe(first.pace)
  })

  test('a ql feed that is no ql feed is skipped, and a missing folder is none', () => {
    const w = world()
    w.qlFeed('codex-ok.json', qlFeed('ok', 'done'))
    w.junk('codex-junk.json')
    const { d } = deps(() => '')
    expect(new FleetReader(w.home, d).read(NOW).ql.map(q => q.session)).toEqual(['ok'])
    expect(new FleetReader(mkdtempSync(join(tmpdir(), 'pace-fleet-')), d).read(NOW)).toMatchObject({ pace: [], ql: [], agents: [] })
  })

  test('agents are the panes that run one, joined to the feeds, with the branch of their folder', () => {
    const w = world()
    w.paceFeed(feed('a'))
    const { d } = deps(() => panes(pane('%1', '/work/api', 'claude', 'state=working:app=claude-code'), pane('%3', '/work/shell', 'zsh')), { '/work/api': 'feature-x' })
    const { agents } = new FleetReader(w.home, d).read(NOW)
    expect(agents.map(a => [a.terminal, a.status, a.branch])).toEqual([['%1', 'working', 'feature-x']])
  })

  test('with no tmux the panes are none, and the feeds are still read', () => {
    const w = world()
    w.paceFeed(feed('a'))
    const { d } = deps(() => null)
    const r = new FleetReader(w.home, d).read(NOW)
    expect(r.agents).toEqual([])
    expect(r.pace.length).toBe(1)
  })
})

describe('what a branch costs', () => {
  const listing = () => panes(pane('%1', '/work/api', 'claude', 'state=idle:app=claude-code'), pane('%2', '/work/web', 'codex', 'state=idle:app=codex'), pane('%3', '/work/shell', 'zsh'))

  test('git is asked of an agent\'s folder only, once a minute for each, however often the fleet is read', () => {
    const w = world()
    const { d, calls } = deps(listing, { '/work/api': 'main', '/work/web': 'dev' })
    const reader = new FleetReader(w.home, d)
    reader.read(NOW)
    reader.read(NOW + 1000)
    reader.read(NOW + 30_000)
    expect(calls.branch).toEqual(['/work/api', '/work/web'])
    expect(reader.read(NOW + 61_000).agents.map(a => a.branch)).toEqual(['main', 'dev'])
    expect(calls.branch.length).toBe(4)
  })
})

describe('when the fleet need not be drawn again', () => {
  const state = (s: string) => () => panes(pane('%1', '/work/api', 'claude', `state=${s}:app=claude-code`))

  test('its key is the same while nothing shown changed: the same agents, the same feeds, the same minute', () => {
    const w = world()
    w.paceFeed(feed('a'))
    const { d } = deps(state('working'))
    const reader = new FleetReader(w.home, d)
    const a = reader.read(NOW)
    const b = reader.read(NOW + 1000)
    expect(a.key).not.toBe('')
    expect(b.key).toBe(a.key)
  })

  test('and changes with an agent\'s status, a feed written, a pane that is gone, and the minute', () => {
    const w = world()
    w.paceFeed(feed('a'))
    let listed = state('working')
    const reader = new FleetReader(w.home, deps(() => listed()).d)
    const keys = new Set<string>()
    keys.add(reader.read(NOW).key)
    listed = state('blocked')
    keys.add(reader.read(NOW + 1000).key)
    w.paceFeed(feed('a', { at: NOW + 9000, cwd: '/work/api-moved' }))
    keys.add(reader.read(NOW + 2000).key)
    listed = () => ''
    keys.add(reader.read(NOW + 3000).key)
    keys.add(reader.read(NOW + 3000 + MIN).key)
    expect(keys.size).toBe(5)
  })

  test('a log written to since changes it though no feed did: a slim feed may stay as it was', () => {
    const w = world()
    w.paceFeed(feed('a'))
    const { d } = deps(state('working'))
    const reader = new FleetReader(w.home, d)
    const before = reader.read(NOW).key
    const day = new Date(NOW).toISOString().slice(0, 10)
    const logPath = join(w.home, '.local/state/pace/log', day, 'claude-a.jsonl')
    mkdirSync(join(logPath, '..'), { recursive: true })
    writeFileSync(logPath, '{}\n')
    utimesSync(logPath, new Date(NOW + 1000), new Date(NOW + 1000))
    expect(reader.read(NOW + 1000).key).not.toBe(before)
  })
})

describe('the boards of the repos the agents are in', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
  const beat = (repo: string, agent: string, pane: string | null, status?: 'idle') => updateBoard(repo, b => board.heartbeat(b, {
    at: 1, agent, ...(status ? { status } : { info: { host: 'claude', template: null, role: 'main', provider: 'claude', pane, session: null, worktree: repo, branch: null, capabilities: [], parent: null } }),
  }))

  test('are read for each repo with an agent in it, once, and again when a board changed; a folder that is no repo has none', () => {
    const w = world()
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'pace-fleet-repo-')))
    git(repo, 'init', '-q')
    beat(repo, 'a-claude-1', '%1')
    w.paceFeed(feed('a', { cwd: repo }))
    const { d } = deps(() => panes(pane('%1', repo, 'claude', 'state=working:app=claude-code'), pane('%2', '/nowhere', 'claude', 'state=working:app=claude-code')))
    const reader = new FleetReader(w.home, d)
    const first = reader.read(NOW)
    expect(first.boards.map(b => Object.keys(b.agents))).toEqual([['a-claude-1']])
    expect(reader.read(NOW + 1000).boards[0]).toBe(first.boards[0])
    beat(repo, 'a-claude-1', '%1', 'idle')
    const second = reader.read(NOW + 2000)
    expect(second.boards[0]!.agents['a-claude-1']!.status).toBe('idle')
    expect(second.key).not.toBe(first.key)
  })
})

describe('the fleet looks at the machine for the boards it reads', () => {
  test('a repo with an agent in it is reaped, at most every fifteen seconds, and a folder with no repo is not', async () => {
    const w = world()
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-fleet-reap-')))
    execFileSync('git', ['-C', root, 'init', '-q'])
    const reaped: string[] = []
    // two agents in the one repo (the second in a folder of it) are one board, looked at once
    mkdirSync(join(root, 'sub'))
    const { d } = deps(() => panes(pane('%1', root, 'claude', 'state=working:app=claude-code'), pane('%3', join(root, 'sub'), 'claude', 'state=working:app=claude-code'), pane('%2', '/nowhere', 'claude', 'state=working:app=claude-code')))
    const reader = new FleetReader(w.home, { ...d, reap: (cwd: string) => { reaped.push(cwd) } })
    reader.read(NOW)
    reader.read(NOW + 5000)
    expect(reaped).toEqual([root])
    reader.read(NOW + 16_000)
    expect(reaped).toEqual([root, root])
  })

  test('a reader with no reap in its dependencies looks at nothing', () => {
    const w = world()
    const { d } = deps(() => panes(pane('%1', '/nowhere', 'claude', 'state=working:app=claude-code')))
    expect(new FleetReader(w.home, d).read(NOW).agents.length).toBe(1)
  })
})

describe('the run of a feed that carries one in its snapshot', () => {
  const runState = { ...idle(), plan: '.pace/plan.json', phase: 'running' as const, turns: 1, max: 9 }

  test('is read from its plan, once the plan has been read: the steps done of all and the step now; a feed that already says it keeps what it says', async () => {
    const w = world()
    const dir = mkdtempSync(join(tmpdir(), 'pace-fleet-plan-'))
    const steps = ['First.', 'Second.', 'Third.']
    const putPlan = (done: string[], at?: Date) => {
      mkdirSync(join(dir, '.pace'), { recursive: true })
      for (const [p, text] of Object.entries(planFiles({ steps }, done))) {
        writeFileSync(join(dir, p), text)
        if (at) utimesSync(join(dir, p), at, at)
      }
    }
    putPlan(['first'])
    const auto = { plan: '.pace/plan.json', turns: 1, max: 9, run: runState } as never
    const base = feed('a', { cwd: dir })
    w.paceFeed({ ...base, snapshot: { ...base.snapshot, auto } })
    const same = feed('b', { cwd: dir, terminal: '%2', run: { plan: 'X.md', phase: 'done', done: 1, total: 1 } })
    w.paceFeed({ ...same, snapshot: { ...same.snapshot, auto } })
    const { d } = deps(() => panes(pane('%1', dir, 'claude', 'state=working:app=claude-code'), pane('%2', dir, 'claude', 'state=working:app=claude-code')))
    const reader = new FleetReader(w.home, d)
    const first = reader.read(NOW)
    await reader.ready()
    const second = reader.read(NOW + 1000)
    const byId = (i: typeof second) => Object.fromEntries(i.pace.map(f => [f.session, f.run]))
    expect(byId(second)).toEqual({ a: { plan: '.pace/plan.json', phase: 'running', done: 1, total: 3, step: 'Second.' }, b: { plan: 'X.md', phase: 'done', done: 1, total: 1 } })
    expect(second.key).not.toBe(first.key)
    // the plan ticked: the next read says so
    putPlan(['first', 'second'], new Date(NOW + 5000))
    reader.read(NOW + 5000)
    await reader.ready()
    expect(byId(reader.read(NOW + 6000)).a).toEqual({ plan: '.pace/plan.json', phase: 'running', done: 2, total: 3, step: 'Third.' })
  })
})

describe('a folder handed to git', () => {
  test('is one argument, whatever it holds: nothing it names runs', () => {
    const root = mkdtempSync(join(tmpdir(), 'pace-git-'))
    const bin = join(root, 'bin')
    mkdirSync(bin)
    // A git that writes each argument it got on a line, and answers a branch
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> '${join(root, 'args.txt')}'; done\necho main\n`)
    chmodSync(join(bin, 'git'), 0o755)
    const odd = `-a b'c"d $(touch ${join(root, 'pwned')}) ;x`
    const was = process.env.PATH
    process.env.PATH = `${bin}:${was ?? ''}`
    try {
      expect(REAL.branch(odd)).toBe('main')
    } finally {
      process.env.PATH = was
    }
    expect(readFileSync(join(root, 'args.txt'), 'utf8').split('\n').filter(Boolean)).toEqual(['-C', odd, 'branch', '--show-current'])
    expect(existsSync(join(root, 'pwned'))).toBe(false)
  })
})
