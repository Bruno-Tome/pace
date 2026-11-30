// The seam between pace's core and the hosts it runs under. Each host session writes a feed, what its band draws
// from; the fleet sets the feeds side by side, one row per provider, so work goes where there is room for it.
// Pure; times in ms.

import type { PaceAuto, PaceCacheInfo, PaceQuota, PaceSpend, PaceWarmMode } from '../../types'
import { accountLabel, numbered, soleAccount, type Accounts } from './account.ts'
import { snapshotOf, type Snapshot } from './model.ts'
import { autoOf } from '../prefs.ts'
import { FEED_HOSTS, PROVIDERS, type PaceHost, type PaceProvider } from './hosts.ts'
import { mergeSamples } from './quota.ts'
import { headroomOf, type Headroom } from './throttle.ts'

/** The program a session runs in, and whose quotas it draws on: the registry's (core/pacing/hosts.ts), where the hosts are named once */
export type { PaceHost, PaceProvider } from './hosts.ts'
/** Each provider's name, as every view says it */
export const PROVIDER_NAME: Record<PaceProvider, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

/** How much of the model's context window the session's last reply filled, in tokens */
export type PaceContext = { tokens: number; window: number }

/** What one host session writes for the band and the fleet: its snapshot, where it runs, how full its context is */
export type PaceFeed = {
  version: 1
  host: PaceHost
  provider: PaceProvider
  /**
   * The account it spends, as a keyed hash of the sign-in's email (core/pacing/account.ts): with the provider, the quota.
   * Absent when the host cannot tell; such a feed shares its provider's quota with every account
   */
  account?: string
  session: string
  /** The model the session runs on, where the host knows it: its band draws the weeks that model draws on (a feed from before had none, and shows every week) */
  model?: string
  /** The tmux pane the session runs in (`$TMUX_PANE`, `%12`). A terminal id that is no tmux pane's matches no pane */
  terminal?: string
  /**
   * The permission word the host's hook last told of the session: Codex's `permission_mode` (`default` under approval policy on-request, `bypassPermissions` under never). The MCP server of that session
   * reads it by its pane, where Codex gives it no word of its policy (adapters/mcp/session.ts). A feed from before has none
   */
  permission?: string
  cwd: string
  /** When the host last wrote it */
  at: number
  snapshot: Snapshot
  context?: PaceContext
  /** The run the session is on, as its plan and run file say (adapters/log.ts reads them where the feed is written): the fleet shows it. A feed from before had none */
  run?: FeedRun
}

export const RUN_PHASES = ['idle', 'running', 'waiting', 'held', 'parked', 'paused', 'done'] as const
/** Where a session's run stands: its plan, its phase, the steps done of all, the step it is on, and the agents (board ids) it waits for */
export type FeedRun = { plan: string; phase: (typeof RUN_PHASES)[number]; done: number; total: number; step?: string; waiting?: string[] }

/** A feed not written for this long is a session gone: the fleet drops it */
export const FEED_STALE = 6 * 3600_000

/** The folder of feeds, relative to the home directory */
export const FEEDS_DIR = '.local/state/pace/feeds'

/** The hosts that write a feed, and the providers whose quotas they draw on */
export const HOSTS: readonly PaceHost[] = FEED_HOSTS
export { PROVIDERS }
const WARM: readonly PaceWarmMode[] = ['off', 'ping', 'compact']

/** One host session's feed file, relative to the home directory; the session id kept to a safe file name */
export const feedFile = (host: PaceHost, session: string) => `${FEEDS_DIR}/${host}-${session.replace(/[^A-Za-z0-9_-]/g, '_')}.json`

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v != null && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter(isNumber) : [])

function cacheOf(v: unknown): PaceCacheInfo | null {
  if (!isObject(v) || !isNumber(v.at) || !isNumber(v.tokens) || !isNumber(v.window)) return null
  return v.ttl === '5m' || v.ttl === '1h' ? { at: v.at, tokens: v.tokens, window: v.window, ttl: v.ttl } : null
}

function spendOf(v: unknown): PaceSpend[] {
  if (!Array.isArray(v)) return []
  return v.filter((s): s is PaceSpend => isObject(s) && isNumber(s.t) && typeof s.id === 'string' && isNumber(s.usd))
}

