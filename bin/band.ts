// The band, live, in any terminal: in a pane beside Codex, or any agent pace has a feed for. Run by Node, which
// strips the types:
//
//   node bin/band.ts [feed file]       that feed's band; without one, the newest live feed's
//   node bin/band.ts --terminal <pane> the band of the agent in that tmux pane ($TMUX_PANE, as its feed names it)
//   node bin/band.ts --harness <provider> [--account <id>]
//                                      a harness's charts, as /pace's pane draws them: every live session of it together
//   --pane                             one feed's charts, for a host with no pane (Codex)
//   --once                             draws once and exits, for a script or a test
//
// Reads the feeds in ~/.local/state/pace/feeds/, redraws when they change, every second for the clocks, and on
// resize. q or Ctrl-C quits.

import { existsSync, readFileSync, watch } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { harnessLines } from '../core/fleet.ts'
import { agentOf, FEEDS_DIR, feedFor, feedOf, fleetOf, PROVIDERS, snapshotFor, type PaceFeed } from '../core/host.ts'
import { accountsIn } from '../adapters/account.ts'
import { readFeeds, withHistory } from '../adapters/log.ts'
import { agentLine, bandLines, paneLayout, paneLines, toAnsi, type Line } from '../core/view.ts'

const args = process.argv.slice(2)
const once = args.includes('--once')
const pane = args.includes('--pane')
/** The value after a flag, none where the flag is not given */
const value = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const terminal = value('--terminal')
const harness = value('--harness')
const account = value('--account')
const file = args.find((a, i) => !a.startsWith('--') && !['--terminal', '--harness', '--account'].includes(args[i - 1] ?? ''))
const dir = join(homedir(), FEEDS_DIR)

/** Every feed that parses, each with its quota's history from the log: one file's alone when given one */
function feeds(now: number): PaceFeed[] {
  if (!file) return readFeeds(homedir(), now)
  try {
    const feed = feedOf(readFileSync(file, 'utf8'))
    return feed ? [withHistory(homedir(), feed, now)] : []
  } catch {
    return []
  }
}

function frame(now: number, cols: number): Line[] {
  const all = feeds(now)
  if (harness !== undefined) {
    const provider = PROVIDERS.find(p => p === harness)
    if (!provider) return [[{ t: `${harness} is no harness pace reads: ${PROVIDERS.join(', ').replace(/, ([^,]*)$/, ' or $1')}`, color: 'warning' }]]
    const rows = process.stdout.rows || Number(process.env.LINES) || 40
    return harnessLines(fleetOf(all, now, accountsIn(homedir())), { provider, ...(account ? { account } : {}), now, cols, rows })
  }
  // A file given is drawn however old it is: it was asked for by name
  const feed = file ? (all[0] ?? null) : feedFor(all, now, terminal)
  if (!feed) return [[{ t: terminal ? `waiting for ${terminal}: no live feed from it yet` : 'waiting for an agent: no live feed yet', dim: true }]]
  return [agentLine(agentOf(feed), now), ...(pane ? paneLines(snapshotFor(feed), now, paneLayout(cols)) : bandLines(snapshotFor(feed), now, cols))]
}

/** What was last written: a second with nothing changed on screen writes nothing */
let drawn = ''

function draw(): void {
  const cols = process.stdout.columns || Number(process.env.COLUMNS) || 100
  const body = frame(Date.now(), cols).map(toAnsi)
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
    process.stdin.on('data', (data: Buffer) => {
      const key = data.toString()
      if (key === 'q' || key === '\x03') quit()
    })
  }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  process.stdout.on('resize', draw)
  if (existsSync(dir)) watch(dir, draw)
  setInterval(draw, 1000)
  draw()
}