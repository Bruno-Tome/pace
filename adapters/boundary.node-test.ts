// The boundary of the core (the audit's refactor): adapters, hooks and bin reach the core through core/api.ts alone. Every
// import of another core module from them is a violation. Today's violations are listed in adapters/boundary.baseline.json,
// which may only shrink: a new violation fails, and so does a listed one that is gone (delete its line). When it is empty the
// refactor's last step deletes the file and this test reads none. Node-only: it reads every file's imports.
// Run by Node: `node --test adapters/boundary.node-test.ts`.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'

const ROOT = join(import.meta.dirname, '..')
const BASELINE = join(import.meta.dirname, 'boundary.baseline.json')

/** The .ts and .tsx files under a folder of the repo */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [join(dir, e.name)] : [])
}

/** What the files outside the core import of it, as "file imports core/x.ts": a type-only import counts, a test file is not counted */
function violations(): string[] {
  const found = ['hooks', 'adapters', 'bin']
    .flatMap(sources)
    .filter(f => !/\.(node-)?test\.tsx?$/.test(f))
    .flatMap(f => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\bfrom\s+'(\.\.?\/[^']+\.tsx?)'/g)]
      .map(m => join(dirname(f), m[1]!))
      .filter(i => i.startsWith('core/') && i !== 'core/api.ts')
      .map(i => `${f} imports ${i}`))
  return [...new Set(found)].sort()
}

/** Today's violations, or none once the file is deleted */
const baseline = (): string[] => existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) as string[] : []

describe('the core\'s one way in', () => {
  test('no adapter, hook or bin imports a core module but core/api.ts, beyond the baseline', () => {
    const allowed = new Set(baseline())
    expect(violations().filter(v => !allowed.has(v))).toEqual([])
  })

  test('the baseline lists only what is still imported: it may only shrink', () => {
    const now = new Set(violations())
    expect(baseline().filter(v => !now.has(v))).toEqual([])
  })
})
