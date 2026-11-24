// The board for a Node host: the port its tools reach the board by (adapters/board-store.ts, in this process), and a board call answered for a caller in a folder. The Node hosts (the MCP server that ACP, Hermes
// and Codex use, pi) and the bin that Claude Code's engine runs for the writes it cannot make itself all answer a board call through this, so that one rule serves them all (ADR 0031).

import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'

import { board, boardtools, type BoardReading, type BoardToolCall, type ToolResult } from '../core/api.ts'
import { readBoardStore, updateBoard } from './board-store.ts'

/** The board of the repo `cwd` is in, on disk, as the tools reach it */
export const nodeBoardPort = (cwd: string): boardtools.BoardPort => ({ update: change => updateBoard(cwd, change), read: () => readBoardStore(cwd) })

const gitOut = (cwd: string, ...args: string[]): string | null => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

/** Where a folder is: the top of its worktree and its branch (none on a detached head); null outside a git repo */
export function whereIs(cwd: string): { worktree: string; branch: string | null } | null {
  const top = gitOut(cwd, 'rev-parse', '--show-toplevel')
  return top ? { worktree: realpathSync(top), branch: gitOut(cwd, 'symbolic-ref', '--short', '-q', 'HEAD') } : null
}

/** What a wait on the board looks at, for the session in a folder: off the board of that folder's repo (an empty one where there is none: the session is not on it yet); none outside a repo and for a board file that cannot be used */
export function boardReading(who: Session, cwd: string): BoardReading | null {
  const at = whereIs(cwd)
  if (!at) return null
  const loaded = readBoardStore(cwd)
  if (loaded.state === 'refused') return null
  const b = loaded.state === 'none' ? board.emptyBoard({ root: at.worktree, commonDir: '' }) : loaded.value
  return boardtools.readingOf(b, { ...who, worktree: at.worktree })
}

/** What a host knows of the session that calls: its host and provider, its session id (none for a host that names none) and its tmux pane (none outside tmux) */
export type Session = { host: string; provider: string; session: string | null; pane: string | null }

/** Answers a board call for the session in `cwd`: on the board of that folder's repo, as the caller its session and folder make; `now` is the time of the call */
export async function callBoard(call: BoardToolCall, who: Session, cwd: string, now: number = Date.now()): Promise<ToolResult> {
  const at = whereIs(cwd)
  return boardtools.boardTool(call, { ...who, worktree: at?.worktree ?? cwd, branch: at?.branch ?? null, now }, nodeBoardPort(cwd))
}
