// Usage: samples, spend, prompts, ticks, keys, prefs and notices
import { type EngineInterface as Engine, read, update, atom } from 'claude-code'
import { keysFile } from '../files.ts'
import * as Q from '../../core/quota.ts'
import type { PaceSample, PaceReading, PaceSpend, PacePrefs, PaceSnapshot, PaceCacheTtl, PaceCacheInfo } from '../../types'
import { parseClaudeJson, parseUsage } from '../usage.ts'
import { spendModel, addSpend, mergeSpend } from '../../core/spend.ts'
import { mergePrompts, mergeModelPrompts } from '../../core/rate.ts'
import { replyEquivalents, addPrice, ttlSeconds, warmAction } from '../../core/cache.ts'
import { warmModeFor, rearm, runEffects } from '../../core/api.ts'
import { prefsFrom, sessionKey, isSessionKey, isStale, sharedOf, sessionOf } from '../../core/prefs.ts'
import { alertsOf } from '../../core/alerts.ts'
import { WARM_NEXT, homeOf, refreshLine } from './feed.ts'
import { paceCommand } from './commands.ts'
import { logEvents } from './logs.ts'
import { DEFAULT_PREFS, MIN, USAGE_URL } from './state.ts'
import { holdUntil, hostFor, modelOf, runnerOf } from './runhost.ts'
import { feedSt, samplesSt } from './state.ts'

const samplesA = atom({ plugin: 'pace', key: 'samples' } as const, [] as PaceSample[])
const spendA = atom({ plugin: 'pace', key: 'spend' } as const, [] as PaceSpend[])
const promptsA = atom({ plugin: 'pace', key: 'prompts' } as const, [] as number[])
const modelPromptsA = atom({ plugin: 'pace', key: 'modelPrompts' } as const, {} as Record<string, number[]>)
const ttlA = atom({ plugin: 'pace', key: 'ttl' } as const, '1h' as PaceCacheTtl)
const cacheA = atom({ plugin: 'pace', key: 'cache' } as const, null as PaceCacheInfo | null)
const pricesA = atom({ plugin: 'pace', key: 'prices' } as const, [] as number[])
const nowA = atom({ plugin: 'pace', key: 'now' } as const, 0)
const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)

export type RateLimitLike = { kind: string; percentUsed: number; resetsAt?: string }

/**
 * A button pressed in the window: any `/pace` argument, run as the command would be and answered in the feed;
 * `warm` alone steps warm mode off → compact → ping. Each handled once.
 */
export async function readKeys($: Engine): Promise<void> {
  const home = await homeOf($)
  const path = `${home}/${keysFile(feedSt.spendId)}`
  if (!home || !(await $.fs.exists(path))) return
  const k = JSON.parse(await $.fs.read(path)) as { id?: unknown; cmd?: unknown }
  if (typeof k.id !== 'number' || k.id <= feedSt.lastKey || typeof k.cmd !== 'string') return
  feedSt.lastKey = k.id
  if (k.cmd === 'warm') {
    await setPrefs($, p => ({ ...p, warm: WARM_NEXT[p.warm ?? 'off'] }))
    feedSt.warmActions = 0
    return
  }
  const text = await paceCommand($, k.cmd, 80)
  samplesSt.lastNotice = { id: k.id, text, at: await $.clock.now() }
  await refreshLine($)
}

/** Every source read again: the session's limits, Claude Code's usage cache and the usage endpoint */
export async function refreshAll($: Engine): Promise<boolean> {
  try { await recordRateLimits($, (await $.session.usage()).rateLimits) } catch { /* the limits are sampled again on the next tick */ }
  try { await sampleCache($) } catch { /* the cache is sampled again on the next tick */ }
  let ok = false
  try { ok = await sampleUsageApi($) } catch { /* a failed usage fetch counts as not ok */ }
  await tick($)
  return ok
}

