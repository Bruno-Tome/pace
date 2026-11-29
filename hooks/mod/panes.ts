// The viewer script and the windows and splits that open it
import type { EngineInterface as Engine } from 'claude-code'
import { viewFile, stateFile, keysFile } from '../files.ts'
import { homeOf, writeState } from './feed.ts'
import { readKeys } from './samples.ts'
import { refreshShared, snapshot } from './logs.ts'
import { feedSt, panesSt } from './state.ts'
import { commandLine, listPanesCommand, viewPaneOf, parsePanes, focusCommands, splitCommand, setOptionCommand, VIEW_OPTION, splitKeyOf } from '../../core/api.ts'

/** Node on the PATH, which runs the viewers; empty when there is none */
export async function nodeOf($: Engine): Promise<string> {
  const which = await $.process.run(['/usr/bin/which', 'node'])
  return which.exitCode === 0 ? which.stdout.trim() : ''
}

/** Starts feeding the viewer and writes the script that runs it; undefined where that cannot be done (no node) */
export async function viewerScript($: Engine): Promise<string | undefined> {
  const home = await homeOf($)
  if (!home) return undefined
  feedSt.feeding = true
  feedSt.lastState = undefined
  feedSt.lastKey = await $.clock.now()
  if (!feedSt.keysTimer) {
    // swallowed: the next 2 s poll reads the keys again
    const t = $.clock.every(2000, () => { void readKeys($).catch(() => {}) })
    feedSt.keysTimer = t
    feedSt.timers.push(t)
  }
  const now = await $.clock.now()
  await refreshShared($, now)
  await writeState($, await snapshot($, now), now)
  const node = await nodeOf($)
  if (!node) return undefined
  const script = `${home}/${viewFile(feedSt.spendId)}`
  await $.fs.write(script, [
    '#!/bin/sh',
    "printf '\\033]0;Pace\\007'",
    `exec ${commandLine([node, `${$.plugin.root}/bin/viewer.ts`, `${home}/${stateFile(feedSt.spendId)}`, `${home}/${keysFile(feedSt.spendId)}`])}`,
    '',
  ].join('\n'))
  if ((await $.process.run(['chmod', '+x', script])).exitCode !== 0) return undefined
  return script
}

/** Opens the viewer in a terminal window of its own; false where that cannot be done (not macOS, no node) */
export async function openWindow($: Engine): Promise<boolean> {
  const script = await viewerScript($)
  return !!script && (await $.process.run(['open', '-a', feedSt.terminalApp, script])).exitCode === 0
}

/** Whether Claude runs inside tmux, which can split its window */
export async function inTmux($: Engine): Promise<boolean> {
  return !!(await $.env.get('TMUX'))
}

/** The tmux pane already showing the view with `key`, found by its `@pace_view`; none where there is none or tmux cannot say */
export async function viewPane($: Engine, key: string): Promise<string | undefined> {
  const r = await $.process.run(listPanesCommand()).catch(() => null)
  return r?.exitCode === 0 ? viewPaneOf(parsePanes(r.stdout), key)?.id : undefined
}

/** A pane brought to the front: its window, the pane and the client, each tried and none required */
export async function focusPane($: Engine, pane: string): Promise<void> {
  for (const argv of focusCommands(pane)) await $.process.run(argv).catch(() => null)
}

/** A split of the view `key`, its new pane marked with the key so the next /pace finds it; the pane's id, or null where tmux refused the split */
export async function openMarked($: Engine, key: string, split: Parameters<typeof splitCommand>[0]): Promise<string | null> {
  const r = await $.process.run(splitCommand({ ...split, print: true }))
  if (r.exitCode !== 0) return null
  const pane = r.stdout.trim()
  if (pane) await $.process.run(setOptionCommand(pane, VIEW_OPTION, key)).catch(() => null)
  return pane
}

/** Opens the viewer in a tmux split beside Claude, or finds the one open and focuses it; false outside tmux or where that fails */
export async function openSplit($: Engine): Promise<'opened' | 'open' | false> {
  if (!(await inTmux($))) return false
  const key = splitKeyOf('pane', feedSt.spendId)
  const open = await viewPane($, key)
  if (open) {
    panesSt.splitPane = open
    await focusPane($, open)
    return 'open'
  }
  const script = await viewerScript($)
  if (!script) return false
  const pane = await openMarked($, key, { direction: 'right', detached: true, size: '45%', beside: await $.env.get('TMUX_PANE'), run: script })
  if (pane === null) return false
  panesSt.splitPane = pane || undefined
  return 'opened'
}
