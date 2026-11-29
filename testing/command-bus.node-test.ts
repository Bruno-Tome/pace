// One command bus (ADR 0033): what a start or a resume must pass, and what it says when it does not, is in core/run/driver.ts, once. The Claude mod's
// handlers (hooks/mod/commands.ts) call it and add what is Claude's own (the first-run pane, the run file it keeps, the run's start); they no longer
// read a plan, check what a mode lacks, or word a refusal of their own. tests/claude/command-bus.test.ts holds that the two say the same.
// Node-only: it reads the source. Run by Node: `node --test testing/command-bus.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')

describe('the Claude mod\'s /pace commands', () => {
  test('do not check a plan or word a refusal of their own: core/run/driver.ts does', () => {
    const text = read('hooks/mod/commands.ts')
    const own = ['resolvePlan(', 'planFacts(', 'lacksOf(', 'policyStart(', 'startingGear(', 'clampGear(', 'Auto mode is not running', 'Burst on:', 'Burst off:', 'Fix the plan and']
      .filter(s => text.includes(s))
    expect(own).toEqual([])
  })

  test('take the start, the resume and the burst words from the bus', () => {
    const text = read('hooks/mod/commands.ts')
    for (const name of ['startOf', 'resumeOf', 'NOT_RUNNING', 'burstText']) expect(text).toContain(name)
  })

  test('the bus has them, each once', () => {
    const text = read('core/run/driver.ts')
    for (const name of ['export async function startOf', 'export async function resumeOf', 'export const NOT_RUNNING', 'export const burstText']) expect([...text.matchAll(new RegExp(name, 'g'))].length).toBe(1)
  })

  test('no host parses or routes a command itself: hooks, adapters and bin forward the raw text through actionOf', () => {
    const sources = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
    const own = ['hooks', 'adapters', 'bin'].flatMap(sources).filter(f => /\b(route|commandOf)\(/.test(read(f)))
    expect(own).toEqual([])
  })
})
