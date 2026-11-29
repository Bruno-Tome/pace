// A spawn waiting for the person, for a host's test: put on the board by a second session through a fake port, in a home whose machine fleet
// has one template. Nothing is started: the port is a fake and the harness's mode is not given, so the spawn is left pending.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { boardCallOf } from '../core/api.ts'
import { defaultFleet } from '../core/fleet/fleetfile.ts'
import { MACHINE_FLEET_FILE } from '../core/paths.ts'
import { callBoard } from '../adapters/board-port.ts'
import type { SpawnPort } from '../adapters/spawn.ts'

/** Writes the home's machine fleet: one template, and room for `most` agents */
export function fleetWith(home: string, most: number): void {
  const f = defaultFleet()
  f.limits.agents = most
  // A program that does nothing: where a test goes wrong and a host's own port starts what was approved, no agent is started with it
  f.hosts.claude!.argv = ['true']
  f.templates.review = { host: 'claude', role: 'reviewer', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 20 }
  mkdirSync(dirname(join(home, MACHINE_FLEET_FILE)), { recursive: true })
  writeFileSync(join(home, MACHINE_FLEET_FILE), JSON.stringify(f))
}

/** A spawn of the template asked for by another session on the board of `dir`, left waiting for the person: its id */
export async function waitingSpawn(dir: string, home: string): Promise<string> {
  fleetWith(home, 8)
  const port: SpawnPort = { addWorktree: () => ({ ok: true }), openWindow: () => ({ ok: true, pane: '%31' }), closePane: () => {} }
  const r = boardCallOf('pace_spawn', { use: 'review', why: 'a second pair of eyes' })
  if (!('call' in r)) throw new Error(r.result.text)
  const said = await callBoard(r.call, { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, dir, Date.now(), { home, port })
  const id = /(\S+) waits for the user/.exec(said.text)?.[1]
  if (!id) throw new Error('the spawn was not left waiting: ' + said.text)
  return id
}
