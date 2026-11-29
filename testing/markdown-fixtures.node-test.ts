// A test builds its plan as a plan file (testing/planfixture.ts), never as a Markdown checklist: the plan file is the only plan (ADR 0030).
// A file whose subject is the Markdown code itself, which a later step of the plan deletes with it, is listed in MARKDOWN_SUBJECTS with the step.
// Node-only: it reads every test file. Run by Node: `node --test testing/markdown-fixtures.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

/** The test files whose subject is Markdown plans, each with the step of the plan that deletes it with its code */
export const MARKDOWN_SUBJECTS: Readonly<Record<string, string>> = {
  'adapters/pi/extension.node-test.ts': 'hosts-json-only',
  'adapters/plan-guard.node-test.ts': 'hosts-json-only',
  'adapters/run-host.node-test.ts': 'hosts-json-only',
  'bin/pace-acp.node-test.ts': 'hosts-json-only',
  'bin/plan-viewer.node-test.ts': 'hosts-json-only',
  'scripts/plan.node-test.ts': 'scripts-docs-json-only',
  'tests/api.test.ts': 'core-json-only',
  'tests/claude/autopilot.test.ts': 'hosts-json-only',
  'tests/claude/band.test.ts': 'hosts-json-only',
  'tests/claude/desktop.test.ts': 'hosts-json-only',
  'tests/claude/modes.test.ts': 'hosts-json-only',
  'tests/claude/plan-file.test.ts': 'hosts-json-only',
  'tests/claude/plan.test.ts': 'hosts-json-only',
  'tests/claude/tools.test.ts': 'hosts-json-only',
  'tests/claude/ultrapilot.test.ts': 'hosts-json-only',
  'tests/claude/views.test.ts': 'hosts-json-only',
  'tests/driver.test.ts': 'core-json-only',
  'tests/never-answer.test.ts': 'core-json-only',
  'tests/patchfiles.test.ts': 'core-json-only',
  'tests/plan-checks.test.ts': 'core-json-only',
  'tests/plan-needs.test.ts': 'core-json-only',
  'tests/plan-tick.test.ts': 'core-json-only',
  'tests/planconvert.test.ts': 'scripts-docs-json-only',
  'tests/planread.test.ts': 'core-json-only',
  'tests/prompts.test.ts': 'core-json-only',
  'tests/run-host.test.ts': 'core-json-only',
  'tests/runstore.test.ts': 'core-json-only',
  'tests/ultra.test.ts': 'core-json-only',
}

const TESTS = /\.(node-)?test\.tsx?$/

const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' || e.name === '.git' ? [] : files(join(dir, e.name))) : TESTS.test(e.name) ? [join(dir, e.name)] : [])

/** What makes a test file write a Markdown plan: a checklist item or the Steps heading, in a fixture */
const MARKDOWN_PLAN = /(?:[-*+]\s+\[[ xX]\]\s)|(?:##\s+Steps)/

describe('the tests build plan files', () => {
  test('no test file writes a Markdown plan, but those listed for the step that deletes them', () => {
    const writes = ['tests', 'testing', 'adapters', 'hooks', 'bin', 'scripts', 'core'].flatMap(files).filter(f => f !== 'testing/markdown-fixtures.node-test.ts' && MARKDOWN_PLAN.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(writes.filter(f => !(f in MARKDOWN_SUBJECTS)).sort()).toEqual([])
  })

  test('a file in the list still writes one: a file that no longer does leaves the list', () => {
    const stale = Object.keys(MARKDOWN_SUBJECTS).filter(f => !MARKDOWN_PLAN.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(stale).toEqual([])
  })
})
