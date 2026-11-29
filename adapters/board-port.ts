// The board for a Node host: the port its tools reach the board by (adapters/board-store.ts, in this process), and a board call answered for a caller in a folder. The Node hosts (the MCP server that ACP, Hermes
// and Codex use, pi) and the bin that Claude Code's engine runs for the writes it cannot make itself all answer a board call through this, so that one rule serves them all (ADR 0031).

import { execFileSync } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import { board, boardtools, type BoardReading, type BoardToolCall, type PaceAction, type ToolResult } from '../core/api.ts'
import type { HostMode, SpawnRoom } from '../core/spawn.ts'
import { serverOfEnv } from '../core/tmux.ts'
import { boardFilesOf, readBoardAt, readBoardStore, updateBoard } from './board-store.ts'
import { readFleetFiles } from './fleet-store.ts'
import { reapBoard, type ReapPort } from './reap.ts'
import { answerSpawn, nodeSpawnPort, startSpawn, type SpawnPort } from './spawn.ts'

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

/**
 * `boardReading` for a reader that asks every few seconds while its session is idle (adapters/board-wake.ts), at the cost an idle session allows: where the board is
 * is worked out once (two git processes it would spawn at every poll; a folder in no repo is looked for again a minute on), and the board file is read and checked
 * only when it changed (its size, time and file), the reading of the last read answering until then.
 */
export function boardWatch(who: Session, cwd: string, now: () => number = Date.now): () => BoardReading | null {
  let where: { board: string; worktree: string } | null = null
  let missedAt = -Infinity
  let seen = ''
  let reading: BoardReading | null = null
  return () => {
    if (!where) {
      if (now() - missedAt < 60_000) return null
      const files = boardFilesOf(cwd)
      const at = files && whereIs(cwd)
      if (!files || !at) { missedAt = now(); return null }
      where = { board: files.board, worktree: at.worktree }
    }
    let stamp = 'none'
    try {
      const s = statSync(where.board)
      stamp = `${s.ino}:${s.size}:${s.mtimeMs}`
    } catch { /* a board file that is gone keeps the stamp none */ }
    if (stamp === seen) return reading
    const loaded = readBoardAt(where)
    seen = stamp
    if (loaded.state === 'refused') return (reading = null)
    const b = loaded.state === 'none' ? board.emptyBoard({ root: where.worktree, commonDir: '' }) : loaded.value
    return (reading = boardtools.readingOf(b, { ...who, worktree: where.worktree }))
  }
}

/** The person's say or task (what /pace say and /pace task route to), carried out on the board of the repo a folder is in as the person, from nobody: what it made, or why it could not be made, in words for the person */
export async function tellBoard(action: Extract<PaceAction, { kind: 'tell' | 'assign' }>, cwd: string, now: number = Date.now()): Promise<string> {
  const said = action.kind === 'tell'
  const r = updateBoard(cwd, b => (said ? board.userSay(b, { at: now, to: action.to, body: action.body }) : board.userTask(b, { at: now, to: action.to, body: action.body })))
  if (!r.ok) return boardtools.failure(r).text
  if (said) {
    const m = r.board.messages.find(x => x.id === r.id)
    return m?.kind === 'answer' ? `Answered ${action.to}'s question (${r.id}): it is in its inbox.` : `Said to ${action.to} (${r.id}).`
  }
  return `Handed ${r.id} to ${/^a-[a-z0-9]+-\d+$/.test(action.to) ? action.to : 'the role ' + action.to}: a handoff is in ${/^a-[a-z0-9]+-\d+$/.test(action.to) ? 'its inbox' : "its role's inboxes"}.`
}

/**
 * The person's approval or denial of a spawn that waits for them (what /pace approve and /pace deny route to), on the board of the repo a folder is in: an approval is carried
 * out at once (the agent is started in mode ask), a denial starts nothing; what happened, or why not, in words for the person
 */
export async function answerBoardSpawn(action: Extract<PaceAction, { kind: 'approve' | 'deny' }>, cwd: string, now: number = Date.now(), host: SpawnHost = {}): Promise<string> {
  const port = nodeBoardPort(cwd)
  const r = await answerSpawn({ port: host.port ?? nodeSpawnPort(), board: port, fleet: await nodeSpawning({ worktree: cwd, now }, port, host).fleet(), repoRoot: repoRootOf(cwd), spawn: action.spawn, now, approve: action.kind === 'approve' })
  if (!r.ok) return 'pace: ' + r.why
  if (r.approved === false) return `Denied ${action.spawn}: ${'why' in r && r.why ? `not started, ${r.why}` : 'nothing was started'}.`
  return `Approved ${action.spawn}. Started ${r.agent} in pane ${r.pane}.`
}

/** What a host says of itself for `pace_spawn`: the mode of its harness (`unknown` where it cannot say, which asks the person), what it can read of a provider's quotas (none where it cannot), and, for a test, the home the machine's fleet is read from and the port that starts the agent */
export type SpawnHost = {
  mode?: HostMode
  room?: (provider: string) => SpawnRoom | Promise<SpawnRoom>
  home?: string
  port?: SpawnPort
  /** Where agents that have ended are looked for before a call (adapters/reap.ts): the host's tmux and git; none, and the call looks at nothing */
  reap?: ReapPort
}

