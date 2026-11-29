// The fleet, full screen in a terminal: every agent tmux runs and every provider's quotas, by provider, by repo or by urgency, and where the next piece of work
// goes. For a tmux split or a window of its own. Chips on top, as in activity: click one, or move with the arrows across the tabs and down the agents (the screen
// scrolls to the one in focus) and press enter or space; on an agent that goes to its pane (its window, the pane, the client); q quits.
//
//   node bin/fleet.ts [--tab provider|repo|urgency] [--once]
//
// Every couple of seconds it asks tmux for the panes and looks at the feeds' files; they are read again only when a file changed (adapters/fleet.ts), and a
// frame is worked out and drawn again only when something it shows changed: an agent, a feed, the size, the tab or the minute.

import { homedir } from 'node:os'
import { join } from 'node:path'

import { chipKey, type Chip } from '../core/chips.ts'
import { fleetModel, fleetScreen, type FleetScreen, type FleetTab } from '../core/api.ts'
import { SEND_VIEW } from '../core/send.ts'
import { click, toAnsi } from '../core/view.ts'
import { FleetReader } from '../adapters/fleet.ts'
import { focusPane, showInSplit } from '../adapters/tmux.ts'

const args = process.argv.slice(2)
const once = args.includes('--once')
const TABS: readonly FleetTab[] = ['provider', 'repo', 'urgency']
const asked = args.includes('--tab') ? args[args.indexOf('--tab') + 1] : undefined
let tab: FleetTab = TABS.find(t => t === asked) ?? 'provider'

const home = homedir()
const reader = new FleetReader(home)
/** The chip in focus, by its key (`tab:repo`, `agent:%3`): an agent that goes away or moves leaves the focus where its key is, never on another agent */
let focus = `tab:${tab}`
/** How many lines of the body are scrolled off the top */
let scroll = 0
/** The screen as last drawn: what the keys and clicks are read against */
let screen: FleetScreen | null = null
/** What was last drawn: the key of what it was drawn from, and its text */
let drawnKey = ''
let drawn = ''

const keyOf = (c: Chip) => `${c.group}:${c.value}`

function draw(): void {
  const now = Date.now()
  const cols = process.stdout.columns || Number(process.env.COLUMNS) || 100
  const rows = process.stdout.rows || Number(process.env.LINES) || 40
  const input = reader.read(now)
  // Nothing it shows changed: nothing is worked out, nothing written
  const key = `${input.key}|${tab}|${cols}x${rows}|${focus}`
  if (!once && key === drawnKey) return
  drawnKey = key
  const model = fleetModel({ pace: input.pace, ql: input.ql, agents: input.agents, boards: input.boards, now })
  // A one-off frame has no focus to show
  screen = fleetScreen(model, { tab, cols, rows, now, ...(once ? {} : { focus, scroll }) })
  scroll = screen.scroll
  const body = screen.lines.map(toAnsi)
  if (once) {
    process.stdout.write(`${body.join('\n')}\n`)
    return
  }
  const text = body.map(l => `${l}\x1b[K`).join('\n')
  if (text === drawn) return
  drawn = text
  process.stdout.write(`\x1b[H${text}\x1b[J`)
}

function quit(): void {
  process.stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l')
  process.exit(0)
}

/** Send work's form, open in a pane of its own beside this one, or the one already open brought to the front; a tmux that will not split leaves the fleet as it was */
function openSend(): void {
  try {
    showInSplit(SEND_VIEW, [process.execPath, join(import.meta.dirname, 'send.ts')])
  } catch { /* a tmux that will not split leaves the fleet as it was */ }
}

/** A chip pressed: a tab shows its view, Send work opens its form, an agent's goes to its pane */
function press(chip: Chip): void {
  if (chip.group === 'tab') {
    tab = chip.value as FleetTab
    scroll = 0
  } else if (chip.group === 'action') {
    openSend()
  } else {
    focusPane(chip.value)
  }
  draw()
}

/** One key or click: a mouse press reports `ESC [ < button ; x ; y M` (SGR); a left press on a chip or an agent\'s line is that chip pressed */
function handle(data: string): void {
  if (!screen) return
  const chips = screen.chips.flatMap(r => r.chips)
  const mouse = /^\x1b\[<(\d+);(\d+);(\d+)M$/.exec(data)
  if (mouse) {
    if (Number(mouse[1]) !== 0) return
    const chip = chips.find(c => keyOf(c) === click(screen!.hits, Number(mouse[2]), Number(mouse[3])))
    if (!chip) return
    focus = keyOf(chip)
    return press(chip)
  }
  const next = chipKey(screen.chips, screen.focus, data)
  if (next.quit) return quit()
  focus = keyOf(chips[next.focus]!)
  if (next.chip) return press(next.chip)
  draw()
}

/** What a read of stdin holds, a key or a click at a time: a paste or a key held down arrives as one read */
const KEYS = /\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[[A-D]|[\s\S]/g

if (once) {
  draw()
} else {
  process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h')
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  process.stdin.on('data', (d: Buffer) => {
    for (const k of d.toString().match(KEYS) ?? []) handle(k)
  })
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  process.stdout.on('resize', draw)
  // tmux cannot say when its panes change, so they are asked of it; the feeds' files are looked at on the same beat, and the minute turns the figures
  setInterval(draw, 2000)
  draw()
}