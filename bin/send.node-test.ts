// Send work in a terminal, end to end: feeds in a scratch home, a tmux of the test's own, the keys and clicks of a person. Run by Node:
// `node --test bin/send.node-test.ts`; not a *.test.ts, which Claude Code would load and cannot.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { feedFile, type PaceFeed } from '../core/host.ts'
import { fakeTmux, type FakeTmux } from '../testing/fake-tmux.ts'
import { live as liveProgram } from '../testing/live.ts'

const H = 3600_000
const send = join(import.meta.dirname, 'send.ts')

const quotas = (now: number, five: number, week: number) => ({
  samples: [{ at: now, quotas: { five_hour: { percent: five, resetsAt: now + 2.5 * H }, seven_day: { percent: week, resetsAt: now + 80 * H } } }],
  prompts: [], cache: null, noCache: true as const,
})

/** A home where Claude has the room (and runs in /work/api) and Codex is running low (in /work/web), and a tmux whose panes are those two agents */
function world() {
  const now = Date.now()
  const home = mkdtempSync(join(tmpdir(), 'pace-send-'))
  const claude: PaceFeed = { version: 1, host: 'claude', provider: 'claude', session: 'c1', terminal: '%1', cwd: '/work/api', at: now, snapshot: quotas(now, 30, 30) }
  const codex: PaceFeed = { version: 1, host: 'codex', provider: 'codex', session: 'x1', terminal: '%2', cwd: '/work/web', at: now, snapshot: quotas(now, 70, 40) }
  for (const f of [claude, codex]) {
    const path = join(home, feedFile(f.host, f.session))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(f))
  }
  const tmux = fakeTmux(home)
  tmux.seed('%1', '', { cwd: '/work/api', title: 'claude', agent: 'state=idle:app=claude-code' })
  tmux.seed('%2', '', { cwd: '/work/web', title: 'codex', agent: 'state=idle:app=codex' })
  return { home, tmux }
}

const form = (home: string, tmux: FakeTmux | null, env: Record<string, string> = {}) =>
  liveProgram(send, { ...(tmux ? tmux.env : { PATH: '/nonexistent' }), HOME: home, COLUMNS: '100', LINES: '30', ...env })
/** Text typed in one go, as a paste arrives, and the screen waited for to show it */
const typeIn = async (f: ReturnType<typeof form>, text: string) => {
  f.write(text)
  await f.until(() => new RegExp(`Task\\s+${text}`).test(f.last().join('\n')))
}
const started = (tmux: FakeTmux) => tmux.calls().filter(c => c[0] === 'new-window')
const ENTER = '\r'

describe('bin/send.ts', () => {
  test('shows the form: the host with the most room recommended, the folders the agents work in, an empty task with the caret', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      const screen = f.last().join('\n')
      expect(screen).toContain('Send work')
      expect(screen).toContain('Claude · recommended')
      expect(screen).toContain('/work/api')
      expect(screen).toContain('/work/web')
      expect(screen).toMatch(/Task\s+▌/)
    } finally {
      f.stop()
    }
  })

  test('typing a task and enter asks once more, nothing started; enter again starts it in a new window of this tmux, in the folder, and clears the form', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      await typeIn(f, 'fix the tests')
      expect(f.last().join('\n')).toMatch(/Task\s+fix the tests▌/)
      await f.send(ENTER)
      expect(f.last().join('\n')).toContain('Start claude in /work/api with this task?')
      expect(started(tmux)).toEqual([])
      await f.send(ENTER)
      await f.until(() => started(tmux).length >= 1)
      expect(started(tmux)).toEqual([['new-window', '-d', '-n', 'fix the tests', '-c', '/work/api', 'claude', '--', 'fix the tests']])
      await f.until(() => f.last().join('\n').includes('Started claude in /work/api'))
      expect(f.last().join('\n')).toMatch(/Task\s+▌/)
    } finally {
      f.stop()
    }
  })

  test('the next task goes the same way: the form is ready for it, on the recommended host again', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      await typeIn(f, 'one')
      f.write(`${ENTER}${ENTER}`)
      await f.until(() => started(tmux).length >= 1)
      await typeIn(f, 'two')
      f.write(`${ENTER}${ENTER}`)
      await f.until(() => started(tmux).length >= 2)
      expect(started(tmux).map(c => c.at(-1))).toEqual(['one', 'two'])
    } finally {
      f.stop()
    }
  })

  test('a click picks a host and a folder; keys that arrive together, as a paste does, are each taken', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      const row = (part: string) => f.last().findIndex(l => l.includes(part))
      const col = (part: string) => f.last()[row(part)]!.indexOf(part)
      await f.send(`\x1b[<0;${col('Codex') + 3};${row('Codex') + 1}M`)
      await f.send(`\x1b[<0;${col('/work/web') + 3};${row('/work/web') + 1}M`)
      f.write(`go on${ENTER}${ENTER}`)
      await f.until(() => started(tmux).length >= 1)
      expect(started(tmux)).toEqual([['new-window', '-d', '-n', 'go on', '-c', '/work/web', 'codex', '--', 'go on']])
    } finally {
      f.stop()
    }
  })

  test('only a left press clicks: a right press on a chip changes nothing', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      const row = f.last().findIndex(l => l.includes('Codex'))
      const col = f.last()[row]!.indexOf('Codex')
      f.write(`\x1b[<2;${col + 3};${row + 1}M`)
      await typeIn(f, 'quiet')
      f.write(`${ENTER}${ENTER}`)
      await f.until(() => started(tmux).length >= 1)
      expect(started(tmux)[0]!.slice(-4)).toEqual(['/work/api', 'claude', '--', 'quiet'])
    } finally {
      f.stop()
    }
  })

  test('tab moves on to the buttons: Back from the question keeps the task, and nothing was started', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      await typeIn(f, 'keep me')
      await f.send(ENTER)
      // Confirm has the focus; shift-tab goes to Back, enter presses it
      await f.send('\x1b[Z')
      await f.send(ENTER)
      expect(f.last().join('\n')).toMatch(/Task\s+keep me▌/)
      expect(f.last().join('\n')).not.toContain('with this task?')
      expect(started(tmux)).toEqual([])
    } finally {
      f.stop()
    }
  })

  test('where tmux cannot start it, it says so and keeps the task to try again', async () => {
    const { home } = world()
    const f = form(home, null)
    try {
      await f.until(() => f.frames() >= 1)
      await typeIn(f, 'try it')
      f.write(`${ENTER}${ENTER}`)
      await f.until(() => f.last().join('\n').includes('Could not start'))
      expect(f.last().join('\n')).toContain('Could not start')
      expect(f.last().join('\n')).toMatch(/Task\s+try it/)
    } finally {
      f.stop()
    }
  })

  test('ctrl-C quits and gives the terminal back', async () => {
    const { home, tmux } = world()
    const f = form(home, tmux)
    try {
      await f.until(() => f.frames() >= 1)
      expect(f.text()).toContain('\x1b[?1049h')
      f.write('\x03')
      await f.until(() => f.exited())
      expect(f.exited()).toBe(true)
      expect(f.text().endsWith('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l')).toBe(true)
    } finally {
      f.stop()
    }
  })
})