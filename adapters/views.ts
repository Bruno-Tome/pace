// A view opened for a Node adapter where core/api.ts routed it: a tmux
// split (adapters/tmux.ts: found again, not opened twice) or a terminal window running bin/band.ts, else drawn as text for the answer. Shared by the bridges that run
// the core for a host (bin/pace-acp.ts, bin/pace-hermes.ts); the live feeds the fleet reads, too.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { liveOf, plainText, plansFor, runFileOf, viewLines, type PaceAction, FEED_STALE, harnessIdOf, type PaceFeed, commandLine, hostKeyOf } from '../core/api.ts'
import { readFeeds } from './log.ts'
import { showInSplit } from './tmux.ts'
import { writeAtomically } from './fsutil.ts'

const TEXT_COLS = 90

const textAt = (cwd: string, path: string): string => (existsSync(join(cwd, path)) ? readFileSync(join(cwd, path), 'utf8') : '')

/** Every live feed but those `except` picks out, each with its quota's history from the log */
export function liveFeeds(home: string, now: number, except: (f: PaceFeed) => boolean = () => false): PaceFeed[] {
  return readFeeds(home, now).filter(f => f.at >= now - FEED_STALE && !except(f))
}

/** Where a view is opened from: the home, the session's feed and its file, the name of the host */
export type ViewContext = { home: string; feed: PaceFeed; feedPath: string; hostName: string; others: () => PaceFeed[] }

/** A view opened where the core routed it; what to say back */
export function openView(c: ViewContext, a: Extract<PaceAction, { kind: 'open' }>): string {
  const { feed } = c
  const note = a.note ? `${a.note}\n\n` : ''
  const run = a.view === 'plan' ? null : liveOf(a.view, c.feedPath, harnessIdOf(feed))
  const live = run ? [process.execPath, join(import.meta.dirname, '..', run.bin), ...run.args] : []
  try {
    if (a.surface === 'split' && a.view !== 'plan') {
      return showInSplit(hostKeyOf(a.view, feed), live, a.view) === 'opened' ? `${note}Pace opened in a tmux split; q there closes it` : `${note}Pace is already open in a tmux split`
    }
    if (a.surface === 'window' && a.view !== 'plan') {
      const script = join(c.home, `.local/state/pace/views/${feed.host}-${feed.session.replace(/[^A-Za-z0-9_-]/g, '_')}.command`)
      writeAtomically(script, `#!/bin/sh\nexec ${commandLine(live)}\n`)
      execFileSync('chmod', ['755', script])
      execFileSync('open', ['-a', 'Terminal', script], { stdio: 'ignore', timeout: 5000 })
      return `${note}Pace opened in a terminal window; q closes it`
    }
  } catch { /* a split or window that will not open falls back to the text view below */ }
  const now = Date.now()
  const plans = a.view === 'plan' ? plansFor(feed, a.files ?? []).map(plan => ({ plan, text: textAt(feed.cwd, plan), run: textAt(feed.cwd, runFileOf(plan)) })) : []
  return note + plainText(viewLines(a.view, { feed, others: a.view === 'fleet' ? c.others() : [], plans, now, cols: TEXT_COLS }))
}