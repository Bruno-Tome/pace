// The views /pace opens, as data: which view a command's argument asks for, and the one key each view has, so a view already open is found again
// instead of opened twice. Pure; a terminal's host (tmux, a window) decides where it opens.

import type { PaceProvider } from './host.ts'

/** A view of pace, as the props of its pane: a harness's charts (its provider, and its account when known), one agent's band, the fleet, or activity */
export type ViewSpec = { view: 'pane'; provider: PaceProvider; account?: string } | { view: 'band'; terminal: string } | { view: 'panel' } | { view: 'activity' }

/**
 * What /pace opens, by its argument: the harness's charts for `/pace`, `split`, `pane` and `window`, the band for `band`, the fleet for
 * `fleet`, activity for `activity`; null for what is not a view
 */
export function paceViewOf(arg: string, provider: PaceProvider, terminal: string, account?: string): ViewSpec | null {
  if (arg === '' || arg === 'split' || arg === 'pane' || arg === 'window') return { view: 'pane', provider, ...(account ? { account } : {}) }
  if (arg === 'band') return { view: 'band', terminal }
  if (arg === 'fleet') return { view: 'panel' }
  if (arg === 'activity') return { view: 'activity' }
  return null
}

/** A view's key: `pane:claude`, `band:t8`, `panel` */
export function viewKey(view: ViewSpec): string {
  if (view.view === 'pane') return `pane:${view.provider}${view.account ? `:${view.account}` : ''}`
  if (view.view === 'band') return `band:${view.terminal}`
  return view.view
}

/** What an opener answers when the view was already open and is focused */
export const ALREADY_OPEN = 'Pace is already open in Herdr'
