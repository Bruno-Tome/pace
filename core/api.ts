// pace's one surface for the hosts it runs under (.agents/decisions/0018-core-api-acp-ports.md and
// 0022-surfaces-not-harnesses.md). A host declares what it can show and what it can do to its agent; the core decides
// what each `/pace` command and each of auto mode's decisions comes to there, and the host only carries it out. No
// rule here names a harness: the answers name the host by the name it gives. Pure; times in ms.

import type { PaceCacheInfo, PaceSnapshot, PaceWarmMode } from '../types'
import { idle, step, type Effect, type Run, type RunEvent } from './run.ts'
import type { Room } from './pacing/throttle.ts'
import type { PlanPatch } from './run/tools.ts'
import type { WaitItem } from './run/waits.ts'
import { warmModeFor } from './pacing/onpace.ts'
import { warmAction } from './pacing/cache.ts'
import { commandOf, DEFAULT_PLAN, type PaceCommand, type ViewWhere } from './command.ts'
import { agentOf, fleetOf, snapshotFor, type PaceFeed, type PaceProvider } from './pacing/host.ts'
import { stepsOf } from './plan.ts'
import { agentLine, bandLines, fleetLines, paneLayout, paneLines, planLines, type Line } from './view.ts'
import type { PaceView } from './view/viewspec.ts'

/**
 * The version of this surface; it only grows, and a change to it is additive.
 * 1: the commands, the surfaces and what a host can do (the routes below).
 * 2: the six tools a run is driven by (core/run/tools.ts), their schemas pinned by tests/tools.test.ts.
 * 3: what the data-as-JSON goal adds, one version for all of it (additive over 2): the seventh tool, `pace_check`, and the wait item kind `check`; the board (ADR 0031): its
 *    seven tools (`BOARD_TOOLS`, `pace_spawn` among them), the wait item kinds `message`, `delegated`, `agent` and `spawn`, the actions `tell` and `assign`, `canSpawn` with its builders, and the
 *    exports `board`, `boardtools` and `fleetfile`; and for a plan step that goes to the fleet, the run's effects `assign` and `verify` and its events `assigned` and `verified`, the optional
 *    `RunHost.assign` and `RunHost.verify` that carry them out (a host with none leaves the run waiting, and the run gives up on a check at its stall timer), the optional `by` of `RunHost.tick`,
 *    `BoardReading.tasks`, and `verifiedOf`, and the optional `steps` of the run's `start` event (a first step that is the fleet's is asked for at the start). tests/tools.test.ts pins the shapes.
 */
export const PACE_API: number = 3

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

export type { PaceView }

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

const has = (h: Host, s: Surface) => h.surfaces.includes(s)
const can = (h: Host, d: Drive) => h.drives.includes(d)

/** The first of `wanted` the host has, in the host's order or, with `ours`, in `wanted`'s */
function pick(h: Host, wanted: readonly Surface[], ours = false): Surface | null {
  if (ours) return wanted.find(s => has(h, s)) ?? null
  return h.surfaces.find(s => wanted.includes(s)) ?? null
}

/** Surfaces that show a view's lines */
const SHOWS: readonly Surface[] = ['split', 'pane', 'overlay', 'answer', 'window']

function open(view: PaceView, surface: Surface | null, h: Host, extra: { files?: string[]; note?: string; timeline?: true } = {}): PaceAction {
  if (!surface) return { kind: 'say', text: `${h.name} has nowhere pace can show this` }
  return { kind: 'open', view, surface, ...extra }
}

