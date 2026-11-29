// Shared feeds of the other sessions, the day log, its pruning, and the snapshot they make
import { type EngineInterface as Engine, read, atom } from 'claude-code'
import { FEEDS_DIR, feedFile, type PaceFeed, FEED_STALE, feedOf as parseFeed } from '../../core/host.ts'
import { History, type LogHead, logDays, LOG_DIR, checkpointFrom, parseLog, checkpointDays, type LogEntry, checkpointOf, expiredDays, type LogEvent, logFile, headLine, logText } from '../../core/log.ts'
import { repoOfGitDir } from '../../core/dims.ts'
import type { Snapshot } from '../../core/model.ts'
import { pooled } from '../../core/meter.ts'
import { priceOf } from '../../core/cache.ts'
import type { PaceSample, PaceCacheInfo, PaceSpend } from '../../types'
import { DEFAULT_PREFS, MIN } from './state.ts'
import { STATE_SPAN, accountOf, homeOf } from './feed.ts'
import { feedSt, logsSt, runhostSt } from './state.ts'

const samplesA = atom({ plugin: 'pace', key: 'samples' } as const, [] as PaceSample[])
const promptsA = atom({ plugin: 'pace', key: 'prompts' } as const, [] as number[])
const modelPromptsA = atom({ plugin: 'pace', key: 'modelPrompts' } as const, {} as Record<string, number[]>)
const cacheA = atom({ plugin: 'pace', key: 'cache' } as const, null as PaceCacheInfo | null)
const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)
const pricesA = atom({ plugin: 'pace', key: 'prices' } as const, [] as number[])
const spendA = atom({ plugin: 'pace', key: 'spend' } as const, [] as PaceSpend[])
const modelA = atom({ plugin: 'pace', key: 'model' } as const, '')

/**
 * Reads the other harnesses' feeds, the account and the log into `shared`, off the drawing: at most once a minute, `force`
 * for the minute's tick and `/pace refresh`, which read again whatever the last read was. A drawing never calls this: it
 * draws what was read, so a render makes no file call.
 */
export function refreshShared($: Engine, now: number, force = false): Promise<void> {
  if (!force && now - logsSt.shared.at < MIN) return Promise.resolve()
  return (logsSt.sharing ??= readShared($, now).finally(() => { logsSt.sharing = null }))
}

export async function readShared($: Engine, now: number): Promise<void> {
  const home = await homeOf($)
  if (!home) return
  await accountOf($, home, now)
  // Pruning runs at the session's start; a session that outlives its day prunes on the next day's first read
  await prune($, home, now)
  const dir = `${home}/${FEEDS_DIR}`
  const own = feedFile('claude', feedSt.spendId).split('/').pop()
  const entries = await $.fs.list(dir).catch(() => [])
  const all: PaceFeed[] = []
  for (const e of entries) {
    if (!e.name.endsWith('.json') || e.name === own) continue
    const f = await feedAt($, `${dir}/${e.name}`, e)
    if (f) all.push(f)
  }
  for (const path of feedCache.keys()) if (!entries.some(e => `${dir}/${e.name}` === path)) feedCache.delete(path)
  await readLog($, home, now)
  // Every feed counts towards its quota's history (an older one may still carry some); the live ones pool
  logsSt.shared = { at: now, feeds: history.hydrate(all, now).filter(f => f.at >= now - FEED_STALE) }
}

/** Each feed file as last parsed: parsed again only once its size or time changed (a host listing neither, always) */
export const feedCache = new Map<string, { size: number; mtimeMs: number; feed: PaceFeed | null }>()

export async function feedAt($: Engine, path: string, e: { size: number; mtimeMs: number }): Promise<PaceFeed | null> {
  const known = feedCache.get(path)
  if (known && e.size && known.size === e.size && known.mtimeMs === e.mtimeMs) return known.feed
  const feed = parseFeed(String(await $.fs.read(path).catch(() => '')))
  feedCache.set(path, { size: e.size, mtimeMs: e.mtimeMs, feed })
  return feed
}

