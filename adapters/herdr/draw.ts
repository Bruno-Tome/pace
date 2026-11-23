// How Herdr shows view.ts's segments: each semantic color as the theme's ANSI color, the one a terminal would show,
// so the band looks the same in a panel as beside the prompt. Pure.

import type { PaceProvider } from '../../core/host.ts'
import type { ViewSpec } from '../../core/viewspec.ts'
import type { Seg } from '../../core/view.ts'

/** A segment's look in a panel */
export type Style = { color: string; bold: boolean; pulse: boolean }

/** The theme's ANSI color for each of view.ts's semantic colors, as `toAnsi` picks them (subtle is bright black) */
const THEME_COLOR: Record<string, string> = {
  success: 'ansi2', warning: 'ansi3', error: 'ansi1', text: 'ansi7', subtle: 'ansi8', suggestion: 'ansi4', merged: 'ansi5', ide: 'ansi6',
}

/** Padding either side of the panel's text, and above and below it, in px */
export const PAD = 10
export const PAD_Y = 6

/** The narrowest band that still draws its words */
const MIN_COLS = 40

/** A segment's color in the theme, its weight and whether it pulses; the foreground where the theme lacks a color */
export function styleOf(s: Seg, theme: Readonly<Record<string, string>>): Style {
  const named = s.dim ? 'dim' : s.color ? THEME_COLOR[s.color] : 'foreground'
  return { color: (named && theme[named]) ?? theme.foreground ?? '', bold: !!s.bold, pulse: !!s.pulse }
}

/** The columns a panel `width` px wide holds at text `size` px: a monospace character is 0.6 of the size */
export function colsFor(width: number, size: number): number {
  return Math.max(MIN_COLS, Math.floor((width - 2 * PAD) / colWidth(size)))
}

const PROVIDERS: readonly PaceProvider[] = ['claude', 'codex', 'antigravity']

/** The view a copy's props ask for (a `ViewSpec`, as /pace opens it); the fleet panel for none, or for props it cannot read */
export function viewOf(props: unknown): ViewSpec {
  const p = typeof props === 'object' && props != null ? (props as Record<string, unknown>) : {}
  if (p.view === 'band' && typeof p.terminal === 'string' && p.terminal) return { view: 'band', terminal: p.terminal }
  if (p.view === 'activity') return { view: 'activity' }
  if (p.view === 'pane' && PROVIDERS.includes(p.provider as PaceProvider)) {
    return { view: 'pane', provider: p.provider as PaceProvider, ...(typeof p.account === 'string' && /^[0-9a-f]{16}$/.test(p.account) ? { account: p.account } : {}) }
  }
  return { view: 'panel' }
}

/** The rows a pane `height` px tall holds at `line` px a row, the padding taken off */
export function rowsFor(height: number, line: number): number {
  return Math.max(1, Math.floor((height - 2 * PAD_Y) / line))
}

/** A run of a bar's cells, to draw as a block: filled, empty, or the clock's tick */
export type Bar = { kind: 'fill' | 'empty' | 'tick'; cells: number }

const BAR_KINDS: Record<string, Bar['kind']> = { '█': 'fill', '░': 'empty', '│': 'tick' }

/** A bar segment as a block of its cells; null for text. `█`, `░` and `│` come from a fallback font wider than the
 * panel's columns, so a bar drawn as glyphs runs past the room the line was laid out for. */
export function barOf(s: Seg): Bar | null {
  const cells = [...s.t]
  const kind = s.bar ? BAR_KINDS[cells[0] ?? ''] : undefined
  return kind && cells.every(c => c === cells[0]) ? { kind, cells: cells.length } : null
}

/** A column's width at text `size` px, as `colsFor` counts it */
export const colWidth = (size: number) => size * 0.6
