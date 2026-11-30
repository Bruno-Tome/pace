// The status line, the row, the state file and the feed this session publishes
import type { PaceWarmMode, PacePrefs } from '../../types'
import { type EngineInterface as Engine, read, atom } from 'claude-code'
import { ROW_FILE, stateFile, KEY_FILE, ACCOUNTS_FILE } from '../files.ts'
import { underway, planInfoOf, planState, paneOfEnv, type Snapshot, snapshotOf, lineText, toAnsi, statusRow, type Feed, PLAN_FILE, accountId, accountsOf, isKey, numbered, type PaceFeed, feedFile, slimSnapshot } from '../../core/api.ts'
import { DEFAULT_PREFS, MIN } from './state.ts'
import { refreshShared, snapshot } from './logs.ts'
import { announce } from './samples.ts'
import { planIO, shownPlans } from './runhost.ts'
import { feedSt, runhostSt, samplesSt } from './state.ts'

const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)

export const WARM_NEXT: Record<PaceWarmMode, PaceWarmMode> = { off: 'ping', ping: 'compact', compact: 'off' }

/** Columns the status-line row is laid out for: the command is not told the terminal's width */
export const ROW_COLS = 120

/** Samples the window gets: its charts show current windows, a week at most */
export const STATE_SPAN = 8 * 24 * 60 * MIN

export async function homeOf($: Engine): Promise<string | undefined> {
  return feedSt.homeDir === null ? (feedSt.homeDir = await $.env.get('HOME')) : feedSt.homeDir
}

/** The tmux pane the session runs in, the feed's terminal; none outside tmux */
export async function terminalOf($: Engine): Promise<string | undefined> {
  return feedSt.terminalId === null ? (feedSt.terminalId = paneOfEnv(await $.env.get('TMUX_PANE'))) : feedSt.terminalId
}

export const EMPTY: Snapshot = { samples: [], prompts: [], cache: null }

/**
 * The status-line entry, the status-line row, the window's state and `$.pace`'s snapshot, each written only when it changed,
 * from the other harnesses' feeds read again if the last read is over a minute old (`force`: whatever it was)
 */
export async function refreshLine($: Engine, at?: number, force = false): Promise<void> {
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  const now = at ?? (await $.clock.now())
  await refreshShared($, now, force)
  const s = await snapshot($, now)
  feedSt.published = snapshotOf(s, now)
  try { await announce($, feedSt.published) } catch { /* the announcement is best-effort; the next refresh says it again */ }
  const text = prefs.line ? lineText(s, now) : undefined
  try { await refreshRow($, s, prefs, now) } catch { /* the status row is redrawn at the next refresh */ }
  try { await writeState($, s, now) } catch { /* the state file is rewritten at the next refresh */ }
  try { await publishFeed($, s, now) } catch { /* the feed file is rewritten at the next refresh */ }
  if (text === feedSt.lastLine) return
  feedSt.lastLine = text
  $.ui.status(text)
}

/** The row the status line prints: the band in ANSI under placement `status`, empty otherwise so the row disappears */
export async function refreshRow($: Engine, s: Snapshot, prefs: PacePrefs, now: number): Promise<void> {
  const text = feedSt.placement === 'status' && prefs.band ? toAnsi(statusRow(s, now, ROW_COLS)) : ''
  if (text === feedSt.lastRow) return
  const home = await homeOf($)
  if (!home) return
  await $.fs.write(`${home}/${ROW_FILE}`, text)
  feedSt.lastRow = text
}

/** What the split draws: the snapshot, its samples cut to the last week, when it was taken, and the plan's steps */
export async function feedOf($: Engine, s: Snapshot, now: number): Promise<Feed> {
  const shown = await shownPlans($)
  const timelines = await Promise.all(shown.map(async ({ plan, auto }) => {
    const steps = underway((await planState(planIO($), plan)).steps, auto != null && !auto.paused)
    // The plan section: the title, the goal and the last revisions, read from the plan it already reads
    const info = planInfoOf((await planIO($).read(plan)) ?? '')
    return steps.length ? { name: plan, steps, ...info } : undefined
  }))
  const [plan, also] = timelines
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  const feed: Feed = {
    ...s, samples: s.samples.filter(x => x.at >= now - STATE_SPAN), at: now,
    ...(plan ? { plan } : {}), ...(also ? { also } : {}),
    prefs: { band: prefs.band, line: prefs.line },
    known: [...new Set([PLAN_FILE, ...(s.auto ? [s.auto.plan] : []), ...shown.map(x => x.plan)])],
    ...(samplesSt.lastNotice ? { notice: samplesSt.lastNotice } : {}),
  }
  return feed
}