/** The history of every quota (core/log.ts), worked out only where it changed */
export const history = new History()

/** Each open day's file: how much of it was read, up to its last whole line, and the header in force there */
export const logRead = new Map<string, { length: number; head: LogHead | null }>()

/** The finished days read whole, from their checkpoint or their files */
export const logDone = new Set<string>()

/** Reads what the log added since the last read into the history: a finished day from its checkpoint, once */
export async function readLog($: Engine, home: string, now: number): Promise<void> {
  const yesterday = new Date(now - 24 * 3600_000).toISOString().slice(0, 10)
  history.forget(now)
  for (const day of logDays(now)) {
    if (logDone.has(day)) continue
    const dir = `${home}/${LOG_DIR}/${day}`
    const files = await $.fs.list(dir).catch(() => [])
    // A day before yesterday with no log has nothing to read, and never will: no session writes into a past day
    if (!files.length) {
      if (day < yesterday) logDone.add(day)
      continue
    }
    const cp = day < yesterday && files.some(e => e.name === CHECKPOINT) ? checkpointFrom(String(await $.fs.read(`${dir}/${CHECKPOINT}`).catch(() => ''))) : null
    if (cp) {
      history.setCheckpoint(cp)
      logDone.add(day)
      continue
    }
    for (const e of files) {
      if (!e.name.endsWith('.jsonl')) continue
      const path = `${dir}/${e.name}`
      const f = logRead.get(path) ?? { length: 0, head: null }
      // Size says a file has not grown; a host that lists none has every file read again, and read on
      if (e.size && e.size <= f.length) continue
      const text = String(await $.fs.read(path).catch(() => ''))
      // A file only grows; one read shorter is being written over, and is read on next time
      const whole = text.lastIndexOf('\n') + 1
      if (whole <= f.length) continue
      const got = parseLog(text.slice(f.length, whole), f.head)
      logRead.set(path, { length: whole, head: got.head })
      history.append(got.entries)
    }
    if (day < yesterday) logDone.add(day)
  }
}

/** A finished day's checkpoint, in its folder (core/log.ts) */
export const CHECKPOINT = 'checkpoint.json'

/**
 * Once a day (core/log.ts, ADR 0025): folds each finished day into a checkpoint kept for good (again where one has no
 * activity yet), deletes a day's raw lines once it is past nine days, and the feeds not written for eight days
 */
export async function prune($: Engine, home: string, now: number): Promise<void> {
  const today = new Date(now).toISOString().slice(0, 10)
  if (logsSt.prunedOn === today) return
  logsSt.prunedOn = today
  const root = `${home}/${LOG_DIR}`
  const days = await $.fs.list(root).then(es => es.map(e => e.name)).catch(() => [] as string[])
  const feeds = await $.fs.list(`${home}/${FEEDS_DIR}`).catch(() => [])
  const gone = feeds.filter(e => e.name.endsWith('.json') && e.mtimeMs && e.mtimeMs < now - STATE_SPAN).map(e => `${home}/${FEEDS_DIR}/${e.name}`)
  for (const day of checkpointDays(days, now)) {
    const dir = `${root}/${day}`
    const files = await $.fs.list(dir).catch(() => [])
    const raw = files.filter(e => e.name.endsWith('.jsonl')).map(e => `${dir}/${e.name}`)
    let folded = files.some(e => e.name === CHECKPOINT) && !!checkpointFrom(String(await $.fs.read(`${dir}/${CHECKPOINT}`).catch(() => '')))?.activity
    if (raw.length && !folded) {
      const entries: LogEntry[] = []
      for (const path of raw) entries.push(...parseLog(String(await $.fs.read(path).catch(() => '')), null).entries)
      await $.fs.write(`${dir}/${CHECKPOINT}.tmp`, JSON.stringify(checkpointOf(day, entries)))
      folded = (await $.process.run(['/bin/mv', `${dir}/${CHECKPOINT}.tmp`, `${dir}/${CHECKPOINT}`]).catch(() => null))?.exitCode === 0
    }
    // Past nine days the checkpoint stands for the day: its raw lines go, the folder and checkpoint stay
    if (folded && expiredDays([day], now).length) gone.push(...raw)
  }
  if (gone.length) await $.process.run(['/bin/rm', '-f', ...gone]).catch(() => null)
}

