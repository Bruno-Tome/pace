import type { PaceWarmMode } from '../../types'
import type { PaceView } from '../view/viewspec.ts'
import type { PaceProvider } from '../pacing/host.ts'
import { type ViewWhere, type PaceCommand, commandOf } from '../command.ts'
// How a /pace command is routed on a host: the surfaces and drives a host declares, the action a command comes to there, and where a view opens. Split from core/api.ts (the door holds no code).

/**
 * Where pace can show something for a host:
 * - `split` a terminal split beside it (tmux), `window` a terminal window of its own
 * - `pane` a pane inside the harness, `overlay` lines over its TUI
 * - `band` lines above its input, `status` a line in its footer, `toast` a short notice
 * - `answer` text the user reads in place of a reply (a blocked prompt's reason)
 */
export type Surface = 'split' | 'window' | 'pane' | 'overlay' | 'band' | 'status' | 'toast' | 'answer'

/** What pace can do to a host's agent: send a prompt, compact or clear its context, lower its effort, change its model, ping its cache */
export type Drive = 'prompt' | 'compact' | 'clear' | 'effort' | 'model' | 'ping'

/** A host as it declares itself */
export type Host = {
  /** Its name, as the answers say it */
  name: string
  /** What its input is called, where the band sits above it: `prompt`, `editor` */
  input: string
  /** The surfaces it has, in the order it prefers them; `split` only where tmux is */
  surfaces: readonly Surface[]
  drives: readonly Drive[]
  /** Whether it reports its prompt cache */
  cache: boolean
  /** How long, in ms, it can wait out a hold in place; absent for as long as needed */
  holdUpTo?: number
  /** The preferences it keeps and carries out; absent for all of them */
  keeps?: readonly (keyof HostPrefs)[]
}

/** A host's preferences for pace, by surface and mode */
export type HostPrefs = { band: boolean; line: boolean; onPace: boolean; warm: PaceWarmMode }

export const HOST_PREFS: HostPrefs = { band: true, line: true, onPace: false, warm: 'off' }

/** What a host does for a command; every `text` and `note` is said to the user, never to the model */
export type PaceAction =
  /** Show `view` on `surface` */
  | { kind: 'open'; view: PaceView; surface: Surface; files?: string[]; note?: string; timeline?: true }
  | { kind: 'prefs'; prefs: Partial<HostPrefs>; text: string }
  | { kind: 'refresh'; text: string }
  | { kind: 'say'; text: string }
  /** Close pace's own pane */
  | { kind: 'close' }
  | { kind: 'auto'; plan: string; max: number; turnsGiven?: true }
  | { kind: 'ultra'; plan: string; max: number; turnsGiven?: true; floor?: string; ceiling?: string }
  | { kind: 'preview' }
  | { kind: 'resume' }
  | { kind: 'stop'; ultra: boolean; text: string }
  | { kind: 'burst'; on: boolean }
  | { kind: 'ignore'; model: string; on: boolean }
  /** The person says something to the board (to an agent, all or a role), and hands it a task (to an agent or a role): what the board makes of it is the host's to say */
  | { kind: 'tell' | 'assign'; to: string; body: string }
  /** The person's answer to a spawn waiting for them: carried out by the host on the board */
  | { kind: 'approve' | 'deny'; spawn: string }
  /** Say where the run is: `statusText` on the host's own run */
  | { kind: 'status' }

export const has = (h: Host, s: Surface) => h.surfaces.includes(s)

export const can = (h: Host, d: Drive) => h.drives.includes(d)

/** The first of `wanted` the host has, in the host's order or, with `ours`, in `wanted`'s */
export function pick(h: Host, wanted: readonly Surface[], ours = false): Surface | null {
  if (ours) return wanted.find(s => has(h, s)) ?? null
  return h.surfaces.find(s => wanted.includes(s)) ?? null
}

/** Surfaces that show a view's lines */
export const SHOWS: readonly Surface[] = ['split', 'pane', 'overlay', 'answer', 'window']

export function open(view: PaceView, surface: Surface | null, h: Host, extra: { files?: string[]; note?: string; timeline?: true } = {}): PaceAction {
  if (!surface) return { kind: 'say', text: `${h.name} has nowhere pace can show this` }
  return { kind: 'open', view, surface, ...extra }
}

