// The idle poll that wakes a session for what is on the board (adapters/board-wake.ts), in a scratch repo: it asks the board every so often, tells the session once for the messages unread, never while
// the session is busy (it tells it when the session is idle), and stops when stopped. Run by Node: `node --test adapters/board-wake.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { boardCallOf, type BoardToolCall } from '../core/api.ts'
import { callBoard } from './board-port.ts'
import { startBoardWake } from './board-wake.ts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-wake-')))
  git(root, 'init', '-q')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
  return root
}
const call = (name: string, input: unknown): BoardToolCall => {
  const r = boardCallOf(name, input)
  if (!('call' in r)) throw new Error(r.result.text)
  return r.call
}
const ME = { host: 'pi', provider: 'pi', session: 'p-1', pane: null }
const OTHER = { host: 'codex', provider: 'codex', session: 'c-1', pane: null }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('waking a session for the board', () => {
  test('tells it once for the messages unread when it is idle, not before, and again only for new ones', async () => {
    const root = repo()
    await callBoard(call('pace_board', {}), ME, root, 1) // reading only: the session is not on the board yet
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 2)
    const woke: string[] = []
    let busy = true
    const w = startBoardWake({ who: ME, cwd: root, idle: () => !busy, wake: t => { woke.push(t) }, every: 20 })
    try {
      await callBoard(call('pace_say', { to: 'a-pi-1', body: 'are you there?', kind: 'question' }), OTHER, root, 3)
      await sleep(120)
      expect(woke).toEqual([])
      busy = false
      await sleep(120)
      expect(woke).toEqual(['pace: a message for you is on the board, from a-codex-2: read it with pace_inbox.'])
      await sleep(120)
      expect(woke.length).toBe(1)
      await callBoard(call('pace_inbox', {}), ME, root, 4)
      await callBoard(call('pace_say', { to: 'a-pi-1', body: 'and again' }), OTHER, root, 5)
      await sleep(120)
      expect(woke.length).toBe(2)
    } finally {
      w.stop()
    }
  })

  test('check asks at once, and says whether it woke the session; stop ends the poll', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    const woke: string[] = []
    const w = startBoardWake({ who: ME, cwd: root, idle: () => true, wake: t => { woke.push(t) }, every: 60_000 })
    try {
      expect(await w.check()).toBe(false)
      await callBoard(call('pace_say', { to: 'a-pi-1', body: 'hello' }), OTHER, root, 2)
      expect(await w.check()).toBe(true)
      expect(await w.check()).toBe(false)
      expect(woke.length).toBe(1)
    } finally {
      w.stop()
    }
    await callBoard(call('pace_say', { to: 'a-pi-1', body: 'later' }), OTHER, root, 3)
    expect(await w.check()).toBe(false)
    expect(woke.length).toBe(1)
  })

  test('a board that cannot be read wakes nothing, and nothing throws', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pace-wake-')))
    const woke: string[] = []
    const w = startBoardWake({ who: ME, cwd: dir, idle: () => true, wake: t => { woke.push(t) }, every: 60_000 })
    try {
      expect(await w.check()).toBe(false)
    } finally {
      w.stop()
    }
    expect(woke).toEqual([])
  })
})

describe('telling the person what an agent asked', () => {
  test('is a toast, once for the questions open, whether or not the session is idle, and again for a new one', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    const asked: string[] = []
    const w = startBoardWake({ who: ME, cwd: root, idle: () => false, wake: () => {}, ask: t => { asked.push(t) }, every: 60_000 })
    try {
      expect(await w.check()).toBe(false)
      await callBoard(call('pace_say', { to: 'user', body: 'which node version?', kind: 'question' }), OTHER, root, 2)
      await w.check()
      expect(asked).toEqual(['pace: a-codex-2 asks you: which node version? (answer with /pace say a-codex-2 <text>)'])
      await w.check()
      expect(asked.length).toBe(1)
      await callBoard(call('pace_say', { to: 'user', body: 'and the port?', kind: 'question' }), OTHER, root, 3)
      await w.check()
      expect(asked[1]).toBe('pace: 2 questions for you on the board, from a-codex-2: see /pace fleet')
    } finally {
      w.stop()
    }
  })

  test('a poll with no toast to give asks nothing of anyone', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'user', body: 'q?', kind: 'question' }), OTHER, root, 1)
    const w = startBoardWake({ who: ME, cwd: root, idle: () => true, wake: () => {}, every: 60_000 })
    try {
      expect(await w.check()).toBe(false)
    } finally {
      w.stop()
    }
  })
})

describe('a wake or a toast that fails', () => {
  test('a wake that throws is tried again on the next check: the session was not told', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    await callBoard(call('pace_say', { to: 'a-pi-1', body: 'are you there?' }), OTHER, root, 2)
    const woke: string[] = []
    let fail = true
    const w = startBoardWake({ who: ME, cwd: root, idle: () => true, wake: t => { if (fail) throw new Error('closing'); woke.push(t) }, every: 60_000 })
    try {
      expect(await w.check()).toBe(false)
      expect(woke).toEqual([])
      fail = false
      expect(await w.check()).toBe(true)
      expect(woke.length).toBe(1)
    } finally {
      w.stop()
    }
  })

  test('a toast that throws is given again on the next check, and the wake goes out in the same check', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    await callBoard(call('pace_say', { to: 'a-pi-1', body: 'are you there?' }), OTHER, root, 2)
    await callBoard(call('pace_say', { to: 'user', body: 'which node version?', kind: 'question' }), OTHER, root, 3)
    const woke: string[] = []
    const asked: string[] = []
    let fail = true
    const w = startBoardWake({ who: ME, cwd: root, idle: () => true, wake: t => { woke.push(t) }, ask: t => { if (fail) throw new Error('no toast'); asked.push(t) }, every: 60_000 })
    try {
      expect(await w.check()).toBe(true)
      expect(woke.length).toBe(1)
      expect(asked).toEqual([])
      fail = false
      await w.check()
      expect(asked.length).toBe(1)
    } finally {
      w.stop()
    }
  })
  test('an idle poll over a board that did not change spawns no process, and still sees what is written', async () => {
    const root = repo()
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    const bin = realpathSync(mkdtempSync(join(tmpdir(), 'pace-shim-')))
    const log = join(bin, 'calls.log')
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
    writeFileSync(join(bin, 'git'), `#!/bin/sh\necho x >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 })
    const spawned = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0)
    const woke: string[] = []
    const w = startBoardWake({ who: ME, cwd: root, idle: () => true, wake: t => { woke.push(t) }, every: 60_000 })
    const path = process.env.PATH
    process.env.PATH = `${bin}:${path}`
    try {
      await w.check()
      const first = spawned()
      for (let i = 0; i < 20; i++) await w.check()
      // The place of the board is worked out once: twenty idle polls spawn no process
      expect(spawned()).toBe(first)
      // A board that changed is read again
      await callBoard(call('pace_say', { to: 'a-pi-1', body: 'now?' }), OTHER, root, 3)
      const before = spawned()
      expect(await w.check()).toBe(true)
      expect(woke.length).toBe(1)
      expect(spawned()).toBe(before)
    } finally {
      process.env.PATH = path
      w.stop()
    }
  })
})
