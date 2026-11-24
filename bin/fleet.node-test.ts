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

/** The fleet running as in a terminal, its output read as frames and its keys sent by the test; ended by `stop`, or by a limit of its own */
function live(home: string, tmux: FakeTmux, env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [fleet], { env: { ...tmux.env, HOME: home, COLUMNS: '100', LINES: '40', ...env } })
  const guard = setTimeout(() => child.kill(), 90_000)
  let text = ''
  let exited = false
  child.stdout.on('data', d => { text += d })
  child.on('exit', () => { exited = true })
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  /** Frames drawn: each starts by homing the cursor */
  const frames = () => text.split('\x1b[H').length - 1
  /** The last frame as the screen shows it, a line each */
  const last = () => plain(text.split('\x1b[H').at(-1) ?? '').split('\n')
  const until = async (done: () => boolean) => { for (let t = 0; t < 300 && !done(); t++) await sleep(50) }
  /** A key or a click sent, and the next frame waited for */
  const send = async (keys: string) => {
    const before = frames()
    child.stdin.write(keys)
    await until(() => frames() > before)
  }
  /** Keys sent with no frame waited for: for what should change nothing */
  const write = (keys: string) => { child.stdin.write(keys) }
  return {
    frames, last, until, send, write, sleep,
    text: () => text,
    exited: () => exited,
    stop: () => { clearTimeout(guard); child.kill() },
  }
}

const DOWN = '\x1b[B'
const RIGHT = '\x1b[C'
const ENTER = '\r'
/** What focusing a pane runs, in order */
const focusOf = (pane: string) => [['select-window', '-t', pane], ['select-pane', '-t', pane], ['switch-client', '-t', pane]]
const focusCalls = (tmux: FakeTmux) => tmux.calls().filter(c => ['select-window', 'select-pane', 'switch-client'].includes(c[0]!))