export async function persistSamples($: Engine): Promise<void> {
  const stored = await $.store.get('samples')
  let merged = Q.mergeSamples(Array.isArray(stored) ? (stored as PaceSample[]) : [], (await read($, samplesA)) ?? [])
  try {
    await $.store.set('samples', merged)
  } catch {
    merged = merged.slice(Math.floor(merged.length / 4))
    await $.store.set('samples', merged)
  }
  await update($, samplesA, () => merged)
}

export async function addSample($: Engine, s: PaceSample): Promise<void> {
  let changed = false
  await update($, samplesA, list => {
    const next = Q.appendSample(list ?? [], s)
    changed = next !== list
    return next
  })
  if (!changed) return
  await logEvents($, [{ at: s.at, quotas: s.quotas }], s.at)
  await persistSamples($)
  await refreshLine($)
}

export async function recordRateLimits($: Engine, list: readonly RateLimitLike[] | undefined): Promise<void> {
  const quotas: Record<string, PaceReading> = {}
  for (const rl of list ?? []) {
    if ((rl.kind !== 'five_hour' && rl.kind !== 'seven_day') || !Number.isFinite(rl.percentUsed)) continue
    const r = rl.resetsAt ? Date.parse(rl.resetsAt) : NaN
    quotas[rl.kind] = { percent: Math.min(Math.max(rl.percentUsed, 0), 100), ...(Number.isFinite(r) ? { resetsAt: r } : {}) }
  }
  if (!Object.keys(quotas).length) return
  // The same limits again are no new reading: an idle session still holds its last reply's, and stamped now they
  // would read as the quota going back (core/quota.ts drops them; they never reach the log)
  const said = JSON.stringify(quotas)
  if (said === samplesSt.lastLimits) return
  samplesSt.lastLimits = said
  await addSample($, { at: await $.clock.now(), quotas })
}

/** An account-wide reading: per-model quotas always; 5-hour / 7-day only when the session has none from the last 10 minutes */
export async function addFresh($: Engine, s: PaceSample): Promise<void> {
  const samples = (await read($, samplesA)) ?? []
  const quotas: Record<string, PaceReading> = {}
  for (const [k, r] of Object.entries(s.quotas)) {
    if (Q.isPerModel(k)) quotas[k] = r
    else if (k === 'five_hour' || k === 'seven_day') {
      const last = Q.latest(samples, k)
      if (!last || s.at - last.at > 10 * MIN) quotas[k] = r
    }
  }
  if (Object.keys(quotas).length) await addSample($, { at: s.at, quotas })
}

export async function sampleCache($: Engine): Promise<void> {
  const home = await homeOf($)
  if (!home) return
  const path = `${home}/.claude.json`
  if (!(await $.fs.exists(path))) return
  const s = parseClaudeJson(await $.fs.read(path), await $.clock.now())
  if (s) await addFresh($, s)
}

/** Fresh figures from the endpoint `/usage` reads, sent with Claude Code's own login; the mod never sees the credential */
export async function sampleUsageApi($: Engine): Promise<boolean> {
  const auth = await $.session.authorize()
  if (!auth?.handle || auth.kind !== 'bearer') return false
  const r = await $.http.fetch(USAGE_URL, { auth: auth.handle, headers: { 'anthropic-beta': 'oauth-2025-04-20' } })
  if (!r.ok) return false
  const quotas = parseUsage(JSON.parse(r.text))
  if (!Object.keys(quotas).length) return false
  feedSt.lastFetch = await $.clock.now()
  await addFresh($, { at: feedSt.lastFetch, quotas })
  return true
}

/** What this session just spent, added to the shared spend: the store's copy merged in first, so no session's is lost */
export async function recordSpend($: Engine, usd: number): Promise<void> {
  const now = await $.clock.now()
  const stored = await $.store.get('spend')
  const model = spendModel(feedSt.answered, await modelOf($))
  const mine = addSpend((await read($, spendA)) ?? [], feedSt.spendId, now, usd, now, model)
  feedSt.answered = []
  if (usd > 0) await logEvents($, [{ at: now, usd, ...(model ? { model } : {}) }], now)
  const merged = mergeSpend(Array.isArray(stored) ? (stored as PaceSpend[]) : [], mine, now)
  await $.store.set('spend', merged)
  await update($, spendA, () => merged)
}

