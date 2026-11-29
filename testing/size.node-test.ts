// No source file is over 600 lines in core/, hooks/ (the Claude mod, hooks/mod/ too) or adapters/ (the audit's refactor). The files
// over it today are listed with their line count in testing/size.baseline.json, which may only shrink: a file over the cap and
// not listed fails, a listed one that has grown fails, and so does one that is back under the cap but still listed. The splits
// lower the baseline as they land; the last step deletes the file. Node-only.
// Run by Node: `node --test testing/size.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const BASELINE = join(import.meta.dirname, 'size.baseline.json')
const CAP = 600

const sources = (): string[] =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'core', 'hooks', 'adapters'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(f => /\.tsx?$/.test(f) && !/\.(node-)?test\.tsx?$/.test(f) && !f.endsWith('.d.ts') && existsSync(join(ROOT, f)))

/** The files over the cap, with their lines */
function over(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const f of sources()) {
    const lines = readFileSync(join(ROOT, f), 'utf8').split('\n').length - 1
    if (lines > CAP) found[f] = lines
  }
  return found
}

/** Today's files over the cap, or none once the file is deleted */
const baseline = (): Record<string, number> => existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, number> : {}

describe(`no file of core, hooks or adapters is over ${CAP} lines`, () => {
  test('no file is over the cap, or over what the baseline lists for it', () => {
    const allowed = baseline()
    expect(Object.entries(over()).filter(([f, n]) => n > (allowed[f] ?? CAP)).map(([f, n]) => `${f}: ${n} lines, ${allowed[f] ?? CAP} allowed`)).toEqual([])
  })

  test('the baseline lists only files still over the cap: it may only shrink', () => {
    const now = over()
    expect(Object.keys(baseline()).filter(f => !(f in now)).map(f => `${f} is back under ${CAP}: delete its line`)).toEqual([])
  })
})
