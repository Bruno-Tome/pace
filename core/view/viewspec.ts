// The views /pace opens, as data: the key each view's tmux split carries, so a view already open is found again instead of opened twice, and where its split
// goes. Pure; a terminal's host (tmux, a window) decides where it opens.

import type { PaceProvider } from '../pacing/host.ts'

/** A view pace draws: the charts, the band, the fleet, the plan's timeline, activity (`core/api.ts` carries it to the hosts) */
export type PaceView = 'pane' | 'band' | 'fleet' | 'plan' | 'activity'

/**
 * The key a tmux split carries in `@pace_view` while it shows `view` for a session. The fleet and activity read every session, so one open serves them all; the
 * band and the plan draw one session's, and so does Claude Code's own viewer (`viewer:<session>`, never a harness's pane), so another session's is never found
 * for this one. The session is made safe for tmux's tab-separated listing.
 */
export function splitKeyOf(view: PaceView, session: string): string {
  if (view === 'fleet') return 'panel'
  if (view === 'activity') return 'activity'
  return `${view === 'pane' ? 'viewer' : view}:${session.replace(/[^A-Za-z0-9_.-]/g, '_')}`
}

/**
 * The key a Node host's split carries: its charts are one harness's for every session (`pane:codex`, and its account when it has one: two accounts are two
 * panes), the rest as `splitKeyOf` has them
 */
export function hostKeyOf(view: PaceView, who: { session: string; provider: PaceProvider; account?: string }): string {
  return view === 'pane' ? `pane:${who.provider}${who.account ? `:${who.account}` : ''}` : splitKeyOf(view, who.session)
}

/** Where a view's tmux split goes: the band short and under the session, every other view beside it, 64 columns wide */
export function splitOf(view: PaceView): { direction: 'right' | 'down'; size: string } {
  return view === 'band' ? { direction: 'down', size: '8' } : { direction: 'right', size: '64' }
}
