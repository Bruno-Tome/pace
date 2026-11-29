// The seal on the files only pace writes (run.json, board.json; ADR 0030): a `rev` that only grows and a `sum`, the sha256 of the file's canonical JSON without `sum`. A file edited by
// hand, even into a valid one, no longer matches its sum, and one reformatted but not changed still does. A sum is no secret: anyone can work it out again, so it tells a casual edit
// from pace's own write and is no defence against a forgery. Pure.

import { sha256Hex } from '../pacing/account.ts'
import type { Problem } from '../schema.ts'

/** A value as JSON text with the keys sorted at every level (by code unit), no whitespace, and no key whose value is undefined: one text for one content */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(v => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).filter(k => record[k] !== undefined).sort()
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** The sum a file should carry: the sha256 of its canonical JSON without its own `sum` */
export function sumOf(file: object): string {
  return sha256Hex(canonicalJson('sum' in file ? Object.fromEntries(Object.entries(file).filter(([key]) => key !== 'sum')) : file))
}

/** The file with its sum worked out again from the rest */
export function sealed<T extends object>(body: T): T & { sum: string } {
  return { ...body, sum: sumOf(body) }
}

/** Why a file is not pace's own write, or null when its sum matches */
export function sealProblem<T extends { sum: string }>(file: T): Problem | null {
  return file.sum === sumOf(file) ? null : { path: '$.sum', message: 'does not match the file: it was edited by hand' }
}
