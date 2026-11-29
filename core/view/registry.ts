// The views pace draws, by name: each one the function that draws it, so a host asks the registry for a view instead of knowing its module.
// Pure; times in ms.

import type { Accounts } from '../pacing/account.ts'
import type { ActivityQuery, ActivityRow } from '../history/activity.ts'
import type { FleetRow } from '../pacing/host.ts'
import type { PaceView } from '../viewspec.ts'
import { activityScreen } from './activity.ts'
import { bandLines } from './band.ts'
import { fleetLines } from './fleet.ts'
import { paneLayout, paneLines } from './pane.ts'
import type { Line } from './shared.ts'
import { planBlock, type Feed } from './screen.ts'

/** What a view draws from: the feed every view has, and the data only the fleet and activity read */
export type ViewInput = {
  feed: Feed
  fleet?: readonly FleetRow[]
  activity?: { rows: readonly ActivityRow[]; query: ActivityQuery; zone: number; focus?: number; accounts?: Accounts }
}

export type ViewEntry = {
  name: PaceView
  /** The view as lines for `cols` by `rows`; nothing when the input it needs is absent */
  draw: (input: ViewInput, now: number, cols: number, rows: number) => Line[]
}

export const VIEWS: Record<PaceView, ViewEntry> = {
  pane: { name: 'pane', draw: ({ feed }, now, cols) => paneLines(feed, now, paneLayout(cols, feed.prefs)) },
  band: { name: 'band', draw: ({ feed }, now, cols) => bandLines(feed, now, cols) },
  fleet: { name: 'fleet', draw: ({ fleet }, now, cols) => (fleet ? fleetLines(fleet, now, cols) : []) },
  plan: { name: 'plan', draw: ({ feed }, now, cols) => planBlock(feed, now, cols) },
  activity: {
    name: 'activity',
    draw: ({ activity }, now, cols, rows) =>
      activity ? activityScreen(activity.rows, activity.query, { cols, rows, now, zone: activity.zone, ...(activity.focus != null ? { focus: activity.focus } : {}), ...(activity.accounts ? { accounts: activity.accounts } : {}) }).lines : [],
  },
}
