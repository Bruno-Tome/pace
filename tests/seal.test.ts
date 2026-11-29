// The seal on the files only pace writes (run.json, board.json): a `rev` and a `sum`, the sha256 of the file's canonical JSON without `sum`. A file edited by hand, even into a valid one,
// no longer matches its sum; a file reformatted but not changed still does.

import { describe, expect, test } from 'claude-code/testing'

import { sha256Hex } from '../core/pacing/account.ts'
import { canonicalJson, sealProblem, sealed, sumOf } from '../core/plan/seal.ts'

describe('sha256Hex', () => {
  test('is the SHA-256 of the text, as 64 lowercase hex digits', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('{}')).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a')
  })
})

describe('canonicalJson', () => {
  test('sorts the keys at every level, keeps the order of an array and has no whitespace', () => {
    expect(canonicalJson({ b: 1, a: [true, null, { z: 'x', y: 2 }] })).toBe('{"a":[true,null,{"y":2,"z":"x"}],"b":1}')
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }))
    expect(canonicalJson([2, 1])).toBe('[2,1]')
  })

  test('drops a key whose value is undefined, as a file written and read back would', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson(JSON.parse(JSON.stringify({ a: 1, b: undefined }))))
  })

  test('writes a string as JSON does', () => {
    expect(canonicalJson({ 'k"ey': 'line\nbreak "quoted" é' })).toBe('{"k\\"ey":"line\\nbreak \\"quoted\\" é"}')
  })
})

describe('sumOf', () => {
  test('is the sha256 of the canonical JSON without sum', () => {
    expect(sumOf({})).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a')
    expect(sumOf({ b: 1, a: [true, null] })).toBe('51705a2c9eb3e7e410a58f696a770c3ac3885a0cf43eb7fc88f5e47c11d4d30d')
    expect(sumOf({ b: 1, a: [true, null], sum: 'whatever it said before' })).toBe(sumOf({ a: [true, null], b: 1 }))
  })

  test('changes with any field, at any depth, and with the order of an array', () => {
    const base = { rev: 3, steps: { a: { state: 'todo', list: [1, 2] } } }
    const sums = new Set([
      sumOf(base),
      sumOf({ ...base, rev: 4 }),
      sumOf({ ...base, steps: { a: { state: 'done', list: [1, 2] } } }),
      sumOf({ ...base, steps: { a: { state: 'todo', list: [2, 1] } } }),
      sumOf({ ...base, extra: null }),
    ])
    expect(sums.size).toBe(5)
  })
})

describe('sealed and sealProblem', () => {
  const file = () => sealed({ v: 1, rev: 7, phase: 'running', steps: { a: { state: 'todo' } }, log: [{ at: 1, event: 'start' }] })

  test('a sealed file carries the sum of the rest, and says nothing is wrong with it', () => {
    const f = file()
    expect(f.sum).toBe(sumOf(f))
    expect(sealProblem(f)).toBeNull()
  })

  test('a valid edit by hand does not match: a changed value, a new key, a lowered rev', () => {
    const edit = { path: '$.sum', message: 'does not match the file: it was edited by hand' }
    expect(sealProblem({ ...file(), phase: 'done' })).toEqual(edit)
    expect(sealProblem({ ...file(), note: 'hello' })).toEqual(edit)
    expect(sealProblem({ ...file(), rev: 6 })).toEqual(edit)
  })

  test('a sum edited by hand, or copied from another file, does not match', () => {
    expect(sealProblem({ ...file(), sum: '0'.repeat(64) })?.path).toBe('$.sum')
    expect(sealProblem({ ...file(), sum: sealed({ other: 1 }).sum })?.path).toBe('$.sum')
  })

  test('a file reformatted but not changed still matches: another indent, another order of keys', () => {
    const f = file()
    expect(sealProblem(JSON.parse(JSON.stringify(f, null, 8)))).toBeNull()
    const reordered = Object.fromEntries(Object.entries(f).reverse()) as typeof f
    expect(sealProblem(reordered)).toBeNull()
  })

  test('sealing a file again drops the sum it had', () => {
    const f = file()
    expect(sealed({ ...f, rev: 8 }).sum).toBe(sumOf({ ...f, rev: 8 }))
    expect(sealed({ ...f, rev: 8 }).sum).not.toBe(f.sum)
  })
})
