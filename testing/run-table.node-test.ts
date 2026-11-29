// core/run.ts's advance and tool are transition tables (the audit's refactor): one row per kind of event and one per run tool, in EVENT_ROWS and TOOL_ROWS, and the
// functions are a lookup. A row is the run, the event and the moment in, the next run (and its effects) out; each is held by the run's own tests (below, and by mutation: a row made to throw fails three tests at least). Node-only: it reads the source.
// Run by Node: `node --test testing/run-table.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')

/** The kinds a union names: each `| { kind: 'x'` (or `tool: 'x'`) that opens a member of one exported type, down to the next export */
function kindsIn(text: string, from: string, key: string): string[] {
  const start = text.indexOf(from)
  const end = text.indexOf('\nexport ', start + 1)
  return [...new Set([...text.slice(start, end < 0 ? undefined : end).matchAll(new RegExp('\\n  \\| \\{ ' + key + ": '([a-z._]+)'", 'g'))].map(m => m[1]!))].sort()
}

describe('the run\'s transition tables', () => {
  test('advance and tool switch on nothing: they look their row up', () => {
    const text = ['core/run.ts', 'core/run/eventrows.ts', 'core/run/toolrows.ts'].map(f => read(f)).join('\n')
    expect(text).not.toMatch(/switch \(e\.kind\)/)
    expect(text).not.toMatch(/switch \(call\.tool\)/)
  })

  test('there is a row for every kind of event, and no other', async () => {
    const { EVENT_ROWS } = await import('../core/run.ts')
    expect(Object.keys(EVENT_ROWS).sort()).toEqual(kindsIn(read('core/run.ts'), 'export type RunEvent', 'kind'))
  })

  test('there is a row for every run tool, and no other', async () => {
    const { TOOL_ROWS } = await import('../core/run.ts')
    expect(Object.keys(TOOL_ROWS).sort()).toEqual(kindsIn(read('core/run/tools.ts'), 'export type ToolCall', 'tool'))
  })

  test('every row is exercised by a test that names it: an event by its kind, a tool by its name', async () => {
    const { EVENT_ROWS, TOOL_ROWS } = await import('../core/run.ts')
    const tests = readdirSync(join(ROOT, 'tests')).filter(f => f.endsWith('.test.ts')).map(f => read(`tests/${f}`)).join('\n')
    const untested = [
      ...Object.keys(EVENT_ROWS).filter(k => !tests.includes(`kind: '${k}'`)).map(k => `event ${k}`),
      ...Object.keys(TOOL_ROWS).filter(k => !tests.includes(`tool: '${k}'`)).map(k => `tool ${k}`),
    ]
    expect(untested).toEqual([])
  })
})
