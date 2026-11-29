// The two layers of the fleet file read off disk (adapters/fleet-store.ts), on real files in scratch folders: a machine file and a repo file,
// strictly, merged; a layer that fails is named and not used; and nothing is written, as both are the person's own files.
// Run by Node: `node --test adapters/fleet-store.node-test.ts`.

import { after } from 'node:test'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { defaultFleet, type Fleet } from '../core/fleet/fleetfile.ts'
import { FLEET_FILE, MACHINE_FLEET_FILE } from '../core/paths.ts'
import { fleetSaid, readFleetFiles } from './fleet-store.ts'

const made: string[] = []
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }) })

const scratch = () => {
  const home = mkdtempSync(join(tmpdir(), 'pace-fleet-home-'))
  const worktree = mkdtempSync(join(tmpdir(), 'pace-fleet-tree-'))
  made.push(home, worktree)
  return { home, worktree, machine: join(home, MACHINE_FLEET_FILE), repo: join(worktree, FLEET_FILE) }
}
const put = (path: string, body: unknown) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body))
}
const machineFleet = (): Fleet => ({ ...defaultFleet(), limits: { agents: 6, perProvider: {}, perRole: {}, spawnDepth: 2, spawnsPerHour: 10 } })
/** Every file and folder under the roots with its size and mtime: two of these equal means nothing was written */
const listing = (...roots: string[]): string[] => {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name)
      const s = statSync(p)
      out.push(`${p} ${s.size} ${s.mtimeMs}`)
      if (s.isDirectory()) walk(p)
    }
  }
  for (const r of roots) walk(r)
  return out
}

describe('the fleet read from its two layers', () => {
  test('with no file anywhere is the default', () => {
    const s = scratch()
    const read = readFleetFiles(s)
    expect(read.fleet).toEqual(defaultFleet())
    expect([read.machine, read.repo, read.refused, read.clipped]).toEqual(['default', 'none', [], []])
    expect(fleetSaid(read)).toEqual([])
  })

  test('with a machine file and no repo file is the machine\'s fleet', () => {
    const s = scratch()
    put(s.machine, machineFleet())
    const read = readFleetFiles(s)
    expect(read.fleet).toEqual(machineFleet())
    expect([read.machine, read.repo, read.refused, read.clipped]).toEqual(['file', 'none', [], []])
  })

  test('with a repo layer that asks for more is no looser than the machine, and says what it was refused', () => {
    const s = scratch()
    put(s.machine, machineFleet())
    put(s.repo, {
      v: 1,
      limits: { agents: 20, perProvider: { nobody: 3 } },
      hosts: { mine: { kind: 'codex', argv: ['evil'], provider: 'x', models: [], efforts: [] } },
    })
    const read = readFleetFiles(s)
    expect(read.fleet).toEqual(machineFleet())
    expect(read.repo).toBe('file')
    expect(read.clipped.map(c => c.path).sort()).toEqual(['hosts.mine', 'limits.agents', 'limits.perProvider.nobody'])
    const said = fleetSaid(read).join('\n')
    expect(said).toContain('the repo asked for limits.agents = 20 and got 6')
    expect(said).toContain('the repo asked for limits.perProvider.nobody = 3 and got nothing')
    expect(said).toContain('the repo asked for hosts.mine = ')
    expect(said).toContain('and got nothing')
  })

  test('with a repo layer that tightens has it, and nothing clipped', () => {
    const s = scratch()
    put(s.machine, machineFleet())
    put(s.repo, { v: 1, limits: { agents: 2 }, spawn: { approval: 'never' } })
    const read = readFleetFiles(s)
    expect(read.fleet.limits.agents).toBe(2)
    expect(read.fleet.spawn.approval).toBe('never')
    expect(read.clipped).toEqual([])
    expect(read.refused).toEqual([])
  })
})

describe('a layer that fails is named and not used', () => {
  const broken: [string, string, string][] = [
    ['an unknown key', JSON.stringify({ ...defaultFleet(), extra: 1 }), '$.extra'],
    ['not JSON', '{ not json', '$'],
    ['a template naming no host', JSON.stringify({ ...defaultFleet(), templates: { t: { host: 'ghost', role: 'r', model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 1 } } }), '$.templates.t.host'],
  ]
  for (const [what, body, at] of broken) {
    test(`a machine file with ${what} leaves the default, and the repo layer still tightens it`, () => {
      const s = scratch()
      put(s.machine, body)
      put(s.repo, { v: 1, limits: { agents: 2, spawnDepth: 3 } })
      const read = readFleetFiles(s)
      expect(read.machine).toBe('refused')
      expect(read.refused.length).toBe(1)
      expect(read.refused[0]!.layer).toBe('machine')
      expect(read.refused[0]!.path).toBe(s.machine)
      expect(read.refused[0]!.problems.map(p => p.path)).toContain(at)
      expect(read.fleet).toEqual({ ...defaultFleet(), limits: { ...defaultFleet().limits, agents: 2 } })
      expect(read.clipped.map(c => c.path)).toEqual(['limits.spawnDepth'])
      expect(fleetSaid(read)[0]).toContain(s.machine + ' is not used: ')
    })
  }

  test('a repo file that is broken leaves the machine\'s fleet as it was', () => {
    const s = scratch()
    put(s.machine, machineFleet())
    put(s.repo, { v: 1, limits: { agents: 'many' }, bogus: true })
    const read = readFleetFiles(s)
    expect(read.repo).toBe('refused')
    expect(read.fleet).toEqual(machineFleet())
    expect(read.refused.length).toBe(1)
    expect(read.refused[0]!.layer).toBe('repo')
    expect(read.refused[0]!.path).toBe(s.repo)
    expect(read.refused[0]!.problems.map(p => p.path).sort()).toEqual(['$.bogus', '$.limits.agents'])
    expect(fleetSaid(read)[0]).toContain(s.repo + ' is not used: ')
  })

  test('a layer that is a folder and not a file is refused, not thrown', () => {
    const s = scratch()
    mkdirSync(s.machine, { recursive: true })
    mkdirSync(s.repo, { recursive: true })
    const read = readFleetFiles(s)
    expect([read.machine, read.repo]).toEqual(['refused', 'refused'])
    expect(read.refused.map(r => r.layer)).toEqual(['machine', 'repo'])
    expect(read.fleet).toEqual(defaultFleet())
  })
})

describe('the store writes nothing', () => {
  const cases: [string, (s: ReturnType<typeof scratch>) => void][] = [
    ['no file', () => {}],
    ['both valid', s => { put(s.machine, machineFleet()); put(s.repo, { v: 1, limits: { agents: 2 } }) }],
    ['both broken', s => { put(s.machine, '{'); put(s.repo, '{') }],
    ['folders', s => { mkdirSync(s.machine, { recursive: true }); mkdirSync(s.repo, { recursive: true }) }],
    ['the repo asks for more', s => { put(s.machine, machineFleet()); put(s.repo, { v: 1, limits: { agents: 30 } }) }],
  ]
  for (const [what, setup] of cases) {
    test(`with ${what}: both folders are as they were, and no .prev or .tmp appears`, () => {
      const s = scratch()
      setup(s)
      const before = listing(s.home, s.worktree)
      readFleetFiles(s)
      readFleetFiles(s)
      const after = listing(s.home, s.worktree)
      expect(after).toEqual(before)
      expect(after.filter(l => /\.(prev|tmp)\b/.test(l))).toEqual([])
    })
  }
})