/** A harness, by its provider and its account where it has one */
export type Harness = { provider: PaceProvider; account?: string }

/**
 * What draws a view live in a terminal (a tmux split, a window), relative to pace's root: activity is
 * bin/activity.ts, reading the log, and the fleet bin/fleet.ts, reading every feed and tmux's panes; the band is bin/band.ts on the session's feed, and the charts
 * are bin/band.ts for the `harness` (its provider and account, required for them): every live session of it together
 */
export function liveOf<V extends Exclude<PaceView, 'plan'>>(view: V, feed: string, ...harness: V extends 'pane' ? [Harness] : [Harness?]): { bin: string; args: string[] } {
  if (view === 'activity') return { bin: 'bin/activity.ts', args: [] }
  if (view === 'fleet') return { bin: 'bin/fleet.ts', args: [] }
  if (view === 'band') return { bin: 'bin/band.ts', args: [feed] }
  // The charts of a harness, every live session of it together
  const [h] = harness
  if (!h) throw new Error('the charts are a harness\'s: name its provider')
  return { bin: 'bin/band.ts', args: ['--harness', h.provider, ...(h.account ? ['--account', h.account] : [])] }
}

/** Where activity opens, for a host that cannot open it itself */
export const ACTIVITY_WHERE = 'Activity opens in a split: in tmux, or run `node bin/activity.ts` in a terminal'

/** A view: on the surface the command asks for, else the host's own choice, saying why; the band is in place where the host has one */
export function viewAt(w: ViewWhere, h: Host): PaceAction {
  switch (w) {
    case '': return open('pane', pick(h, SHOWS), h)
    case 'split':
      return has(h, 'split') ? open('pane', 'split', h) : open('pane', pick(h, SHOWS), h, { note: 'Not inside tmux; the charts open here' })
    case 'pane': return open('pane', pick(h, ['pane', 'overlay', 'answer', 'split', 'window'], true), h)
    case 'window':
      return has(h, 'window') ? open('pane', 'window', h) : open('pane', pick(h, SHOWS), h, { note: `${h.name} has no window of its own; the charts open here` })
    case 'band':
      if (has(h, 'band')) return { kind: 'say', text: `The band is above the ${h.input}; /pace hide hides it` }
      return open('band', pick(h, ['split', 'window', 'overlay', 'answer']), h)
    // The fleet opens as /pace split does: a tmux split where there is one, else the pane pace has
    case 'fleet': return open('fleet', pick(h, ['split', 'pane', 'overlay', 'answer', 'window'], true), h)
    // Activity's chart wants room: a split or a window, as /pace split, never a pane (ADR 0025)
    case 'activity': {
      const where = pick(h, ['split', 'window', 'answer'])
      return where ? open('activity', where, h) : { kind: 'say', text: ACTIVITY_WHERE }
    }
  }
}

export const WARM_TEXT = (how: string) => `with under 10 minutes of cache left and the agent idle, ${how} (once until your next prompt)`

