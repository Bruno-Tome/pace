// The Codex opener end to end: `node adapters/codex/open.ts [band|fleet]`, as the pace skill runs it, against a tmux of the test's own. Run by Node:
// `node --test adapters/codex/open.node-test.ts`.

import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../../testing/node.ts'
import { fakeTmux } from '../../testing/fake-tmux.ts'
import { feedFile, type PaceFeed } from '../../core/pacing/host.ts'

const open = join(import.meta.dirname, 'open.ts')
const NOW = Date.now()

const feed = (session: string, terminal: string, over: Partial<PaceFeed> = {}): PaceFeed => ({
  version: 1, host: 'codex', provider: 'codex', session, terminal, cwd: '/work/api', at: NOW,
  snapshot: { samples: [{ at: NOW, quotas: { five_hour: { percent: 30, resetsAt: NOW + 2 * 3600_000 } } }], prompts: [], cache: null, noCache: true }, ...over,
})

/** A home holding the feeds given, and a tmux of its own (its panes are none) */
function world(...feeds: PaceFeed[]) {
  const dir = mkdtempSync(join(tmpdir(), 'pace-open-'))
  for (const f of feeds) {
    const path = join(dir, feedFile(f.host, f.session))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(f))
  }
  return { dir, tmux: fakeTmux(dir) }
}

/** Runs the opener in the pane `pane` of that tmux, or outside tmux with none */
const run = (w: ReturnType<typeof world>, args: string[], pane: string | null = '%7', path = w.tmux.env.PATH) =>
  spawnSync(process.execPath, [open, ...args], { encoding: 'utf8', env: { PATH: path, FAKE_TMUX_DIR: w.tmux.env.FAKE_TMUX_DIR, HOME: w.dir, ...(pane ? { TMUX: '/tmp/tmux-1/default,1,0', TMUX_PANE: pane } : {}) } })

const splits = (w: ReturnType<typeof world>) => w.tmux.calls().filter(c => c[0] === 'split-window')

describe('node adapters/codex/open.ts', () => {
  test('opens the session\'s band in a tmux split, marked with the band of its session, and says so in one line', () => {
    const w = world(feed('s1', '%7'))
    const r = run(w, ['band'])
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('Pace opened in a tmux split; q there closes it\n')
    expect(splits(w).length).toBe(1)
    expect(splits(w)[0]!.join(' ')).toContain('bin/band.ts')
    expect(splits(w)[0]!.join(' ')).toContain(feedFile('codex', 's1'))
    expect(w.tmux.panes()).toEqual([['%20', 'band:s1']])
  })

  test('asked again it focuses the split it opened, and opens no second', () => {
    const w = world(feed('s1', '%7'))
    run(w, ['band'])
    const again = run(w, ['band'])
    expect(again.status).toBe(0)
    expect(again.stdout).toBe('Pace is already open in a tmux split\n')
    expect(splits(w).length).toBe(1)
    expect(w.tmux.calls().some(c => c[0] === 'select-pane')).toBe(true)
  })

  test('with no argument opens the pooled charts of Codex, under the key the hook finds them by', () => {
    const w = world(feed('s1', '%7'))
    expect(run(w, []).status).toBe(0)
    expect(splits(w)[0]!.join(' ')).toContain("'--harness' 'codex'")
    expect(w.tmux.panes()).toEqual([['%20', 'pane:codex']])
  })

  test('fleet opens the fleet under the key every session shares', () => {
    const w = world(feed('s1', '%7'))
    expect(run(w, ['fleet']).status).toBe(0)
    expect(splits(w)[0]!.join(' ')).toContain('bin/fleet.ts')
    expect(w.tmux.panes()).toEqual([['%20', 'panel']])
  })

  test('the session is the Codex in this pane: another pane\'s feed is not it', () => {
    const w = world(feed('mine', '%7'), feed('other', '%8', { at: NOW + 1000 }))
    run(w, ['band'])
    expect(w.tmux.panes()).toEqual([['%20', 'band:mine']])
  })

  test('outside tmux it opens nothing, says why and fails', () => {
    const w = world(feed('s1', '%7'))
    const r = run(w, [], null)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('not running in tmux')
    expect(w.tmux.calls()).toEqual([])
  })

  test('with no feed from this pane it says so and fails', () => {
    const w = world(feed('s1', '%8'))
    const r = run(w, ['band'])
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('has no feed from this Codex')
    expect(splits(w).length).toBe(0)
  })

  test('an argument it does not know is said, and opens nothing', () => {
    const w = world(feed('s1', '%7'))
    const r = run(w, ['bogus'])
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('use /pace, /pace band or /pace fleet')
    expect(splits(w).length).toBe(0)
  })

  test('where tmux cannot split it says so and fails', () => {
    const w = world(feed('s1', '%7'))
    const broken = join(w.dir, 'broken')
    mkdirSync(broken)
    writeFileSync(join(broken, 'tmux'), '#!/bin/sh\nexit 1\n')
    chmodSync(join(broken, 'tmux'), 0o755)
    const r = run(w, ['band'], '%7', `${broken}:${process.env.PATH ?? ''}`)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('Could not open pace in a tmux split')
  })
})