function modelPromptsOf(v: unknown): Record<string, number[]> {
  if (!isObject(v)) return {}
  const out: Record<string, number[]> = {}
  for (const [model, list] of Object.entries(v)) if (numbers(list).length) out[model] = numbers(list)
  return out
}

/** A stored snapshot, what of it parses; null when it is not one */
function snapshotOfStored(v: unknown): Snapshot | null {
  if (!isObject(v) || !Array.isArray(v.samples)) return null
  return {
    samples: mergeSamples([], v.samples),
    prompts: numbers(v.prompts),
    cache: cacheOf(v.cache),
    ...(v.noCache === true ? { noCache: true as const } : {}),
    ...(v.estimated === true ? { estimated: true as const } : {}),
    ...(isObject(v.modelPrompts) ? { modelPrompts: modelPromptsOf(v.modelPrompts) } : {}),
    ...(WARM.includes(v.warm as PaceWarmMode) ? { warm: v.warm as PaceWarmMode } : {}),
    ...(isNumber(v.price) || v.price === null ? { price: v.price as number | null } : {}),
    ...(Array.isArray(v.spend) ? { spend: spendOf(v.spend) } : {}),
    ...(typeof v.onPace === 'boolean' ? { onPace: v.onPace } : {}),
    ...('auto' in v ? { auto: autoOf(v.auto) } : {}),
  }
}

/** A feed as read from its file; null when it does not parse as one. What parses of a partial one is kept. */
export function feedOf(text: string): PaceFeed | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(v) || v.version !== 1) return null
  if (!HOSTS.includes(v.host as PaceHost) || !PROVIDERS.includes(v.provider as PaceProvider)) return null
  if (typeof v.session !== 'string' || typeof v.cwd !== 'string' || !isNumber(v.at)) return null
  const snapshot = snapshotOfStored(v.snapshot)
  if (!snapshot) return null
  const context = isObject(v.context) && isNumber(v.context.tokens) && isNumber(v.context.window) && v.context.window > 0
    ? { tokens: v.context.tokens, window: v.context.window }
    : undefined
  const run = runOf(v.run)
  return {
    version: 1, host: v.host as PaceHost, provider: v.provider as PaceProvider, session: v.session, cwd: v.cwd, at: v.at,
    snapshot,
    ...(typeof v.account === 'string' && v.account ? { account: v.account } : {}),
    ...(typeof v.terminal === 'string' ? { terminal: v.terminal } : {}),
    ...(typeof v.permission === 'string' && v.permission ? { permission: v.permission } : {}),
    ...(typeof v.model === 'string' && v.model ? { model: v.model } : {}),
    ...(context ? { context } : {}),
    ...(run ? { run } : {}),
  }
}

function runOf(v: unknown): FeedRun | undefined {
  if (!isObject(v) || typeof v.plan !== 'string' || !RUN_PHASES.includes(v.phase as FeedRun['phase'])) return undefined
  if (!isNumber(v.done) || !isNumber(v.total) || v.done < 0 || v.total < 0) return undefined
  if (v.waiting !== undefined && !(Array.isArray(v.waiting) && v.waiting.every(w => typeof w === 'string'))) return undefined
  return {
    plan: v.plan, phase: v.phase as FeedRun['phase'], done: v.done, total: v.total,
    ...(typeof v.step === 'string' && v.step ? { step: v.step } : {}),
    ...(Array.isArray(v.waiting) && v.waiting.length ? { waiting: v.waiting as string[] } : {}),
  }
}

/** The feed's snapshot, for the model its session runs on: the band and the pane draw that model's weeks (core/pacing/model.ts's `bandRows`) */
export const snapshotFor = (f: PaceFeed): Snapshot => (f.model ? { ...f.snapshot, model: f.model } : f.snapshot)

/** One agent on a provider: where it runs and how full its context is, in percent of its window too */
export type FleetAgent = {
  host: PaceHost
  session: string
  /** The tmux pane the session runs in; null outside tmux */
  terminal: string | null
  cwd: string
  at: number
  /** Null where the host has not said */
  context: (PaceContext & { percent: number }) | null
  /** The run its feed holds (`snapshot.auto`), joined by session; absent with none, or one idle or done */
  run?: PaceAuto
}

/**
 * One provider: its quotas with their pace and rate, the room they leave, the agents drawing on them, and the
 * snapshot all its feeds make together, which the fleet's drawing reads
 */