/** What a host does for `/pace <command>` */
export function route(c: PaceCommand, h: Host): PaceAction {
  switch (c.kind) {
    case 'view': return viewAt(c.where, h)
    case 'plan': case 'timeline':
      return open('plan', pick(h, ['split', 'pane', 'overlay', 'answer', 'window'], true), h, { files: c.kind === 'plan' ? c.files : [], ...(c.kind === 'timeline' ? { timeline: true as const } : {}) })
    case 'band':
      if (!has(h, 'band')) return { kind: 'say', text: `${h.name} has no band of its own: /pace band opens one beside it` }
      return { kind: 'prefs', prefs: { band: c.show }, text: c.show ? 'Pace band shown' : 'Pace band hidden; /pace show brings it back' }
    case 'line':
      if (!has(h, 'status')) return { kind: 'say', text: `${h.name} has no status line pace can write to` }
      return { kind: 'prefs', prefs: { line: c.on }, text: `Pace status line ${c.on ? 'on' : 'off'}` }
    case 'onPace':
      if (h.keeps && !h.keeps.includes('onPace')) return { kind: 'say', text: `On pace mode is not in ${h.name} yet: pace keeps no modes there` }
      if (!can(h, 'compact') && !can(h, 'effort')) return { kind: 'say', text: `On pace mode is not in ${h.name}: pace cannot lower its effort or compact it. pace still warns before a quota gasses out` }
      return { kind: 'prefs', prefs: { onPace: c.on }, text: c.on ? 'On pace mode on: compacts a heavy context while its cache is warm, keeps a large idle cache warm, and lowers the effort while the rate would gas a quota out' : 'On pace mode off' }
    case 'warm':
      if (!h.cache) return { kind: 'say', text: `Warm mode is not in ${h.name}: it reports no prompt cache` }
      if (!can(h, 'ping') && !can(h, 'compact')) return { kind: 'say', text: `Warm mode is not in ${h.name}: pace cannot ping its cache or compact it` }
      if (c.mode === 'ping' && !can(h, 'ping')) return { kind: 'say', text: `${h.name} cannot ping its cache: /pace warm compact keeps it warm by compacting` }
      if (c.mode === 'compact' && !can(h, 'compact')) return { kind: 'say', text: `${h.name} cannot compact for pace: /pace warm ping keeps its cache warm` }
      return { kind: 'prefs', prefs: { warm: c.mode }, text: c.mode === 'off' ? 'Warm mode off' : `Warm mode ${c.mode}: ${WARM_TEXT(c.mode === 'ping' ? 'sends one word to keep it warm' : 'compacts')}` }
    case 'refresh': return { kind: 'refresh', text: 'Pace figures refreshed' }
    case 'close': return has(h, 'pane') ? { kind: 'close' } : { kind: 'say', text: 'Close the pace split with q there' }
    case 'error': return { kind: 'say', text: c.text }
    case 'ultra': return canGear(h) ? { kind: 'ultra', plan: c.plan, max: c.max, ...(c.turnsGiven ? { turnsGiven: true as const } : {}), ...(c.floor && c.ceiling ? { floor: c.floor, ceiling: c.ceiling } : {}) } : noUltra(h)
    case 'preview': return can(h, 'model') && can(h, 'clear') ? { kind: 'preview' } : noUltra(h)
    case 'stop':
      if (c.ultra && !canGear(h)) return noUltra(h)
      if (!can(h, 'prompt')) return noAuto(h)
      return { kind: 'stop', ultra: c.ultra, text: c.ultra ? 'Ultra pace off' : 'Auto mode off' }
    case 'auto': return can(h, 'prompt') ? { kind: 'auto', plan: c.plan, max: c.max, ...(c.turnsGiven ? { turnsGiven: true as const } : {}) } : noAuto(h)
    case 'resume': return can(h, 'prompt') ? { kind: 'resume' } : noAuto(h)
    case 'burst': return can(h, 'prompt') ? { kind: 'burst', on: c.on } : noAuto(h)
    case 'status': return can(h, 'prompt') ? { kind: 'status' } : noAuto(h)
    case 'ignore': return can(h, 'prompt') ? { kind: 'ignore', model: c.model, on: c.on } : noAuto(h)
    case 'say': return { kind: 'tell', to: c.to, body: c.body }
    case 'task': return { kind: 'assign', to: c.to, body: c.body }
    case 'approve': case 'deny': return { kind: c.kind, spawn: c.spawn }
  }
}

/** Ultra pace's gears need a host that can change the model or the thinking level (.agents/decisions/0021) */
/** A /pace command as a host forwards it: the raw text, parsed and routed on the host into what to carry out. No host parses or routes a command itself (testing/command-bus.node-test.ts) */
export const actionOf = (args: string, h: Host): PaceAction => route(commandOf(args), h)

/** Whether a /pace command goes on to the model once pace has answered it: auto mode's start and resume do, every other is pace's alone */
export const goesToModel = (args: string): boolean => {
  const kind = commandOf(args).kind
  return kind === 'auto' || kind === 'resume'
}

export const canGear = (h: Host) => can(h, 'model') || can(h, 'effort')

export const noUltra = (h: Host): PaceAction => ({ kind: 'say', text: `Ultra pace is not in ${h.name}: it changes the model and the effort turn by turn, and pace cannot change them there` })

export const noAuto = (h: Host): PaceAction => ({ kind: 'say', text: `Auto mode is not in ${h.name}: pace cannot send it a prompt` })
