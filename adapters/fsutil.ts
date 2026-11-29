// The file helpers every host adapter shares: a whole file written by a rename so no reader sees it half written, a JSON
// file read or null, and a lock that gives up rather than hold a host up. Node-only; the Claude Code mod writes through the engine's $.fs.

import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

let tmpCount = 0

/**
 * Writes `text` to `path` whole, making its folders: a temp file of this process's own beside it (two writing at once never rename each other's away), then a rename, so a reader sees
 * the old file or the new one and a crash leaves at most a temp file. With a `mode`, the file has exactly that, whatever the umask
 */
export function writeAtomically(path: string, text: string, { mode }: { mode?: number } = {}): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${tmpCount++}.tmp`
  writeFileSync(tmp, text, mode === undefined ? undefined : { mode })
  if (mode !== undefined) chmodSync(tmp, mode)
  renameSync(tmp, path)
}

/** The JSON in a file; null when it is missing or does not parse */
export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** Runs `body` holding the lock file `path`; gives up on a lock it cannot get in `waitMs` (2 s), rather than hold a host up, and takes one older than `staleMs` (10 s) */
export function withLock(path: string, body: () => void, { waitMs = 2000, staleMs = 10_000 }: { waitMs?: number; staleMs?: number } = {}): void {
  mkdirSync(dirname(path), { recursive: true })
  const until = Date.now() + waitMs
  for (;;) {
    try {
      closeSync(openSync(path, 'wx'))
      break
    } catch {
      if (existsSync(path) && Date.now() - statSync(path).mtimeMs > staleMs) rmSync(path, { force: true })
      else if (Date.now() > until) return
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  try {
    body()
  } finally {
    rmSync(path, { force: true })
  }
}
