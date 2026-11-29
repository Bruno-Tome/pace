// The load check, on Node: each Node view's read and draw, and the band client's call, on the feeds a busy week makes (testing/load.ts), each within a budget.
// Run by Node: `node --test testing/load.node-test.ts`; not a *.test.ts, which Claude Code would load and cannot.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from './node.ts'
import { withinBudget } from './budget.ts'
import { loadActivity, loadFeeds } from './load.ts'
import { DEFAULT_QUERY } from '../core/history/activity.ts'
import { fleetModel, fleetScreen } from '../core/fleet/fleet.ts'
import { feedFile } from '../core/pacing/host.ts'
import { NEW_SEND, sendForm, sendScreen } from '../core/fleet/send.ts'
import { activityScreen } from '../core/view.ts'
import { FleetReader, type FleetDeps } from '../adapters/fleet.ts'

const band = join(import.meta.dirname, '..', 'bin', 'band.ts')

/** A home holding the busy week's feeds, and the panes tmux would list for them: one agent each, as the feeds name their terminals */
function busy(now: number) {
  const home = mkdtempSync(join(tmpdir(), 'pace-load-'))
  const feeds = loadFeeds(now)
  for (const f of feeds) {
    const path = join(home, feedFile(f.host, f.session))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(f))
  }
  const listing = feeds.map(f => [f.terminal, f.cwd, f.provider, 'state=working:app=' + f.host, '', '@1', 'main', '0'].join('\t')).join('\n')
  const calls = { tmux: 0 }
  const deps: FleetDeps = { tmux: () => { calls.tmux++; return listing }, branch: () => 'main' }
  return { home, deps, calls }
}

describe('a budget', () => {
  test('passes a step within it and fails a deliberately slow one, saying which and by how much', () => {
    withinBudget('quick', 200, () => {})
    const slow = () => { const until = performance.now() + 60; while (performance.now() < until); }
    let said = ''
    try {
      withinBudget('a slow step', 20, slow)
    } catch (error) {
      said = (error as Error).message
    }
    expect(said).toMatch(/a slow step/)
    expect(said).toMatch(/budget 20 ms/)
  })
})

describe('the Node views on a busy week', () => {
  const now = Date.now()

  test('the fleet: tmux is asked once a read, and a read of a changed key, the model and the screen fit the budget', () => {
    const w = busy(now)
    const reader = new FleetReader(w.home, w.deps)
    withinBudget('the fleet, a cold read', 500, () => reader.read(now))
    const before = w.calls.tmux
    let at = now
    let reads = 0
    withinBudget('the fleet, a redraw on a changed minute', 250, () => {
      at += 60_000
      reads++
      const input = reader.read(at)
      fleetScreen(fleetModel({ pace: input.pace, ql: input.ql, agents: input.agents, now: at }), { tab: 'provider', cols: 100, rows: 40, now: at })
    })
    // One list-panes a read, however many agents: a call is a process
    expect(w.calls.tmux - before).toBe(reads)
  })

  test('send: the form worked out from the fleet and drawn fits the budget', () => {
    const w = busy(now)
    const reader = new FleetReader(w.home, w.deps)
    withinBudget('send, the form', 250, () => {
      const input = reader.read(now)
      const model = fleetModel({ pace: input.pace, ql: input.ql, agents: input.agents, now })
      sendScreen(NEW_SEND, sendForm({ recommended: model.recommended, agents: model.agents }, w.home), { cols: 100, home: w.home })
    })
  })

  test('activity: a year of it, all of it, by model, fits the budget', () => {
    const rows = loadActivity(now)
    withinBudget('activity, a year by model', 500, () => {
      activityScreen(rows, { ...DEFAULT_QUERY, range: 'all', by: 'model' }, { cols: 100, rows: 40, now, zone: 0 })
    })
  })

  test('the band client: a call for a harness answers well under the engine\'s second', () => {
    const w = busy(now)
    withinBudget('the band client, a call', 600, () => {
      const run = spawnSync(process.execPath, [band, '--harness', 'claude', '--once'], { env: { ...process.env, HOME: w.home }, encoding: 'utf8' })
      expect(run.status).toBe(0)
      expect(run.stdout.length).toBeGreaterThan(0)
    })
  })
})