export async function repoOfCwd($: Engine): Promise<string | null> {
  if (!runhostSt.cwd) return null
  if (logsSt.repoAsked?.cwd !== runhostSt.cwd) {
    const r = await $.process.run(['git', '-C', runhostSt.cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => null)
    logsSt.repoAsked = { cwd: runhostSt.cwd, repo: r?.exitCode === 0 ? repoOfGitDir(r.stdout) : null }
  }
  return logsSt.repoAsked.repo
}

/** The branch checked out in the session's folder (the commit when detached); null outside git */
export async function branchOf($: Engine): Promise<string | null> {
  if (!runhostSt.cwd) return null
  const r = await $.process.run(['git', '-C', runhostSt.cwd, 'symbolic-ref', '-q', '--short', 'HEAD']).catch(() => null)
  if (r?.exitCode === 0 && r.stdout.trim()) return r.stdout.trim()
  const head = await $.process.run(['git', '-C', runhostSt.cwd, 'rev-parse', 'HEAD']).catch(() => null)
  return head?.exitCode === 0 && head.stdout.trim() ? head.stdout.trim() : null
}

/**
 * Appends this session's events to its log. Claude Code's files are written whole, so the day's text is kept and
 * written again with the new lines after it: a reader never sees a line change
 */
export async function logEvents($: Engine, events: readonly LogEvent[], now: number): Promise<void> {
  if (!events.length) return
  const home = await homeOf($)
  if (!home) return
  const account = await accountOf($, home)
  const path = `${home}/${logFile('claude', feedSt.spendId, now)}`
  if (logsSt.ownLog?.path !== path) {
    const read = String(await $.fs.read(path).catch(() => ''))
    // A line cut short when a write was stopped is left out, so the next one starts on its own line
    const text = read.slice(0, read.lastIndexOf('\n') + 1)
    const head = parseLog(text, null).head
    logsSt.ownLog = { path, text, head: head ? headLine(head) : null }
  }
  const repo = await repoOfCwd($)
  const { text, head } = logText({ provider: 'claude', ...(account ? { account } : {}), session: feedSt.spendId, host: 'claude', ...(runhostSt.cwd ? { cwd: runhostSt.cwd } : {}), ...(repo ? { repo } : {}) }, events, logsSt.ownLog.head)
  logsSt.ownLog = { path, text: logsSt.ownLog.text + text, head }
  await $.fs.write(path, logsSt.ownLog.text)
}

/** The session's snapshot with the feeds read so far pooled into it: it reads no file, so a drawing may ask for it (`refreshShared` reads) */
export async function snapshot($: Engine, at?: number): Promise<Snapshot> {
  const now = at ?? (await $.clock.now())
  return pooled(await ownSnapshot($), logsSt.shared.feeds, { provider: 'claude', ...(feedSt.accountCache ? { account: feedSt.accountCache.id } : {}) }, { host: 'claude', session: feedSt.spendId }, now)
}

/** This session's snapshot from Claude Code's own store, before the other harnesses on its quota join it */
export async function ownSnapshot($: Engine): Promise<Snapshot> {
  return {
    samples: (await read($, samplesA)) ?? [],
    prompts: (await read($, promptsA)) ?? [],
    modelPrompts: (await read($, modelPromptsA)) ?? {},
    cache: (await read($, cacheA)) ?? null,
    warm: ((await read($, prefsA)) ?? DEFAULT_PREFS).warm ?? 'off',
    onPace: ((await read($, prefsA)) ?? DEFAULT_PREFS).onPace ?? false,
    auto: ((await read($, prefsA)) ?? DEFAULT_PREFS).auto ?? null,
    price: priceOf((await read($, pricesA)) ?? []),
    spend: (await read($, spendA)) ?? [],
    ...(((await read($, modelA)) ?? '') ? { model: (await read($, modelA))! } : {}),
  }
}
