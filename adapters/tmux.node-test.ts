// Starting work in tmux, against a real tmux of the test's own: a server on a socket in a scratch folder, and an agent that writes down the arguments it was
// started with, so what a task becomes on its way is read, not assumed. Run by Node: `node --test adapters/tmux.node-test.ts`.

import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { fakeTmux } from '../testing/fake-tmux.ts'
import { shellWords } from '../testing/shell.ts'
import { NotAFolder, showInSplit, startWork } from './tmux.ts'

const hasTmux = spawnSync('tmux', ['-V']).status === 0

describe('a view in a split', () => {
  test('is the program and its arguments as the shell hands them over, whatever they hold: a quote, a space, $(…), a leading dash', () => {
    const tmux = fakeTmux()
    const mark = `pwned-${Date.now()}`
    const argv = ["/home/it's here/node", 'bin/band.ts', 'a b', `$(touch ${mark})`, '-x', '"d"', '']
    const was = { PATH: process.env.PATH, FAKE_TMUX_DIR: process.env.FAKE_TMUX_DIR }
    Object.assign(process.env, tmux.env)
    try {
      showInSplit('k', argv)
    } finally {
      Object.assign(process.env, was)
    }
    const run = tmux.calls().find(c => c[0] === 'split-window')!.at(-1)!
    expect(shellWords(run)).toEqual(argv)
    expect(existsSync(join(process.cwd(), mark))).toBe(false)
  })

  test('goes where its view says: the band short and under, every other beside, 64 columns', () => {
    const tmux = fakeTmux()
    const was = { PATH: process.env.PATH, FAKE_TMUX_DIR: process.env.FAKE_TMUX_DIR }
    Object.assign(process.env, tmux.env)
    try {
      showInSplit('band:s1', ['band'], 'band')
      showInSplit('panel', ['fleet'], 'fleet')
      showInSplit('pane:codex', ['charts'])
    } finally {
      Object.assign(process.env, was)
    }
    expect(tmux.calls().filter(c => c[0] === 'split-window').map(c => c.slice(1, 5))).toEqual([['-v', '-d', '-l', '8'], ['-h', '-d', '-l', '64'], ['-h', '-d', '-l', '64']])
  })
})

describe('starting work', () => {
  /** A folder that is there, for the agent to start in */
  const api = mkdtempSync(join(tmpdir(), 'pace-api-'))

  test('asks tmux for a new window in the folder, running the agent on the task as an argument of its own', () => {
    const tmux = fakeTmux()
    const was = { PATH: process.env.PATH, FAKE_TMUX_DIR: process.env.FAKE_TMUX_DIR }
    Object.assign(process.env, tmux.env)
    try {
      startWork({ host: 'claude', folder: api, task: 'fix the tests' })
    } finally {
      Object.assign(process.env, was)
    }
    expect(tmux.calls().filter(c => c[0] === 'new-window')).toEqual([['new-window', '-d', '-n', 'fix the tests', '-c', api, 'claude', '--', 'fix the tests']])
  })

  test('a folder with a quote, spaces, $(…) and a leading dash is one argument of tmux, and nothing it names runs', () => {
    const root = mkdtempSync(join(tmpdir(), 'pace-folder-'))
    // A name that would create a file in the working folder if a shell ever read it
    const mark = `pwned-${Date.now()}`
    const odd = join(root, `-a b'c"d $(touch ${mark}) ;x`)
    mkdirSync(odd)
    const tmux = fakeTmux()
    const was = { PATH: process.env.PATH, FAKE_TMUX_DIR: process.env.FAKE_TMUX_DIR }
    Object.assign(process.env, tmux.env)
    try {
      startWork({ host: 'codex', folder: odd, task: 'go' })
    } finally {
      Object.assign(process.env, was)
    }
    expect(tmux.calls().filter(c => c[0] === 'new-window')[0]!.slice(4, 6)).toEqual(['-c', odd])
    expect(existsSync(join(process.cwd(), mark))).toBe(false)
  })

  test('a folder that is no directory starts nothing and says so: tmux would start the agent somewhere else without a word', () => {
    const tmux = fakeTmux()
    const was = { PATH: process.env.PATH, FAKE_TMUX_DIR: process.env.FAKE_TMUX_DIR }
    Object.assign(process.env, tmux.env)
    let error: unknown
    try {
      startWork({ host: 'claude', folder: '/no/such/folder', task: 'go' })
    } catch (e) {
      error = e
    } finally {
      Object.assign(process.env, was)
    }
    expect(error instanceof NotAFolder).toBe(true)
    expect((error as Error).message).toBe('/no/such/folder is not a directory')
    expect(tmux.calls().filter(c => c[0] === 'new-window')).toEqual([])
  })

  test('with a real tmux, a task of shell and flag syntax reaches the agent as one argument after --, and the window is named for it', () => {
    if (!hasTmux) return
    const root = mkdtempSync(join(tmpdir(), 'pace-realtmux-'))
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const written = join(root, 'args.txt')
    // An agent that writes each argument it got on a line of its own, then stays a moment
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> '${written}'; done\nsleep 3\n`)
    chmodSync(join(bin, 'claude'), 0o755)
    const task = `#(echo hi)x; touch ${root}/pwned && echo '$(whoami)' "y" --dangerously-skip-permissions`
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TMUX_TMPDIR: root }
    delete env.TMUX
    const tmux = (...args: string[]) => execFileSync('tmux', ['-f', '/dev/null', ...args], { env, encoding: 'utf8' })
    const was = { PATH: process.env.PATH, TMUX_TMPDIR: process.env.TMUX_TMPDIR, TMUX: process.env.TMUX }
    try {
      tmux('new-session', '-d', '-s', 'work', '-x', '120', '-y', '30')
      Object.assign(process.env, { PATH: env.PATH, TMUX_TMPDIR: root })
      delete process.env.TMUX
      startWork({ host: 'claude', folder: root, task })
      for (let i = 0; i < 60 && !existsSync(written); i++) spawnSync('sleep', ['0.1'])
      expect(readFileSync(written, 'utf8').split('\n').filter(Boolean)).toEqual(['--', task])
      expect(existsSync(join(root, 'pwned'))).toBe(false)
      // The window is named for the task, # and all: the format in it is not expanded
      expect(tmux('list-windows', '-F', '[#{window_name}]')).toContain(`[${task.slice(0, 32)}]`)
    } finally {
      try { tmux('kill-server') } catch {}
      Object.assign(process.env, was)
      if (was.TMUX === undefined) delete process.env.TMUX
    }
  })
})