// Every schema a module of core/ exports closes every object (ADR 0029): an unknown key in a plan, a run, a fleet, a board or a tool's input is an error, so no schema may
// leave one open. The walk imports each module of core/ and looks at each export. Run by Node: `node --test testing/schemas.node-test.ts`.

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'
import { Type, openObjects, strict } from '../core/schema.ts'

const CORE = join(import.meta.dirname, '..', 'core')

/** The open objects of the schemas a module exports, each as `name path` */
function openIn(exports: Record<string, unknown>): string[] {
  return Object.entries(exports).filter(([, v]) => Type.IsSchema(v)).flatMap(([name, v]) => openObjects(v as Type.TSchema).map(path => name + ' ' + path))
}

describe('the schemas of core/', () => {
  test('the walk finds an open object where there is one, and none in a strict schema', () => {
    const Open = Type.Object({ inner: Type.Array(Type.Object({ a: Type.String() })) })
    expect(openIn({ Open, notASchema: { kind: 'object' }, fn: () => 1 })).toEqual(['Open $', 'Open $.inner[]'])
    expect(openIn({ Closed: strict(Open) })).toEqual([])
  })

  test('every schema a module of core/ exports has every object closed', async () => {
    const listed = (dir: string): string[] => readdirSync(join(CORE, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? listed(join(dir, e.name)) : e.name.endsWith('.ts') && !/\.(node-)?test\.ts$/.test(e.name) ? [join(dir, e.name)] : [])
    const files = listed('')
    expect(files.length).toBeGreaterThan(30)
    const open: string[] = []
    for (const file of files) open.push(...openIn(await import(join(CORE, file))).map(o => 'core/' + file + ' ' + o))
    expect(open).toEqual([])
  })
})
