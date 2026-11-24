// The fleet's I/O, for bin/fleet.ts and what else draws the fleet: tmux's panes (asked each time: tmux cannot say when they change), pace's feeds and ql's (read
// on only when their files changed or the minute turned) and the branch of each agent's folder (asked of git once a minute). What it returns carries a key that
// changes only when something the fleet shows did, so a view draws again only then.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { liveAgentsOf, QL_FEEDS_DIR, qlFeedOf, type LiveAgent, type QlSession } from '../core/fleet.ts'
import { FEEDS_DIR, type PaceFeed } from '../core/host.ts'
import { LOG_DIR, logDay } from '../core/log.ts'
import { listPanesCommand, parsePanes } from '../core/tmux.ts'
import { readFeeds } from './log.ts'

const MIN = 60_000
const DAY = 24 * 3600_000
/** How long tmux or git gets to answer: each answers at once, and the fleet is waiting on them */
const TOOL_MS = 2000

/** What the fleet reads of the world: pace's feeds, ql's, the agents among the panes, and the key of all of it */
export type FleetInput = { pace: PaceFeed[]; ql: QlSession[]; agents: LiveAgent[]; key: string }

/** The two programs the fleet asks, apart so a test can answer for them: tmux's pane listing (none where tmux does not answer) and a folder's branch (none outside git) */
export type FleetDeps = { tmux: () => string | null; branch: (cwd: string) => string | null }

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
    const key = [sig, ...agents.map(a => [a.terminal, a.status, a.app, a.title, a.cwd, a.branch].join(':'))].join('\n')
    return { pace: this.pace, ql: this.ql, agents, key }
  }
}