describe('bin/fleet.ts, live', () => {
  test('draws once, and again only when something it shows changed: an agent\'s state, a feed written', async () => {
    const { home, tmux, now } = world()
    const f = live(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      expect(f.frames()).toBe(1)
      expect(f.last()[0]).toContain('By provider')
      // Nothing changed for longer than the poll: nothing drawn (the minute turning draws the figures again: that wait proves nothing)
      const minute = () => Math.floor(Date.now() / 60_000)
      const was = minute()
      await f.sleep(2500)
      if (minute() === was) expect(f.frames()).toBe(1)
      // An agent's own word changes: drawn again
      const before = f.frames()
      tmux.seed('%1', '', { cwd: '/work/api', title: 'claude', agent: 'state=blocked:app=claude-code' })
      await f.until(() => f.frames() > before)
      expect(f.frames()).toBeGreaterThan(before)
      expect(f.last().some(l => l.includes('claude') && l.includes('blocked'))).toBe(true)
      // A host writes its feed again: drawn again
      const between = f.frames()
      write(join(home, feedFile('claude', 'c1')), { version: 1, host: 'claude', provider: 'claude', session: 'c1', terminal: '%1', cwd: '/work/api', at: now + 1000, snapshot: quotas(now, 30, 30), context: { tokens: 160_000, window: 200_000 } } satisfies PaceFeed)
      await f.until(() => f.frames() > between)
      expect(f.last().join('\n')).toContain('ctx 80%')
    } finally {
      f.stop()
    }
  })

  test('the arrows move to an agent, enter focuses its pane: its window, the pane, the client', async () => {
    const { home, tmux } = world()
    const f = live(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      // The tabs have the focus to begin with; down goes to the first agent, Claude\'s (the provider with the most room)
      await f.send(DOWN)
      const marked = f.last().filter(l => l.startsWith('▸ '))
      expect(marked.length).toBe(1)
      expect(marked[0]).toContain('claude')
      expect(focusCalls(tmux)).toEqual([])
      await f.send(DOWN)
      expect(f.last().find(l => l.startsWith('▸ '))).toContain('codex')
      await f.send(ENTER)
      await f.until(() => focusCalls(tmux).length >= 3)
      expect(focusCalls(tmux)).toEqual(focusOf('%2'))
    } finally {
      f.stop()
    }
  })

  test('keys that arrive together, as a paste or a key held down sends them, are each taken: down, down, space', async () => {
    const { home, tmux } = world()
    const f = live(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      f.write(`${DOWN}${DOWN} `)
      await f.until(() => focusCalls(tmux).length >= 3)
      expect(focusCalls(tmux)).toEqual(focusOf('%2'))
    } finally {
      f.stop()
    }
  })

  test('right and enter on a tab shows that view', async () => {
    const { home, tmux } = world()
    const f = live(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      expect(f.last().some(l => l.includes('Blocked'))).toBe(false)
      await f.send(RIGHT)
      expect(f.last()[0]).toContain('[By repo]')
      await f.send(RIGHT)
      await f.send(ENTER)
      expect(f.last().some(l => l.includes('Blocked'))).toBe(true)
      expect(focusCalls(tmux)).toEqual([])
    } finally {
      f.stop()
    }
  })

  test('a click on a tab shows that view, and a click on an agent focuses its pane', async () => {
    const { home, tmux } = world()
    const f = live(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      const at = f.last()[0]!.indexOf('By urgency')
      expect(at).toBeGreaterThan(-1)
      await f.send(`\x1b[<0;${at + 3};1M`)
      expect(f.last().some(l => l.includes('Blocked'))).toBe(true)
      // The blocked agent is Codex's, under its group's head
      const row = f.last().findIndex(l => l.includes('codex') && l.includes('blocked'))
      expect(row).toBeGreaterThan(-1)
      await f.send(`\x1b[<0;6;${row + 1}M`)
      await f.until(() => focusCalls(tmux).length >= 3)
      expect(focusCalls(tmux)).toEqual(focusOf('%2'))
      // The click put the focus there too: its marker is drawn
      await f.until(() => f.last().some(l => l.startsWith('▸ ') && l.includes('codex')))
      expect(f.last().some(l => l.startsWith('▸ ') && l.includes('codex'))).toBe(true)
      // Not a left press, and a press on nothing: no pane focused
      f.write(`\x1b[<2;6;${row + 1}M`)
      f.write('\x1b[<0;6;2M')
      await f.sleep(500)
      expect(focusCalls(tmux).length).toBe(3)
      // It is still there to be moved
      await f.send(DOWN)
      expect(f.exited()).toBe(false)
    } finally {
      f.stop()
    }
  })

  test('with more agents than rows, moving down scrolls to the one in focus, and enter focuses that one', async () => {
    const { home, tmux } = world()
    for (let i = 0; i < 20; i++) tmux.seed(`%${30 + i}`, '', { cwd: `/work/crowd${i}`, title: 'codex', agent: 'state=idle:app=codex' })
    const f = live(home, tmux, { LINES: '12' })
    try {
      await f.until(() => f.frames() >= 1)
      // Twelve agents down from the tabs: Claude\'s first, then Codex\'s (the blocked one, then the crowd)
      for (let i = 0; i < 12; i++) await f.send(DOWN)
      const lines = f.last()
      expect(lines.length).toBeLessThanOrEqual(12)
      expect(lines[0]).toContain('By provider')
      expect(lines.some(l => /^… \d+ lines above$/.test(l))).toBe(true)
      const marked = lines.filter(l => l.startsWith('▸ '))
      expect(marked.length).toBe(1)
      // Twelve down: Claude's, Codex's blocked, then the tenth of the crowd, whose folder names it
      expect(marked[0]).toContain('crowd9')
      // One up, inside what is shown: the marker moves up a line and nothing scrolls
      const above = () => lines2().find(l => /lines above/.test(l))
      const lines2 = f.last
      const was = above()
      const row = lines2().findIndex(l => l.startsWith('▸ '))
      await f.send('\x1b[A')
      expect(lines2().findIndex(l => l.startsWith('▸ '))).toBe(row - 1)
      expect(above()).toBe(was)
      await f.send(DOWN)
      await f.send(ENTER)
      await f.until(() => focusCalls(tmux).length >= 3)
      expect(focusCalls(tmux)).toEqual(focusOf('%39'))
      // A click on another view's tab, with the list scrolled down: that view starts from its top
      const at = f.last()[0]!.indexOf('By repo')
      await f.send(`\x1b[<0;${at + 3};1M`)
      expect(f.last()[0]).toContain('[By repo]')
      expect(f.last().some(l => /lines above/.test(l))).toBe(false)
    } finally {
      f.stop()
    }
  })

  test('q quits, and gives the terminal back', async () => {
    const { home, tmux } = world()
    const f = live(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      expect(f.text()).toContain('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h')
      f.write('q')
      await f.until(() => f.exited())
      expect(f.exited()).toBe(true)
      expect(f.text().endsWith('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l')).toBe(true)
    } finally {
      f.stop()
    }
  })
})