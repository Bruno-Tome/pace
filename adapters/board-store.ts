// The board on disk, the Node side (ADR 0031): one file per repo, in its git common directory, so every worktree of a repo shares it and two repos never do. Pace is its only writer, several processes at once
// (a Claude session, Codex, an ACP proxy), so an update takes a lock (a file made with O_EXCL), reads the board as it stands, applies one pure transition (core/fleet/board.ts), and writes the board sealed by the
// rules of core/plan/sealedfile.ts: whole and in one step, the file it replaces kept as .prev, a file that fails its shape or its sum refused (answered from the .prev when that holds, put aside as .rejected when it
// is written over, and never written over when there is no .prev). The rev is compared once more as the file is written, so a writer that broke the lock does not lose another's write: the transition is made
// again on what is there. Synchronous, like adapters/filestore.ts.

import { execFileSync } from 'node:child_process'
import { appendFileSync, closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'

import { board as boards, paceFiles, type PaceFiles, sealed, type Problem, problemsText } from '../core/api.ts'
import { loadSealed, saveSealed, type Loaded } from './filestore.ts'

type Board = boards.Board

/** How long an update waits for another's lock before it gives up, and how old a lock is before it is taken to be a dead writer's */
export const LOCK_WAIT_MS = 5000
export const LOCK_STALE_MS = 30_000
/** Another update was in between this many times before the change is given up on (each time, it was made again on the board it left) */
const MOVED_TRIES = 5

/** Where the board is, for a folder in a repo: the files of its common directory, and the repo it is; null when the folder is in no git repo */
export function boardFilesOf(cwd: string, home: string = homedir()): (PaceFiles & { repo: Board['repo'] }) | null {
  let out: string[]
  try {
    const here = realpathSync(cwd)
    out = execFileSync('git', ['rev-parse', '--git-common-dir', '--show-toplevel'], { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')
    if (out.length < 2) return null
    out = [realpathSync(resolve(here, out[0]!)), out[1]!]
  } catch {
    return null
  }
  const [commonDir, toplevel] = out as [string, string]
  const files = paceFiles({ worktree: toplevel, home, gitCommonDir: commonDir })
  // The repo is its main checkout: the folder the common directory sits in, whichever worktree made the board
  return { ...files, repo: { root: basename(commonDir) === '.git' ? dirname(commonDir) : toplevel, commonDir } }
}

/** The board as it stands, by the rules of a sealed file: none, the file, the .prev that stands in for a refused file (and why it was refused), or a refused file with nothing to stand in for it */
export function readBoardStore(cwd: string): Loaded<Board> {
  const files = boardFilesOf(cwd)
  return files ? readBoardAt(files) : { state: 'none' }
}

/** The board of files already found (a reader that polls finds them once): the same rules as readBoardStore, with no git call */
export function readBoardAt(files: Pick<PaceFiles, 'board'>): Loaded<Board> {
  return loadSealed(files.board, boards.readBoardFile)
}

export type Updated =
  | { ok: true; board: Board; id?: string; archived: number; refused: Problem[] }
  | { ok: false; why: 'git' | 'refused' | 'unreadable' | 'busy'; error: string }

export type UpdateOptions = { lockWaitMs?: number; staleMs?: number }

let count = 0
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
const textOf = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Takes away a lock that is a dead writer's (its process is gone) or older than the limit; true when the way is clear to try again */
function breakStale(lock: string, staleMs: number): boolean {
  const seen = textOf(lock)
  if (seen === null) return true
  let age = 0
  try {
    age = Date.now() - statSync(lock).mtimeMs
  } catch {
    // The lock is gone since it was read: there is nothing to break, and the caller tries to take it
    return true
  }
  const pid = Number(seen.split(':')[0])
  if (!(Number.isInteger(pid) && pid > 0 && !alive(pid)) && age <= staleMs) return false
  // Renamed away, not removed, so that only one breaker has it; if a fresh lock was put in its place between the look and the rename, it is put back
  const grave = `${lock}.stale-${process.pid}-${count++}`
  try {
    // own-write: a stale lock is moved away so that only one breaker has it, and nothing is written
    renameSync(lock, grave)
  } catch {
    // Another breaker moved it first: the lock is theirs to judge, and the caller tries again
    return true
  }
  if (textOf(grave) !== seen) {
    try {
      linkSync(grave, lock)
    } catch {
      // another lock already stands
    }
  }
  rmSync(grave, { force: true })
  return true
}

/**
 * Runs `work` with the board's lock held: made with O_EXCL, waited for up to `waitMs`, a stale one taken away; null when it was not got. It is not fsutil.ts's withLock, which holds none
 * of what the board needs of its lock: a token that only its owner releases, a stale lock broken on a dead pid as well as on age and put back if a fresh one took its place, and a value
 * returned; one lock with those would change every host's
 */
function locked<T>(lock: string, o: Required<UpdateOptions>, work: () => T): { got: true; value: T } | { got: false } {
  const token = `${process.pid}:${Math.random().toString(36).slice(2)}`
  const until = Date.now() + o.lockWaitMs
  for (;;) {
    try {
      // own-lock: the board's lock, with an owner's token and a stale rule of its own (above)
      const fd = openSync(lock, 'wx')
      writeFileSync(fd, token)
      closeSync(fd)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      if (breakStale(lock, o.staleMs)) continue
      if (Date.now() >= until) return { got: false }
      sleep(5)
    }
  }
  try {
    return { got: true, value: work() }
  } finally {
    // Only a lock that is still ours: one taken away as stale is another's now
    if (textOf(lock) === token) rmSync(lock, { force: true })
  }
}

/** The temp files of a write that a process that is gone did not finish: they are no part of the board and nothing reads them */
function sweepTemp(dir: string): void {
  for (const name of readdirSync(dir)) {
    const m = /^board\.json(?:\.prev)?\.(\d+)\.\d+\.tmp$/.exec(name)
    if (m && !alive(Number(m[1]))) rmSync(resolve(dir, name), { force: true })
  }
}

class Moved extends Error {}

/**
 * Applies one transition to the board under the lock and writes the board it makes: `change` takes the board as it stands (an empty one for a repo with none) and returns the next one or why it is refused
 * (then nothing is written). A change that leaves the rev where it was (nothing happened) writes nothing. The messages the board let go of past its bound are appended to its archive. A change that
 * throws leaves the board and the lock as they were. `refused` says why a file that was there was not used (a hand edit): the board was taken from its .prev, and what is written replaces the file,
 * which is kept as `board.json.rejected`.
 */
export function updateBoard(cwd: string, change: (b: Board) => boards.Next | boards.Refused, options: UpdateOptions = {}): Updated {
  const files = boardFilesOf(cwd)
  if (!files) return { ok: false, why: 'git', error: 'not in a git repository: the board is kept in its common directory' }
  const o = { lockWaitMs: options.lockWaitMs ?? LOCK_WAIT_MS, staleMs: options.staleMs ?? LOCK_STALE_MS }
  mkdirSync(files.boardDir, { recursive: true })
  const run = locked(files.boardLock, o, (): Updated => {
    sweepTemp(files.boardDir)
    for (let tries = 0; tries < MOVED_TRIES; tries++) {
      const loaded = loadSealed(files.board, boards.readBoardFile)
      if (loaded.state === 'refused') return { ok: false, why: 'unreadable', error: files.board + ' is not used and has no .prev to stand in for it: ' + problemsText(loaded.problems) }
      const base = loaded.state === 'none' ? boards.emptyBoard(files.repo) : loaded.value
      const refused = loaded.state === 'prev' ? loaded.refused : []
      const next = change(base)
      if (!next.ok) return { ok: false, why: 'refused', error: next.error }
      if (next.board.rev === base.rev) return { ok: true, board: base, ...(next.id !== undefined ? { id: next.id } : {}), archived: 0, refused }
      // A change made of several transitions (a caller's registration and its call) moves rev by several: it is the rev that ids come from, so it is written as the change made it, and it only grows
      if (next.board.rev < base.rev) return { ok: false, why: 'refused', error: 'the change moved rev back, from ' + base.rev + ' to ' + next.board.rev }
      const rejected = loaded.state === 'prev' ? textOf(files.board) : null
      try {
        const saved = saveSealed(files.board, boards.readBoardFile, (_rev, was) => {
          // The file moved since it was read: another writer got in without the lock; what it wrote is not lost, the change is made again on it
          if ((was?.rev ?? 0) !== base.rev) throw new Moved()
          return sealed(next.board)
        })
        if (!saved.ok) return { ok: false, why: 'refused', error: 'the board the change made does not hold: ' + problemsText(saved.problems) }
        if (rejected !== null) writeFileSync(files.board + '.rejected', rejected)
        const archived = next.archived ?? []
        for (const m of archived) appendFileSync(files.boardArchive, JSON.stringify(m) + '\n')
        return { ok: true, board: saved.value, ...(next.id !== undefined ? { id: next.id } : {}), archived: archived.length, refused }
      } catch (e) {
        if (!(e instanceof Moved)) throw e
      }
    }
    return { ok: false, why: 'busy', error: 'the board moved under the change ' + MOVED_TRIES + ' times' }
  })
  return run.got ? run.value : { ok: false, why: 'busy', error: files.boardLock + ' is held by another writer, and was not let go in ' + o.lockWaitMs + ' ms' }
}
