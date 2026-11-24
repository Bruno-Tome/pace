// The fleet in a terminal, end to end: feeds and ql's in a scratch home, a tmux and a git of the test's own, one frame out. Run by Node:
// `node --test bin/fleet.node-test.ts`; not a *.test.ts, which Claude Code would load and cannot.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { QL_FEEDS_DIR } from '../core/fleet.ts'
import { feedFile, type PaceFeed } from '../core/host.ts'
import { fakeTmux, type FakeTmux } from '../testing/fake-tmux.ts'

const H = 3600_000
const MIN = 60_000
const fleet = join(import.meta.dirname, 'fleet.ts')
const plain = (s: string) => s.replace(/\x1b\[[0-9;?<]*[a-zA-Z]/g, '')

const quotas = (now: number, five: number, week: number) => ({
  samples: [{ at: now, quotas: { five_hour: { percent: five, resetsAt: now + 2.5 * H }, seven_day: { percent: week, resetsAt: now + 80 * H } } }],
  prompts: [], cache: null, noCache: true,
})

function write(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

/** A folder that is a git repository on the branch feature-x, with nothing committed */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pace-fleet-repo-'))
  spawnSync('git', ['init', '-q', '-b', 'feature-x', dir])
  return dir
}

/** A home with Claude's and Codex's feeds (Codex's agent blocked, as ql says), and a tmux whose panes are the agents, a shell and one whose program ended */
function world() {
  const now = Date.now()
  const home = mkdtempSync(join(tmpdir(), 'pace-fleet-'))
  const folder = repo()
  const claude: PaceFeed = { version: 1, host: 'claude', provider: 'claude', session: 'c1', terminal: '%1', cwd: folder, at: now, snapshot: quotas(now, 30, 30), context: { tokens: 50_000, window: 200_000 } }
  const codex: PaceFeed = { version: 1, host: 'codex', provider: 'codex', session: 'x1', terminal: '%2', cwd: '/work/web', at: now, snapshot: quotas(now, 70, 40) }
  for (const f of [claude, codex]) write(join(home, feedFile(f.host, f.session)), f)
  write(join(home, QL_FEEDS_DIR, 'codex-q1.json'), { version: 1, host: 'codex', session: 'q1', terminal: '%2', cwd: '/work/web', at: now, state: { state: 'blocked', since: now - 5 * MIN, repo: 'me/web', tree: 'web', files: {} } })
  const tmux = fakeTmux(home)
  tmux.seed('%1', '', { cwd: folder, title: 'claude', agent: 'state=working:app=claude-code' })
  tmux.seed('%2', '', { cwd: '/work/web', title: 'codex' })
  tmux.seed('%3', '', { cwd: '/work/shellpane', title: 'zsh' })
  tmux.seed('%4', '', { cwd: '/work/deadone', title: 'claude', agent: 'state=done:app=claude-code', dead: true })
  return { home, tmux, now }
}

const run = (home: string, tmux: FakeTmux | null, args: string[] = [], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [fleet, '--once', ...args], { encoding: 'utf8', env: { ...(tmux ? tmux.env : { PATH: '/nonexistent' }), HOME: home, COLUMNS: '100', LINES: '40', ...env } })

describe('bin/fleet.ts', () => {
  test('draws the tabs, the recommendation and each provider with the agents tmux runs, as the feeds and ql say of them', () => {
    const { home, tmux } = world()
    const r = run(home, tmux)
    const out = plain(r.stdout)
    expect(r.status).toBe(0)
    for (const tab of ['By provider', 'By repo', 'By urgency']) expect(out).toContain(tab)
    expect(out).toContain('Send work to ')
    const lines = out.split('\n')
    // Claude's agent: the pane says it works; the branch is the folder's, the context its feed's
    const claude = lines.find(l => l.includes('claude') && l.includes('working'))!
    expect(claude).toContain('feature-x')
    expect(claude).toContain('ctx 25%')
    // Codex's says nothing of itself: ql says it is blocked, for five minutes
    const codex = lines.find(l => l.includes('codex') && l.includes('blocked'))!
    expect(codex).toContain('5m')
  })

  test('a shell and a pane whose program ended are no agents', () => {
    const { home, tmux } = world()
    const out = plain(run(home, tmux).stdout)
    // The two agents are there, and only they
    expect(out).toContain('working')
    expect(out).toContain('blocked')
    expect(out).not.toContain('shellpane')
    expect(out).not.toContain('deadone')
  })

  test('by repo: each repo and branch, ql\'s repo where it names one', () => {
    const { home, tmux } = world()
    const out = plain(run(home, tmux, ['--tab', 'repo']).stdout)
    expect(out).toContain('feature-x')
    expect(out).toContain('me/web')
  })

  test('by urgency: what is blocked first', () => {
    const { home, tmux } = world()
    const lines = plain(run(home, tmux, ['--tab', 'urgency']).stdout).split('\n')
    const at = lines.findIndex(l => l.includes('Blocked'))
    expect(at).toBeGreaterThan(-1)
    expect(lines[at + 1]).toContain('codex')
  })

  test('with no tmux, the feeds\' own agents still show, and no pane\'s do', () => {
    const { home, now } = world()
    write(join(home, feedFile('pi', 'p1')), { version: 1, host: 'pi', provider: 'codex', session: 'p1', cwd: '/work/loose', at: now, snapshot: quotas(now, 20, 20) } satisfies PaceFeed)
    const out = plain(run(home, null).stdout)
    expect(out).toContain('loose')
    expect(out).not.toContain('ctx 25%')
  })

  test('with nothing at all it still draws the tabs and says there is no reading', () => {
    const out = plain(run(mkdtempSync(join(tmpdir(), 'pace-fleet-')), fakeTmux()).stdout)
    expect(out).toContain('By provider')
    expect(out).toContain('No provider has a live reading yet')
  })

  test('never more lines than the terminal has, and says what it left out', () => {
    const { home, tmux } = world()
    const lines = plain(run(home, tmux, [], { LINES: '9' }).stdout).trimEnd().split('\n')
    expect(lines.length).toBe(9)
    expect(lines.at(-1)).toMatch(/^… \d+ more lines$/)
  })
})

describe('bin/fleet.ts, live', () => {
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

  test('draws once, and again only when something it shows changed: an agent\'s state, a feed written', async () => {
    const { home, tmux, now } = world()
    const child = spawn(process.execPath, [fleet], { env: { ...tmux.env, HOME: home, COLUMNS: '100', LINES: '40' } })
    // Ended whatever happens: a child left running is no one's to find later
    const guard = setTimeout(() => child.kill(), 60_000)
    let text = ''
    child.stdout.on('data', d => { text += d })
    /** Frames drawn: each starts by homing the cursor */
    const frames = () => text.split('\x1b[H').length - 1
    const last = () => plain(text.split('\x1b[H').at(-1) ?? '')
    const until = async (done: () => boolean) => { for (let t = 0; t < 300 && !done(); t++) await sleep(50) }
    const minute = () => Math.floor(Date.now() / 60_000)
    try {
      await until(() => frames() >= 1)
      expect(frames()).toBe(1)
      expect(last()).toContain('By provider')
      // Nothing changed for longer than the poll: nothing drawn (the minute turning draws the figures again: that wait proves nothing)
      const was = minute()
      await sleep(2500)
      if (minute() === was) expect(frames()).toBe(1)
      // An agent's own word changes: drawn again
      const before = frames()
      tmux.seed('%1', '', { cwd: '/work/api', title: 'claude', agent: 'state=blocked:app=claude-code' })
      await until(() => frames() > before)
      expect(frames()).toBeGreaterThan(before)
      expect(last().split('\n').some(l => l.includes('claude') && l.includes('blocked'))).toBe(true)
      // A host writes its feed again: drawn again
      const between = frames()
      write(join(home, feedFile('claude', 'c1')), { version: 1, host: 'claude', provider: 'claude', session: 'c1', terminal: '%1', cwd: '/work/api', at: now + 1000, snapshot: quotas(now, 30, 30), context: { tokens: 160_000, window: 200_000 } } satisfies PaceFeed)
      await until(() => frames() > between)
      expect(last()).toContain('ctx 80%')
    } finally {
      clearTimeout(guard)
      child.kill()
    }
  })
})