/** A turn's tokens to the log, with the model that answered; Claude Code says no reasoning apart from the output */
export async function recordTokens($: Engine, u: { model: string; input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number } | undefined): Promise<void> {
  if (!u) return
  const tokens = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, reasoning: 0 }
  if (!tokens.input && !tokens.output && !tokens.cacheRead && !tokens.cacheWrite) return
  const now = await $.clock.now()
  await logEvents($, [{ at: now, tokens, ...(u.model ? { model: u.model } : {}) }], now)
}

export async function recordPrompt($: Engine): Promise<void> {
  const now = await $.clock.now()
  const model = await modelOf($)
  await logEvents($, [{ at: now, prompt: true, ...(model ? { model } : {}) }], now)
  await update($, promptsA, list => mergePrompts(list ?? [], [now], now))
  const stored = await $.store.get('prompts')
  const merged = mergePrompts(Array.isArray(stored) ? (stored as number[]) : [], (await read($, promptsA)) ?? [], now)
  await $.store.set('prompts', merged)
  await update($, promptsA, () => merged)
  // The model it went to, so a model's own week counts only its prompts
  if (!model) return
  await update($, modelPromptsA, byModel => mergeModelPrompts(byModel ?? {}, { [model]: [now] }, now))
  const storedByModel = await $.store.get('modelPrompts')
  const mergedByModel = mergeModelPrompts(isRecord(storedByModel) ? storedByModel : {}, (await read($, modelPromptsA)) ?? {}, now)
  await $.store.set('modelPrompts', mergedByModel)
  await update($, modelPromptsA, () => mergedByModel)
}

export const isRecord = (v: unknown): v is Record<string, number[]> => typeof v === 'object' && v != null && !Array.isArray(v)

/** The last reply's context starts the cache's timer; none (after /clear or a compaction) clears it. `usd` is what the reply cost, which prices it */
export async function recordContext($: Engine, tokens: number | undefined, window: number, usd?: number): Promise<void> {
  const now = await $.clock.now()
  const ttl = feedSt.ttlOption === 'auto' ? ((await read($, ttlA)) ?? '1h') : feedSt.ttlOption
  if (usd != null && tokens != null) {
    const equivalents = replyEquivalents((await read($, cacheA)) ?? null, tokens, ttl, now)
    await update($, pricesA, list => addPrice(list ?? [], usd, equivalents))
    await $.store.set('prices', await read($, pricesA))
  }
  await update($, cacheA, () => (tokens == null ? null : { at: now, tokens, window, ttl }))
  await update($, nowA, () => now)
  await refreshLine($)
}

/** Every minute: move the clock the drawings read and take in what other sessions stored */
export async function tick($: Engine): Promise<void> {
  const now = await $.clock.now()
  const stored = await $.store.get('samples')
  if (Array.isArray(stored)) await update($, samplesA, cur => Q.mergeSamples(stored as PaceSample[], cur ?? []))
  const sp = await $.store.get('prompts')
  if (Array.isArray(sp)) await update($, promptsA, cur => mergePrompts(sp as number[], cur ?? [], now))
  const byModel = await $.store.get('modelPrompts')
  if (isRecord(byModel)) await update($, modelPromptsA, cur => mergeModelPrompts(byModel, cur ?? {}, now))
  const spent = await $.store.get('spend')
  if (Array.isArray(spent)) await update($, spendA, cur => mergeSpend(spent as PaceSpend[], cur ?? [], now))
  await update($, nowA, () => now)
  // The minute's read of the other harnesses' feeds is this tick's, whenever the last one was: the drawings only read it
  await refreshLine($, now, true)
}

