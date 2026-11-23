// pace in Herdr. One mod, three views, by the props a copy is given (see `viewOf`):
//
//   the panel   the fleet (every harness's quotas and pace, the one with the most room first, the agents on each)
//               and every live agent in a line: its harness, repo, terminal, context and Herdr's status of it;
//               buttons open the other two views as panes
//   a band      `{ view: 'band', terminal }`: one agent's band, as Claude Code draws it above the prompt
//   a pace pane `{ view: 'pane', provider }`: a harness's charts and rates, as Claude Code's /pace pane draws them,
//               fed by every live session of that harness together
//
// Reads the feeds in ~/.local/state/pace/feeds/ as they change, a timer as fallback. Built to plain JS by
// scripts/herdr.ts; mods import only from their own folder. The drawing is view.ts's, segment by segment; this file
// only turns segments into elements and acts on clicks.
//
// Herdr interrupts any call into the mod that runs past its budget (under a second), and keeps showing what it
// last drew. So the drawing is worked out in steps (`steps`): the fleet, one agent's band, a harness's charts, each a
// call of its own, with a return to Herdr between them; never in render. `node scripts/herdr.ts check` runs every
// step on feeds the size real use makes, so a step that grows past the budget fails the check.

import { View, div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { agents, exec, home, panes, props, readTextFile, run, setShared, settings, shared, terminals, theme, watchFolder } from 'herdr'

import { barOf, colsFor, colWidth, PAD, PAD_Y, rowsFor, styleOf, viewOf, type Bar } from './draw.ts'
import { HerdrLog, todaysLog } from './log.ts'
import { claimOf, PANES_KEY } from './open.ts'
import { viewKey, type ViewSpec } from '../../core/viewspec.ts'
import { openAgents, statusOf } from '../../core/fleet.ts'
import { SEED } from './seed.ts'
import { agentOf, FEED_STALE, FEEDS_DIR, feedFor, fleetOf, PROVIDER_NAME, type FleetAgent, type FleetRow, type PaceFeed, type PaceProvider } from '../../core/host.ts'
import { activityLines, ageOf, agentLine, bandLines, fittedLayout, NO_FLEET, paneLines, providerLines, type Line } from '../../core/view.ts'
import { activityChips, activityQuery, DEFAULT_QUERY, pressed, type ActivityQuery, type ActivityRow } from '../../core/activity.ts'
import type { Accounts } from '../../core/account.ts'
import type { ChipRow } from '../../core/chips.ts'

/** Text size, and a row's height: tight, as a terminal's, so a chart's braille rows meet; px */
const SIZE = 12
const LINE = 15
/** How often a copy rereads the feeds without a change seen, and moves its clocks */
const REFRESH_MS = 30_000
/** How long a failed watch of the feeds waits before it watches again */
const WATCH_RETRY_MS = 5_000


const feedsDir = () => `${home()}/${FEEDS_DIR}`

/** A bar's run of cells as a block exactly its columns wide: filled, empty, or the clock's tick as a thin line */
function barBlock(bar: Bar, color: string, key: string): any {
  const w = bar.cells * colWidth(SIZE)
  if (bar.kind === 'tick') return h_flex().id(key).w(w).h(LINE).justify_center().child(div().w(1).h(LINE - 4).bg(color))
  return div().id(key).w(w).h(LINE - 5).bg(color).opacity(bar.kind === 'empty' ? 0.35 : 1)
}

function lineOf(line: Line, t: Record<string, string>, key: string): any {
  return h_flex().id(key).items_center().children(line.map((seg, i) => {
    const s = styleOf(seg, t)
    const bar = barOf(seg)
    if (bar) return barBlock(bar, s.color, `${key}-${i}`)
    let el = div().id(`${key}-${i}`).text_color(s.color).child(seg.t)
    if (s.bold) el = el.font_bold()
    if (s.pulse) el = el.loop('opacity', { from: 0.4, to: 1, period: 1200 })
    return el
  }))
}

function heading(text: string, t: Record<string, string>): any {
  return div().pt(8).pb(2).text_color(t.muted).font_semibold().child(text)
}

function button(key: string, label: string, t: Record<string, string>, onClick: () => void): any {
  return div().id(key).px(6).rounded(4).text_color(t.muted).hover((s: any) => s.bg(t.hover)).child(label).on_click(onClick)
}

/**
 * Opens a view of this mod as a pane, below `terminal`'s pane when given one, else beside the focused pane; a pane
 * already showing it is focused instead
 */
function openPane(view: ViewSpec, terminal?: string): void {
  const open = Object.entries((shared(PANES_KEY) ?? {}) as Record<string, string>).find(([, k]) => k === viewKey(view))
  if (open && panes().some((p: { pane: string }) => p.pane === open[0])) {
    run('pane.focus', { pane: open[0] })
    return
  }
  const pane = terminal ? agents().find((a: { address: string }) => a.address === terminal)?.pane : undefined
  run('pane.split', { direction: terminal ? 'down' : 'right', ...(pane ? { pane } : {}), mod: 'pace', props: view })
}


/** The accounts registry's text (adapters/account.ts) as accounts by provider; none when it does not parse */
function accountsOf(text: string): Accounts {
  try {
    const v = JSON.parse(text) as unknown
    return typeof v === 'object' && v != null && !Array.isArray(v) ? (v as Accounts) : {}
  } catch {
    return {}
  }
}

/** A failure to draw, said where the drawing would be */
const notDrawn = (error: unknown): Line[] => [[{ t: `not drawn: ${String(error)}`, color: 'error' }]]

export default class Pace extends View {
  view: ViewSpec = { view: 'panel' }
  feeds: PaceFeed[] = []
  cols = 60
  rows = 40
  /** When the figures shown were worked out; 0 before the first drawing */
  drawnAt = 0
  /** The pane this copy claimed in the registry of pace panes; null until it could tell which is its own */
  pane: string | null = null
  /** The feeds and the log, read on as they grow */
  log = new HerdrLog()
  /** Activity's rows, its question, its chips, and the accounts that name them (core/activity.ts) */
  activity: ActivityRow[] = []
  query: ActivityQuery = DEFAULT_QUERY
  chips: ChipRow[] = []
  accounts: Accounts = {}
  accountsAt = 0
  /** A reload running, and one asked for meanwhile */
  loading = false
  again = false
  /** What the view was last drawn from (`inputsOf`) */
  drawnKey = ''
  ids = new WeakMap<object, number>()
  nextId = 1
  /** What render shows: the view's lines, worked out by `draw` */
  lines: Line[] = []
  /** The panel's harnesses: each one's quotas as drawn, and the agents on it */
  harnesses: { provider: PaceProvider; account?: string; lines: Line[]; agents: FleetAgent[] }[] = []

  init(_props: unknown, cx: any): void {
    if (SEED) {
      // A check's build: one step on the seed's feeds, at once, and no files
      Object.assign(this, { view: SEED.view, cols: SEED.cols, rows: SEED.rows, feeds: [...SEED.feeds], activity: SEED.activity ?? [], query: SEED.query ?? DEFAULT_QUERY })
      const step = this.steps(Date.now())[SEED.step]
      if (!step) throw new Error(`pace load check: no step ${SEED.step} in this view`)
      step()
      return
    }
    this.view = viewOf(props())
    this.reload(cx)
    cx.timer.every(REFRESH_MS, (cx: any) => this.reload(cx))
    cx.spawn(async (cx: any) => {
      await exec('mkdir', ['-p', feedsDir()]).catch(() => null)
      // A watch that fails (the folder gone, too many changes) is tried again after a pause, never given up on
      for (;;) {
        try {
          await watchFolder(feedsDir())
          this.reload(cx)
        } catch {
          await cx.sleep(WATCH_RETRY_MS)
        }
      }
    })
    // Today's log too: a slim feed may not change when a prompt or a reading is logged. The folder is worked out again
    // after each change, so a new day's is watched once it begins
    cx.spawn(async (cx: any) => {
      for (;;) {
        const dir = todaysLog(home(), Date.now())
        try {
          await exec('mkdir', ['-p', dir]).catch(() => null)
          await watchFolder(dir)
          this.reload(cx)
        } catch {
          await cx.sleep(WATCH_RETRY_MS)
        }
      }
    })
  }

  /** Reads every feed that parses, a file mid-write or malformed keeping the feed last read from it, and draws them */
  reload(cx: any): void {
    // A burst of changes (a line logged, then the feed written) is read once: a reload asked for while one runs runs
    // once after it
    if (this.loading) {
      this.again = true
      return
    }
    this.loading = true
    cx.spawn(async (cx: any) => {
      try {
        do {
          this.again = false
          // Activity reads the whole log, the other views the feeds; each only what changed (core/log.ts, core/activity.ts)
          if (this.view.view === 'activity') {
            this.activity = (await this.log.activity(home(), Date.now())).rows()
            // The accounts change when a sign-in is new: read again at most once a minute
            if (Date.now() - this.accountsAt > 60_000) {
              this.accounts = accountsOf(await readTextFile(`${home()}/.local/state/pace/accounts.json`).catch(() => ''))
              this.accountsAt = Date.now()
            }
          } else this.feeds = await this.log.feedsWithHistory(home(), Date.now())
          // Claiming the pane is a nicety: it never stands between the feeds and their drawing
          try {
            this.claim()
          } catch {}
          await this.draw(cx)
        } while (this.again)
      } finally {
        this.loading = false
      }
    })
  }

  /** Records this copy's pane under its view, once it can tell which pace pane is its own, so /pace reuses it */
  claim(): void {
    // Only a copy opened as a pane says its view in its props; one docked in a layout has no pane to claim
    if (this.pane || !(props() as { view?: unknown } | null)?.view) return
    const pacePanes = panes().filter((p: { mod?: string }) => p.mod === 'pace').map((p: { pane: string }) => p.pane)
    const known = (shared(PANES_KEY) ?? {}) as Record<string, string>
    const registry = claimOf(known, pacePanes, viewKey(this.view))
    if (!registry) return
    this.pane = pacePanes.find((p: string) => !(p in known)) ?? null
    setShared(PANES_KEY, registry)
  }

  /** Its pane gone, this copy leaves the registry */
  async close(_cx: any): Promise<void> {
    if (!this.pane) return
    const { [this.pane]: _gone, ...rest } = (shared(PANES_KEY) ?? {}) as Record<string, string>
    setShared(PANES_KEY, rest)
  }

  /** Works out what the view shows, a step a call, Herdr drawing what is done after each; a step that fails says so */
  async draw(cx: any): Promise<void> {
    const now = Date.now()
    // Nothing the view shows changed (the same feeds, size and minute): nothing is worked out again
    const key = this.inputsOf(now)
    if (key === this.drawnKey) return
    this.drawnKey = key
    for (const step of this.steps(now)) {
      step()
      cx.notify()
      await cx.sleep(0)
    }
    this.drawnAt = now
  }

  /** What the view is drawn from: its feeds (the same objects while they are the same), its size, the minute */
  inputsOf(now: number): string {
    const live = this.feeds.filter(f => f.at >= now - FEED_STALE)
    const v = this.view
    if (v.view === 'activity') return `${Math.floor(now / 60_000)}|${this.cols}x${this.rows}|${this.idOf(this.activity)}|${JSON.stringify(this.query)}`
    const on = v.view === 'pane' ? live.filter(f => f.provider === v.provider) : v.view === 'band' ? live.filter(f => f.terminal === v.terminal) : live
    return `${Math.floor(now / 60_000)}|${this.cols}x${this.rows}|${on.map(f => this.idOf(f)).join()}`
  }

  idOf(o: object): number {
    let n = this.ids.get(o)
    if (n == null) this.ids.set(o, (n = this.nextId++))
    return n
  }

  /**
   * The view's drawing as steps, each small enough for one call: for a band, the band; for a harness's pane, its
   * charts; for the panel, the fleet. A step that throws draws why in its place. The panel's agents are a line
   * each, drawn in render, so their status follows Herdr's live.
   */
  steps(now: number): (() => void)[] {
    const live = this.feeds.filter(f => f.at >= now - FEED_STALE)
    const v = this.view
    const guard = (draw: () => void, failed: (lines: Line[]) => void) => () => {
      try {
        draw()
      } catch (error) {
        failed(notDrawn(error))
      }
    }
    const toLines = (lines: Line[]) => { this.lines = lines }
    if (v.view === 'band') {
      return [guard(() => {
        const feed = feedFor(live, now, v.terminal)
        this.lines = feed
          ? [agentLine(agentOf(feed), now), ...bandLines(feed.snapshot, now, this.cols)]
          : [[{ t: `waiting for ${v.terminal}: no live feed from it yet`, dim: true }]]
      }, toLines)]
    }
    if (v.view === 'pane') return [guard(() => { this.lines = this.chartLines(fleetOf(live, now), v.provider, now, v.account) }, toLines)]
    if (v.view === 'activity') {
      return [guard(() => {
        const accounts = this.accounts
        this.chips = activityChips(this.activity, this.query, { accounts })
        const result = activityQuery(this.activity, this.query, now, { zone: -new Date(now).getTimezoneOffset() * 60_000, accounts })
        // The chips take a row each, roughly; the chart the rest
        this.lines = activityLines(result, { cols: this.cols, rows: this.rows - this.chips.length - 1 })
      }, toLines)]
    }
    return [
      guard(() => {
        const fleet = fleetOf(live, now)
        this.harnesses = fleet.map(row => ({ provider: row.provider, ...(row.account ? { account: row.account } : {}), lines: providerLines(row, now, this.cols), agents: row.agents }))
        this.lines = fleet.length ? [] : [NO_FLEET]
      }, toLines),
    ]
  }

  /** A harness's pane: its name and sessions, then its charts grown to fill the pane's rows */
  chartLines(fleet: readonly FleetRow[], provider: PaceProvider, now: number, account?: string): Line[] {
    // The quota's own row: the provider, and the account when the pane names one
    const row = fleet.find(r => r.provider === provider && (!account || r.account === account))
    const sessions = row?.agents.length ?? 0
    const title: Line = [
      { t: row?.name ?? PROVIDER_NAME[provider], bold: true },
      { t: ` · ${sessions} session${sessions === 1 ? '' : 's'}${row ? '' : ': none live yet'}`, dim: true },
    ]
    if (!row) return [title]
    return [title, [], ...paneLines(row.snapshot, now, fittedLayout(row.snapshot, now, this.cols, this.rows - 2))]
  }

  /** An agent's line, with Herdr's status of it: a click goes to it, `band ⇥` opens its band under it */
  agentRow(a: FleetAgent, now: number, t: Record<string, string>): any {
    const key = `agent-${a.host}-${a.session}`
    const terminal = a.terminal ?? undefined
    const line: Line = [{ t: '  ' }, ...agentLine(a, now, statusOf(agents().map((a: { address: string; status: unknown }) => ({ terminal: a.address, status: a.status })), terminal))]
    return h_flex().id(key).justify_between()
      .child(lineOf(line, t, `${key}-line`))
      .when(!!terminal, (el: any) => el
        .child(button(`${key}-band`, 'band ⇥', t, () => openPane({ view: 'band', terminal: terminal! }, terminal)))
        .hover((s: any) => s.bg(t.hover))
        .on_click(() => run('agent.focus', { terminal })))
  }

  /** The panel's children: each harness's quotas and the button to its charts, then its agents, a line each */
  panel(t: Record<string, string>): any[] {
    const now = Date.now()
    const age = this.drawnAt ? ageOf(this.drawnAt, now) : null
    return [
      h_flex().id('fleet-title').gap(8).items_center().children([heading('Fleet', t), ...(age ? [lineOf([age], t, 'age')] : [])]),
      ...this.lines.map((l, i) => lineOf(l, t, `fleet-${i}`)),
      ...this.harnesses.flatMap(({ provider, account, lines, agents: on }, h) => {
        // One row per quota: two accounts of one provider are two rows, each with its own charts
        const id = account ? `${provider}-${account}` : provider
        return [
        ...(h ? [div().id(`gap-${h}`).h(LINE)] : []),
        h_flex().id(`head-${id}`).justify_between().children([
          lineOf(lines[0] ?? [], t, `head-${id}-line`),
          button(`charts-${id}`, 'charts ⇥', t, () => openPane({ view: 'pane', provider, ...(account ? { account } : {}) })),
        ]),
        ...lines.slice(1).map((l, i) => lineOf(l, t, `quota-${id}-${i}`)),
        ...openAgents(on, terminals().map((k: { address: string }) => k.address)).map(a => this.agentRow(a, now, t)),
        ]
      }),
    ]
  }

  /** Activity's chips, a row each: its title, then its chips to click; a click asks the next question */
  chipRows(t: Record<string, string>): any[] {
    return this.chips.map(r => h_flex().id(`chips-${r.group}`).flex_wrap().items_center().gap(2).pb(2).children([
      div().w(colWidth(SIZE) * 9).text_color(t.muted).child(r.title),
      ...r.chips.map(c => div().id(`chip-${r.group}-${c.value}`).px(6).rounded(4).cursor_pointer()
        .text_color(c.on ? t.foreground : t.muted).when(c.on, (el: any) => el.bg(t.hover).font_semibold())
        .hover((s: any) => s.bg(t.hover)).child(c.label)
        // The click's own context: the chips light at once, the chart follows in a call of its own
        .on_click((_e: any, cx: any) => {
          this.query = pressed(this.query, c)
          this.chips = activityChips(this.activity, this.query, { accounts: this.accounts })
          cx.notify()
          cx.spawn((cx: any) => this.draw(cx))
        })),
    ]))
  }

  render(cx: any): any {
    const t = theme()
    const lines = this.lines.map((l, i) => lineOf(l, t, `line-${i}`))
    const body = this.view.view === 'panel' ? this.panel(t) : this.view.view === 'activity' ? [...this.chipRows(t), div().h(LINE / 2), ...lines] : lines
    return v_flex().id('root').size_full().bg(t.surface).px(PAD).py(PAD_Y).text_size(SIZE).line_height(`${LINE}px`).text_color(t.foreground)
      .font_family(String(settings().font_family ?? 'JetBrains Mono'))
      .overflow_y_scrollbar()
      .on_size_change((size: { width: number; height: number }, cx: any) => {
        const cols = colsFor(size.width, SIZE)
        const rows = rowsFor(size.height, LINE)
        if (cols === this.cols && rows === this.rows) return
        this.cols = cols
        this.rows = rows
        cx.spawn((cx: any) => this.draw(cx))
      })
      .children(body)
  }
}
