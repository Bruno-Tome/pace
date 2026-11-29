// hooks/register.tsx keeps only the registration; the rest of the Claude mod lives in hooks/mod/, one module per concern.
// Run by Node: `node --test testing/register-split.node-test.ts`.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const LIMIT = 600

/** The concerns, each one a module of its own */
const CONCERNS = ['state', 'logs', 'feed', 'draw', 'panes', 'samples', 'runhost', 'tools', 'planpane', 'commands']

/** A concern's file: draw has JSX */
const fileOf = (c: string): string => 'hooks/mod/' + c + (c === 'draw' ? '.tsx' : '.ts')

const linesOf = (path: string): string[] => readFileSync(join(ROOT, path), 'utf8').split('\n')

describe('hooks/register.tsx is split by concern', () => {
  test('each concern is a module of hooks/mod, and none is over ' + LIMIT + ' lines', () => {
    const missing = CONCERNS.filter(c => !existsSync(join(ROOT, fileOf(c))))
    expect(missing).toEqual([])
    const long = CONCERNS.map(c => [c, linesOf(fileOf(c)).length] as const).filter(([, n]) => n > LIMIT)
    expect(long).toEqual([])
  })

  test('hooks/register.tsx is under ' + LIMIT + ' lines', () => {
    expect(linesOf('hooks/register.tsx').length).toBeLessThanOrEqual(LIMIT)
  })

  test('hooks/register.tsx declares no module state and no function besides the registration', () => {
    const found = linesOf('hooks/register.tsx').flatMap((l, i) =>
      /^(let|var|async function|function) /.test(l) ? [`${i + 1}: ${l.slice(0, 80)}`] : [])
    expect(found).toEqual([])
  })

  test('no module state is a bare top-level let outside hooks/mod/state.ts', () => {
    const found = CONCERNS.filter(c => c !== 'state').flatMap(c =>
      linesOf(fileOf(c)).flatMap((l, i) => (l.startsWith('let ') ? [`${c}.ts:${i + 1}: ${l.slice(0, 80)}`] : [])))
    expect(found).toEqual([])
  })
})
