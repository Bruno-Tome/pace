// The rules for a file only pace writes (run.json, board.json; ADR 0030), once: what a file is from its text and its `.prev`'s, and what the next save writes. They are decisions on text, so the Node
// store (adapters/filestore.ts, sync) and a host with no Node (through a port of three calls, below) carry out the same ones. A file that fails its reader (its shape, the plan, its sum) is refused:
// answered from the `.prev` when that one holds, and never written over when there is none. Pure.

import { PREV_SUFFIX } from '../paths.ts'
import type { Checked, Problem } from '../schema.ts'

/** What a sealed file holds now: none, the file itself, the `.prev` that stands in for a refused file (with why it was refused), or a refused file with nothing to stand in for it */
export type Loaded<T> =
  | { state: 'none' }
  | { state: 'ok'; value: T }
  | { state: 'prev'; value: T; refused: Problem[] }
  | { state: 'refused'; problems: Problem[] }

/** How a file's text is read: what it holds, or why it fails */
export type Reader<T> = (text: string) => Checked<T>

/** The state of a sealed file from the text of the file and of its `.prev` (null: not there); the `.prev` is looked at only when the file fails */
export function sealedState<T extends { rev: number }>(current: string | null, prev: string | null, read: Reader<T>): Loaded<T> {
  if (current === null) return { state: 'none' }
  const now = read(current)
  if (now.ok) return { state: 'ok', value: now.value }
  const before = prev === null ? null : read(prev)
  if (before?.ok) return { state: 'prev', value: before.value, refused: now.problems }
  return { state: 'refused', problems: now.problems }
}

/** What the next save comes to: the file, its text, the text to keep as `.prev` (the file it replaces, when that held), whether a `.prev` of an old run is to go; or why nothing is written */
export type Save<T> = { ok: true; value: T; text: string; keepAsPrev: string | null; dropPrev: boolean } | { ok: false; problems: Problem[] }

/**
 * The next save: `make(rev, was)` builds the file for the rev one above the last good one (1 for the first), with the file it replaces (null for the first), and `check` (the reader by default) must accept it
 * (what pace writes always matches what it reads: a reader that follows a plan that moved reads the file that is there, and `check` is the strict one for the file that is written). A file that fails with no `.prev`
 * is not written over: the problems come back instead.
 */
export function sealedSave<T extends { rev: number }>(current: string | null, prev: string | null, read: Reader<T>, make: (rev: number, was: T | null) => T, check: Reader<T> = read): Save<T> {
  const loaded = sealedState(current, prev, read)
  if (loaded.state === 'refused') return { ok: false, problems: loaded.problems }
  const was = loaded.state === 'none' ? null : loaded.value
  const value = make((was?.rev ?? 0) + 1, was)
  const text = `${JSON.stringify(value, null, 2)}\n`
  const checked = check(text)
  if (!checked.ok) return { ok: false, problems: checked.problems }
  // A new run has nothing of an old one to fall back on
  return { ok: true, value, text, keepAsPrev: loaded.state === 'ok' ? current : null, dropPrev: loaded.state === 'none' }
}

/**
 * What a host gives to keep a sealed file: a path's text ('' when it is not there or cannot be read), a whole-file write, and, when it can, a removal and whether a path is there. A host that can say it is
 * there makes a file that is there and reads empty (one a crash cut short) a file that fails, answered from the .prev; with no way to say, an empty read is a file that is not there.
 */
export type SealedIO = { read(path: string): Promise<string>; write(path: string, text: string): Promise<void>; remove?(path: string): Promise<void>; exists?(path: string): Promise<boolean> }

/** A sealed file's text through a port: null when it is not there, '' when it is there and holds nothing */
export async function sealedText(io: Pick<SealedIO, 'read' | 'exists'>, path: string): Promise<string | null> {
  const text = await io.read(path)
  if (text) return text
  return io.exists && (await io.exists(path)) ? '' : null
}

/** The sealed file as it stands, through a port */
export async function loadSealedVia<T extends { rev: number }>(io: SealedIO, path: string, read: Reader<T>): Promise<Loaded<T>> {
  return sealedState(await sealedText(io, path), await sealedText(io, path + PREV_SUFFIX), read)
}

/** Saves the next file through a port: the `.prev` first, then the file whole. A port that cannot remove empties the old run's `.prev`, and only when there is one */
export async function saveSealedVia<T extends { rev: number }>(io: SealedIO, path: string, read: Reader<T>, make: (rev: number, was: T | null) => T, check: Reader<T> = read): Promise<{ ok: true; value: T } | { ok: false; problems: Problem[] }> {
  const prevPath = path + PREV_SUFFIX
  const prev = await sealedText(io, prevPath)
  const next = sealedSave(await sealedText(io, path), prev, read, make, check)
  if (!next.ok) return next
  if (next.keepAsPrev !== null) await io.write(prevPath, next.keepAsPrev)
  else if (next.dropPrev && prev !== null) await (io.remove ? io.remove(prevPath) : io.write(prevPath, ''))
  await io.write(path, next.text)
  return { ok: true, value: next.value }
}
