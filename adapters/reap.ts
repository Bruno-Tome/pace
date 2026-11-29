// The machine's side of an agent ending (ADR 0031): what a look at tmux and git says of the board's agents is put on the board (core/board.ts's `reap`, the rule), the panes it names
// are closed, and the worktree of an agent that was closed is removed only when git says it has no changes: one with changes, one git cannot say anything of and one that cannot be
// removed are left where they are, and a task for the person on the board says which and why. Every outside effect goes through a `ReapPort` (tmux and git, each an argv and never a
// shell string), so that a test answers for them and closes nothing.

import { execFileSync } from 'node:child_process'

import { board as boards, type boardtools, type fleetfile } from '../core/api.ts'
import { agentOptionOf, killPaneCommand, listPanesCommand, parsePanes, serverOfEnv } from '../core/tmux.ts'

type BoardPort = boardtools.BoardPort
type Fleet = fleetfile.Fleet

type Outcome = { ok: true } | { ok: false; why: string }

/** What reaping needs of the machine */
export type ReapPort = {
  /** tmux's listing of its panes (core/tmux.ts's format); none where tmux cannot answer, and then nothing is concluded from a pane */
  panes(): string | null
  closePane(pane: string): void
  /** Whether the worktree at `path` has changes (`git status` says something); none where git cannot say */
  dirty(path: string): boolean | null
  /** `git worktree remove <path>`, never forced */
  removeWorktree(repo: string, path: string): Outcome
}

/** How long an agent with no pane may be silent before it is gone: it speaks on the board only when it calls a tool, and thinking takes minutes */
export const SILENT_MS = 30 * 60_000

export type ReapJob = {
  board: BoardPort
  port: ReapPort
  fleet: Fleet
  /** The repo's main checkout: a worktree that is not this one is an agent's own */
  repoRoot: string
  now: number
  /** The tmux server `port` looks at (its `$TMUX` socket; null outside tmux): agents of another server are not judged by it. Not said: this process's own */
  server?: string | null
}
export type ReapResult = { gone: string[]; closed: { agent: string; pane: string | null; worktree: 'removed' | 'left' | 'none' }[] }

const NOTHING: ReapResult = { gone: [], closed: [] }

/** Each live pane and what its agent says of itself (its `@brnt_agent` state) */
function statesOf(listing: string): Map<string, boards.PaneState> {
  return new Map(parsePanes(listing).filter(p => !p.dead).map(p => [p.id, agentOptionOf(p.agent).state ?? ''] as const))
}

/** Looks at the machine and puts what it says on the board; closes what the rule names. Nothing to do is nothing written */
export async function reapBoard(o: ReapJob): Promise<ReapResult> {
  const read = await o.board.read()
  if (read.state !== 'ok' && read.state !== 'prev') return NOTHING
  let result: ReturnType<typeof boards.reap> = { board: read.value, closing: [], gone: [] }
  const updated = await o.board.update(b => {
    // Looked at inside the update, as fresh as the board it is judged against: a pane a spawn opened while the lock was awaited is in it
    const listing = o.port.panes()
    const panes = listing === null ? null : statesOf(listing)
    result = boards.reap(b, { now: o.now, panes, server: o.server !== undefined ? o.server : (serverOfEnv(process.env.TMUX) ?? null), silentMs: SILENT_MS, idleMinutes: o.fleet.reap.idleMinutes, onDone: o.fleet.reap.onDone })
    return { ok: true, board: result.board }
  })
  if (!updated.ok) return NOTHING

  const closed: ReapResult['closed'] = []
  const left: { agent: string; path: string; branch: string | null; why: string }[] = []
  for (const c of result.closing) {
    if (c.pane !== null) o.port.closePane(c.pane)
    if (c.branch === null || c.worktree === o.repoRoot) { closed.push({ agent: c.agent, pane: c.pane, worktree: 'none' }); continue }
    const dirty = o.port.dirty(c.worktree)
    const removed = dirty === false ? o.port.removeWorktree(o.repoRoot, c.worktree) : null
    if (removed?.ok) { closed.push({ agent: c.agent, pane: c.pane, worktree: 'removed' }); continue }
    closed.push({ agent: c.agent, pane: c.pane, worktree: 'left' })
    left.push({ agent: c.agent, path: c.worktree, branch: c.branch, why: dirty === true ? 'has changes' : dirty === null ? 'could not be checked for changes' : 'could not be removed: ' + (removed && !removed.ok ? removed.why : '') })
  }
  if (left.length) {
    await o.board.update(b => {
      let next = b
      for (const l of left) {
        const t = boards.delegate(next, {
          at: o.now, from: null, role: 'cleanup', needs: [], files: [],
          title: 'Worktree ' + l.path + ' was left',
          brief: 'pace closed ' + l.agent + ', and its worktree ' + l.path + ' on the branch ' + l.branch + ' ' + l.why + ', so it was left where it is. Look at it with git -C ' + l.path + ' status, keep what you want, then remove it with git worktree remove ' + l.path + '. The branch is not deleted.',
        })
        if (!t.ok) return t
        next = t.board
      }
      return { ok: true, board: next }
    })
  }
  return { gone: result.gone, closed }
}

/** The machine's: tmux and git, run as argv with a time limit each; tmux is asked only from inside tmux (outside it there is no server this session can be said to share) */
export function nodeReapPort(run: (argv: readonly string[]) => string = argv => execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 }), inTmux: () => boolean = () => !!process.env.TMUX): ReapPort {
  const said = (e: unknown): string => String((e as { stderr?: string | Buffer }).stderr || (e as Error).message || e).trim().split('\n')[0]!.slice(0, 300)
  return {
    panes: () => { if (!inTmux()) return null; try { return run(listPanesCommand()) } catch { return null } },
    closePane: pane => { try { run(killPaneCommand(pane)) } catch { /* the pane may already have closed */ } },
    dirty: path => { try { return run(['git', '-C', path, 'status', '--porcelain']).trim() !== '' } catch { return null } },
    removeWorktree: (repo, path) => { try { run(['git', '-C', repo, 'worktree', 'remove', path]); return { ok: true } } catch (e) { return { ok: false, why: said(e) } } },
  }
}
