// The boundary of the core (the audit's refactor): adapters, hooks and bin reach the core through core/api.ts alone. An import of any other core module from them is a
// violation, and there is none: the baseline of today's violations that this test began with (the audit's first measurement) was taken down file by file, hooks, then bin, then
// adapters, and is gone. A new import of core internals fails here at once. Node-only: it reads every file's imports.
// Run by Node: `node --test adapters/boundary.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'

const ROOT = join(import.meta.dirname, '..')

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

describe('the core\'s one way in', () => {
  test('no adapter, hook or bin imports a core module but core/api.ts', () => {
    expect(violations()).toEqual([])
  })
})
