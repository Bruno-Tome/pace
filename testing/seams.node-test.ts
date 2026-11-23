// The seams between pace's modules, held as a test (ADR 0027): the meter (quotas, rate, room) never imports the driver
// (auto mode, ultra pace, the run), and the pure core imports no host. It reads every file's imports, so it is Node-only:
// a *.test.ts runs in the engine, which cannot read files. Run by Node: `node --test testing/seams.node-test.ts`.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

/** The meter: what knows quotas (`core/meter.ts` is its host-side recorder). `gears`, the ladders, is neither: the room and the gear policy both read it */
const METER = ['quota', 'rate', 'spend', 'cache', 'estimate', 'alerts', 'model', 'throttle', 'meter'].map(m => `core/${m}.ts`)
/** The driver: what works a plan on the meter's room; `gearing` is its gear policy, `tools` and `waits` its tools' contract and what a run waits on, and `run` comes with its step */
const DRIVER = ['auto', 'ultra', 'gearing', 'run', 'tools', 'waits'].map(m => `core/${m}.ts`)

/** The .ts and .tsx files under a folder of the repo */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [join(dir, e.name)] : [])
}

/** The files a repo file imports by a relative path (a folder or a .d.ts is no module of ours), as repo paths */
const importsOf = (file: string): string[] =>
  [...readFileSync(join(ROOT, file), 'utf8').matchAll(/\bfrom\s+'(\.\.?\/[^']+\.tsx?)'/g)].map(m => join(dirname(file), m[1]!))

/** Everything a file imports, directly or through what it imports */
function reach(file: string, seen = new Set<string>()): Set<string> {
  for (const i of importsOf(file)) if (!seen.has(i)) { seen.add(i); reach(i, seen) }
  return seen
}

describe('the meter and the driver', () => {
  test('the meter imports nothing of the driver, directly or through what it imports', () => {
    const found = METER.filter(m => existsSync(join(ROOT, m))).flatMap(m => DRIVER.filter(d => reach(m).has(d)).map(d => `${m} reaches ${d}`))
    expect(found).toEqual([])
  })
})

describe('the driver and the meter', () => {
  /** The values a file imports from each relative module, by repo path: a type-only import, or a type named inline, is no value */
  function valuesImported(file: string): Map<string, string[]> {
    const out = new Map<string, string[]>()
    for (const m of readFileSync(join(ROOT, file), 'utf8').matchAll(/import\s+(type\s+)?(\*\s+as\s+\w+|\{([^}]*)\}|\w+)\s+from\s+'(\.\.?\/[^']+\.tsx?)'/g)) {
      if (m[1]) continue
      const from = join(dirname(file), m[4]!)
      const names = m[3] === undefined ? [m[2]!] : m[3].split(',').map(s => s.trim()).filter(s => s && !s.startsWith('type '))
      out.set(from, [...(out.get(from) ?? []), ...names])
    }
    return out
  }

  test('the driver asks the meter one thing, roomOf: it imports no other value of it', () => {
    const found = DRIVER.filter(d => existsSync(join(ROOT, d))).flatMap(d =>
      [...valuesImported(d)].filter(([from]) => METER.includes(from)).flatMap(([from, names]) =>
        names.filter(n => !(from === 'core/throttle.ts' && n === 'roomOf')).map(n => `${d} imports ${n} from ${from}`)))
    expect(found).toEqual([])
  })
})

describe('the hosts and the driver', () => {
  /** What a host reaches the driver by: core/api.ts, the one surface of ADR 0018. The gear policy and on pace mode are the driver's too */
  const BEHIND_API = [...DRIVER, 'core/onpace.ts']

  test('no host imports the run, auto mode, ultra pace, the gear policy, the tools or the waits except through core/api.ts', () => {
    const hosts = ['hooks', 'adapters', 'bin'].flatMap(sources).filter(f => !/\.(node-)?test\.tsx?$/.test(f))
    const found = hosts.flatMap(f => importsOf(f).filter(i => BEHIND_API.includes(i)).map(i => `${f} imports ${i}`))
    expect(found).toEqual([])
  })
})

describe('the pure core', () => {
  test('core/ imports nothing from hooks/, adapters/ or bin/', () => {
    const found = sources('core').flatMap(f => importsOf(f).filter(i => /^(hooks|adapters|bin)\//.test(i)).map(i => `${f} imports ${i}`))
    expect(found).toEqual([])
  })
})
