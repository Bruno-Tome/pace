// adapters/fsutil.ts: the file helpers every host adapter shares, and that no adapter keeps a copy of them. Node-only.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { readJson, withLock, writeAtomically } from './fsutil.ts'

const ROOT = join(import.meta.dirname, '..')
const scratch = () => mkdtempSync(join(tmpdir(), 'pace-fsutil-'))

/** The .ts and .tsx files under a folder of the repo */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
}

describe('writeAtomically', () => {
  test('writes the text, makes the folders, and leaves no temporary file', () => {
    const dir = scratch()
    writeAtomically(join(dir, 'a/b/f.json'), 'one')
    writeAtomically(join(dir, 'a/b/f.json'), 'two')
    expect(readFileSync(join(dir, 'a/b/f.json'), 'utf8')).toBe('two')
    expect(readdirSync(join(dir, 'a/b'))).toEqual(['f.json'])
    rmSync(dir, { recursive: true })
  })
})

describe('writeAtomically with a mode', () => {
  test('the file has the mode asked for, whatever the umask, and no temporary file stays', () => {
    const dir = scratch()
    const was = process.umask(0o077)
    try {
      writeAtomically(join(dir, 'key'), 'secret', { mode: 0o600 })
      writeAtomically(join(dir, 'open'), 'plain', { mode: 0o644 })
    } finally { process.umask(was) }
    expect(statSync(join(dir, 'key')).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'open')).mode & 0o777).toBe(0o644)
    expect(readdirSync(dir).sort()).toEqual(['key', 'open'])
    rmSync(dir, { recursive: true })
  })

  test('a temp file of another writer beside the target is not touched: each write has a temp file of its own', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'f.json.tmp'), 'half of another writer')
    writeAtomically(join(dir, 'f.json'), 'whole')
    expect(readFileSync(join(dir, 'f.json'), 'utf8')).toBe('whole')
    expect(readFileSync(join(dir, 'f.json.tmp'), 'utf8')).toBe('half of another writer')
    rmSync(dir, { recursive: true })
  })
})

describe('readJson', () => {
  test('reads the value; a missing or broken file is null', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'ok.json'), '{"a":1}')
    writeFileSync(join(dir, 'bad.json'), '{"a":')
    expect(readJson(join(dir, 'ok.json'))).toEqual({ a: 1 })
    expect(readJson(join(dir, 'bad.json'))).toBe(null)
    expect(readJson(join(dir, 'none.json'))).toBe(null)
    rmSync(dir, { recursive: true })
  })
})

describe('withLock', () => {
  test('runs the body and releases the lock', () => {
    const dir = scratch()
    let ran = 0
    withLock(join(dir, 'x.lock'), () => { ran++ })
    expect(ran).toBe(1)
    expect(existsSync(join(dir, 'x.lock'))).toBe(false)
    rmSync(dir, { recursive: true })
  })

  test('gives up on a lock that is held, without running the body', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'x.lock'), '')
    let ran = 0
    withLock(join(dir, 'x.lock'), () => { ran++ }, { waitMs: 60 })
    expect(ran).toBe(0)
    expect(existsSync(join(dir, 'x.lock'))).toBe(true)
    rmSync(dir, { recursive: true })
  })

  test('takes a lock left stale', () => {
    const dir = scratch()
    writeFileSync(join(dir, 'x.lock'), '')
    const old = new Date(Date.now() - 60_000)
    utimesSync(join(dir, 'x.lock'), old, old)
    expect(statSync(join(dir, 'x.lock')).mtimeMs < Date.now() - 10_000).toBe(true)
    let ran = 0
    withLock(join(dir, 'x.lock'), () => { ran++ })
    expect(ran).toBe(1)
    rmSync(dir, { recursive: true })
  })
})

describe('no copies', () => {
  test('no module but adapters/fsutil.ts defines writeAtomically, withLock or readJson', () => {
    const copies = ['hooks', 'adapters', 'bin', 'core'].flatMap(sources)
      .filter(f => f !== 'adapters/fsutil.ts')
      .filter(f => /\bfunction\s+(writeAtomically|withLock|readJson)\b/.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(copies).toEqual([])
  })

  test('the feed is written in one place: adapters/log.ts renames nothing itself', () => {
    expect(/renameSync\(\s*`\$\{path\}\.tmp`/.test(readFileSync(join(ROOT, 'adapters/log.ts'), 'utf8'))).toBe(false)
  })
})
