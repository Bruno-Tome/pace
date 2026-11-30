// A test builds its plan as a plan file (testing/planfixture.ts), never as a Markdown checklist: the plan file is the only plan (ADR 0030).
// Node-only: it reads every test file. Run by Node: `node --test testing/markdown-fixtures.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

const TESTS = /\.(node-)?test\.tsx?$/

const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' || e.name === '.git' ? [] : files(join(dir, e.name))) : TESTS.test(e.name) ? [join(dir, e.name)] : [])

/** What makes a test file write a Markdown plan: a checklist item or the Steps heading, in a fixture */
const MARKDOWN_PLAN = /(?:[-*+]\s+\[[ xX]\]\s)|(?:##\s+Steps)/

describe('the tests build plan files', () => {
  test('no test file writes a Markdown plan', () => {
    const writes = ['tests', 'testing', 'adapters', 'hooks', 'bin', 'scripts', 'core'].flatMap(files).filter(f => f !== 'testing/markdown-fixtures.node-test.ts' && MARKDOWN_PLAN.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(writes.sort()).toEqual([])
  })
})
