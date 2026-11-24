// The fleet file in its two layers, read off disk (ADR 0031): the machine's `<home>/.config/pace/fleet.json` and the repo's
// `<worktree>/.pace/fleet.json`, each strictly, then merged so the repo can only tighten. Both are the person's own hand-edited
// files, so pace writes neither: there is no write here. A layer that fails is named and not used, and a broken machine file
// leaves the built-in default, which the repo's layer still only tightens. The file is small, so nothing is cached.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { fleetfile } from '../core/api.ts'
import { FLEET_FILE, MACHINE_FLEET_FILE } from '../core/paths.ts'
import { problemsText, type Checked, type Problem } from '../core/schema.ts'

type Fleet = fleetfile.Fleet
type Clipped = fleetfile.Clipped

/** A layer that was not used: where it is and what is wrong with it */
export type RefusedLayer = { layer: 'machine' | 'repo'; path: string; problems: Problem[] }
export type FleetRead = {
  fleet: Fleet
  /** what the repo asked for and the merge refused or narrowed */
  clipped: Clipped[]
  refused: RefusedLayer[]
  machine: 'file' | 'default' | 'refused'
  repo: 'file' | 'none' | 'refused'
}

/** A layer's file: none when it is not there, its text, or the fault that kept it from being read (a folder, no permission) */
function load(path: string): { text: string } | { missing: true } | { problems: Problem[] } {
  try {
    return { text: readFileSync(path, 'utf8') }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { missing: true }
    return { problems: [{ path: '$', message: 'cannot be read: ' + (code ?? String(e)) }] }
  }
}

/** The fleet of this machine and worktree: the default, or the machine's file, tightened by the repo's */
export function readFleetFiles(where: { worktree: string; home: string }): FleetRead {
  const refused: RefusedLayer[] = []
  const layer = <T>(which: 'machine' | 'repo', path: string, read: (text: string) => Checked<T>): { value: T } | 'none' | 'refused' => {
    const got = load(path)
    if ('missing' in got) return 'none'
    const checked = 'text' in got ? read(got.text) : ({ ok: false, problems: got.problems } as const)
    if (checked.ok) return { value: checked.value }
    refused.push({ layer: which, path, problems: checked.problems })
    return 'refused'
  }
  const m = layer('machine', join(where.home, MACHINE_FLEET_FILE), fleetfile.readFleet)
  const r = layer('repo', join(where.worktree, FLEET_FILE), fleetfile.readRepoFleet)
  const base = typeof m === 'object' ? m.value : fleetfile.defaultFleet()
  const merged = typeof r === 'object' ? fleetfile.mergeFleet(base, r.value) : { fleet: base, clipped: [] }
  return {
    fleet: merged.fleet,
    clipped: merged.clipped,
    refused,
    machine: typeof m === 'object' ? 'file' : m === 'none' ? 'default' : 'refused',
    repo: typeof r === 'object' ? 'file' : r,
  }
}

const show = (v: unknown): string => (v === undefined ? 'nothing' : JSON.stringify(v))

/** One sentence per fault, for /pace status and /pace fleet */
export function fleetSaid(read: FleetRead): string[] {
  return [
    ...read.refused.map(r => `${r.path} is not used: ${problemsText(r.problems)}`),
    ...read.clipped.map(c => `the repo asked for ${c.path} = ${show(c.asked)} and got ${show(c.got)}`),
  ]
}
