// tmux for the Node hosts: a view opened in a split of this pane, marked with the view it shows (`@pace_view`) so the next /pace finds it and brings it to
// the front instead of opening another. The commands are core/tmux.ts's; this runs them, so a test puts a tmux of its own on the PATH (testing/fake-tmux.ts).

import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'

import { sendCommand, type SendRequest } from '../core/send.ts'
import { commandLine, focusCommands, listPanesCommand, parsePanes, setOptionCommand, splitCommand, VIEW_OPTION, viewPaneOf } from '../core/tmux.ts'
import { splitOf, type PaceView } from '../core/viewspec.ts'

/** How long tmux gets to answer: it answers at once, and a hook or a command is waiting on it */
const TMUX_MS = 5000

/** What a tmux command prints; throws where it fails */
const tmux = (argv: readonly string[]): string => execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: TMUX_MS })

/** The panes tmux lists; none where it cannot say */
function listed(): string {
  try { return tmux(listPanesCommand()) } catch { return '' }
}

/** What `startWork` throws for a folder that is not a directory: tmux would start the agent somewhere else without a word */
export class NotAFolder extends Error {}

/** Whether `path` is a directory */
const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory() } catch { return false } }

/** Starts the work Send work was asked for: a new window of this tmux running the agent on the task (core/send.ts's `sendCommand`). Throws `NotAFolder` for a folder that is not there, and where tmux cannot */
export function startWork(work: SendRequest): void {
  if (!isFolder(work.folder)) throw new NotAFolder(`${work.folder} is not a directory`)
  tmux(sendCommand(work.host, work.folder, work.task))
}

/** A pane brought to the front: its window, the pane and the client, each tried and none required */
export function focusPane(pane: string): void {
  for (const argv of focusCommands(pane)) {
    try { tmux(argv) } catch { /* each focus step is tried and none required */ }
  }
}

/**
 * A view in a split of this pane running the program `argv` (its words are quoted for the shell tmux hands them to: whatever they hold is one argument), or the split already showing the view with `key` brought to the front: which of the two it did. The split
 * goes where `view` says (`splitOf`: the band short and under, the rest beside); the new pane is marked with `key`. Throws where tmux cannot split.
 */
export function showInSplit(key: string, argv: readonly string[], view: PaceView = 'pane'): 'opened' | 'focused' {
  const open = viewPaneOf(parsePanes(listed()), key)
  if (open) {
    focusPane(open.id)
    return 'focused'
  }
  const pane = tmux(splitCommand({ ...splitOf(view), detached: true, print: true, run: commandLine(argv) })).trim()
  if (pane) {
    try { tmux(setOptionCommand(pane, VIEW_OPTION, key)) } catch { /* the pane works without its view tag, which only finds it again */ }
  }
  return 'opened'
}