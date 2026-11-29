// No empty catch hides a failure (the audit's refactor). An empty catch block, one with no statement and no comment, swallows an
// error without a word. Today's are counted per file in testing/catch-audit.baseline.json, which may only shrink: a new one
// fails, and so does a count that has gone down without the baseline following. A catch that ignores on purpose says why in a
// comment inside it, which is not empty. When the baseline is empty the refactor's last step deletes it. Node-only.
// Run by Node: `node --test testing/catch-audit.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const BASELINE = join(import.meta.dirname, 'catch-audit.baseline.json')

/** The non-test sources of the core, the hooks, the adapters and bin that git tracks or the tree holds new */
const sources = (): string[] =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'core', 'hooks', 'adapters', 'bin'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(f => /\.tsx?$/.test(f) && !/\.(node-)?test\.tsx?$/.test(f) && !f.endsWith('.d.ts') && existsSync(join(ROOT, f)))

/** Empty catch blocks per file: `catch {}`, `catch (e) {}`, with nothing but whitespace between the braces */
function counts(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const f of sources()) {
    const n = [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g)].length
    if (n) found[f] = n
  }
  return found
}

/** Today's counts, or none once the file is deleted */
const baseline = (): Record<string, number> => existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, number> : {}

describe('no empty catch hides a failure', () => {
  test('no file has more empty catches than the baseline allows', () => {
    const allowed = baseline()
    expect(Object.entries(counts()).filter(([f, n]) => n > (allowed[f] ?? 0)).map(([f, n]) => `${f}: ${n} empty catches, ${allowed[f] ?? 0} allowed`)).toEqual([])
  })

  test('the baseline lists only what is still there: it may only shrink', () => {
    const now = counts()
    expect(Object.entries(baseline()).filter(([f, n]) => (now[f] ?? 0) < n).map(([f, n]) => `${f}: ${now[f] ?? 0} now, ${n} listed`)).toEqual([])
  })
})