/** Every 15 seconds while the cache is warm: move its timer, and let warm mode act before it lapses */
export async function cacheTick($: Engine): Promise<void> {
  const c = await read($, cacheA)
  const now = await $.clock.now()
  if (!c || (now - c.at) / 1000 > ttlSeconds(c.ttl) + 15) return
  await update($, nowA, () => now)
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  const mode = warmModeFor({ onPace: prefs.onPace ?? false, warm: prefs.warm ?? 'off' }, { cache: c })
  const act = warmAction({ mode, cache: c, now, working: feedSt.working, actions: feedSt.warmActions, lastFor: feedSt.warmFor })
  if (!act) return
  feedSt.warmActions += 1
  feedSt.warmFor = c.at
  if (act === 'compact') {
    $.ui.toast('pace: compacting to keep the cache warm')
    await $.command.run({ command: 'compact' })
    return
  }
  // A fork reads the conversation's cached prefix, which restarts its TTL, and leaves the conversation as it was
  const r = await $.model.fork({ prompt: 'Reply with the single word: ok' })
  if (!r.isAnswered) return
  await update($, cacheA, cur => (cur ? { ...cur, at: now } : cur))
  feedSt.warmFor = now
  $.ui.toast('pace: pinged the cache to keep it warm')
}

export async function load($: Engine): Promise<void> {
  // The shared prefs, and this session's own modes: never another session's
  const prefs = prefsFrom(await $.store.get('prefs'), await $.store.get(sessionKey(feedSt.spendId)))
  await update($, prefsA, () => prefs)
  try { await forgetOldSessions($) } catch { /* old sessions are forgotten at the next load */ }
  const ttl = await $.store.get('ttl')
  if (ttl === '5m' || ttl === '1h') await update($, ttlA, () => ttl)
  const prices = await $.store.get('prices')
  if (Array.isArray(prices)) await update($, pricesA, () => prices.filter((p): p is number => typeof p === 'number'))
  await tick($)
  const auto = (await read($, prefsA))?.auto
  const until = auto?.heldUntil ?? auto?.waitingUntil
  if (until != null) await holdUntil($, until)
  // A wait and a Check that were under way when the module unloaded are armed and run again, so no wake is lost to the unload
  if (auto && (auto.run?.wait || auto.run?.check)) {
    const r = await runnerOf($)
    const { effects, events } = rearm(r.state(), await $.clock.now())
    await runEffects(r.state(), effects.filter(x => x.kind !== 'arm'), hostFor($))
    for (const e of events) await r.dispatch(e)
  }
}

/** Other sessions' modes a month after they last changed them: a session ends without saying so */
export async function forgetOldSessions($: Engine): Promise<void> {
  const now = await $.clock.now()
  for (const key of await $.store.keys()) {
    if (isSessionKey(key) && key !== sessionKey(feedSt.spendId) && isStale(await $.store.get(key), now)) await $.store.delete(key)
  }
}

export async function setPrefs($: Engine, fn: (p: PacePrefs) => PacePrefs): Promise<void> {
  await update($, prefsA, p => fn(p ?? DEFAULT_PREFS))
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  await $.store.set('prefs', sharedOf(prefs))
  await $.store.set(sessionKey(feedSt.spendId), sessionOf(prefs, await $.clock.now()))
  await refreshLine($)
}

/** Says each warning once per window across every session: a toast, and a notification for a terminal in the background */
export async function announce($: Engine, snap: PaceSnapshot): Promise<void> {
  const alerts = alertsOf(snap)
  if (!alerts.length) return
  const said = await $.store.get('alerted')
  const seen = new Set<string>(Array.isArray(said) ? (said as string[]) : [])
  const fresh = alerts.filter(a => !seen.has(a.id))
  if (!fresh.length) return
  for (const a of fresh) seen.add(a.id)
  await $.store.set('alerted', [...seen].slice(-200))
  for (const a of fresh) await tell($, a.text)
}

/** Something the person should hear though they may be away: a toast, and a notification */
export async function tell($: Engine, text: string): Promise<void> {
  $.ui.toast(`pace: ${text}`)
  try { await $.ui.notify(text, { title: 'pace' }) } catch { /* the toast above already told the person; the system notification is extra */ }
}
