// The fleet's I/O, for bin/fleet.ts and what else draws the fleet: tmux's panes (asked each time: tmux cannot say when they change), pace's feeds and ql's (read
// on only when their files changed or the minute turned) and the branch of each agent's folder (asked of git once a minute). What it returns carries a key that
// changes only when something the fleet shows did, so a view draws again only then.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { board as boards, feedRunOf, liveAgentsOf, QL_FEEDS_DIR, qlFeedOf, type LiveAgent, type QlSession, type Step } from '../core/api.ts'
import { FEEDS_DIR, type PaceFeed } from '../core/host.ts'
import { LOG_DIR, logDay } from '../core/log.ts'
import { listPanesCommand, parsePanes } from '../core/tmux.ts'
import { nodeBoardPort } from './board-port.ts'
import { boardFilesOf } from './board-store.ts'
import { readFleetFiles } from './fleet-store.ts'
import { nodeReapPort, reapBoard } from './reap.ts'
import { loadSealed } from './filestore.ts'
import { readSteps } from './plan-steps.ts'
import { readFeeds } from './log.ts'

type Board = boards.Board

const MIN = 60_000
const DAY = 24 * 3600_000
/** How long tmux or git gets to answer: each answers at once, and the fleet is waiting on them */
const TOOL_MS = 2000

/** What the fleet reads of the world: pace's feeds, ql's, the agents among the panes, and the key of all of it */
export type FleetInput = { pace: PaceFeed[]; ql: QlSession[]; agents: LiveAgent[]; boards: Board[]; key: string }

/** The two programs the fleet asks, apart so a test can answer for them: tmux's pane listing (none where tmux does not answer) and a folder's branch (none outside git) */
export type FleetDeps = {
  tmux: () => string | null
  branch: (cwd: string) => string | null
  /** Looks at the machine for the board of the repo a folder is in (adapters/reap.ts), without waiting for it; none: the reader looks at nothing */
  reap?: (cwd: string, now: number) => void
}

/** What a program prints; none where it fails or is not there */
function printed(argv: readonly string[]): string | null {
  try {
    return execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: TOOL_MS })
  } catch {
    return null
  }
}

/** The real tmux and git */
export const REAL: FleetDeps = {
  tmux: () => printed(listPanesCommand()),
  branch: cwd => printed(['git', '-C', cwd, 'branch', '--show-current'])?.trim() || null,
  reap: (cwd, now) => {
    const files = boardFilesOf(cwd)
    if (!files) return
    void reapBoard({ board: nodeBoardPort(cwd), port: nodeReapPort(), fleet: readFleetFiles({ worktree: cwd, home: homedir() }).fleet, repoRoot: files.repo.root, now }).catch(() => {})
  },
}

/** A folder's files of one kind by name, size and time: what tells a reader a file was written again, without reading it */
function signatureOf(dir: string, ext: string): string {
  try {
    return readdirSync(dir).filter(n => n.endsWith(ext)).sort().map(n => {
      const s = statSync(join(dir, n))
      return `${n}:${s.size}:${s.mtimeMs}`
    }).join(',')
  } catch {
    return ''
  }
}

/** The fleet's reader: keeps what it read, so a read that finds nothing changed hands back the same objects */
export class FleetReader {
  private home: string
  private deps: FleetDeps
  private pace: PaceFeed[] = []
  private ql: QlSession[] = []
  /** What the feeds and the log looked like, and the minute, when they were last read */
  private seen = ''
  private branches = new Map<string, { at: number; branch: string | null }>()
  /** A folder's repo board file, asked of git once (a folder outside git is asked again each minute) */
  private boardFiles = new Map<string, { at: number; path: string | null }>()
  /** The steps of each plan a feed's run is on, with its file's and its run file's size and time when read: a plan is read again only when they changed */
  private plans = new Map<string, { sig: string; steps: Step[] }>()
  /** Plan readings under way, and how many have landed: the feeds are shown again with the runs once one has */
  private loading = new Set<Promise<void>>()
  private landed = 0
  private shown: { from: PaceFeed[]; landed: number; feeds: PaceFeed[] } = { from: [], landed: -1, feeds: [] }
  /** When each board was last looked at the machine for */
  private reaped = new Map<string, number>()
  /** The boards as last read, by file, with the file's size and time then: a board is read again only when its file changed */
  private boards = new Map<string, { sig: string; board: Board | null }>()

  constructor(home: string, deps: FleetDeps = REAL) {
    this.home = home
    this.deps = deps
  }

  /** A folder's branch, asked of git at most once a minute */
  private branchOf(cwd: string, now: number): string | null {
    const known = this.branches.get(cwd)
    if (known && now - known.at < MIN) return known.branch
    const branch = this.deps.branch(cwd)
    this.branches.set(cwd, { at: now, branch })
    return branch
  }

  /** ql's feeds by their shape (core/fleet.ts's `qlFeedOf`); a file that is not one is skipped */
  private readQl(): QlSession[] {
    const dir = join(this.home, QL_FEEDS_DIR)
    let names: string[]
    try {
      names = readdirSync(dir).filter(n => n.endsWith('.json'))
    } catch {
      return []
    }
    return names.flatMap(n => {
      try {
        const f = qlFeedOf(JSON.parse(readFileSync(join(dir, n), 'utf8')))
        return f ? [f] : []
      } catch {
        return []
      }
    })
  }

