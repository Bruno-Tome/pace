// The plan views feed and its split
import type { EngineInterface as Engine } from 'claude-code'
import { killPaneCommand, commandLine } from '../../core/tmux.ts'
import { type PlanFeed, nowRow } from '../../core/timeline.ts'
import { planFeedFile } from '../files.ts'
import { splitKeyOf } from '../../core/viewspec.ts'
import { underway, planState } from '../../core/api.ts'
import { planLines } from '../../core/view.ts'
import { homeOf } from './feed.ts'
import { PLAN_PANE, SIDEBAR_COLUMNS, planIO, shownPlan, shownPlans } from './runhost.ts'
import { focusPane, inTmux, nodeOf, openMarked, viewPane } from './panes.ts'
import { feedSt, panesSt, planpaneSt } from './state.ts'

/** The viewer and sidebar panes named closed, and forgotten */
export async function killPanes($: Engine, panes: readonly (string | undefined)[]): Promise<void> {
  for (const pane of panes) {
    if (!pane) continue
    try { await $.process.run(killPaneCommand(pane)) } catch { /* the pane may already have gone */ }
    if (pane === panesSt.splitPane) panesSt.splitPane = undefined
    if (pane === planpaneSt.planSplit) planpaneSt.planSplit = undefined
  }
}

/** Writes what the plan sidebar draws from */
export async function writePlanFeed($: Engine): Promise<void> {
  const home = await homeOf($)
  if (!home) return
  const [first, also] = await shownPlans($)
  const feed: PlanFeed = { ...first!, at: await $.clock.now(), ...(also ? { also } : {}) }
  await $.fs.write(`${home}/${planFeedFile(feedSt.spendId)}`, JSON.stringify(feed))
}

/**
 * Opens the plan sidebar in a narrow tmux split on the right, or finds the one open (and focuses it when `focus` asks: a command typed for it, not a run's start);
 * false outside tmux or where that fails
 */
export async function openPlanSplit($: Engine, o: { inside?: boolean; focus?: boolean } = {}): Promise<boolean> {
  if (!(await inTmux($))) return false
  const home = await homeOf($)
  if (!home) return false
  await writePlanFeed($)
  const key = splitKeyOf('plan', feedSt.spendId)
  const open = await viewPane($, key)
  if (open) {
    planpaneSt.planSplit = open
    if (o.focus) await focusPane($, open)
    return true
  }
  const node = await nodeOf($)
  if (!node) return false
  const run = `exec ${commandLine([node, `${$.plugin.root}/bin/plan-viewer.ts`, `${home}/${planFeedFile(feedSt.spendId)}`])}`
  // Under the Pace split, half its height; else beside Claude, two plans side by side taking twice the width
  const under = !!o.inside && !!panesSt.splitPane
  const beside = under ? panesSt.splitPane : await $.env.get('TMUX_PANE')
  const width = (await shownPlans($)).length > 1 ? SIDEBAR_COLUMNS * 2 + 3 : SIDEBAR_COLUMNS
  const pane = await openMarked($, key, { direction: under ? 'down' : 'right', detached: true, size: under ? '50%' : String(width), beside, run })
  if (pane === null) return false
  planpaneSt.planSplit = pane || undefined
  return true
}

/** Opens the plan's timeline as a sidebar: a tmux split inside tmux (focused when it was open and `focus` asks), else a pane, docked beside a fullscreen transcript */
export async function openPlan($: Engine, focus = false): Promise<'split' | 'pane'> {
  if (await openPlanSplit($, { focus }).catch(() => false)) return 'split'
  await $.ui.open({ id: PLAN_PANE, title: 'Pace · plan', rows: 24, columns: 72, closeOnEscape: true })
  // Open on the step under way, not the top of a long plan
  try {
    const { plan, auto } = await shownPlan($)
    const steps = underway((await planState(planIO($), plan)).steps, auto != null && !auto.paused)
    const row = nowRow(planLines(steps, { plan, auto, cols: 70, now: await $.clock.now(), rows: Infinity }))
    await $.ui.scroll({ in: PLAN_PANE, to: { key: `pace-plan-${row}` }, block: 'center' })
  } catch { /* the scroll is a nicety: the plan is open at the top */ }
  return 'pane'
}
