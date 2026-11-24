// A file only pace writes, on disk (ADR 0030): written whole and in one step (a temp file beside it, then a rename), sealed with a `rev` that grows and a `sum`, the last good copy kept as
// `.prev`, and a file that fails its reader (its shape, the plan, its sum) refused: never used, and never written over when there is nothing good to put in its place. The reader
// is the caller's, so one store serves run.json and, in time, board.json. The hosts' own I/O (`$.fs` in Claude Code) is not here: this is the Node side.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { PREV_SUFFIX } from '../core/paths.ts'
import type { Checked, Problem } from '../core/schema.ts'

/** What a sealed file holds now: none, the file itself, the `.prev` that stands in for a refused file (with why it was refused), or a refused file with nothing to stand in for it */
export type Loaded<T> =
  | { state: 'none' }
  | { state: 'ok'; value: T }
  | { state: 'prev'; value: T; refused: Problem[] }
  | { state: 'refused'; problems: Problem[] }

let tmpCount = 0

/** Writes `text` to `path` whole: a temp file in the same folder, then a rename, so a reader sees the old file or the new one and a crash leaves at most a temp file */
export function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${tmpCount++}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}

const textOf = (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null)

/** A file's text through the reader: why it fails, or what it holds; a file that cannot be read is a file that fails */
function readAt<T>(path: string, read: (text: string) => Checked<T>): { text: string; result: Checked<T> } | null {
  const text = textOf(path)
  if (text === null) return null
  return { text, result: read(text) }
}

/** The file as it stands: read strictly, and when it fails, the `.prev` in its place when that one holds */
export function loadSealed<T extends { rev: number }>(path: string, read: (text: string) => Checked<T>): Loaded<T> {
  const current = readAt(path, read)
  if (!current) return { state: 'none' }
  if (current.result.ok) return { state: 'ok', value: current.result.value }
  const prev = readAt(path + PREV_SUFFIX, read)
  if (prev?.result.ok) return { state: 'prev', value: prev.result.value, refused: current.result.problems }
  return { state: 'refused', problems: current.result.problems }
}

/**
 * Writes the next file: `make(rev)` builds it for the rev one above the last good one (1 for the first), the reader must accept it (what pace writes always matches what it reads), the
 * file it replaces becomes the `.prev` when it held, and the new one is written whole. A file that fails with no `.prev` is not written over: the problems come back instead
 */
export function saveSealed<T extends { rev: number }>(path: string, read: (text: string) => Checked<T>, make: (rev: number) => T): { ok: true; value: T } | { ok: false; problems: Problem[] } {
  const loaded = loadSealed(path, read)
  if (loaded.state === 'refused') return { ok: false, problems: loaded.problems }
  const next = make((loaded.state === 'none' ? 0 : loaded.value.rev) + 1)
  const text = `${JSON.stringify(next, null, 2)}\n`
  const checked = read(text)
  if (!checked.ok) return { ok: false, problems: checked.problems }
  if (loaded.state === 'ok') writeAtomic(path + PREV_SUFFIX, textOf(path)!)
  // A new run has nothing of an old one to fall back on
  else if (loaded.state === 'none') rmSync(path + PREV_SUFFIX, { force: true })
  writeAtomic(path, text)
  return { ok: true, value: next }
}