/** A harness, by its provider and its account where it has one */
type Harness = { provider: PaceProvider; account?: string }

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
function viewAt(w: ViewWhere, h: Host): PaceAction {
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

const WARM_TEXT = (how: string) => `with under 10 minutes of cache left and the agent idle, ${how} (once until your next prompt)`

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

export { paceArgsOf } from './command.ts'

const canGear = (h: Host) => can(h, 'model') || can(h, 'effort')
const noUltra = (h: Host): PaceAction => ({ kind: 'say', text: `Ultra pace is not in ${h.name}: it changes the model and the effort turn by turn, and pace cannot change them there` })
const noAuto = (h: Host): PaceAction => ({ kind: 'say', text: `Auto mode is not in ${h.name}: pace cannot send it a prompt` })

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

/** What a view is drawn from: the session's feed, the other live feeds, the plans shown with their text, the width */
export type ViewInput = { feed: PaceFeed; others: readonly PaceFeed[]; plans: readonly { plan: string; text: string }[]; now: number; cols: number }

/** A view's lines, for any surface: a host renders them as it can (core/view.ts's segments) */
export function viewLines(view: PaceView, i: ViewInput): Line[] {
  const { feed, now, cols } = i
  // Activity reads the whole log, not the feeds: an answer says where it opens
  if (view === 'activity') return [[{ t: ACTIVITY_WHERE, dim: true }]]
  if (view === 'fleet') return fleetLines(fleetOf([feed, ...i.others], now), now, cols)
  if (view === 'band') return [agentLine(agentOf(feed), now), ...bandLines(snapshotFor(feed), now, cols)]
  if (view === 'plan') {
    return i.plans.flatMap(({ plan, text }, n) => [
      ...(n ? [[] as Line] : []),
      ...planLines(stepsOf(text, false), { plan, auto: feed.snapshot.auto?.plan === plan ? feed.snapshot.auto : null, cols, now }),
    ])
  }
  return [agentLine(agentOf(feed), now), ...paneLines(snapshotFor(feed), now, paneLayout(cols))]
}

/** Lines as plain text, for a surface that shows text as it is (an answer) */
export const plainText = (lines: readonly Line[]) => lines.map(l => l.map(x => x.t).join('').trimEnd()).join('\n')

/** The plans a timeline shows: those named, else auto mode's, else the roadmap */
export const plansFor = (feed: PaceFeed, files: readonly string[]): string[] => (files.length ? [...files] : [feed.snapshot.auto?.plan ?? DEFAULT_PLAN])

// The driver, for every host: auto mode, ultra pace, the gear policy, on pace mode, the run and its tools. A host imports none of
// these modules but through here (testing/seams.node-test.ts holds it).
export * from './run/auto.ts'
export * from './run/driver.ts'
export type { HostPort, UsageLimit } from './run/hostport.ts'
export { agentNameOf, feedHasPane, modeOfSession, needsCsrfToken, ownsFeed, readsTranscriptMode } from './pacing/hosts.ts'
export { FEATURES, featuresOf } from './run/hostport.ts'
export * from './run/ultra.ts'
export * from './pacing/gearing.ts'
export * from './pacing/onpace.ts'
export * from './run.ts'
export * from './run/tools.ts'
export * from './run/waits.ts'
// The plan, as a host reads and ticks it, and the run's store and host over a narrow engine (ADR 0030): a host reaches them here and in no other way
export * from './plan/planread.ts'
export * from './run/runstore.ts'
export { CHECK_TAIL_CHARS, checkEnd, engineRunHost, newHostState, verifiedOf, type HostState, type RunEngine, type RunPorts } from './run/run-host.ts'
export { stepsOf, resolvePlan, type Step } from './plan.ts'
// The fleet file and the board (ADR 0031): the schemas, the strict readers, the merge and the pure transitions, by module, since a name like `say` or `claim` is no name for the whole surface
export * as fleetfile from './fleet/fleetfile.ts'
export * as board from './fleet/board.ts'
// What a host carries a board tool out with (ADR 0031): the rules of a call on the board through a port that host gives, and the lint on what is said
export * as boardtools from './fleet/boardtools.ts'
// Whether an agent may be started (ADR 0031), and how
export { canSpawn, firstPrompt, safeName, startArgv, worktreeOf, type ChildMode, type HostMode, type SpawnDecision, type SpawnRequest, type SpawnRoom, type Started } from './fleet/spawn.ts'
// The fleet, as its views and the readers of ql's feeds ask for it
export { feedRunOf, fleetModel, fleetScreen, harnessLines, liveAgentsOf, qlFeedOf, QL_FEEDS_DIR, type FleetScreen, type FleetTab, type LiveAgent, type QlSession } from './fleet/fleet.ts'

/**
 * What a host does for a run: one method for each kind of effect a step gives, the state stored by `store` before any other. A method may be
 * asynchronous; `runEffects` awaits each before the next. `send` puts a prompt into the session (after `/clear` when `clear`); `recall` takes back one
 * still queued; `arm` sets a timer that comes back as a `timer` event, `poll` the probes of a wait (its items' `probeOf`) that come back as `wait.item` events.
 */
export type RunHost = {
  store(state: Run): void | Promise<void>
  send(prompt: string, clear?: boolean): void | Promise<void>
  recall(): void | Promise<void>
  /** Tick the step at `index`; `evidence` is how the model knows it is done */
  tick(index: number, evidence?: string, substep?: string, by?: { agent: string; host: string }): void | Promise<void>
  /** Apply the model's patch to the plan file; what came of it comes back as a `plan.patched` event */
  replan(why: string, patch: PlanPatch): void | Promise<void>
  answer(result: { ok: boolean; text: string }): void | Promise<void>
  arm(timer: 'hold' | 'stall' | 'retry', at: number): void | Promise<void>
  disarm(timer: 'hold' | 'stall' | 'retry' | 'all'): void | Promise<void>
  poll(id: string, items: WaitItem[], indexes?: number[]): void | Promise<void>
  unpoll(id: string): void | Promise<void>
  /** Starts a Check: the goal's when `id` is absent; they may run at once */
  check(revision: number, id?: string): void | Promise<void>
  killCheck(): void | Promise<void>
  fanout(steps: string[]): void | Promise<void>
  /** Asks the fleet for a step of the plan (its `id`, title and the template it is started as); what comes of it is an `assigned` event. A host that cannot has none: the run waits and asks again after a while */
  assign?(plan: string, id: string, title: string, use: string): void | Promise<void>
  /** Runs the plan's check `check` for step `id` in the worktree of the task it went as (`task`, which the host reads off the board); how it ended comes back as a `verified` event. A host that cannot has none: the run gives up on it at its stall timer and the session decides */
  verify?(plan: string, id: string, check: string, task: string): void | Promise<void>
  toast(text: string): void | Promise<void>
}

/** A run on a host: the state and the one way in, `dispatch`, which steps the machine on an event against the room as it is now and carries the effects out on the port, one event at a time */
export type Runner = { state(): Run; dispatch(e: RunEvent): Promise<Effect[]> }

export function runner(host: RunHost, room: () => Room, from: Run = idle()): Runner {
  let state = from
  let queue: Promise<unknown> = Promise.resolve()
  return {
    state: () => state,
    dispatch(e) {
      const run = queue.then(async () => {
        const out = step(state, e, room())
        state = out.state
        await runEffects(state, out.effects, host)
        return out.effects
      })
      queue = run.catch(() => undefined)
      return run
    },
  }
}

/** Carries out a step's effects on a host, in order: the `store` the step puts first stores `state`, then each effect runs once the one before is done */
export async function runEffects(state: Run, effects: readonly Effect[], host: RunHost): Promise<void> {
  for (const e of effects) {
    switch (e.kind) {
      case 'store': await host.store(state); break
      case 'send': await host.send(e.prompt, e.clear); break
      case 'recall': await host.recall(); break
      case 'tick': await (e.by !== undefined ? host.tick(e.index, e.evidence, e.substep, e.by) : e.substep === undefined ? host.tick(e.index, e.evidence) : host.tick(e.index, e.evidence, e.substep)); break
      case 'replan': await host.replan(e.why, e.patch); break
      case 'answer': await host.answer(e.result); break
      case 'arm': await host.arm(e.timer, e.at); break
      case 'disarm': await host.disarm(e.timer); break
      case 'poll': await host.poll(e.id, e.items, e.indexes); break
      case 'unpoll': await host.unpoll(e.id); break
      case 'check': await host.check(e.revision, e.id); break
      case 'killCheck': await host.killCheck(); break
      case 'fanout': await host.fanout(e.steps); break
      case 'assign': await host.assign?.(e.plan, e.id, e.title, e.use); break
      case 'verify': await host.verify?.(e.plan, e.id, e.check, e.task); break
      case 'toast': await host.toast(e.text); break
    }
  }
}

// What the hooks import of the core, behind the one door (the boundary: no file of hooks/, adapters/ or bin/ imports a core module but this one)
export { accountId, numbered } from './pacing/account.ts'
export type { Accounts } from './pacing/account.ts'
export { alertsOf } from './pacing/alerts.ts'
export { priceOf, replyEquivalents, addPrice, ttlSeconds, warmAction } from './pacing/cache.ts'
export { checkStart, confinedArgv, checkArgv } from './run/checkrun.ts'
export { namedChecks } from './checks.ts'
export type { Check } from './checks.ts'
export { ULTRA_TURNS, AUTO_TURNS, DEFAULT_PLAN, USAGE } from './command.ts'
export { repoOfGitDir } from './history/dims.ts'
export { feedFile, FEEDS_DIR, FEED_STALE, feedOf } from './pacing/host.ts'
export type { PaceFeed } from './pacing/host.ts'
export { slimSnapshot, History, logDays, LOG_DIR, checkpointFrom, parseLog, checkpointDays, checkpointOf, expiredDays, logFile, headLine, logText } from './history/log.ts'
export type { LogHead, LogEntry, LogEvent } from './history/log.ts'
export { pooled } from './history/meter.ts'
export { snapshotOf } from './pacing/model.ts'
export type { Snapshot } from './pacing/model.ts'
export { isJsonPlan, PLAN_FILE, resolveFrom, BOARD_FILE, PREV_SUFFIX } from './paths.ts'
export type { PolicyStart } from './plan/policy.ts'
export { sessionKey, prefsFrom, isSessionKey, isStale, sharedOf, sessionOf } from './prefs.ts'
export { readingOf } from './pacing/quota.ts'
export { mergePrompts, mergeModelPrompts } from './pacing/rate.ts'
export { sealedText, sealedState } from './plan/sealedfile.ts'
export { hostModeOf } from './fleet/spawn.ts'
export { spendModel, addSpend, mergeSpend } from './pacing/spend.ts'
export { statusText } from './view/status.ts'
export { roomOf, coldAt } from './pacing/throttle.ts'
export type { Room } from './pacing/throttle.ts'
export { nowRow, FRAME_MS, planFrame } from './view/timeline.ts'
export type { PlanFeed } from './view/timeline.ts'
export { paneExistsCommand, commandLine, paneOfEnv, listPanesCommand, viewPaneOf, parsePanes, focusCommands, splitCommand, setOptionCommand, VIEW_OPTION, killPaneCommand } from './fleet/tmux.ts'
export { paneLines, paneLayout, bandLines, fittedLayout, splitParts, picked, press, pairWidth, planLines, sideBySide, lineText, toAnsi, statusRow } from './view.ts'
export type { Seg, Feed, UiState, Line } from './view.ts'
export { splitKeyOf } from './view/viewspec.ts'
export * as quota from './pacing/quota.ts'

// What bin/ imports of the core, behind the one door
export { emailOfJwt, soleAccount } from './pacing/account.ts'
export { DEFAULT_QUERY, METRICS, pressed, RANGES } from './history/activity.ts'
export type { ActivityQuery, Metric, Range } from './history/activity.ts'
export { chipKey } from './chips.ts'
export type { Chip, ChipRow } from './chips.ts'
export { DIMS } from './history/dims.ts'
export type { Dim } from './history/dims.ts'
export { agentOf, feedFor, fleetOf, PROVIDERS, snapshotFor, HOSTS } from './pacing/host.ts'
export type { PaceHost, PaceProvider } from './pacing/host.ts'
export { logDay, eventsOf } from './history/log.ts'
export { meter } from './history/meter.ts'
export type { Metered } from './history/meter.ts'
export { SEND_VIEW, NEW_SEND, sendForm, sendKey, sendPress, sendScreen } from './fleet/send.ts'
export type { SendForm, SendRequest, SendState } from './fleet/send.ts'
export { followOffset, keyOf, scrollBy } from './view/timeline.ts'
export { activityScreen, click, agentLine, screenOf } from './view.ts'
export type { Hit } from './view.ts'

// What adapters/ import of the core, behind the one door
export { Activity, activityOf } from './history/activity.ts'
export { learn } from './pacing/estimate.ts'
export type { Capacities } from './pacing/estimate.ts'
export { harnessIdOf } from './pacing/host.ts'
export type { PaceContext } from './pacing/host.ts'
export { slim } from './history/log.ts'
export type { Tokens, Checkpoint } from './history/log.ts'
export { paceFiles, FLEET_FILE, MACHINE_FLEET_FILE } from './paths.ts'
export type { PaceFiles } from './paths.ts'
export { appendSample, mergeSamples } from './pacing/quota.ts'
export { problemsText } from './schema.ts'
export type { Problem, Checked } from './schema.ts'
export { sealed } from './plan/seal.ts'
export { sealedSave } from './plan/sealedfile.ts'
export type { Loaded, Reader } from './plan/sealedfile.ts'
export { sendCommand } from './fleet/send.ts'
export { hookModeOf } from './fleet/spawn.ts'
export { runsOut } from './pacing/throttle.ts'
export { serverOfEnv, agentOptionOf, windowCommand } from './fleet/tmux.ts'
export { fleetLines } from './view.ts'
export { hostKeyOf, splitOf } from './view/viewspec.ts'
