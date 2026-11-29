import { expect, test } from 'claude-code/testing'

import { emptyBoard } from '../../core/fleet/board.ts'
import { sealed } from '../../core/plan/seal.ts'
import { BAND, NOW, reply, world } from './world.ts'

// An idle session still does work every minute (the band's clock, its feed) and, with a warm cache, every 15 seconds.
// Each call to the engine is real CPU: a fake minute cost ~16 ms in the minute's tick and ~2.7 ms in each of the four
// cache ticks, and with 80 busy processes on 8 cores the longest tests ran past the engine's 5 s limit. These budgets
// are per minute of an idle session, measured on the calls the engine sees (the world's hooks).

/** The engine calls the world's hooks see, by kind and, for a file or a key, by what it asked for: `use` the test's `on`, then build the world on `spy` */
function counting() {
  const calls: Record<string, number> = {}
  let on: any
  const spy = ((name: string, ...rest: any[]) => {
    const fn = rest[rest.length - 1]
    const count = (e: any) => {
      const what = (e && (e.path ?? e.key ?? e.name ?? (e.argv && e.argv.slice(0, 2).join(' ')))) ?? ''
      for (const k of [name, `${name} ${what}`]) calls[k] = (calls[k] ?? 0) + 1
    }
    // A streaming event's hook is an async generator and must stay one
    const counted = fn.constructor.name === 'AsyncGeneratorFunction'
      ? async function* (a: any, e: any, ...r: any[]) { count(e); return yield* fn(a, e, ...r) }
      : (a: any, e: any, ...r: any[]) => { count(e); return fn(a, e, ...r) }
    return (on as any)(name, ...rest.slice(0, -1), counted)
  }) as any
  return { calls, spy, use: (onHook: any) => { on = onHook }, reset: () => { for (const k of Object.keys(calls)) delete calls[k] } }
}

/** The engine calls a session made over `minutes` idle minutes, by kind and, for a file or a key, by what it asked for */
async function idle(minutes: number, cache = true) {
  const { calls, spy, use, reset } = counting()
  return async ($: any, onHook: any) => {
    use(onHook)
    const w = world(spy)
    await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
    if (cache) await reply($, 100_000)
    reset()
    await w.clock.advance(minutes * 60_000)
    return calls
  }
}

// Two minutes are enough to see what a minute costs, and each test of this suite pays for the clock it crosses
const MINUTES = 2

test('an idle minute of a session with a warm cache asks the engine for little, and never the same thing twice', async ($, on) => {
  const calls = await (await idle(MINUTES))($, on)
  const over: string[] = []
  const atMost = (k: string, n: number) => { if ((calls[k] ?? 0) > n) over.push(`${k} ×${calls[k]} (at most ${n})`) }
  // clock.every is the engine firing a timer, not a call the plugin makes
  const total = Object.entries(calls).filter(([k]) => !k.includes(' ') && k !== 'clock.every').reduce((n, [, v]) => n + v, 0)
  if (total / MINUTES > 20) over.push(`${total / MINUTES} calls a minute (at most 20)`)
  // The time is asked a few times a minute, not once per 15 seconds by each of the tick, the feed and the cache's check
  atMost('clock.now', 6 * MINUTES)
  // The environment does not change under a session: HOME and the terminal are asked at its start, not again
  atMost('env.get HOME', 0)
  atMost('env.get HC_TERMINAL_ID', 0)
  atMost('env.get TMUX_PANE', 0)
  // The account is read from ~/.claude.json at most once a minute
  atMost('fs.read /home/u/.claude.json', MINUTES)
  // The minute's tick runs once a minute: the 3-minute timer does not run it again
  for (const key of ['samples', 'prompts', 'modelPrompts', 'spend']) atMost(`store.get ${key}`, MINUTES)
  // A day with no log has nothing to read and never will: past days are listed once; only today's and yesterday's again
  const days = Object.entries(calls).filter(([k]) => k.startsWith('fs.list ') && k.includes('/log/'))
  for (const [k, n] of days) if (n > MINUTES) over.push(`${k} ×${n}`)
  if (days.length > 2) over.push(`${days.length} log days listed (at most 2: today and yesterday)`)
  expect(over).toEqual([])
})