/** Writes the window's feed while a window or split is open */
export async function writeState($: Engine, s: Snapshot, now: number): Promise<void> {
  if (!feedSt.feeding) return
  const text = JSON.stringify(await feedOf($, s, now))
  if (text === feedSt.lastState) return
  const home = await homeOf($)
  if (!home) return
  await $.fs.write(`${home}/${stateFile(feedSt.spendId)}`, text)
  feedSt.lastState = text
}

export async function accountOf($: Engine, home: string, now?: number): Promise<string | undefined> {
  if (now !== undefined && feedSt.accountSeen && now - feedSt.accountSeen.at < MIN && now >= feedSt.accountSeen.at) return feedSt.accountSeen.id
  const id = await readAccount($, home)
  if (now !== undefined) feedSt.accountSeen = { at: now, id }
  return id
}

/**
 * Writes `text` to `path` whole through the engine's $: a temp file beside it, then a move in place (the engine has no Node fs, so it is not adapters/fsutil.ts's writeAtomically), so a
 * reader sees the old file or the new one. Resolves with the move's result, whose exit code is 0 when it took
 */
export async function writeWhole($: Engine, path: string, text: string) {
  await $.fs.write(`${path}.tmp`, text)
  return $.process.run(['/bin/mv', `${path}.tmp`, path])
}

export async function readAccount($: Engine, home: string): Promise<string | undefined> {
  const root = await $.fs.read(`${home}/.claude.json`).then(t => JSON.parse(String(t)) as { oauthAccount?: { emailAddress?: unknown } }).catch(() => null)
  const email = root?.oauthAccount?.emailAddress
  if (typeof email !== 'string' || !email.includes('@')) return undefined
  if (feedSt.accountCache?.email === email) return feedSt.accountCache.id
  const keyPath = `${home}/${KEY_FILE}`
  let key = String(await $.fs.read(keyPath).catch(() => '')).trim()
  if (!isKey(key)) {
    key = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('')
    await $.fs.write(keyPath, key)
    await $.process.run(['/bin/chmod', '600', keyPath]).catch(() => null)
  }
  const id = accountId(email, key)
  const accountsPath = `${home}/${ACCOUNTS_FILE}`
  const before = accountsOf(await $.fs.read(accountsPath).then(t => JSON.parse(String(t)) as unknown).catch(() => null))
  const after = numbered(before, 'claude', id)
  if (after !== before) await $.fs.write(accountsPath, JSON.stringify(after))
  feedSt.accountCache = { email, id }
  return id
}

/**
 * Composes the Claude feed from a snapshot and writes it through the engine's $. It is not adapters/log.ts's writeFeed: the engine
 * cannot import Node's fs, so the write goes by $.fs and a rename, and the name says it publishes rather than writes.
 */
export async function publishFeed($: Engine, s: Snapshot, now: number): Promise<void> {
  const terminal = await terminalOf($)
  const home = await homeOf($)
  if (!home) return
  const account = await accountOf($, home, now)
  const feed: Omit<PaceFeed, 'at'> = {
    version: 1, host: 'claude', provider: 'claude', ...(account ? { account } : {}), session: feedSt.spendId,
    ...(terminal ? { terminal } : {}),
    ...(s.model ? { model: s.model } : {}),
    cwd: runhostSt.cwd,
    // Its history is in its log (core/history/log.ts)
    snapshot: slimSnapshot(s),
    ...(s.cache ? { context: { tokens: s.cache.tokens, window: s.cache.window } } : {}),
  }
  const text = JSON.stringify(feed)
  if (text === feedSt.lastFeed && now - feedSt.lastFeedAt < MIN) return
  const path = `${home}/${feedFile('claude', feedSt.spendId)}`
  await writeWhole($, path, JSON.stringify({ ...feed, at: now }))
  feedSt.lastFeed = text
  feedSt.lastFeedAt = now
}
