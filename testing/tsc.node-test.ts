// Every TypeScript file the repo tracks is under the type checker: `tsc -p .` lists it. A file left out of tsconfig.json's include (a script, a test that needs
// Node, a helper) is checked by nobody until it fails when run. Run by Node: `node --test testing/tsc.node-test.ts` (needs `npm install`, the dev tools).

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const lines = (s: string) => s.split('\n').filter(Boolean)

describe('the type checker', () => {
  test('lists every .ts and .tsx file the repo tracks', () => {
    // A file deleted but not yet committed is no file for tsc to list
    const tracked = lines(execFileSync('git', ['ls-files', '*.ts', '*.tsx'], { cwd: ROOT, encoding: 'utf8' })).filter(f => !f.endsWith('.d.ts') && existsSync(join(ROOT, f)))
    const listed = new Set(lines(execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', '.', '--listFilesOnly'], { cwd: ROOT, encoding: 'utf8' })).map(f => relative(ROOT, f)))
    expect(tracked.filter(f => !listed.has(f))).toEqual([])
  })
})