/** When a repo's board was last looked at the machine for: a call does it at most once in this long */
const REAP_EVERY_MS = 15_000
const lastReap = new Map<string, number>()

/** The repo's main checkout, where a spawned worktree is added from: the folder above the common git directory; the worktree itself where git cannot say */
function repoRootOf(worktree: string): string {
  const common = gitOut(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  return common && common.endsWith('/.git') ? dirname(common) : worktree
}

/** The spawn side of the port for a caller in a worktree: the fleet as merged for this machine and worktree, the room, the harness's mode, and carrying a spawn out through `startSpawn` */
export function nodeSpawning(who: { worktree: string; now: number }, port: boardtools.BoardPort, host: SpawnHost = {}): boardtools.SpawnSide {
  const fleet = () => readFleetFiles({ worktree: who.worktree, home: host.home ?? homedir() }).fleet
  return {
    fleet,
    room: provider => host.room?.(provider) ?? null,
    hostMode: () => host.mode ?? 'unknown',
    carryOut: async (spawn, mode) => {
      const r = await startSpawn({ port: host.port ?? nodeSpawnPort(), board: port, fleet: fleet(), repoRoot: repoRootOf(who.worktree), spawn, mode, now: who.now })
      return r.ok ? { ok: true, agent: r.agent, pane: r.pane } : r
    },
  }
}

/** The tmux server the caller's pane is on: what the host said, else this process's own (a pane id is only one per server) */
const tmuxOf = (who: Session): string | null => (who.tmux !== undefined ? who.tmux : (serverOfEnv(process.env.TMUX) ?? null))

/** What a host knows of the session that calls: its host and provider, its session id (none for a host that names none) and its tmux pane (none outside tmux) */
export type Session = { host: string; provider: string; session: string | null; pane: string | null; /** the tmux server of the pane (the socket of `$TMUX`); not said: this process's own */ tmux?: string | null }

/** Answers a board call for the session in `cwd`: on the board of that folder's repo, as the caller its session and folder make; `now` is the time of the call */
export async function callBoard(call: BoardToolCall, who: Session, cwd: string, now: number = Date.now(), host: SpawnHost = {}): Promise<ToolResult> {
  const at = whereIs(cwd)
  const caller = { ...who, tmux: tmuxOf(who), worktree: at?.worktree ?? cwd, branch: at?.branch ?? null, now }
  const port = nodeBoardPort(cwd)
  const spawning = nodeSpawning(caller, port, host)
  if (host.reap) await reapOnce(caller, port, spawning, host.reap)
  return boardtools.boardTool(call, caller, { ...port, spawning })
}

/** Asks the fleet for a step of a plan for the session in \`cwd\` (core/boardtools.ts's assignTool): on the board of that folder's repo, with the spawn side callBoard gives; what comes of it is the task, the spawn that waits for the person, or why it could not go */
export async function assignBoard(step: { plan: string; id: string; title: string; brief: string; use: string }, who: Session, cwd: string, now: number = Date.now(), host: SpawnHost = {}): Promise<boardtools.Assigned> {
  const at = whereIs(cwd)
  const caller = { ...who, tmux: tmuxOf(who), worktree: at?.worktree ?? cwd, branch: at?.branch ?? null, now }
  const port = nodeBoardPort(cwd)
  const spawning = nodeSpawning(caller, port, host)
  if (host.reap) await reapOnce(caller, port, spawning, host.reap)
  return boardtools.assignTool(step, caller, { ...port, spawning })
}

/** Closes the task a plan step went as, as the session in \`cwd\` that delegated it, once its check passed (core/boardtools.ts's closeTool): the task is done on the board of that folder's repo, and its agent is the reaping's to close */
export async function closeBoard(task: string, who: Session, cwd: string, now: number = Date.now()): Promise<{ ok: true } | { ok: false; why: string }> {
  const at = whereIs(cwd)
  const caller = { ...who, tmux: tmuxOf(who), worktree: at?.worktree ?? cwd, branch: at?.branch ?? null, now }
  return boardtools.closeTool(task, caller, nodeBoardPort(cwd))
}

/** Looks at the machine for the repo's board, at most every 15 seconds, and never at the cost of the call: what fails here is not the caller's */
async function reapOnce(caller: { worktree: string; now: number }, port: boardtools.BoardPort, spawning: boardtools.SpawnSide, reap: ReapPort): Promise<void> {
  const key = repoRootOf(caller.worktree)
  const was = lastReap.get(key)
  if (was !== undefined && caller.now - was < REAP_EVERY_MS && caller.now >= was) return
  lastReap.set(key, caller.now)
  try {
    await reapBoard({ board: port, port: reap, fleet: await spawning.fleet(), repoRoot: key, now: caller.now })
  } catch { /* a reap that fails is not the caller's, and is tried again later */ }
}
