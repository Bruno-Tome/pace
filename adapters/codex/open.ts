// Opens pace beside this Codex session: its charts, or with `band` its band, or with `fleet` the fleet, in a tmux split (found again, never opened twice).
// The pace skill runs it as a command when the hook did not open the view:
// `node adapters/codex/open.ts [band|fleet]`, which prints one line and exits 1 when nothing opened.

import { homedir } from 'node:os'
import { join } from 'node:path'

import { liveOf } from '../../core/api.ts'
import { feedFile, harnessIdOf, type PaceFeed } from '../../core/host.ts'
import { commandLine } from '../../core/tmux.ts'
import { hostKeyOf } from '../../core/viewspec.ts'
import { readFeeds } from '../log.ts'
import { showInSplit } from '../tmux.ts'

/** The views `/pace <arg>` names, by the argument: none for the harness's charts */
const VIEWS = { '': 'pane', band: 'band', fleet: 'fleet', activity: 'activity' } as const

/** The newest feed of the Codex running in tmux pane `pane`: its terminal is the pane, as the hook writes it */
function feedOfPane(home: string, pane: string, now: number): PaceFeed | null {
  return readFeeds(home, now).filter(f => f.host === 'codex' && f.terminal === pane).sort((a, b) => b.at - a.at)[0] ?? null
}

/**
 * Opens what `/pace <arg>` asks for in a tmux split of this pane, or focuses the split already showing it (the key the hook marks it with, so the two find each
 * other): whether it did, and what to say. The session is the Codex in this pane, found by its feed.
 */
export function openInTmux(arg: string, home = homedir(), now = Date.now()): { opened: boolean; text: string } {
  const pane = process.env.TMUX_PANE
  if (!pane) return { opened: false, text: '/pace opens pace in a tmux split, and this Codex is not running in tmux' }
  const view = VIEWS[arg as keyof typeof VIEWS]
  if (!view) return { opened: false, text: `/pace ${arg}: use /pace, /pace band or /pace fleet` }
  const feed = feedOfPane(home, pane, now)
  if (!feed) return { opened: false, text: 'pace has no feed from this Codex yet: send it a prompt first' }
  const run = liveOf(view, join(home, feedFile(feed.host, feed.session)), harnessIdOf(feed))
  try {
    const where = showInSplit(hostKeyOf(view, feed), commandLine([process.execPath, join(import.meta.dirname, '..', '..', run.bin), ...run.args]), view)
    return { opened: true, text: where === 'opened' ? 'Pace opened in a tmux split; q there closes it' : 'Pace is already open in a tmux split' }
  } catch {
    return { opened: false, text: 'Could not open pace in a tmux split' }
  }
}

if (import.meta.main) {
  const { opened, text } = openInTmux(process.argv.slice(2).join(' '))
  process.stdout.write(`${text}\n`)
  process.exitCode = opened ? 0 : 1
}