  /** Resolves once the plan readings under way have landed (the next read shows them) */
  async ready(): Promise<void> {
    while (this.loading.size) await Promise.all(this.loading)
  }

  /** The feeds with a run where their snapshot has one and the feed says none: from its plan's steps, asked of the disk off this read and kept until the plan's files change */
  private withRuns(feeds: PaceFeed[]): PaceFeed[] {
    for (const f of feeds) {
      const plan = f.snapshot.auto?.plan
      if (!f.snapshot.auto?.run || f.run || !plan) continue
      const path = resolve(f.cwd, plan)
      const sig = [path, join(dirname(path), 'run.json')].map(p => { try { const s = statSync(p); return `${s.size}:${s.mtimeMs}` } catch { return '' } }).join('|')
      if (this.plans.get(path)?.sig === sig) continue
      this.plans.set(path, { sig, steps: this.plans.get(path)?.steps ?? [] })
      const load: Promise<void> = readSteps(path).then(got => {
        this.plans.set(path, { sig, steps: got.steps })
        this.landed++
      }).finally(() => this.loading.delete(load))
      this.loading.add(load)
    }
    if (this.shown.from === feeds && this.shown.landed === this.landed) return this.shown.feeds
    const out = feeds.map(f => {
      const auto = f.snapshot.auto
      if (!auto?.run || f.run || !auto.plan) return f
      const run = feedRunOf(auto.run, this.plans.get(resolve(f.cwd, auto.plan))?.steps ?? [])
      return run ? { ...f, run } : f
    })
    this.shown = { from: feeds, landed: this.landed, feeds: out }
    return out
  }

  /** The board of each repo an agent is in, read only when its file changed; none for a folder outside git or a board that is refused */
  private readBoards(cwds: readonly string[], now: number): Board[] {
    const paths = new Set<string>()
    for (const cwd of new Set(cwds)) {
      let known = this.boardFiles.get(cwd)
      if (!known || (known.path === null && now - known.at >= MIN)) {
        known = { at: now, path: boardFilesOf(cwd, this.home)?.board ?? null }
        this.boardFiles.set(cwd, known)
      }
      if (known.path && !paths.has(known.path)) {
        paths.add(known.path)
        // Looked at the machine for, at most every 15 seconds for a board: what has ended is put on it, and the next read finds the file changed
        if (this.deps.reap && now - (this.reaped.get(known.path) ?? -Infinity) >= 15_000) {
          this.reaped.set(known.path, now)
          this.deps.reap(cwd, now)
        }
      }
    }
    const out: Board[] = []
    for (const path of [...paths].sort()) {
      let sig = ''
      try {
        const s = statSync(path)
        sig = `${s.size}:${s.mtimeMs}`
      } catch { /* a board file that is gone has no signature */ }
      let kept = this.boards.get(path)
      if (!kept || kept.sig !== sig) {
        const loaded = sig ? loadSealed(path, boards.readBoardFile) : { state: 'none' as const }
        kept = { sig, board: loaded.state === 'ok' || loaded.state === 'prev' ? loaded.value : null }
        this.boards.set(path, kept)
      }
      if (kept.board) out.push(kept.board)
    }
    return out
  }

  /**
   * What the fleet shows at `now`. The panes are asked each time; the feeds, ql's and the log are read again only when a file of them changed (a slim feed may
   * stay as it was while a reading is logged, so the log's files count) or the minute turned (what a feed shows ages by the minute).
   */
  read(now: number): FleetInput {
    const sig = [
      signatureOf(join(this.home, FEEDS_DIR), '.json'), signatureOf(join(this.home, QL_FEEDS_DIR), '.json'),
      signatureOf(join(this.home, LOG_DIR, logDay(now)), '.jsonl'), signatureOf(join(this.home, LOG_DIR, logDay(now - DAY)), '.jsonl'), Math.floor(now / MIN),
    ].join('|')
    if (sig !== this.seen) {
      this.seen = sig
      this.pace = readFeeds(this.home, now)
      this.ql = this.readQl()
    }
    const agents = liveAgentsOf(parsePanes(this.deps.tmux() ?? ''), { pace: this.pace, ql: this.ql, branchOf: cwd => this.branchOf(cwd, now), now })
    const pace = this.withRuns(this.pace)
    const boards = this.readBoards([...agents.map(a => a.cwd ?? ''), ...pace.map(f => f.cwd)].filter(Boolean), now)
    const runs = pace.map(f => (f.run ? [f.session, f.run.phase, f.run.done, f.run.total, f.run.step ?? '', (f.run.waiting ?? []).join(',')].join(':') : ''))
    const key = [sig, ...agents.map(a => [a.terminal, a.status, a.app, a.title, a.cwd, a.branch].join(':')), ...boards.map(b => b.repo.commonDir + ':' + b.rev), ...runs].join('\n')
    return { pace, ql: this.ql, agents, boards, key }
  }
}