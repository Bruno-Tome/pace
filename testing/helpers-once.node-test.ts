// The helpers that write and read pace's files live once (the audit's refactor): writeAtomically, withLock and readJson in
// adapters/fsutil.ts, writeFeed in adapters/log.ts. The Claude mod's feed composer, which builds a feed from a snapshot and writes it
// through the engine's $, is publishFeed: a different thing is not given the same name. Node-only: it reads every source file.
// Run by Node: `node --test testing/helpers-once.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])

const HOME: Record<string, string> = { writeAtomically: 'adapters/fsutil.ts', withLock: 'adapters/fsutil.ts', readJson: 'adapters/fsutil.ts', writeFeed: 'adapters/log.ts' }

describe('the file helpers', () => {
  test('each is defined in its one module and nowhere else', () => {
    const defs = ['core', 'adapters', 'hooks', 'bin'].flatMap(sources).flatMap(f => {
      const text = readFileSync(join(ROOT, f), 'utf8')
      return Object.keys(HOME).filter(n => new RegExp(`(function|const)\\s+${n}\\b`).test(text)).map(n => `${f} defines ${n}`)
    })
    expect(defs.sort()).toEqual(Object.entries(HOME).map(([n, f]) => `${f} defines ${n}`).sort())
  })
})
