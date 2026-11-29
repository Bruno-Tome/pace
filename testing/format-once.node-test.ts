// The formatters of durations, dollars, tokens and clock times live once, in core/format.ts (the audit's refactor).
// Node-only: it reads every source file. Run by Node: `node --test testing/format-once.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])

const NAMES = ['formatDuration', 'formatSeconds', 'formatUsd', 'formatUsdRough', 'formatTokens', 'clockAt', 'clockOf']

describe('the formatters', () => {
  test('each is defined in core/format.ts and nowhere else', () => {
    const defs = ['core', 'adapters', 'hooks', 'bin'].flatMap(sources).flatMap(f => {
      const text = readFileSync(join(ROOT, f), 'utf8')
      return NAMES.filter(n => new RegExp(`(function|const)\\s+${n}\\b`).test(text)).map(n => `${f} defines ${n}`)
    })
    expect(defs.sort()).toEqual(NAMES.filter(n => n !== 'clockOf').map(n => `core/format.ts defines ${n}`).sort())
  })

  test('no module defines a local usd or duration helper of its own', () => {
    const own = ['core', 'adapters', 'hooks', 'bin'].flatMap(sources)
      .filter(f => f !== 'core/format.ts' && /^(export )?(const|function) (usd|formatDuration|fmtDuration)\b/m.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(own).toEqual([])
  })
})
