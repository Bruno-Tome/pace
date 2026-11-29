// Hosts are described by a registry, core/pacing/hosts.ts, and no file outside it compares a host's kind, name or provider to a string (the audit's refactor): what differs
// between Claude Code, Codex, pi, ACP, Hermes and Antigravity is data in one table, so a new host is a row and not a branch in six files. Node-only: it reads every source file.
// Run by Node: `node --test testing/hosts.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])

const HOSTS = 'claude|codex|pi|acp|hermes|antigravity'
/** `host === 'codex'`, `kind !== 'acp'`, `'claude' === provider`: a host's identity compared to a word */
const COMPARISON = new RegExp(`\\b(?:kind|host|provider|name)\\b\\s*[!=]==?\\s*'(?:${HOSTS})'|'(?:${HOSTS})'\\s*[!=]==?\\s*\\b(?:kind|host|provider)\\b`)

describe('the host registry', () => {
  test('no file but core/pacing/hosts.ts compares a host\'s kind, host or provider to a string', () => {
    const found = ['core', 'adapters', 'hooks', 'bin'].flatMap(sources).filter(f => f !== 'core/pacing/hosts.ts')
      .flatMap(f => readFileSync(join(ROOT, f), 'utf8').split('\n').flatMap((line, i) => COMPARISON.test(line) ? [`${f}:${i + 1}`] : []))
    expect(found).toEqual([])
  })

  test('the registry exists and says what each host is', () => {
    const text = readFileSync(join(ROOT, 'core/pacing/hosts.ts'), 'utf8')
    for (const h of HOSTS.split('|')) expect(text).toContain(`${h}:`)
  })
})