const FEEDS = 'fs.list /home/u/.local/state/pace/feeds'
const sessionStart = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)

test('the band\'s render makes no file call: not before the background has read anything, nor with the feeds long past their minute', async ($, on) => {
  const c = counting()
  c.use(on)
  const w = world(c.spy)
  const draw = async () => {
    const ui = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'AbovePrompt', props: BAND as any })
    await ui.drawn({ in: 'pace-band' })
  }
  // A file call names its path: no feeds folder, no log, no account file, no pruning
  const files = () => Object.keys(c.calls).filter(k => k.startsWith('fs.') && k.includes(' '))
  // The first draw comes before anything was read: it shows what the session has, and the background fills the rest in
  await draw()
  expect(files()).toEqual([])
  // Two minutes on with the minute's timers run, as the machine's sleep leaves them: the feeds were last read a minute ago
  await sessionStart($)
  await w.clock.set(NOW + 2 * 60_000)
  c.reset()
  await draw()
  expect(files()).toEqual([])
})

test('the minute\'s tick and /pace refresh read the other harnesses\' feeds again, however recent the last read was', async ($, on) => {
  const c = counting()
  c.use(on)
  const w = world(c.spy)
  await sessionStart($)
  await w.clock.advance(30_000)
  c.reset()
  await $.command.run({ command: 'pace', args: 'refresh' } as any)
  expect(c.calls[FEEDS]).toBe(1)
  // The tick at the minute comes 30 seconds after that read, and does its own: a tick that waited for a full minute
  // since the last read left the next render to do it
  await w.clock.advance(30_000)
  expect(c.calls[FEEDS]).toBe(2)
})

// The board's poll, for a session in a repo that has a board: the cost the budget above leaves out (it runs in a folder in no repo, where the poll asks nothing)
const COMMON = '/repo/.git'
const BOARD = `${COMMON}/pace/board.json`
const agent = (host: string, session: string) => ({ host, template: null, role: 'main', provider: host, pane: null, session, worktree: '/repo', branch: 'main', status: 'idle' as const, task: null, parent: null, capabilities: [], seen: NOW })
/** A board this session is on, with messages of one agent to another: nothing for this session to be woken for, and a file that is not small */
function boardOfOthers(messages: number) {
  const b = emptyBoard({ root: '/repo', commonDir: COMMON })
  b.agents['a-claude-1'] = agent('claude', 'session-a')
  b.agents['a-codex-1'] = agent('codex', 's-x')
  b.agents['a-codex-2'] = agent('codex', 's-y')
  for (let i = 0; i < messages; i++) b.messages.push({ id: `m${i + 1}`, at: NOW, from: 'a-codex-1', to: 'a-codex-2', kind: 'note', body: 'x'.repeat(200), replyTo: null, task: null, readBy: [] })
  b.rev = 2
  return JSON.stringify(sealed(b))
}

test('an idle minute in a repo with a board polls it once every 15 seconds with one read, finds its place once, and stays within the idle budget and that poll', async ($, on) => {
  const c = counting()
  c.use(on)
  const w = world(c.spy)
  w.git.commonDir = COMMON
  w.files[BOARD] = boardOfOthers(40)
  await sessionStart($)
  await reply($, 100_000)
  c.reset()
  await w.clock.advance(MINUTES * 60_000)
  const polls = 4 * MINUTES
  const over: string[] = []
  const atMost = (k: string, n: number) => { if ((c.calls[k] ?? 0) > n) over.push(`${k} ×${c.calls[k]} (at most ${n})`) }
  // The board file is asked for once a poll: not asked whether it is there and then read
  atMost(`fs.read ${BOARD}`, polls)
  atMost(`fs.exists ${BOARD}`, 1)
  // Where the board is is worked out once (git's common directory and the top of the worktree), not at each poll
  atMost('process.run git -C', 2)
  // The 20 calls a minute of a session at rest, and the one read of the board each poll adds
  const total = Object.entries(c.calls).filter(([k]) => !k.includes(' ') && k !== 'clock.every').reduce((n, [, v]) => n + v, 0)
  if (total / MINUTES > 20 + 4) over.push(`${total / MINUTES} calls a minute (at most 24: the 20 and a read every 15 seconds)`)
  expect(over).toEqual([])
})
