// The hash and the seal against Node's own crypto: sha256Hex agrees with node:crypto on texts either side of the 55, 56 and 64 byte boundaries and on multi-byte text, and a sealed file's
// sum is the SHA-256 of its canonical JSON. Written after the code it checks, as a second opinion. Run by Node: `node --test testing/seal.node-test.ts`.

import { createHash } from 'node:crypto'

import { sha256Hex } from '../core/pacing/account.ts'
import { canonicalJson, sealProblem, sealed, sumOf } from '../core/plan/seal.ts'
import { describe, expect, test } from './node.ts'

const oracle = (text: string) => createHash('sha256').update(text).digest('hex')

describe('sha256Hex', () => {
  test('agrees with node:crypto on lengths either side of the block boundaries', () => {
    for (const n of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) expect([n, sha256Hex('a'.repeat(n))]).toEqual([n, oracle('a'.repeat(n))])
  })

  test('agrees with node:crypto on multi-byte text: accents, other scripts, an emoji, a NUL', () => {
    for (const text of ['é', 'ключ', '日本語のテキスト', '👩🏽‍💻 pace', 'a\x00b']) expect([text, sha256Hex(text)]).toEqual([text, oracle(text)])
  })
})

describe('the seal', () => {
  test('a sum is the sha256 of the canonical JSON, and a sealed file written and read back still matches', () => {
    const body = { v: 1, rev: 3, steps: { b: { state: 'done' }, a: { state: 'todo' } }, log: [{ at: 1, detail: 'é "quoted"' }] }
    expect(sumOf(body)).toBe(oracle(canonicalJson(body)))
    const back = JSON.parse(JSON.stringify(sealed(body), null, 2))
    expect(sealProblem(back)).toBeNull()
  })
})