/** One quota in the fleet: its provider, its account when known, its name as listed (`Codex account 1 · 1233ab…`) */
export type FleetRow = { provider: PaceProvider; account?: string; name: string; quotas: PaceQuota[]; headroom: Headroom; agents: FleetAgent[]; snapshot: Snapshot }

const ROOM: readonly Headroom[] = ['push', 'cruise', 'ease', 'hold']

/** When a feed's newest reading was taken; 0 for none */
const readAt = (f: PaceFeed) => f.snapshot.samples[f.snapshot.samples.length - 1]?.at ?? 0

/**
 * A provider's history: the snapshot of its session with the newest reading, the one written last among equals.
 * Each feed carries its harness's whole history (Claude's shared store; the Codex hook merges its sessions'), so
 * one speaks for all, and the fleet never merges copies of it. It has no prompt cache: each session keeps its own.
 */
function harnessOf(feeds: readonly PaceFeed[]): Snapshot {
  const newest = feeds.reduce((a, b) => (readAt(b) > readAt(a) || (readAt(b) === readAt(a) && b.at > a.at) ? b : a))
  const { cache: _cache, ...rest } = newest.snapshot
  return { ...rest, cache: null, noCache: true }
}

/** A feed's agent: where it runs and its context, in percent of its window too */
export const agentOf = (f: PaceFeed): FleetAgent => {
  const run = f.snapshot.auto
  const live = !!run && run.run?.phase !== 'idle' && run.run?.phase !== 'done'
  return {
    host: f.host, session: f.session, terminal: f.terminal ?? null, cwd: f.cwd, at: f.at,
    context: f.context ? { ...f.context, percent: (f.context.tokens / f.context.window) * 100 } : null,
    ...(live ? { run } : {}),
  }
}

/**
 * The fleet: one row per quota with a live feed, the one with the most room first. A quota is a provider and an
 * account; a feed that names no account joins the one account its provider has, else its provider's own row.
 * `accounts` numbers them as pace first saw them; one it has not seen is numbered after them
 */
export function fleetOf(feeds: readonly PaceFeed[], now: number, accounts: Accounts = {}): FleetRow[] {
  const live = feeds.filter(f => f.at >= now - FEED_STALE)
  const rows = PROVIDERS.flatMap((provider): FleetRow[] => {
    const mine = live.filter(f => f.provider === provider)
    const sole = soleAccount(mine, provider)
    const keyOf = (f: PaceFeed) => f.account ?? sole ?? ''
    let reg = accounts
    for (const id of [...new Set(mine.map(keyOf))].filter(Boolean).sort()) reg = numbered(reg, provider, id)
    return [...new Set(mine.map(keyOf))].map((account): FleetRow => {
      const own = mine.filter(f => keyOf(f) === account)
      const history = harnessOf(own)
      const snap = snapshotOf(history, now)
      // The row is drawn for the one model every session on the quota runs on; sessions on different models, or one that does not say, leave every week
      const models = new Set(own.map(f => f.model ?? ''))
      const only = models.size === 1 ? [...models][0]! : ''
      const snapshot = only ? { ...history, model: only } : history
      // A terminal that ran more than one session is its newest one: the others ended there
      const newest = [...own].sort((a, b) => b.at - a.at)
      const agents = newest.filter((f, i) => !f.terminal || newest.findIndex(g => g.terminal === f.terminal) === i).map(agentOf)
      const name = accountLabel(PROVIDER_NAME[provider], reg, provider, account || undefined)
      return { provider, ...(account ? { account } : {}), name, quotas: snap.quotas, headroom: headroomOf(snap, undefined), agents, snapshot }
    })
  })
  return rows.sort((a, b) => ROOM.indexOf(a.headroom) - ROOM.indexOf(b.headroom))
}

/** The harness a session runs on: its provider and its account when it has one; the charts of a harness are every live session's of it */
export const harnessIdOf = (f: { provider: PaceProvider; account?: string }): { provider: PaceProvider; account?: string } => ({ provider: f.provider, ...(f.account ? { account: f.account } : {}) })

/** The feed a band draws: the live one of `terminal` when asked for one, else the newest live one; null for none */
export function feedFor(feeds: readonly PaceFeed[], now: number, terminal?: string): PaceFeed | null {
  const live = feeds.filter(f => f.at >= now - FEED_STALE && (terminal == null || f.terminal === terminal))
  return live.reduce<PaceFeed | null>((best, f) => (best == null || f.at > best.at ? f : best), null)
}