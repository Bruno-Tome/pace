import { type Host, type HostPrefs, can, ACTIVITY_WHERE } from './route.ts'
import type { PaceSnapshot, PaceCacheInfo } from '../../types'
import { warmModeFor } from '../pacing/onpace.ts'
import { warmAction } from '../pacing/cache.ts'
import { type PaceFeed, fleetOf, agentOf, snapshotFor } from '../pacing/host.ts'
import type { PaceView } from '../view/viewspec.ts'
import { type Line, fleetLines, agentLine, bandLines, planLines, planSection, paneLines, paneLayout } from '../view.ts'
import { PLAN_FILE } from '../paths.ts'
import { planInfoOf, stepsOfFiles } from '../plan/planread.ts'
// What a host calls to draw and to keep a cache warm: the lines of a view, the plain text of a plan, the warm step. Split from core/api.ts (the door holds no code).

/** What keeping a cache warm needs: the preferences, the snapshot, the cache, and what warm mode did since the last prompt */
export type WarmStepInput = {
  prefs: Pick<HostPrefs, 'onPace' | 'warm'>
  snap: PaceSnapshot
  cache: PaceCacheInfo | null
  now: number
  /** A turn is running */
  working: boolean
  /** Warm-mode actions since the user's last prompt */
  actions: number
  /** The cache's `at` warm mode last acted for; null for none */
  lastFor: number | null
}

/**
 * What keeps the host's cache warm now: warm mode's decision (core/pacing/cache.ts) on the mode in force (core/run/auto.ts), as
 * far as the host can carry it out; null for nothing
 */
export function warmStep(i: WarmStepInput, h: Host): 'ping' | 'compact' | null {
  const mode = warmModeFor(i.prefs, i.snap)
  if (mode === 'off' || !can(h, mode)) return null
  return warmAction({ mode, cache: i.cache, now: i.now, working: i.working, actions: i.actions, lastFor: i.lastFor })
}

/** What a view is drawn from: the session's feed, the other live feeds, the plans shown with the text of the plan file and of its run file, the width */
export type ViewInput = { feed: PaceFeed; others: readonly PaceFeed[]; plans: readonly { plan: string; text: string; run: string }[]; now: number; cols: number }

/** A view's lines, for any surface: a host renders them as it can (core/view.ts's segments) */
export function viewLines(view: PaceView, i: ViewInput): Line[] {
  const { feed, now, cols } = i
  // Activity reads the whole log, not the feeds: an answer says where it opens
  if (view === 'activity') return [[{ t: ACTIVITY_WHERE, dim: true }]]
  if (view === 'fleet') return fleetLines(fleetOf([feed, ...i.others], now), now, cols)
  if (view === 'band') return [agentLine(agentOf(feed), now), ...bandLines(snapshotFor(feed), now, cols)]
  if (view === 'plan') {
    return i.plans.flatMap(({ plan, text, run }, n) => [
      ...(n ? [[] as Line] : []),
      ...planSection(planInfoOf(text) ?? {}, planLines(stepsOfFiles(text, run), { plan, auto: feed.snapshot.auto?.plan === plan ? feed.snapshot.auto : null, cols, now }), cols, !(feed.snapshot.auto?.ultra && feed.snapshot.auto.plan === plan)),
    ])
  }
  return [agentLine(agentOf(feed), now), ...paneLines(snapshotFor(feed), now, paneLayout(cols))]
}

/** Lines as plain text, for a surface that shows text as it is (an answer) */
export const plainText = (lines: readonly Line[]) => lines.map(l => l.map(x => x.t).join('').trimEnd()).join('\n')

/** The plans a timeline shows: those named, else auto mode's, else the plan file */
export const plansFor = (feed: PaceFeed, files: readonly string[]): string[] => (files.length ? [...files] : [feed.snapshot.auto?.plan ?? PLAN_FILE])
