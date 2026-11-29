// The boundary of the core (the audit's refactor): adapters, hooks, bin and the host installers of scripts/ reach the core through core/api.ts alone. An import of any other core
// module from them is a violation, in any spelling (testing/imports.ts reads them all), and there is none: the baseline of today's violations that this test began with (the
// audit's first measurement) was taken down file by file, hooks, then bin, then adapters, and is gone. A new import of core internals fails here at once. Node-only: it reads
// every file's imports.
// Two stand outside, by name and with their reason: a test file, which reaches into the core for its fixtures and ships nowhere, and the repo's own tools (REPO_TOOLS in
// testing/imports.ts), which render and check the README and the plan from the core's modules and run in the repo, never in a host.
// Run by Node: `node --test adapters/boundary.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { coreImports, REPO_TOOLS } from '../testing/imports.ts'
import { describe, expect, test } from '../testing/node.ts'

const ROOT = join(import.meta.dirname, '..')

/** The .ts and .tsx files under a folder of the repo */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [join(dir, e.name)] : [])
}

/** What the files outside the core import of it, as "file imports core/x.ts": a type-only import counts, a test file and the repo's own tools are not counted */
function violations(): string[] {
  const found = ['hooks', 'adapters', 'bin', 'scripts']
    .flatMap(sources)
    .filter(f => !/\.(node-)?test\.tsx?$/.test(f) && !REPO_TOOLS.includes(f))
    .flatMap(f => coreImports(f, readFileSync(join(ROOT, f), 'utf8')).map(i => `${f} imports ${i}`))
  return [...new Set(found)].sort()
}

describe('the core\'s one way in', () => {
  test('no adapter, hook, bin or host installer imports a core module but core/api.ts', () => {
    expect(violations()).toEqual([])
  })
})
