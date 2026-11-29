// The core is grouped by concern, and the layers are held (the audit's refactor). core/ keeps a few shared modules flat at its root, the vocabulary every folder speaks (the units, the
// paths, the schemas, the plan's steps, a Check as data...), and the one door, api.ts; the rest is in folders, in layers from the bottom: pacing (quotas, the host's feed and registry, the gears), history
// (the log and the activity read from it), plan (the plan file and its run file), view (every drawing), fleet (the board, the fleet file, tmux, spawning), run (the run's state machine, its tools, its host and the routing of a command). A folder's one entry may sit beside it (run.ts beside run/, view.ts beside view/). A file imports its own folder, the root and the layers below it; an import
// the other way fails, unless it is listed in testing/core-layers.baseline.json, which may only shrink (today's, the first measurement of the layers). Node-only: it reads every import.
// Run by Node: `node --test testing/core-layers.node-test.ts`.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const BASELINE = join(import.meta.dirname, 'core-layers.baseline.json')
/** The folders, bottom first */
const LAYERS = ['pacing', 'history', 'plan', 'view', 'fleet', 'run']
/** What sits flat in core/: the shared vocabulary, the door, and the entry of a folder beside it */
const FLAT = ['format', 'paths', 'schema', 'command', 'plan', 'checks', 'prefs', 'chips', 'readme', 'api', 'run', 'view']
const ENTRY: Record<string, string> = { run: 'run', view: 'view' }
const MAX_FILES = 20

const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])

/** A core file's layer: -1 for the root's shared modules, a folder's index, Infinity for the door */
const layerOf = (file: string): number => {
  const parts = file.split('/')
  if (parts.length === 2) {
    const name = parts[1]!.replace(/\.tsx?$/, '')
    return name === 'api' ? Infinity : ENTRY[name] ? LAYERS.indexOf(ENTRY[name]!) : -1
  }
  return LAYERS.indexOf(parts[1]!)
}

/** Every import of a core file by another, as "file imports file", that goes up a layer */
function upward(): string[] {
  const found: string[] = []
  for (const f of sources('core')) {
    const own = layerOf(f)
    if (own === Infinity) continue
    for (const m of readFileSync(join(ROOT, f), 'utf8').matchAll(/\bfrom\s+'(\.\.?\/[^']+\.tsx?)'/g)) {
      const target = join(dirname(f), m[1]!)
      if (!target.startsWith('core/')) continue
      if (layerOf(target) > own) found.push(`${f} imports ${target}`)
    }
  }
  return found.sort()
}

const baseline = (): string[] => existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) as string[] : []

describe('the core by concern', () => {
  test('a file is flat in core/ only if it is shared vocabulary, the door or a folder\'s entry; every other is in its folder', () => {
    const flat = readdirSync(join(ROOT, 'core'), { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name.replace(/\.tsx?$/, ''))
    expect(flat.filter(n => !FLAT.includes(n)).sort()).toEqual([])
    const folders = readdirSync(join(ROOT, 'core'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
    expect(folders.filter(n => !LAYERS.includes(n)).sort()).toEqual([])
  })

  test('no folder holds more than twenty files', () => {
    for (const d of LAYERS) if (existsSync(join(ROOT, 'core', d))) expect(readdirSync(join(ROOT, 'core', d)).length).toBeLessThanOrEqual(MAX_FILES)
  })

  test('no import goes up a layer beyond the baseline', () => {
    const allowed = new Set(baseline())
    expect(upward().filter(v => !allowed.has(v))).toEqual([])
  })

  test('the baseline lists only what is still imported: it may only shrink', () => {
    const now = new Set(upward())
    expect(baseline().filter(v => !now.has(v))).toEqual([])
  })
})
