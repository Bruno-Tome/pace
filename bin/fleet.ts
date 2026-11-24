// The fleet, full screen in a terminal: every agent tmux runs and every provider's quotas, by provider, by repo or by urgency, and where the next piece of work
// goes. For a tmux split or a window of its own. q quits.
//
//   node bin/fleet.ts [--tab provider|repo|urgency] [--once]
//
// Every couple of seconds it asks tmux for the panes and looks at the feeds' files; they are read again only when a file changed (adapters/fleet.ts), and a
// frame is worked out and drawn again only when something it shows changed: an agent, a feed, the size, the tab or the minute.

import { homedir } from 'node:os'

import { fleetModel, fleetScreen, type FleetTab } from '../core/fleet.ts'
import { toAnsi } from '../core/view.ts'
import { FleetReader } from '../adapters/fleet.ts'

const args = process.argv.slice(2)
const once = args.includes('--once')
const TABS: readonly FleetTab[] = ['provider', 'repo', 'urgency']
const asked = args.includes('--tab') ? args[args.indexOf('--tab') + 1] : undefined
const tab: FleetTab = TABS.find(t => t === asked) ?? 'provider'

const home = homedir()
const reader = new FleetReader(home)
/** What was last drawn: the key of what it was drawn from, and its text */
let drawnKey = ''
let drawn = ''

function draw(): void {
  const now = Date.now()
  const cols = process.stdout.columns || Number(process.env.COLUMNS) || 100
  const rows = process.stdout.rows || Number(process.env.LINES) || 40
  const input = reader.read(now)
  // Nothing it shows changed: nothing is worked out, nothing written
  const key = `${input.key}|${tab}|${cols}x${rows}`
  if (!once && key === drawnKey) return
  drawnKey = key
  const model = fleetModel({ pace: input.pace, ql: input.ql, agents: input.agents, now })
  const body = fleetScreen(model, { tab, cols, rows, now }).lines.map(toAnsi)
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
  process.stdout.write('\x1b[?25h\x1b[?1049l')
  process.exit(0)
}

if (once) {
  draw()
} else {
  process.stdout.write('\x1b[?1049h\x1b[?25l')
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true)
    process.stdin.on('data', (d: Buffer) => {
      const key = d.toString()
      if (key === 'q' || key === 'Q' || key === '\x03') quit()
    })
  }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  process.stdout.on('resize', draw)
  // tmux cannot say when its panes change, so they are asked of it; the feeds' files are looked at on the same beat, and the minute turns the figures
  setInterval(draw, 2000)
  draw()
}