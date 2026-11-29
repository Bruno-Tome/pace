// Claude Code's permission mode, from its session's transcript. The tool call and the events the plugin gets carry none (the live trial of 2026-11-25), so every spawn
// from Claude Code would wait for the person, in `auto` too; but Claude Code writes the mode into the session's transcript, ~/.claude/projects/<folder>/<session>.jsonl:
// an entry of its own, `{"type":"permission-mode","permissionMode":"auto"}`, as a mode is set, and the same word on the prompts that run under it. The last one is the mode
// the session is under. The transcript is not an interface Claude Code promises, as Codex's rollout is not: what cannot be read says nothing, and nothing is a harness
// that cannot say its mode, which asks the person (core/fleet/spawn.ts).

import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { join } from 'node:path'

/** How much of the end of a transcript is read: a mode is set at the start of each turn, and a turn's tool output can be long */
const TAIL_BYTES = 1024 * 1024

/**
 * The last permission mode the entries of the main conversation in `tail` carry (the entry that sets it and the prompt that runs under it), or none. A line the tail cut in two
 * or that is not JSON is skipped, as is an entry of a subagent's side; only what an entry says of itself counts, not a text in it that quotes the word.
 */
export function permissionModeOf(tail: string): string | undefined {
  let found: string | undefined
  for (const line of tail.split('\n')) {
    if (!line.includes('"permissionMode"')) continue
    try {
      const entry = JSON.parse(line) as { permissionMode?: unknown; isSidechain?: unknown } | null
      if (entry && typeof entry === 'object' && !entry.isSidechain && typeof entry.permissionMode === 'string' && entry.permissionMode) found = entry.permissionMode
    } catch { /* a line cut off or not JSON is skipped */ }
  }
  return found
}

/** The end of a file as text, or none where it cannot be read */
function tailOf(path: string, maxBytes: number): string | undefined {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const length = Math.min(size, maxBytes)
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    return buffer.toString('utf8')
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * The permission mode the session `session` of Claude Code runs under, from its transcript under `claudeDir` (`~/.claude`, or where CLAUDE_CONFIG_DIR puts it): in the folder the
 * session's own folder names (each character that is not a letter or a digit as a dash), else in whichever folder has the session's file. No session id of the shape Claude Code
 * makes, no file or no mode in what is read is none.
 */
export function transcriptModeOf(o: { claudeDir: string; cwd: string; session: string; maxBytes?: number }): string | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(o.session)) return undefined
  const projects = join(o.claudeDir, 'projects')
  const named = join(projects, o.cwd.replace(/[^A-Za-z0-9]/g, '-'), o.session + '.jsonl')
  let path: string | undefined = existsSync(named) ? named : undefined
  if (!path) {
    try {
      path = readdirSync(projects).map(d => join(projects, d, o.session + '.jsonl')).find(p => existsSync(p))
    } catch { /* no projects folder: no mode is found */ }
  }
  const tail = path ? tailOf(path, o.maxBytes ?? TAIL_BYTES) : undefined
  return tail === undefined ? undefined : permissionModeOf(tail)
}
