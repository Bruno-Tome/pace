// Send work, in a terminal pane: the form (the host to start, the folder to start it in, the task), the question it asks once more before it starts, and
// the new tmux window it starts the work in, where the task is the agent's first prompt. The form follows the fleet: the host with the most room is the one
// recommended, and the folders its agents work in are the ones offered. Click a chip or tab and the arrows to move, type the task, enter to start (it asks once
// more); ctrl-C quits. What `/pace fleet`'s Send work chip opens.
//
//   node bin/send.ts [--once]      --once draws the form once and exits, for a script or a test

import { homedir } from 'node:os'

import { fleetModel } from '../core/fleet.ts'
import { NEW_SEND, sendForm, sendKey, sendPress, sendScreen, type SendForm, type SendRequest, type SendState } from '../core/send.ts'
import { click, toAnsi } from '../core/view.ts'
import { FleetReader } from '../adapters/fleet.ts'
import { NotAFolder, startWork } from '../adapters/tmux.ts'

const once = process.argv.slice(2).includes('--once')
const home = homedir()
const reader = new FleetReader(home)

let state: SendState = NEW_SEND
let form: SendForm = sendForm({ recommended: null, agents: [] }, home)
/** What the form was last worked out from, and what was last drawn: the key of what it was drawn from, and its text */
let formKey = ''
let drawnKey = ''
let drawn = ''
let screen = sendScreen(state, form, { cols: 80, home })

/** The fleet as it is now: the host recommended, the folders its agents work in; worked out again only when it changed */
function follow(): void {
  const now = Date.now()
  const input = reader.read(now)
  if (input.key === formKey) return
  formKey = input.key
  const model = fleetModel({ pace: input.pace, ql: input.ql, agents: input.agents, now })
  form = sendForm({ recommended: model.recommended, agents: model.agents }, home)
}

function draw(): void {
  const cols = process.stdout.columns || Number(process.env.COLUMNS) || 100
  const rows = process.stdout.rows || Number(process.env.LINES) || 40
  const key = `${formKey}|${cols}x${rows}|${JSON.stringify(state)}`
  if (!once && key === drawnKey) return
  drawnKey = key
  screen = sendScreen(state, form, { cols, home })
  const body = screen.lines.slice(0, rows).map(toAnsi)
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

/** What a key or a click came to: the form as it is now, and the work to start when it was confirmed. Work tmux could not start leaves the form as it was, saying so */
function apply(result: { state: SendState; start?: SendRequest }): void {
  const before = state
  if (!result.start) {
    state = result.state
  } else {
    try {
      startWork(result.start)
      state = result.state
    } catch (error) {
      state = { ...before, confirming: false, focus: 0, started: `Could not start: ${error instanceof NotAFolder ? error.message : 'is tmux running?'}` }
    }
  }
  draw()
}

/** One key or click: a mouse press reports `ESC [ < button ; x ; y M` (SGR); a left press on a chip, the task or a button presses it */
function handle(data: string): void {
  const mouse = /^\x1b\[<(\d+);(\d+);(\d+)M$/.exec(data)
  if (!mouse) {
    const r = sendKey(state, data, form)
    if (r.quit) return quit()
    return apply(r)
  }
  if (Number(mouse[1]) !== 0) return
  // A chip picked leaves the focus where it was, in the task as a rule: a person who clicks a host goes on typing
  const stop = click(screen.hits, Number(mouse[2]), Number(mouse[3]))
  if (stop) apply(sendPress(state, stop, form))
}

/** What a read of stdin holds, a key or a click at a time: a paste arrives as one read */
const KEYS = /\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[[A-D]|\x1b\[Z|[\s\S]/gu

follow()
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
  // tmux cannot say when its panes change, so they are asked of it: the form follows the fleet
  setInterval(() => { follow(); draw() }, 2000)
  draw()
}