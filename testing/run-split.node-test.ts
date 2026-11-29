// core/run.ts is split by concern (the audit's refactor): the entry keeps the types and step(), and core/run/ holds the rest: base (constants and the smallest moves), goal
// (the Checks), moves (what a run does between events), toolrows and eventrows (the two tables), persist (a run as the host keeps it). Each is under 600 lines and none imports
// another in a circle, so each can be read, and tested, alone. Node-only: it reads the source. Run by Node: `node --test testing/run-split.node-test.ts`.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const MODULES = ['base', 'goal', 'moves', 'toolrows', 'eventrows', 'persist']
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')

describe('core/run.ts split by concern', () => {
  test('the entry is small and each module of core/run/ is under 600 lines', () => {
    expect(existsSync(join(ROOT, 'core/run'))).toBe(true)
    expect(read('core/run.ts').split('\n').length).toBeLessThan(200)
    for (const m of MODULES) expect(read(`core/run/${m}.ts`).split('\n').length).toBeLessThan(600)
  })

  test('the entry re-exports every module, so what imported core/run.ts still does', () => {
    const text = read('core/run.ts')
    for (const m of MODULES) expect(text).toContain(`export * from './run/${m}.ts'`)
  })

  test('the modules import each other in no circle, and none takes a value from core/run.ts', () => {
    const edges: Record<string, string[]> = {}
    for (const m of MODULES) {
      const text = read(`core/run/${m}.ts`)
      expect(text).not.toMatch(/^import \{[^}]*\} from '\.\.\/run\.ts'/m)
      edges[m] = [...text.matchAll(/^import \{[^}]*\} from '\.\/([a-z]+)\.ts'/gm)].map(x => x[1]!)
    }
    const circles: string[] = []
    const walk = (node: string, path: string[]): void => {
      if (path.includes(node)) { circles.push([...path, node].join(' > ')); return }
      for (const next of edges[node] ?? []) walk(next, [...path, node])
    }
    for (const m of MODULES) walk(m, [])
    expect(circles).toEqual([])
  })
})
