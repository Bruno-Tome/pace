// Hosts are described by a registry, core/pacing/hosts.ts, and no file outside it names a host in a branch or a list (the audit's refactor): what differs between Claude Code, Codex,
// pi, ACP, Hermes and Antigravity is data in one table, so a new host is a row and not a branch in six files, and a list of hosts is the table's keys and not a copy.
// testing/hostwords.ts says what counts. Node-only: it reads every source file.
// Run by Node: `node --test testing/hosts.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { hostWordLines } from './hostwords.ts'
import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'node_modules' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])

const HOSTS = 'claude|codex|pi|acp|hermes|antigravity'

describe('the host registry', () => {
  test('no file but core/pacing/hosts.ts compares anything to a host\'s word or lists the hosts', () => {
    const found = ['core', 'adapters', 'hooks', 'bin', 'scripts'].flatMap(sources).filter(f => f !== 'core/pacing/hosts.ts')
      .flatMap(f => hostWordLines(f, readFileSync(join(ROOT, f), 'utf8')))
    expect(found).toEqual([])
  })

  test('the registry exists and says what each host is', () => {
    const text = readFileSync(join(ROOT, 'core/pacing/hosts.ts'), 'utf8')
    for (const h of HOSTS.split('|')) expect(text).toContain(`${h}:`)
  })
})
