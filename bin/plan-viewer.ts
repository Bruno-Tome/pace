// The plan's timeline as a sidebar: drawn in a narrow tmux split beside Claude from the feed the mod writes and
// the plan file itself (a Markdown plan, or a plan file with its run file: core/planread.ts), animated with the pane's frames. Run by Node, which strips the types:
// `node bin/plan-viewer.ts ~/.claude/pace-plan-<session>.json`.
// Reads the feed and the plan every second, draws a frame every 80ms and on resize. It follows the step under way
// until you scroll: arrows or j/k, PgUp/PgDn or space, Home/End or g/G, the mouse wheel; f follows again. q or Ctrl-C quits.

import { existsSync, readFileSync } from 'node:fs'

import { planState, underway, type Step } from '../core/api.ts'
import { FRAME_MS, followOffset, keyOf, planFrame, scrollBy, type PlanFeed } from '../core/timeline.ts'
import { pairWidth, planLines, sideBySide, toAnsi, type Seg } from '../core/view.ts'

const feedPath = process.argv[2]
if (!feedPath) {
  process.stderr.write('usage: plan-viewer.ts <feed file: ~/.claude/pace-plan-<session>.json>\n')
  process.exit(2)
}

let feed: PlanFeed | null = null
/** The steps of the plan, and of the second plan where the feed names one to draw beside the first */
let planSteps: Step[] = []
let alsoSteps: Step[] = []
/** A file's text, '' when it is not there */
const io = { read: async (path: string) => { try { return readFileSync(path, 'utf8') } catch { return '' } }, exists: async (path: string) => existsSync(path) }
let f = 0
let done: number | null = null
let popAt: number | null = null
/** The first line the window shows, and whether it follows the step under way rather than where you scrolled */
let offset = 0
let follow = true
/** The lines and rows last drawn, which a key scrolls over */
let total = 0
let shown = 40

async function load(): Promise<void> {
  try { feed = JSON.parse(readFileSync(feedPath!, 'utf8')) as PlanFeed } catch { /* the feed may be half-written; the last good one stays */ }
  if (!feed) return
  planSteps = (await planState(io, feed.path)).steps
  alsoSteps = feed.also ? (await planState(io, feed.also.path)).steps : []
}

/** A line cut to the terminal's width, so it never wraps */
function clip(segs: readonly Seg[], cols: number): Seg[] {
  const out: Seg[] = []
  let room = cols
  for (const s of segs) {
    if (room <= 0) break
    const chars = [...s.t]
    out.push({ ...s, t: chars.slice(0, room).join('') })
    room -= chars.length
  }
  return out
}

function draw(): void {
  const cols = process.stdout.columns || 46
  const rows = process.stdout.rows || 40
  let body = 'Waiting for pace to write the plan… (q quits)'
  if (feed) {
    const steps = underway(planSteps, feed.auto != null && !feed.auto.paused)
    const also = feed.also ? underway(alsoSteps, feed.also.auto != null && !feed.also.auto.paused) : null
    const now = [...steps, ...(also ?? [])].filter(s => s.state === 'done').length
    if (done != null && now > done) popAt = f
    done = now
    // Every step, the window over them scrolled: folding steps away would hide what you scroll to. A second plan
    // goes beside the first, each with its own count
    const width = also ? pairWidth(cols - 1) : cols - 1
    const first = planLines(steps, { plan: feed.plan, auto: feed.auto, cols: width, now: Date.now(), rows: Infinity })
    const lines = also && feed.also
      ? sideBySide(first, planLines(also, { plan: feed.also.plan, auto: feed.also.auto, cols: width, now: Date.now(), rows: Infinity }), width)
      : first
    total = lines.length
    shown = rows - 1
    offset = follow ? followOffset(lines, shown) : Math.min(offset, Math.max(0, total - shown))
    // The window's lines animated, so the steps come in from the top of what shows
    body = ['', ...planFrame(lines.slice(offset, offset + shown), f, popAt).map(l => toAnsi(clip(l, cols - 1)))].join('\n')
  }
  // Home, each line cleared to its end, then the rest of the screen cleared: no flicker between frames
  process.stdout.write('\x1b[H' + body.split('\n').map(l => `${l}\x1b[K`).join('\n') + '\x1b[J')
}

function quit(): void {
  process.stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l')
  process.exit(0)
}

// The alternate screen, no cursor, and the mouse wheel reported in SGR form
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h')
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', d => {
    const k = d.toString()
    if (k === 'q' || k === '\x03') quit()
    if (k === 'f') follow = true
    const key = keyOf(k)
    if (!key) return
    follow = false
    offset = scrollBy(offset, key, total, shown)
    draw()
  })
}
process.on('SIGINT', quit)
process.on('SIGTERM', quit)
process.stdout.on('resize', draw)
void load()
setInterval(() => { void load() }, 1000)
setInterval(() => { f++; draw() }, FRAME_MS)
draw()
