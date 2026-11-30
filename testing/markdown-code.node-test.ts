// The plan is the plan file, so the code that reads, ticks, renders or converts a Markdown plan is gone, not kept beside it (ADR 0030, the audit's plan).
// Node-only: it reads every source file. Run by Node: `node --test testing/markdown-code.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])

/** What only a Markdown plan needs: its parser, its checkbox tick, its lock on ticked steps, its goal and check lines, its conversion and its render, and the ROADMAP.md default */
const GONE = ['goalOf', 'stepsOf', 'stepLinesOf', 'tickStep', 'planChanges', 'lockBroken', 'revisionsOf', 'checksOf', 'neverAutoAnswerOf', 'planLacks', 'convertMarkdown', 'renderMarkdown', 'renderRoadmap', 'roadmapIsCurrent', 'isJsonPlan', 'DEFAULT_PLAN']

describe('Markdown plans are not read', () => {
  test('no source file of the repo names the code of one', () => {
    const found = ['core', 'hooks', 'adapters', 'bin', 'scripts', 'types'].flatMap(sources).flatMap(f => {
      const text = readFileSync(join(ROOT, f), 'utf8')
      return GONE.filter(w => new RegExp(`\\b${w}\\b`).test(text)).map(w => `${f} names ${w}`)
    })
    expect(found.sort()).toEqual([])
  })

  test('the plan file is the one kind of plan: no plan state says it is Markdown', () => {
    const found = ['core', 'hooks', 'adapters', 'bin', 'scripts'].flatMap(sources).filter(f => /kind:\s*'markdown'|===\s*'markdown'|Markdown plan/.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(found.sort()).toEqual([])
  })
})
