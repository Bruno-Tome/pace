// A file only pace writes, on disk (adapters/filestore.ts), in a scratch folder: written whole and in one step, with a rev that grows and a sum that seals it, the last good copy kept as
// .prev, and a file that fails its shape or its sum refused, never used and never written over. Run by Node: `node --test adapters/filestore.node-test.ts`.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { Type, readStrict, strict, type Checked, type Static } from '../core/schema.ts'
import { sealProblem, sealed } from '../core/plan/seal.ts'
import { loadSealed, saveSealed } from './filestore.ts'
import { writeAtomically } from './fsutil.ts'

const Tiny = strict(Type.Object({ v: Type.Literal(1), rev: Type.Integer({ minimum: 1 }), n: Type.Integer(), sum: Type.String({ pattern: '^[0-9a-f]{64}$' }) }))
type Tiny = Static<typeof Tiny>
const read = (text: string): Checked<Tiny> => {
  const r = readStrict(Tiny, text)
  if (!r.ok) return r
  const unsealed = sealProblem(r.value)
  return unsealed ? { ok: false, problems: [unsealed] } : r
}
const make = (n: number) => (rev: number): Tiny => sealed({ v: 1 as const, rev, n })

/** A scratch worktree and a scratch home under one folder, and where the run file goes */
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), 'pace-filestore-'))
  mkdirSync(join(root, 'worktree'))
  mkdirSync(join(root, 'home'))
  const path = join(root, 'worktree', '.pace', 'run.json')
  return { root, path, prev: path + '.prev' }
}
/** Every file under a folder, relative to it */
const walk = (dir: string, base = dir): string[] => readdirSync(dir).flatMap(name => {
  const full = join(dir, name)
  return statSync(full).isDirectory() ? walk(full, base) : [full.slice(base.length + 1)]
}).sort()
const text = (path: string) => readFileSync(path, 'utf8')
const edit = (path: string, change: (f: Record<string, unknown>) => void) => {
  const f = JSON.parse(text(path))
  change(f)
  writeFileSync(path, JSON.stringify(f, null, 2))
}

describe('writing a file whole', () => {
  test('makes the folder, and replaces what was there in one piece', () => {
    const { path } = scratch()
    writeAtomically(path, 'first')
    writeAtomically(path, 'second, and longer')
    expect(text(path)).toBe('second, and longer')
  })
})

describe('saving a sealed file', () => {
  test('the first save is rev 1 with no .prev, the second is rev 2 and .prev holds the first, byte for byte', () => {
    const { path, prev } = scratch()
    const one = saveSealed(path, read, make(10))
    expect(one.ok && one.value.rev).toBe(1)
    expect(existsSync(prev)).toBe(false)
    const first = text(path)
    const two = saveSealed(path, read, make(20))
    expect(two.ok && two.value.rev).toBe(2)
    expect(text(prev)).toBe(first)
    const loaded = loadSealed(path, read)
    expect(loaded.state === 'ok' && loaded.value.n).toBe(20)
    expect(loaded.state === 'ok' && loaded.value.rev).toBe(2)
  })

  test('leaves no temp file, and writes nothing outside the worktree\'s .pace folder: the scratch home stays empty', () => {
    const { root, path } = scratch()
    for (let n = 0; n < 4; n++) saveSealed(path, read, make(n))
    expect(walk(root)).toEqual(['worktree/.pace/run.json', 'worktree/.pace/run.json.prev'])
  })

  test('a load of no file is none', () => {
    expect(loadSealed(scratch().path, read)).toEqual({ state: 'none' })
  })

  test('refuses to write what its own reader would refuse, and leaves the file as it was', () => {
    const { path } = scratch()
    saveSealed(path, read, make(1))
    const before = text(path)
    const bad = saveSealed(path, read, rev => ({ ...make(2)(rev), extra: true }) as Tiny)
    expect(bad.ok).toBe(false)
    expect(text(path)).toBe(before)
  })
})

describe('a file edited by hand', () => {
  test('that is still valid is refused: the load answers from .prev and names the sum', () => {
    const { path } = scratch()
    saveSealed(path, read, make(10))
    saveSealed(path, read, make(20))
    edit(path, f => { f.n = 999 })
    const loaded = loadSealed(path, read)
    expect(loaded.state).toBe('prev')
    if (loaded.state !== 'prev') return
    expect(loaded.value.n).toBe(10)
    expect(loaded.value.rev).toBe(1)
    expect(loaded.refused).toEqual([{ path: '$.sum', message: 'does not match the file: it was edited by hand' }])
  })

  test('that does not parse, or has a key it should not, is refused the same way', () => {
    const { path } = scratch()
    saveSealed(path, read, make(10))
    saveSealed(path, read, make(20))
    writeFileSync(path, '{ not json')
    expect(loadSealed(path, read).state).toBe('prev')
    writeFileSync(path, JSON.stringify({ ...JSON.parse(text(path + '.prev')), extra: 1 }))
    const loaded = loadSealed(path, read)
    expect(loaded.state === 'prev' && loaded.refused.map(p => p.path)).toEqual(['$.extra'])
  })

  test('with no .prev to fall back on is refused, and a save never writes over it', () => {
    const { path, prev } = scratch()
    saveSealed(path, read, make(10))
    edit(path, f => { f.n = 5 })
    const edited = text(path)
    const loaded = loadSealed(path, read)
    expect(loaded.state).toBe('refused')
    const saved = saveSealed(path, read, make(30))
    expect(saved.ok).toBe(false)
    expect(saved.ok ? [] : saved.problems.map(p => p.path)).toEqual(['$.sum'])
    expect(text(path)).toBe(edited)
    expect(existsSync(prev)).toBe(false)
  })

  test('is put right by the next save: a rev one above the .prev\'s, and the .prev stays the last good file, not the edit', () => {
    const { path, prev } = scratch()
    saveSealed(path, read, make(10))
    saveSealed(path, read, make(20))
    const lastGood = text(prev)
    edit(path, f => { f.n = 999 })
    const saved = saveSealed(path, read, make(30))
    expect(saved.ok && saved.value.rev).toBe(2)
    expect(text(prev)).toBe(lastGood)
    const loaded = loadSealed(path, read)
    expect(loaded.state === 'ok' && loaded.value.n).toBe(30)
  })
})

describe('what a crash and a restart leave', () => {
  test('a temp file from a write that never reached its rename is not read, and does not stop a save', () => {
    const { root, path } = scratch()
    saveSealed(path, read, make(10))
    const good = text(path)
    writeFileSync(path + '.4242.0.tmp', '{ half a file')
    expect(text(path)).toBe(good)
    const loaded = loadSealed(path, read)
    expect(loaded.state === 'ok' && loaded.value.n).toBe(10)
    const saved = saveSealed(path, read, make(20))
    expect(saved.ok && saved.value.rev).toBe(2)
    expect(walk(root).filter(f => !f.endsWith('.tmp'))).toEqual(['worktree/.pace/run.json', 'worktree/.pace/run.json.prev'])
  })

  test('a file taken away and started again does not fall back on the old run\'s .prev', () => {
    const { path, prev } = scratch()
    saveSealed(path, read, make(10))
    saveSealed(path, read, make(20))
    // The person deletes the run file and a new run starts: rev 1 again, and nothing of the old run is left to fall back on
    rmSync(path)
    const again = saveSealed(path, read, make(30))
    expect(again.ok && again.value.rev).toBe(1)
    expect(existsSync(prev)).toBe(false)
    edit(path, f => { f.n = 1 })
    expect(loadSealed(path, read).state).toBe('refused')
  })
})
