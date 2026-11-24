// A file only pace writes, on disk (ADR 0030), the Node side: written whole and in one step (a temp file beside it, then a rename), and read and saved by the rules in core/sealedfile.ts, which a host
// with no Node carries out through a port. The reader is the caller's, so one store serves run.json and, in time, board.json.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { PREV_SUFFIX } from '../core/paths.ts'
import { sealedSave, sealedState, type Loaded, type Reader } from '../core/sealedfile.ts'
import type { Problem } from '../core/schema.ts'

export type { Loaded }

let tmpCount = 0

/** Writes `text` to `path` whole: a temp file in the same folder, then a rename, so a reader sees the old file or the new one and a crash leaves at most a temp file */
export function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${tmpCount++}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}

const textOf = (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null)

/** The file as it stands: read strictly, and when it fails, the `.prev` in its place when that one holds */
export function loadSealed<T extends { rev: number }>(path: string, read: Reader<T>): Loaded<T> {
  return sealedState(textOf(path), textOf(path + PREV_SUFFIX), read)
}

/** Writes the next file by the rules of `sealedSave`: the file it replaces becomes the `.prev` when it held, and the new one is written whole; a file that fails with no `.prev` is not written over */
export function saveSealed<T extends { rev: number }>(path: string, read: Reader<T>, make: (rev: number, was: T | null) => T): { ok: true; value: T } | { ok: false; problems: Problem[] } {
  const next = sealedSave(textOf(path), textOf(path + PREV_SUFFIX), read, make)
  if (!next.ok) return next
  if (next.keepAsPrev !== null) writeAtomic(path + PREV_SUFFIX, next.keepAsPrev)
  else if (next.dropPrev) rmSync(path + PREV_SUFFIX, { force: true })
  writeAtomic(path, next.text)
  return { ok: true, value: next.value }
}
