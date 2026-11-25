// pace: rate-limit pacing for Claude Code in the terminal, inspired by weektoken
// (https://github.com/3dnow/claude-mods/tree/main/weektoken).
//
//   · A band above the prompt: the 5-hour and the weekly bar, each with its status and the rate against what that
//     quota can afford, then the prompt cache's timer with the next prompt's cost. The `placement` option draws it
//     there, or writes one row of it in ANSI to ~/.claude/pace-row.txt for a status-line command to print.
//   · A status-line entry with the same figures in a few words.
//   · /pace draws every quota as a burn-up chart, the rate, the cache and suggestions: inside tmux, the viewer
//     (bin/viewer.ts) in a split beside Claude; elsewhere, a pane here, docked beside a fullscreen transcript.
//     /pace window opens the viewer in a macOS terminal window of its own instead.
//   · Warm mode (/pace warm compact | ping) keeps an idle cache from lapsing.
//   Data: the session's own rate limits, context and cost (after every reply), Claude Code's usage cache in
//   ~/.claude.json, and Anthropic's usage endpoint through Claude Code's own login for per-model quotas.
//   What is drawn is built in view.ts from model.ts; this module keeps the data and the hooks.

import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface as Engine, Register, RenderElement, RenderInput, TextProps } from 'claude-code'

import type { Pace, PaceAuto, PacePolicy, PaceCacheInfo, PaceCacheTtl, PaceGear, PaceSnapshot, PacePrefs, PaceReading, PaceSample, PaceSpend, PaceUltra, PaceWarmMode } from '../types'
import { alertsOf } from '../core/alerts.ts'
import { AUTO_TURNS, commandOf, DEFAULT_PLAN, ULTRA_TURNS, USAGE, type PaceCommand } from '../core/command.ts'
import { hostModeOf, type HostMode } from '../core/spawn.ts'
import { CHECK_FAILS, QUIET_REVIEWS, REVIEW_EVERY, resolvePlan, recallRun, guardPlanText, lacksOf, planEditDenied, planFacts, planMoved, planState, underway, type PlanState, CHECK_TAIL_CHARS, checkEnd, engineRunHost, newHostState, type RunEngine, route, ACTIVITY_WHERE, callOf, clearedBy, idle, markerEvents, NO_RUN, rearm, runEffects, runner, TOOLS, autoOfRun, runOfAuto, roomRunOf, type Runner, type Run, type RunEvent, type RunHost, liveOf, answerQuestions, askedAbout, HANDOFF_FILE, ignoreText, neverAnswerMessage, protocol, effortFor, upkeep, warmModeFor, isReviewer, mainModelFor, notchName, requestModel, spawnAllowed, startingGear, subagentModelFor, fanoutPrompt, ultraProtocol, type Host, type PaceAction, type Surface, BOARD_TOOLS, boardCallOf, isBoardTool, boardtools, board as boards, type BoardToolCall } from '../core/api.ts'
import { accountId, numbered, type Accounts } from '../core/account.ts'
import { FEED_STALE, FEEDS_DIR, feedFile, feedOf as parseFeed, type PaceFeed } from '../core/host.ts'
import { checkpointDays, checkpointFrom, checkpointOf, expiredDays, headLine, History, LOG_DIR, logDays, logFile, logText, parseLog, slimSnapshot, type LogEntry, type LogEvent, type LogHead } from '../core/log.ts'
import { pooled } from '../core/meter.ts'
import { repoOfGitDir } from '../core/dims.ts'
import { splitKeyOf } from '../core/viewspec.ts'
import { commandLine, focusCommands, killPaneCommand, listPanesCommand, paneExistsCommand, paneOfEnv, parsePanes, setOptionCommand, splitCommand, VIEW_OPTION, viewPaneOf } from '../core/tmux.ts'
import { ACCOUNTS_FILE, KEY_FILE, keysFile, planFeedFile, ROW_FILE, stateFile, viewFile } from './files.ts'
import { isSessionKey, isStale, prefsFrom, sessionKey, sessionOf, sharedOf } from '../core/prefs.ts'
import { addPrice, priceOf, replyEquivalents, ttlSeconds, warmAction } from '../core/cache.ts'
import { snapshotOf, type Snapshot } from '../core/model.ts'
import * as Q from '../core/quota.ts'
import { parseClaudeJson, parseUsage } from './usage.ts'
import { namedChecks, type Check } from '../core/checks.ts'
import { BOARD_FILE, isJsonPlan, PLAN_FILE, PREV_SUFFIX, resolveFrom } from '../core/paths.ts'
import { sealedState, sealedText } from '../core/sealedfile.ts'
import { checkArgv, checkStart, confinedArgv } from '../core/checkrun.ts'
import { clampGear, policyStart, type PolicyStart } from '../core/policy.ts'
import { coldAt, roomOf, type Room } from '../core/throttle.ts'
import { statusText } from '../core/status.ts'
import { nowRow, type PlanFeed } from '../core/timeline.ts'
import { mergeModelPrompts, mergePrompts } from '../core/rate.ts'
import { addSpend, mergeSpend, spendModel } from '../core/spend.ts'
import { bandLines, fittedLayout, paneLayout, lineText, pairWidth, paneLines, picked, planLines, press, sideBySide, splitParts, statusRow, toAnsi, type Feed, type Seg, type UiState } from '../core/view.ts'

const PANE = 'pace'
/** The plan `/pace auto` works through when it is given none */
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const MIN = 60_000
const DEFAULT_PREFS: PacePrefs = { band: true, line: true, warm: 'off' }

const samplesA = atom({ plugin: 'pace', key: 'samples' } as const, [] as PaceSample[])
const promptsA = atom({ plugin: 'pace', key: 'prompts' } as const, [] as number[])
const modelPromptsA = atom({ plugin: 'pace', key: 'modelPrompts' } as const, {} as Record<string, number[]>)
const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)
const nowA = atom({ plugin: 'pace', key: 'now' } as const, 0)
/** Until when `/pace ultra preview` plays push on the band; 0 when it does not */
const previewA = atom({ plugin: 'pace', key: 'preview' } as const, 0)
const cacheA = atom({ plugin: 'pace', key: 'cache' } as const, null as PaceCacheInfo | null)
const ttlA = atom({ plugin: 'pace', key: 'ttl' } as const, '1h' as PaceCacheTtl)
/** The model the session runs on, '' until it is known: it picks the weeks the band shows */
const modelA = atom({ plugin: 'pace', key: 'model' } as const, '')
const pricesA = atom({ plugin: 'pace', key: 'prices' } as const, [] as number[])
const spendA = atom({ plugin: 'pace', key: 'spend' } as const, [] as PaceSpend[])
const splitUiA = atom({ plugin: 'pace', key: 'splitUi' } as const, {} as UiState)

// ======================================================================
// Drawing
// ======================================================================

const toText = (T: ElementConstructor<TextProps>, segs: readonly Seg[]): RenderElement[] =>
  segs.map(s => (s.dim ? <T dimColor bold={s.bold}>{s.t}</T> : <T color={s.color} bold={s.bold}>{s.t}</T>))

/** The other live feeds as last read: the harnesses on this session's quota pool into its snapshot, which a drawing reads and never refreshes */
let shared: { at: number; feeds: PaceFeed[] } = { at: -Infinity, feeds: [] }

/** The read under way, so a tick and a turn's end that ask together read once */
let sharing: Promise<void> | null = null

/**
 * Reads the other harnesses' feeds, the account and the log into `shared`, off the drawing: at most once a minute, `force`
 * for the minute's tick and `/pace refresh`, which read again whatever the last read was. A drawing never calls this: it
 * draws what was read, so a render makes no file call.
 */
function refreshShared($: Engine, now: number, force = false): Promise<void> {
  if (!force && now - shared.at < MIN) return Promise.resolve()
  return (sharing ??= readShared($, now).finally(() => { sharing = null }))
}

async function readShared($: Engine, now: number): Promise<void> {
  const home = await homeOf($)
  if (!home) return
  await accountOf($, home, now)
  // Pruning runs at the session's start; a session that outlives its day prunes on the next day's first read
  await prune($, home, now)
  const dir = `${home}/${FEEDS_DIR}`
  const own = feedFile('claude', spendId).split('/').pop()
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
  shared = { at: now, feeds: history.hydrate(all, now).filter(f => f.at >= now - FEED_STALE) }
}

/** Each feed file as last parsed: parsed again only once its size or time changed (a host listing neither, always) */
const feedCache = new Map<string, { size: number; mtimeMs: number; feed: PaceFeed | null }>()

async function feedAt($: Engine, path: string, e: { size: number; mtimeMs: number }): Promise<PaceFeed | null> {
  const known = feedCache.get(path)
  if (known && e.size && known.size === e.size && known.mtimeMs === e.mtimeMs) return known.feed
  const feed = parseFeed(String(await $.fs.read(path).catch(() => '')))
  feedCache.set(path, { size: e.size, mtimeMs: e.mtimeMs, feed })
  return feed
}

/** The history of every quota (core/log.ts), worked out only where it changed */
const history = new History()
/** Each open day's file: how much of it was read, up to its last whole line, and the header in force there */
const logRead = new Map<string, { length: number; head: LogHead | null }>()
/** The finished days read whole, from their checkpoint or their files */
const logDone = new Set<string>()

/** Reads what the log added since the last read into the history: a finished day from its checkpoint, once */
async function readLog($: Engine, home: string, now: number): Promise<void> {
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
const CHECKPOINT = 'checkpoint.json'

/** The day pruning last ran on, in this process */
let prunedOn = ''

/**
 * Once a day (core/log.ts, ADR 0025): folds each finished day into a checkpoint kept for good (again where one has no
 * activity yet), deletes a day's raw lines once it is past nine days, and the feeds not written for eight days
 */
async function prune($: Engine, home: string, now: number): Promise<void> {
  const today = new Date(now).toISOString().slice(0, 10)
  if (prunedOn === today) return
  prunedOn = today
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

/** The session's folder's repo, as git says it, asked once (a worktree's is the repo it belongs to); null outside git */
let repoAsked: { cwd: string; repo: string | null } | null = null

async function repoOfCwd($: Engine): Promise<string | null> {
  if (!cwd) return null
  if (repoAsked?.cwd !== cwd) {
    const r = await $.process.run(['git', '-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => null)
    repoAsked = { cwd, repo: r?.exitCode === 0 ? repoOfGitDir(r.stdout) : null }
  }
  return repoAsked.repo
}

/** The branch checked out in the session's folder (the commit when detached); null outside git */
async function branchOf($: Engine): Promise<string | null> {
  if (!cwd) return null
  const r = await $.process.run(['git', '-C', cwd, 'symbolic-ref', '-q', '--short', 'HEAD']).catch(() => null)
  if (r?.exitCode === 0 && r.stdout.trim()) return r.stdout.trim()
  const head = await $.process.run(['git', '-C', cwd, 'rev-parse', 'HEAD']).catch(() => null)
  return head?.exitCode === 0 && head.stdout.trim() ? head.stdout.trim() : null
}

/** This session's log as written so far today: its path, its text, the header in force at its end */
let ownLog: { path: string; text: string; head: string | null } | null = null

/**
 * Appends this session's events to its log. Claude Code's files are written whole, so the day's text is kept and
 * written again with the new lines after it: a reader never sees a line change
 */
async function logEvents($: Engine, events: readonly LogEvent[], now: number): Promise<void> {
  if (!events.length) return
  const home = await homeOf($)
  if (!home) return
  const account = await accountOf($, home)
  const path = `${home}/${logFile('claude', spendId, now)}`
  if (ownLog?.path !== path) {
    const read = String(await $.fs.read(path).catch(() => ''))
    // A line cut short when a write was stopped is left out, so the next one starts on its own line
    const text = read.slice(0, read.lastIndexOf('\n') + 1)
    const head = parseLog(text, null).head
    ownLog = { path, text, head: head ? headLine(head) : null }
  }
  const repo = await repoOfCwd($)
  const { text, head } = logText({ provider: 'claude', ...(account ? { account } : {}), session: spendId, host: 'claude', ...(cwd ? { cwd } : {}), ...(repo ? { repo } : {}) }, events, ownLog.head)
  ownLog = { path, text: ownLog.text + text, head }
  await $.fs.write(path, ownLog.text)
}

/** The session's snapshot with the feeds read so far pooled into it: it reads no file, so a drawing may ask for it (`refreshShared` reads) */
async function snapshot($: Engine, at?: number): Promise<Snapshot> {
  const now = at ?? (await $.clock.now())
  return pooled(await ownSnapshot($), shared.feeds, { provider: 'claude', ...(accountCache ? { account: accountCache.id } : {}) }, { host: 'claude', session: spendId }, now)
}

/** This session's snapshot from Claude Code's own store, before the other harnesses on its quota join it */
async function ownSnapshot($: Engine): Promise<Snapshot> {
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

/** What `/pace ultra preview` draws the band with where no ultra run is at work: a run in push */
const PREVIEW_RUN: PaceAuto = {
  plan: 'preview', turns: 1, max: 1,
  ultra: {
    goal: 'preview', check: null, phase: 'work', sinceReview: 0, quietReviews: 0, checkFails: 0,
    models: { floor: 'sonnet', ceiling: 'opus' }, headroomStreak: 0,
    gear: { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true },
  },
}

function drawBand($: Engine, e: RenderInput<'AbovePrompt'>, snap: Snapshot, now: number, preview = false): RenderElement {
  // A preview plays push over the band, unless an ultra run is at work to show for itself
  const working = (a: PaceAuto | null | undefined) => a?.ultra && !a.paused && a.heldUntil == null
  const s = preview && !working(snap.auto) ? { ...snap, auto: PREVIEW_RUN } : snap
  const els = $.ui.resolve(e)
  const { Box, Text } = els
  const Client = 'Client' in els ? els.Client : undefined
  const lines = bandLines(s, now, e.props.bodyColumns ?? 100)
  // Animated where the surface runs surface modules; drawn still elsewhere
  // An ultra run at work powers the animation up by its gear
  const a = s.auto
  const ultra = a?.ultra && working(a) ? (preview ? 'push' : notchName(a.ultra.gear)) : undefined
  if (Client) return <Client key="pace-band" module="./band-client.tsx" props={{ lines, ...(ultra ? { ultra } : {}) }} />
  return (
    <Box key="pace-band" flexDirection="column">
      {lines.map((segs, i) => <Text key={`pace-line-${i}`} wrap="truncate-end">{toText(Text, segs)}</Text>)}
    </Box>
  )
}


function drawPane($: Engine, e: RenderInput<'Pane'>, s: Snapshot, prefs: PacePrefs, now: number): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const cols = e.props.bodyColumns ?? 60
  const rows = e.props.scroll?.bodyRows
  const layout = e.props.placement === 'dock' && rows ? fittedLayout(s, now, cols, rows, prefs) : paneLayout(cols, prefs)
  const lines = paneLines(s, now, layout)
  return (
    <Box flexDirection="column">
      {lines.map((segs, i) => <Text key={`l-${i}`} wrap="truncate-end">{segs.length ? toText(Text, segs) : ' '}</Text>)}
    </Box>
  )
}

/** Rows of the split's command bar are led by what they hold, padded to line the buttons up */
const BAR_LEAD = 6

/**
 * The split in a pane, on a surface that draws native buttons and fields: the window's command bar as buttons with
 * its keys as hotkeys, the plan picker as a list and a path field, the body under them for the pane to scroll
 */
async function drawSplit($: Engine, e: RenderInput<'Pane'>, f: Feed, now: number): Promise<RenderElement> {
  const els = $.ui.resolve(e)
  if (!('Input' in els) || !('Select' in els)) return drawPane($, e, f, (await read($, prefsA)) ?? DEFAULT_PREFS, now)
  const { Box, Text, Button, Input, Select } = els
  const Svg = 'Svg' in els ? els.Svg : undefined
  const cols = e.props.bodyColumns ?? 100
  const ui = (await read($, splitUiA)) ?? {}
  const p = splitParts(f, now, cols, e.props.scroll?.bodyRows ?? 40, ui, !!Svg)
  const act = async (a: { ui: UiState; send?: string }) => {
    await update($, splitUiA, () => a.ui)
    if (a.send) say($, await paceCommand($, a.send, cols))
  }
  // In the monospace face: the desktop draws text proportional, and the charts and columns are laid out in cells
  const lines = (list: readonly Seg[][], key: string) =>
    list.map((segs, i) => {
      const pic = segs[0]?.svg
      if (pic && Svg) return <Svg key={`${key}-${i}`} source={pic.source} alt={pic.alt} height={pic.height} />
      return <Text key={`${key}-${i}`} mono wrap="truncate-end">{segs.length ? toText(Text, segs) : ' '}</Text>
    })
  const picker = (
    <Box key="pace-picker" flexDirection="row" flexWrap="wrap" columnGap={2}>
      <Text bold>{p.picking ?? ''}</Text>
      {p.known.length ? <Select key="pace-pick" options={p.known.map(value => ({ value }))} onSelect={v => act(picked(ui, v))} /> : null}
      <Input key="pace-path" placeholder="a plan file's path" submitLabel={ui.picking === 'plan' ? 'show' : 'start'} autoFocus onSubmit={v => act(picked(ui, v))} />
      <Button key="pace-cancel" label="cancel" onPress={() => act({ ui: {} })} />
    </Box>
  )
  const bar = p.bar.map(row => (
    <Box key={`pace-bar-${row.lead}`} flexDirection="row" flexWrap="wrap" columnGap={1}>
      <Text dimColor>{row.lead.padEnd(BAR_LEAD)}</Text>
      {row.buttons.length
        ? row.buttons.map(b => <Button key={`pace-${b.key}`} label={b.label} hotkey={b.key} {...(b.on || b.warn ? { variant: 'primary' as const } : {})} onPress={() => act(press(ui, b.key, f))} />)
        : <Text dimColor>nothing</Text>}
    </Box>
  ))
  return (
    <Box flexDirection="column">
      {lines(p.above, 'above')}
      {p.picking ? picker : bar}
      <Text> </Text>
      {lines(p.body, 'body')}
    </Box>
  )
}

// ======================================================================
// Data
// ======================================================================

type RateLimitLike = { kind: string; percentUsed: number; resetsAt?: string }

const WARM_NEXT: Record<PaceWarmMode, PaceWarmMode> = { off: 'ping', ping: 'compact', compact: 'off' }
/** Columns the status-line row is laid out for: the command is not told the terminal's width */
const ROW_COLS = 120
/** Samples the window gets: its charts show current windows, a week at most */
const STATE_SPAN = 8 * 24 * 60 * MIN

let placement: 'above' | 'status' = 'above'
let ttlOption: 'auto' | PaceCacheTtl = 'auto'
let terminalApp = 'Terminal'
/** The status-line entry last said; null until this load says one, since the engine keeps an entry across a hot reload */
let lastLine: string | undefined | null = null
let lastRow: string | undefined
let lastState: string | undefined
/** The host feed last written, without its time, and when: rewritten when it changes, and each minute to stay live */
let lastFeed: string | undefined
let lastFeedAt = 0
/** The window was opened from this session: keep its state file current */
let feeding = false
/** The last window key handled, by its id (the time it was pressed) */
let lastKey = 0
let keysTimer: { cancel: () => void } | undefined
let lastFetch = 0
let lastFetchPrompt = 0
/** A turn is running: warm mode waits */
let working = false
/** What the engine said was still in flight when the turn stopped (`classic.Stop`): scripts, shells, subagents, monitors and crons */
let inFlight: string | undefined
/** Warm-mode actions since the person's last prompt, and the reply it last acted on */
let warmActions = 0
let warmFor: number | null = null
let timers: { cancel: () => void }[] = []
/** The session's cost when it was last measured, which the next reply's cost is counted from */
let lastUsd: number | null = null
/** The models that answered requests since the last cost reading, the subagents' included: whose the next dollars are */
let answered: string[] = []
/** This session's own name in the shared spend: a reload counts on from the ledger under it, never twice */
let spendId = ''
/** Where the session is drawn: the terminal, or an app that draws the split in a pane */
let surface = 'terminal'

/** HOME and the tmux pane do not change under a session: asked once, at its start (null: not asked yet) */
let homeDir: string | undefined | null = null
let terminalId: string | undefined | null = null
const homeOf = async ($: Engine): Promise<string | undefined> => (homeDir === null ? (homeDir = await $.env.get('HOME')) : homeDir)
/** The tmux pane the session runs in, the feed's terminal; none outside tmux */
const terminalOf = async ($: Engine): Promise<string | undefined> => (terminalId === null ? (terminalId = paneOfEnv(await $.env.get('TMUX_PANE'))) : terminalId)

/** What `$.pace.snapshot()` answers: kept here, since the noun has no `$` of its own to read the state through */
let published: PaceSnapshot | undefined
const EMPTY: Snapshot = { samples: [], prompts: [], cache: null }

/**
 * The status-line entry, the status-line row, the window's state and `$.pace`'s snapshot, each written only when it changed,
 * from the other harnesses' feeds read again if the last read is over a minute old (`force`: whatever it was)
 */
async function refreshLine($: Engine, at?: number, force = false): Promise<void> {
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  const now = at ?? (await $.clock.now())
  await refreshShared($, now, force)
  const s = await snapshot($, now)
  published = snapshotOf(s, now)
  try { await announce($, published) } catch {}
  const text = prefs.line ? lineText(s, now) : undefined
  try { await refreshRow($, s, prefs, now) } catch {}
  try { await writeState($, s, now) } catch {}
  try { await writeFeed($, s, now) } catch {}
  if (text === lastLine) return
  lastLine = text
  $.ui.status(text)
}

/** The row the status line prints: the band in ANSI under placement `status`, empty otherwise so the row disappears */
async function refreshRow($: Engine, s: Snapshot, prefs: PacePrefs, now: number): Promise<void> {
  const text = placement === 'status' && prefs.band ? toAnsi(statusRow(s, now, ROW_COLS)) : ''
  if (text === lastRow) return
  const home = await homeOf($)
  if (!home) return
  await $.fs.write(`${home}/${ROW_FILE}`, text)
  lastRow = text
}

/** What the split draws: the snapshot, its samples cut to the last week, when it was taken, and the plan's steps */
async function feedOf($: Engine, s: Snapshot, now: number): Promise<Feed> {
  const shown = await shownPlans($)
  const timelines = await Promise.all(shown.map(async ({ plan, auto }) => {
    const steps = underway((await planState(planIO($), plan)).steps, auto != null && !auto.paused)
    return steps.length ? { name: plan, steps } : undefined
  }))
  const [plan, also] = timelines
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  const feed: Feed = {
    ...s, samples: s.samples.filter(x => x.at >= now - STATE_SPAN), at: now,
    ...(plan ? { plan } : {}), ...(also ? { also } : {}),
    prefs: { band: prefs.band, line: prefs.line },
    known: [...new Set([DEFAULT_PLAN, ...(s.auto ? [s.auto.plan] : []), ...shown.map(x => x.plan)])],
    ...(lastNotice ? { notice: lastNotice } : {}),
  }
  return feed
}

/** Writes the window's feed while a window or split is open */
async function writeState($: Engine, s: Snapshot, now: number): Promise<void> {
  if (!feeding) return
  const text = JSON.stringify(await feedOf($, s, now))
  if (text === lastState) return
  const home = await homeOf($)
  if (!home) return
  await $.fs.write(`${home}/${stateFile(spendId)}`, text)
  lastState = text
}

/** Writes this session's host feed, for the band beside other hosts and the fleet: aside, then moved into place */
/** The account this session's feed names, worked out once per email; undefined signed out */
let accountCache: { email: string; id: string } | undefined

/**
 * The account Claude Code is signed in with (.agents/decisions/0017-quota-is-provider-and-account.md): the email in
 * ~/.claude.json hashed under pace's key (core/account.ts), the key made on first use, the account numbered as
 * first seen. No email is written
 */
/** The account as last read, and when: ~/.claude.json is read at most once a minute, not by every feed, tick and snapshot */
let accountSeen: { at: number; id: string | undefined } | undefined

async function accountOf($: Engine, home: string, now?: number): Promise<string | undefined> {
  if (now !== undefined && accountSeen && now - accountSeen.at < MIN && now >= accountSeen.at) return accountSeen.id
  const id = await readAccount($, home)
  if (now !== undefined) accountSeen = { at: now, id }
  return id
}

async function readAccount($: Engine, home: string): Promise<string | undefined> {
  const root = await $.fs.read(`${home}/.claude.json`).then(t => JSON.parse(String(t)) as { oauthAccount?: { emailAddress?: unknown } }).catch(() => null)
  const email = root?.oauthAccount?.emailAddress
  if (typeof email !== 'string' || !email.includes('@')) return undefined
  if (accountCache?.email === email) return accountCache.id
  const keyPath = `${home}/${KEY_FILE}`
  let key = String(await $.fs.read(keyPath).catch(() => '')).trim()
  if (!/^[0-9a-f]{64}$/.test(key)) {
    key = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('')
    await $.fs.write(keyPath, key)
    await $.process.run(['/bin/chmod', '600', keyPath]).catch(() => null)
  }
  const id = accountId(email, key)
  const accountsPath = `${home}/${ACCOUNTS_FILE}`
  const before = await $.fs.read(accountsPath).then(t => JSON.parse(String(t)) as Accounts).catch((): Accounts => ({}))
  const after = numbered(before && typeof before === 'object' ? before : {}, 'claude', id)
  if (after !== before) await $.fs.write(accountsPath, JSON.stringify(after))
  accountCache = { email, id }
  return id
}

async function writeFeed($: Engine, s: Snapshot, now: number): Promise<void> {
  const terminal = await terminalOf($)
  const home = await homeOf($)
  if (!home) return
  const account = await accountOf($, home, now)
  const feed: Omit<PaceFeed, 'at'> = {
    version: 1, host: 'claude', provider: 'claude', ...(account ? { account } : {}), session: spendId,
    ...(terminal ? { terminal } : {}),
    ...(s.model ? { model: s.model } : {}),
    cwd,
    // Its history is in its log (core/log.ts)
    snapshot: slimSnapshot(s),
    ...(s.cache ? { context: { tokens: s.cache.tokens, window: s.cache.window } } : {}),
  }
  const text = JSON.stringify(feed)
  if (text === lastFeed && now - lastFeedAt < MIN) return
  const path = `${home}/${feedFile('claude', spendId)}`
  await $.fs.write(`${path}.tmp`, JSON.stringify({ ...feed, at: now }))
  await $.process.run(['/bin/mv', `${path}.tmp`, path])
  lastFeed = text
  lastFeedAt = now
}

/** Node on the PATH, which runs the viewers; empty when there is none */
async function nodeOf($: Engine): Promise<string> {
  const which = await $.process.run(['/usr/bin/which', 'node'])
  return which.exitCode === 0 ? which.stdout.trim() : ''
}

/** Starts feeding the viewer and writes the script that runs it; undefined where that cannot be done (no node) */
async function viewerScript($: Engine): Promise<string | undefined> {
  const home = await homeOf($)
  if (!home) return undefined
  feeding = true
  lastState = undefined
  lastKey = await $.clock.now()
  if (!keysTimer) {
    const t = $.clock.every(2000, () => { void readKeys($).catch(() => {}) })
    keysTimer = t
    timers.push(t)
  }
  const now = await $.clock.now()
  await refreshShared($, now)
  await writeState($, await snapshot($, now), now)
  const node = await nodeOf($)
  if (!node) return undefined
  const script = `${home}/${viewFile(spendId)}`
  await $.fs.write(script, [
    '#!/bin/sh',
    "printf '\\033]0;Pace\\007'",
    `exec ${commandLine([node, `${$.plugin.root}/bin/viewer.ts`, `${home}/${stateFile(spendId)}`, `${home}/${keysFile(spendId)}`])}`,
    '',
  ].join('\n'))
  if ((await $.process.run(['chmod', '+x', script])).exitCode !== 0) return undefined
  return script
}

/** Opens the viewer in a terminal window of its own; false where that cannot be done (not macOS, no node) */
async function openWindow($: Engine): Promise<boolean> {
  const script = await viewerScript($)
  return !!script && (await $.process.run(['open', '-a', terminalApp, script])).exitCode === 0
}

/** The tmux pane the viewer runs in, while it lives */
let splitPane: string | undefined

/** Whether Claude runs inside tmux, which can split its window */
const inTmux = async ($: Engine) => !!(await $.env.get('TMUX'))

/** The tmux pane already showing the view with `key`, found by its `@pace_view`; none where there is none or tmux cannot say */
async function viewPane($: Engine, key: string): Promise<string | undefined> {
  const r = await $.process.run(listPanesCommand()).catch(() => null)
  return r?.exitCode === 0 ? viewPaneOf(parsePanes(r.stdout), key)?.id : undefined
}

/** A pane brought to the front: its window, the pane and the client, each tried and none required */
async function focusPane($: Engine, pane: string): Promise<void> {
  for (const argv of focusCommands(pane)) await $.process.run(argv).catch(() => null)
}

/** A split of the view `key`, its new pane marked with the key so the next /pace finds it; the pane's id, or null where tmux refused the split */
async function openMarked($: Engine, key: string, split: Parameters<typeof splitCommand>[0]): Promise<string | null> {
  const r = await $.process.run(splitCommand({ ...split, print: true }))
  if (r.exitCode !== 0) return null
  const pane = r.stdout.trim()
  if (pane) await $.process.run(setOptionCommand(pane, VIEW_OPTION, key)).catch(() => null)
  return pane
}

/** Opens the viewer in a tmux split beside Claude, or finds the one open and focuses it; false outside tmux or where that fails */
async function openSplit($: Engine): Promise<'opened' | 'open' | false> {
  if (!(await inTmux($))) return false
  const key = splitKeyOf('pane', spendId)
  const open = await viewPane($, key)
  if (open) {
    splitPane = open
    await focusPane($, open)
    return 'open'
  }
  const script = await viewerScript($)
  if (!script) return false
  const pane = await openMarked($, key, { direction: 'right', detached: true, size: '45%', beside: await $.env.get('TMUX_PANE'), run: script })
  if (pane === null) return false
  splitPane = pane || undefined
  return 'opened'
}

/** The last answer a command from the window got, for its feed */
let lastNotice: { id: number; text: string; at: number } | undefined

/**
 * A button pressed in the window: any `/pace` argument, run as the command would be and answered in the feed;
 * `warm` alone steps warm mode off → compact → ping. Each handled once.
 */
async function readKeys($: Engine): Promise<void> {
  const home = await homeOf($)
  const path = `${home}/${keysFile(spendId)}`
  if (!home || !(await $.fs.exists(path))) return
  const k = JSON.parse(await $.fs.read(path)) as { id?: unknown; cmd?: unknown }
  if (typeof k.id !== 'number' || k.id <= lastKey || typeof k.cmd !== 'string') return
  lastKey = k.id
  if (k.cmd === 'warm') {
    await setPrefs($, p => ({ ...p, warm: WARM_NEXT[p.warm ?? 'off'] }))
    warmActions = 0
    return
  }
  const text = await paceCommand($, k.cmd, 80)
  lastNotice = { id: k.id, text, at: await $.clock.now() }
  await refreshLine($)
}

/** Every source read again: the session's limits, Claude Code's usage cache and the usage endpoint */
async function refreshAll($: Engine): Promise<boolean> {
  try { await recordRateLimits($, (await $.session.usage()).rateLimits) } catch {}
  try { await sampleCache($) } catch {}
  let ok = false
  try { ok = await sampleUsageApi($) } catch {}
  await tick($)
  return ok
}

async function persistSamples($: Engine): Promise<void> {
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

async function addSample($: Engine, s: PaceSample): Promise<void> {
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

async function recordRateLimits($: Engine, list: readonly RateLimitLike[] | undefined): Promise<void> {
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
  if (said === lastLimits) return
  lastLimits = said
  await addSample($, { at: await $.clock.now(), quotas })
}

/** The session's own limits as it last recorded them */
let lastLimits = ''

/** An account-wide reading: per-model quotas always; 5-hour / 7-day only when the session has none from the last 10 minutes */
async function addFresh($: Engine, s: PaceSample): Promise<void> {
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

async function sampleCache($: Engine): Promise<void> {
  const home = await homeOf($)
  if (!home) return
  const path = `${home}/.claude.json`
  if (!(await $.fs.exists(path))) return
  const s = parseClaudeJson(await $.fs.read(path), await $.clock.now())
  if (s) await addFresh($, s)
}

/** Fresh figures from the endpoint `/usage` reads, sent with Claude Code's own login; the mod never sees the credential */
async function sampleUsageApi($: Engine): Promise<boolean> {
  const auth = await $.session.authorize()
  if (!auth?.handle || auth.kind !== 'bearer') return false
  const r = await $.http.fetch(USAGE_URL, { auth: auth.handle, headers: { 'anthropic-beta': 'oauth-2025-04-20' } })
  if (!r.ok) return false
  const quotas = parseUsage(JSON.parse(r.text))
  if (!Object.keys(quotas).length) return false
  lastFetch = await $.clock.now()
  await addFresh($, { at: lastFetch, quotas })
  return true
}

/** What this session just spent, added to the shared spend: the store's copy merged in first, so no session's is lost */
async function recordSpend($: Engine, usd: number): Promise<void> {
  const now = await $.clock.now()
  const stored = await $.store.get('spend')
  const model = spendModel(answered, await modelOf($))
  const mine = addSpend((await read($, spendA)) ?? [], spendId, now, usd, now, model)
  answered = []
  if (usd > 0) await logEvents($, [{ at: now, usd, ...(model ? { model } : {}) }], now)
  const merged = mergeSpend(Array.isArray(stored) ? (stored as PaceSpend[]) : [], mine, now)
  await $.store.set('spend', merged)
  await update($, spendA, () => merged)
}

/** A turn's tokens to the log, with the model that answered; Claude Code says no reasoning apart from the output */
async function recordTokens($: Engine, u: { model: string; input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number } | undefined): Promise<void> {
  if (!u) return
  const tokens = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, reasoning: 0 }
  if (!tokens.input && !tokens.output && !tokens.cacheRead && !tokens.cacheWrite) return
  const now = await $.clock.now()
  await logEvents($, [{ at: now, tokens, ...(u.model ? { model: u.model } : {}) }], now)
}

async function recordPrompt($: Engine): Promise<void> {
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

const isRecord = (v: unknown): v is Record<string, number[]> => typeof v === 'object' && v != null && !Array.isArray(v)

/** The last reply's context starts the cache's timer; none (after /clear or a compaction) clears it. `usd` is what the reply cost, which prices it */
async function recordContext($: Engine, tokens: number | undefined, window: number, usd?: number): Promise<void> {
  const now = await $.clock.now()
  const ttl = ttlOption === 'auto' ? ((await read($, ttlA)) ?? '1h') : ttlOption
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
async function tick($: Engine): Promise<void> {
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
async function cacheTick($: Engine): Promise<void> {
  const c = await read($, cacheA)
  const now = await $.clock.now()
  if (!c || (now - c.at) / 1000 > ttlSeconds(c.ttl) + 15) return
  await update($, nowA, () => now)
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  const mode = warmModeFor({ onPace: prefs.onPace ?? false, warm: prefs.warm ?? 'off' }, { cache: c })
  const act = warmAction({ mode, cache: c, now, working, actions: warmActions, lastFor: warmFor })
  if (!act) return
  warmActions += 1
  warmFor = c.at
  if (act === 'compact') {
    $.ui.toast('pace: compacting to keep the cache warm')
    await $.command.run({ command: 'compact' })
    return
  }
  // A fork reads the conversation's cached prefix, which restarts its TTL, and leaves the conversation as it was
  const r = await $.model.fork({ prompt: 'Reply with the single word: ok' })
  if (!r.isAnswered) return
  await update($, cacheA, cur => (cur ? { ...cur, at: now } : cur))
  warmFor = now
  $.ui.toast('pace: pinged the cache to keep it warm')
}

async function load($: Engine): Promise<void> {
  // The shared prefs, and this session's own modes: never another session's
  const prefs = prefsFrom(await $.store.get('prefs'), await $.store.get(sessionKey(spendId)))
  await update($, prefsA, () => prefs)
  try { await forgetOldSessions($) } catch {}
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
async function forgetOldSessions($: Engine): Promise<void> {
  const now = await $.clock.now()
  for (const key of await $.store.keys()) {
    if (isSessionKey(key) && key !== sessionKey(spendId) && isStale(await $.store.get(key), now)) await $.store.delete(key)
  }
}

async function setPrefs($: Engine, fn: (p: PacePrefs) => PacePrefs): Promise<void> {
  await update($, prefsA, p => fn(p ?? DEFAULT_PREFS))
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  await $.store.set('prefs', sharedOf(prefs))
  await $.store.set(sessionKey(spendId), sessionOf(prefs, await $.clock.now()))
  await refreshLine($)
}

// ======================================================================
// Warnings, on pace mode and auto mode
// ======================================================================

/** Says each warning once per window across every session: a toast, and a notification for a terminal in the background */
async function announce($: Engine, snap: PaceSnapshot): Promise<void> {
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
async function tell($: Engine, text: string): Promise<void> {
  $.ui.toast(`pace: ${text}`)
  try { await $.ui.notify(text, { title: 'pace' }) } catch {}
}

const AUTO_PANE = 'pace-auto'
const PLAN_PANE = 'pace-plan'
/** Columns the plan sidebar takes in tmux */
const SIDEBAR_COLUMNS = 46
/** The model ultra pace drops to at its lightest, unless told otherwise */
const ULTRA_FLOOR = 'sonnet'
/** A plan waiting on the onboarding pane's Start, and ultra pace's run on it */
/** What a plan file's policy adds to a start: the policy the run keeps, and its burst and ignored weeks (core/policy.ts) */
type StartExtra = { policy: PacePolicy; burst?: true; ignore?: string[] }
let pendingPlan: { plan: string; max: number; ultra?: PaceUltra; extra?: StartExtra } | null = null

const extraOf = (p: PolicyStart | null): StartExtra | undefined => (p ? { policy: p.policy, ...(p.burst ? { burst: true as const } : {}), ...(p.ignore.length ? { ignore: p.ignore } : {}) } : undefined)
/** What the command overrode of the plan's policy, as the answer ends */
const overriddenText = (p: PolicyStart | null): string => (p?.policy.overrides ? ` · the command overrides the plan: ${p.policy.overrides.join('; ')}` : '')
/** The effort the main loop last asked for: the user's, which ultra pace's cruise gear keeps */
let lastEffort: PaceGear['effort'] = 'high'
/** The plan as the last turn left it, for ultra pace's ticks and lock; null before one was read */
let planMark: PlanState | null = null
/** The refusal of the plan file last said, so that it is said once until it changes or is put right */
let refusedSaid: string | null = null
/** The plan file's text as pace last knew it: when a turn began, and after pace wrote it (pace_replan). What the file holds at the turn's end that this does not is the model's own edit */
let planBaseline: { path: string; text: string } | null = null
/** The branch checked out when the last turn began or ended, which tells a checkout from a model's edit of the plan; null outside git or before one was read */
let branchMark: string | null = null
/** Subagents at work that the Agent tool started, by id: ultra pace's gear caps how many */
const active = new Set<string>()
/** The model ultra pace switched the main thread to, on a cold cache; null for the session's own */
let mainModel: string | null = null
/** How long `/pace ultra preview` plays push on the band */
const PREVIEW_MS = 20_000
/** How long the goal's check may run */
/** Lines of the check's output a failed check's review carries */
/** The pending end of a hold or a wait: one at a time */
let holdTimer: { cancel: () => void } | undefined
/** The session's working directory, where a plan's relative path starts */
let cwd = ''
/** The plan and the handoff file as the last turn left them; null before one was read */
let progressMark: string | null = null
/** The plan the timeline shows; null for auto mode's, else ROADMAP.md */
let planShown: string | null = null

async function autoOf($: Engine): Promise<PaceAuto | null> {
  return ((await read($, prefsA)) ?? DEFAULT_PREFS).auto ?? null
}

/**
 * The run as stored, for what moves it: read from the store, which every hook sees alike, not from the atom, which the hook of a timer, a probe or the Check may see
 * as it was when it began. The views read the atom, as they always did.
 */
async function storedAutoOf($: Engine): Promise<PaceAuto | null> {
  const stored = await $.store.get(sessionKey(spendId))
  if (stored !== undefined) return prefsFrom(await $.store.get('prefs'), stored).auto ?? null
  return autoOf($)
}

async function setAuto($: Engine, auto: PaceAuto | null): Promise<void> {
  await setPrefs($, p => ({ ...p, auto }))
  if (planSplit) await writePlanFeed($).catch(() => {})
}

/** A file's text, its path relative to the session's working directory; empty when it is not there */
const inCwd = (path: string): string => (path.startsWith('/') ? path : `${cwd}/${path}`)
async function fileText($: Engine, path: string): Promise<string> {
  const at = inCwd(path)
  return (await $.fs.exists(at)) ? String(await $.fs.read(at)) : ''
}

/** The plan files through the engine, as core/planread.ts reads them: a file that is not there reads as empty */
const planIO = ($: Engine) => ({ read: (path: string) => fileText($, path).catch(() => ''), exists: (path: string) => Promise.resolve($.fs.exists(inCwd(path))) })

/** What the plan is made of and the handoff file's text: a turn that changed neither made no progress */
async function progressText($: Engine, plan: string): Promise<string> {
  return `${(await planState(planIO($), plan)).mark}\u0000${await fileText($, HANDOFF_FILE)}`
}

/** Whether the turn just ended moved the plan or the handoff file; undefined when there is nothing to compare with */
async function progressed($: Engine, plan: string): Promise<boolean | undefined> {
  const now = await progressText($, plan).catch(() => null)
  const before = progressMark
  progressMark = now
  return before == null || now == null ? undefined : now !== before
}

/**
 * The run: core/run.ts's machine, carried out by Claude Code's host (core/run-host.ts). The commands are its events; the turn hooks still decide through
 * the legacy path until their own step, and a run they save without the machine's state is lifted onto it again (`runOfAuto`) at the next command.
 */
let hostState = newHostState()
/** The run as the machine last had it, which the host reads its plan and Check from */
let currentRun: Run = idle()
/** Whether the toasts of the effects are held back: a command answers in its own words */
let muted = false
/** Whether a command is under way: its prompts wait for its hook to return */
let inCommand = false

const absPath = (p: string) => (p.startsWith('/') ? p : `${cwd}/${p}`)

/** The few things of the engine the host uses */
function engineOf($: Engine): RunEngine {
  return {
    now: () => $.clock.now(),
    after: (ms, fn) => { const t = $.clock.after(ms, fn); timers.push(t); return t },
    submit: text => $.prompt.submit({ text }),
    clear: () => $.command.run({ command: 'clear' }),
    toast: text => { if (!muted) void tell($, text) },
    later: () => inCommand,
    board: () => boardReading($),
    readFile: path => fileText($, path).catch(() => ''),
    writeFile: async (path, text) => {
      await $.fs.write(absPath(path), text)
      // What pace writes (a patch to the plan) is what pace knows: no one's edit
      if (planBaseline && resolveFrom(cwd, path) === resolveFrom(cwd, planBaseline.path)) planBaseline = { ...planBaseline, text }
    },
    exists: path => $.fs.exists(absPath(path)),
    run: async argv => { const r = await $.process.run(argv); return { exitCode: r.exitCode, stdout: r.stdout } },
    spawnAgent: o => $.agent.spawn(o).catch(() => null),
    // A step of the plan for the fleet: asked of the board by the Node bin (the engine cannot lock the board), as the one identity the board's tools register this session under
    assign: async o => {
      if (!cwd) return { refused: "the session's folder is not known, and the board is the repo's" }
      const who = { host: 'claude', provider: 'claude', session: await $.session.id().catch(() => null), pane: (await terminalOf($)) ?? null }
      const r = await viaBoardBin($, { assign: o, who, cwd })
      const a = r.assigned
      return a && typeof a === 'object' && ('task' in a || 'spawn' in a || 'refused' in a) ? a : { refused: r.text }
    },
    // The task of a step whose check passed is closed by the session that delegated it, through the same bin (the engine cannot lock the board)
    close: async o => {
      if (!cwd) return { ok: false, why: "the session's folder is not known, and the board is the repo's" }
      const who = { host: 'claude', provider: 'claude', session: await $.session.id().catch(() => null), pane: (await terminalOf($)) ?? null }
      const r = await viaBoardBin($, { close: { task: o.task }, who, cwd })
      return r.ok ? { ok: true } : { ok: false, why: r.text }
    },
  }
}

/** The room the quotas leave a run, as of now */
async function roomFor($: Engine, auto: PaceAuto | null): Promise<Room> {
  const snap = published ?? snapshotOf(await snapshot($), await $.clock.now())
  return roomOf(snap, await modelOf($), auto ? roomRunOf(auto) : {})
}

/** The events of the run apply one at a time, in order, each on the run as the last one left it: a timer, a probe, the Check and a turn's end never overwrite one another */
let runQueue: Promise<unknown> = Promise.resolve()

/**
 * A runner on the run stored in the prefs (or `stored`, named another way, for its first event): each event is stepped on the run as it stands when its turn
 * comes, and its effects go out on the host. `state()` is the run as the last event left it.
 */
async function runnerOf($: Engine, stored?: PaceAuto | null): Promise<Runner> {
  const host = hostFor($)
  let override = stored
  const at = async () => (override === undefined ? await storedAutoOf($) : override)
  let last = (await at()) ? runOfAuto((await at())!) : idle()
  return {
    state: () => last,
    dispatch(e) {
      const run = runQueue.then(async () => {
        const auto = await at()
        override = undefined
        currentRun = auto ? runOfAuto(auto) : idle()
        const room = await roomFor($, auto)
        const r = runner(host, () => room, currentRun)
        const effects = await r.dispatch(e)
        last = r.state()
        return effects
      })
      runQueue = run.catch(() => undefined)
      return run
    },
  }
}

/** Claude Code's host for the run, over this call's engine and the state it keeps between calls */
function hostFor($: Engine): RunHost {
  return engineRunHost(engineOf($), {
    run: () => currentRun,
    save: async s => { currentRun = s; await setAuto($, s.phase === 'idle' || (s.phase === 'done' && !s.closing) ? null : autoOfRun(s)) },
    dispatch: e => (async () => {
      // A timer comes with fresh figures, and a fan-out's check-in with what the engine says of its subagents
      if (e.kind === 'timer') await refreshAll($)
      const r = await runnerOf($)
      if (e.kind === 'timer') await reportMissing($, r)
      await r.dispatch(e)
    })().catch(() => {}),
    answer: () => {},
    who: () => ({ session: spendId, host: 'claude', model: seenModel || null, agent: null }),
    baseline: plan => (planBaseline && resolveFrom(cwd, plan) === resolveFrom(cwd, planBaseline.path) ? planBaseline.text : undefined),
    runCheck: (check, plan, at) => { $.ui.toast(`pace: running ${isGoalOf(check) ? "the goal's check" : `the check ${check.id}`}: ${shownOf(check)}`); return runCheck($, check, plan, at) },
    fanoutPrompt,
  }, hostState)
}

/** Steps the run by a command's event; the toasts of what it does are the command's answer, not said twice */
async function runCommand($: Engine, e: (at: number) => RunEvent, stored?: PaceAuto | null): Promise<void> {
  const r = await runnerOf($, stored)
  muted = true
  inCommand = true
  try { await r.dispatch(e(await $.clock.now())) } finally { muted = false; inCommand = false }
}

/** Subagents heard to report: a wait set after a report clears at once */
const reportedAgents = new Set<string>()

/** A subagent's report clears its item of the wait set, by id, whatever it reports */
async function subagentReported($: Engine, agentId: string, status?: string): Promise<void> {
  reportedAgents.add(agentId)
  const w = (await storedAutoOf($))?.run?.wait
  if (!w) return
  const r = await runnerOf($)
  for (const [index, item] of w.items.entries()) {
    const text = w.cleared[index] === undefined ? clearedBy(item, { kind: 'subagent', agent: agentId, ...(status ? { status } : {}) }) : null
    if (text) await r.dispatch({ at: await $.clock.now(), kind: 'wait.item', id: w.id, index, text })
  }
}

/** A turn the engine started for a background task, a shell or a human-in-the-loop task: its items clear, and the turn says so itself */
async function notified($: Engine): Promise<void> {
  const w = (await storedAutoOf($))?.run?.wait
  if (!w || !w.items.some(i => i.kind === 'task' || i.kind === 'shell')) return
  const r = await runnerOf($)
  // The turn is coming: what clears is held to its end, and nothing is sent on top of it
  if (!r.state().turn) await r.dispatch({ at: await $.clock.now(), kind: 'turn.start', owner: 'other' })
  for (const [index, item] of w.items.entries()) {
    if (w.cleared[index] === undefined && (item.kind === 'task' || item.kind === 'shell')) await r.dispatch({ at: await $.clock.now(), kind: 'wait.item', id: w.id, index, text: '', quiet: true })
  }
}

/** The tools' calls wait in turn: a script's calls apply in order, one at a time, each on the run as the last left it */
let toolChain: Promise<unknown> = Promise.resolve()

/** What one of the seven tools answers the model: the contract's refusals, the run's own, or the machine's answer to the call (core/tools.ts, core/run.ts) */
async function paceTool($: Engine, name: string, e: Record<string, unknown>): Promise<{ result: string } | { deny: string }> {
  // The board is the repo's: a board call works with no run on
  if (isBoardTool(name)) return boardTool($, name, e)
  const { tool: _tool, tool_use_id: _id, consent: _consent, agentId, ...input } = e
  const read = callOf(name, input, typeof agentId === 'string' ? agentId : undefined)
  if ('result' in read) return { deny: read.result.text }
  const auto = await storedAutoOf($)
  if (!auto) return { deny: NO_RUN.text }
  const now = await planState(planIO($), auto.plan)
  const r = await runnerOf($)
  const effects = await r.dispatch({ at: await $.clock.now(), kind: 'tool', call: read.call, steps: now.steps, revision: now.revision, ticks: now.ticks, ...(now.refused ? { refused: now.refused } : {}) })
  // A subagent that reported before the wait was set has nothing more to say
  const set = r.state().wait
  if (read.call.tool === 'pace_wait' && set) {
    for (const [index, item] of set.items.entries()) if (item.kind === 'subagent' && reportedAgents.has(item.agent)) await r.dispatch({ at: await $.clock.now(), kind: 'wait.item', id: set.id, index, text: clearedBy(item, { kind: 'subagent', agent: item.agent })! })
  }
  const answer = effects.find(x => x.kind === 'answer')
  if (!answer || answer.kind !== 'answer') return { result: '' }
  return answer.result.ok ? { result: answer.result.text } : { deny: answer.result.text }
}

/** What a board tool answers the model, a refusal saying nothing was changed (the board's own refusals say it, core/boardtools.ts) */
const refusedBoard = (words: string): { ok: boolean; text: string } => ({ ok: false, text: words + ' Nothing was changed.' })

/**
 * One of the board's seven tools (ADR 0031), answered with or without a run, for the main conversation only. The board is the repo's, kept in its git
 * common directory: a read (pace_board) is made here from the file, a write by bin/pace-board.ts, since the engine can neither lock nor rename a file.
 */
async function boardTool($: Engine, name: string, e: Record<string, unknown>): Promise<{ result: string } | { deny: string }> {
  // The permission mode the call came in is the harness's own word on whether it asks: told to the bin as the mode, and not an argument of the tool
  const { tool: _tool, tool_use_id: _id, consent: _consent, agentId, permission_mode: permission, permissionMode: camel, ...input } = e
  const mode = hostModeOf('claude', typeof permission === 'string' ? permission : typeof camel === 'string' ? camel : undefined)
  const read = boardCallOf(name, input, typeof agentId === 'string' ? agentId : undefined)
  if ('result' in read) return { deny: read.result.text }
  const who = { host: 'claude', provider: 'claude', session: await $.session.id().catch(() => null), pane: (await terminalOf($)) ?? null }
  const answer = !cwd ? refusedBoard("The session's folder is not known, and the board is the repo's.") : read.call.tool === 'pace_board' ? await boardRead($, read.call, who) : await boardWrite($, name, input, who, mode)
  return answer.ok ? { result: answer.text } : { deny: answer.text }
}

type BoardCaller = { host: string; provider: string; session: string | null; pane: string | null }

/**
 * The board as this session reads it, for a wait on it and for the wake: the repo's, by its git common directory, read as a sealed file is (boardRead). The identity is the one the board's tools
 * register this session under (boardTool): claude, its session id and its pane, or the board would see an agent that is not on it. None: no board yet (nothing unread); null: it cannot be read.
 */
let boardAt: { dir: string; worktree: string } | null | undefined
/** When a folder with no repository is asked again: a repository made later is found, git is not asked every poll */
let noRepoUntil = 0
/** Whether the board file was there at the last poll: a board that is read straight, with no look first (one call a poll, as a session with no board has with its look) */
let boardKnown = false
/** What the last poll read of the board and what it made of it: the same text, asked as the same caller, is the same reading, parsed and checked once */
let boardSeen: { text: string; who: string; reading: Awaited<ReturnType<NonNullable<RunEngine['board']>>> } | undefined
/** The session's id as the board's tools register it, asked of the engine once: the wake polls every 15 s, and a session at rest asks the engine for little (tests/claude/idle.test.ts) */
let boardSession: string | null | undefined
async function boardReading($: Engine): Promise<Awaited<ReturnType<NonNullable<RunEngine['board']>>>> {
  try {
    if (!cwd) return null
    const git = async (...args: string[]) => {
      const r = await $.process.run(['git', '-C', cwd, ...args]).catch(() => null)
      return r?.exitCode === 0 ? r.stdout.trim() : ''
    }
    if (!boardAt) {
      if (Date.now() < noRepoUntil) return null
      const dir = await git('rev-parse', '--path-format=absolute', '--git-common-dir')
      if (!dir) { noRepoUntil = Date.now() + 5 * MIN; return null }
      boardAt = { dir, worktree: (await git('rev-parse', '--show-toplevel')) || cwd }
    }
    const { dir, worktree } = boardAt
    // A session id that was not there at the first poll is asked again, not kept as none
    if (!boardSession) boardSession = await $.session.id().catch(() => null)
    const who = { host: 'claude', session: boardSession, pane: (await terminalOf($)) ?? null, worktree }
    const io = { read: (p: string) => $.fs.read(p).catch(() => ''), exists: (p: string) => $.fs.exists(p).catch(() => false) }
    const file = `${dir}/${BOARD_FILE}`
    // Most sessions have no board, and one look says so: that is all the poll costs them. A board that was there is read at once, with no look first, and what a read gives is the same text
    // as the last one's, it is the same reading. The .prev is read only for a board that fails
    const current = boardKnown || (await io.exists(file)) ? await sealedText(io, file) : null
    boardKnown = current !== null
    if (current === null) { boardSeen = undefined; return boardtools.readingOf(boards.emptyBoard({ root: worktree, commonDir: dir }), who) }
    const asked = JSON.stringify(who)
    if (boardSeen && boardSeen.text === current && boardSeen.who === asked) return boardSeen.reading
    let loaded = sealedState(current, null, boards.readBoardFile)
    if (loaded.state === 'refused') loaded = sealedState(current, await sealedText(io, file + PREV_SUFFIX), boards.readBoardFile)
    if (loaded.state === 'refused') return null
    const reading = boardtools.readingOf(loaded.state === 'none' ? boards.emptyBoard({ root: worktree, commonDir: dir }) : loaded.value, who)
    boardSeen = { text: current, who: asked, reading }
    return reading
  } catch { return null }
}

/** The ids of the unread messages the session was last woken for (core/boardtools.ts wakeOf), and whether the board is being read now */
let wakeTold = ''
/** The ids of the questions the person was last told of (core/boardtools.ts askOf) */
let askTold = ''
let waking = false
let wakeTimer: { cancel: () => void } | undefined

/** A message on the board wakes the session by itself, once, when no turn is under way: the wake says who wrote and never what */
async function wakeCheck($: Engine): Promise<void> {
  // A turn, a command or a prompt of the run on its way is what the wake waits for: the next poll, or the turn's end, asks again
  const busy = () => working || inCommand || currentRun.sent
  if (waking) return
  waking = true
  try {
    const reading = await boardReading($)
    // What an agent asked the person is told whatever the session is doing: it is the person's to hear, not a turn's to wait for
    const q = boardtools.askOf(reading, askTold)
    askTold = q.told
    if (q.text !== null) $.ui.toast(q.text)
    if (busy()) return
    const w = boardtools.wakeOf(reading, wakeTold)
    if (w.text === null) { wakeTold = w.told; return }
    if (busy()) return
    const was = wakeTold
    wakeTold = w.told
    try { await $.prompt.submit({ text: w.text }) } catch { wakeTold = was }
  } catch {} finally { waking = false }
}

/** The poll that wakes, one for the session: started where the session starts (or at its first turn, after a reload), ended with it */
function startWake($: Engine): void {
  wakeTimer?.cancel()
  wakeTimer = $.clock.every(15_000, () => { void wakeCheck($).catch(() => {}) })
}

/** pace_board, read here: the board file and its .prev under the repo's common directory, as a sealed file is read; nothing is written */
async function boardRead($: Engine, call: BoardToolCall, who: BoardCaller): Promise<{ ok: boolean; text: string }> {
  const git = async (...args: string[]) => {
    const r = await $.process.run(['git', '-C', cwd, ...args]).catch(() => null)
    return r?.exitCode === 0 ? r.stdout.trim() : ''
  }
  const dir = await git('rev-parse', '--path-format=absolute', '--git-common-dir')
  if (!dir) return refusedBoard('Not in a git repository: the board is kept in its common directory.')
  const io = { read: (p: string) => $.fs.read(p).catch(() => ''), exists: (p: string) => $.fs.exists(p).catch(() => false) }
  const file = `${dir}/${BOARD_FILE}`
  const port: boardtools.BoardPort = {
    update: () => ({ ok: false, why: 'read-only', error: 'pace_board only reads' }),
    read: async () => sealedState(await sealedText(io, file), await sealedText(io, file + PREV_SUFFIX), boards.readBoardFile),
  }
  const worktree = (await git('rev-parse', '--show-toplevel')) || cwd
  return boardtools.boardTool(call, { ...who, worktree, branch: (await git('symbolic-ref', '-q', '--short', 'HEAD')) || null, now: await $.clock.now() }, port)
}

/** Any other board tool, written by the Node bin: it answers the whole call (adapters/board-port.ts) as one JSON line, {ok, text} */
async function boardWrite($: Engine, name: string, input: Record<string, unknown>, who: BoardCaller, mode: HostMode = 'unknown'): Promise<{ ok: boolean; text: string }> {
  return viaBoardBin($, { name, input, who, cwd, ...(mode === 'unknown' ? {} : { mode }) })
}

/** The person's say or task (/pace say, /pace task), written by the same bin as the person's: its answer is what the person is told */
async function tellViaBin($: Engine, a: { kind: 'tell' | 'assign'; to: string; body: string }): Promise<string> {
  if (!cwd) return refusedBoard("The session's folder is not known, and the board is the repo's.").text
  return (await viaBoardBin($, { user: { kind: a.kind, to: a.to, body: a.body }, cwd })).text
}

/** The person's approval or denial of a spawn (/pace approve, /pace deny), carried out by the same bin: it starts the agent, which the engine cannot */
async function answerViaBin($: Engine, a: { kind: 'approve' | 'deny'; spawn: string }): Promise<string> {
  if (!cwd) return refusedBoard("The session's folder is not known, and the board is the repo's.").text
  return (await viaBoardBin($, { user: { kind: a.kind, spawn: a.spawn }, cwd })).text
}

async function viaBoardBin($: Engine, payload: Record<string, unknown>): Promise<{ ok: boolean; text: string; assigned?: boardtools.Assigned }> {
  const node = await nodeOf($)
  if (!node) return refusedBoard('The board needs Node on the PATH to write, and none was found.')
  const ran = await $.process.run([node, `${$.plugin.root}/bin/pace-board.ts`], { cwd, stdin: JSON.stringify(payload), timeoutMs: 15_000 }).catch((err: unknown) => ({ exitCode: null, stdout: '', stderr: err instanceof Error ? err.message : String(err) }))
  try {
    const out = JSON.parse(ran.stdout.trim().split('\n').at(-1) ?? '')
    if (typeof out?.ok === 'boolean' && typeof out.text === 'string') return { ok: out.ok, text: out.text, ...(out.assigned ? { assigned: out.assigned as boardtools.Assigned } : {}) }
  } catch {}
  const why = ran.stderr.trim().split('\n').at(-1)
  return refusedBoard(`The board's Node tool did not answer (exit ${ran.exitCode ?? 'none'}${why ? ': ' + why.slice(0, 200) : ''}).`)
}

/** A turn's hook holds the turn until the Check the run started is done, its end told to the run (and any Check that sends it again) */
async function checkSettled(): Promise<void> {
  for (let d = hostState.checkDone; d; d = hostState.checkDone) {
    await d
    if (hostState.checkDone === d) hostState.checkDone = undefined
  }
}

/** The run's own timers and the prompt it had not yet sent, taken back: what stopping a run ends */
function dropPending(): void {
  holdTimer?.cancel()
}

/** Starts a run; what it stopped of the other mode, if anything, for the answer */
async function startAuto($: Engine, plan: string, max: number, ultra?: PaceUltra, extra?: StartExtra): Promise<string | undefined> {
  const was = await autoOf($)
  const stopped = was && !!was.ultra !== !!ultra ? (was.ultra ? 'Ultra pace stopped' : 'Auto mode stopped') : undefined
  dropPending()
  planMark = await planState(planIO($), plan).catch(() => null)
  // What the plan says pace never answers is captured with the run, like the Check: an edited line changes nothing
  const facts = await planFacts(planIO($), plan)
  const never = facts.ok ? facts.facts.neverAnswer : []
  await setPrefs($, p => ({ ...p, onPace: true }))
  progressMark = await progressText($, plan).catch(() => null)
  mainModel = null
  planShown = null
  try { await openPlan($) } catch {}
  // A turn under way ends by deciding: a prompt now would queue on top of it, and the turn's end sends the next one
  const r = await runnerOf($, null)
  inCommand = true
  // Last, with nothing awaited after it: a prompt sent while the command's hook still runs is refused and lost (the host sends it once the hook has returned)
  await r.dispatch({
    at: await $.clock.now(), kind: 'start', plan, max, lacks: null, ...(facts.ok ? { steps: facts.facts.steps } : {}), ...(working ? { turnUnderway: true as const } : {}), ...(never.length ? { neverAnswer: never } : {}), ...(facts.ok && facts.facts.kind === 'json' ? { checks: facts.facts.checks } : {}), ...(extra ? { policy: extra.policy, ...(extra.burst ? { burst: true as const } : {}), ...(extra.ignore ? { ignore: extra.ignore } : {}) } : {}),
    ...(ultra ? { ultra: { goal: ultra.goal, check: ultra.check, models: ultra.models, gear: ultra.gear, phase: 'plan' as const, ...(ultra.reviewers ? { reviewers: ultra.reviewers } : {}), ...(ultra.checkTimeout ? { checkTimeout: ultra.checkTimeout } : {}), ...(ultra.finish ? { finish: ultra.finish } : {}) } } : {}),
  })
  inCommand = false
  return stopped
}

type ShownPlan = { plan: string; path: string; auto: PaceAuto | null }

/**
 * The plans the timeline shows, each with its full path and auto mode's run when it is on that plan: the one or two
 * `/pace plan` named, else the roadmap beside an ultra run's own plan, else auto mode's plan or the roadmap
 */
async function shownPlans($: Engine): Promise<ShownPlan[]> {
  const run = await autoOf($)
  const names = planShown ? planShown.split(/\s+/).slice(0, 2)
    : run?.ultra && run.plan !== DEFAULT_PLAN ? [DEFAULT_PLAN, run.plan]
    : [run?.plan ?? DEFAULT_PLAN]
  return names.map(plan => ({ plan, path: plan.startsWith('/') ? plan : `${cwd}/${plan}`, auto: run?.plan === plan ? run : null }))
}

/** The first plan the timeline shows */
const shownPlan = async ($: Engine): Promise<ShownPlan> => (await shownPlans($))[0]!

/** The tmux pane the plan sidebar runs in, while it lives */
let planSplit: string | undefined

/** The viewer and sidebar panes named closed, and forgotten */
async function killPanes($: Engine, panes: readonly (string | undefined)[]): Promise<void> {
  for (const pane of panes) {
    if (!pane) continue
    try { await $.process.run(killPaneCommand(pane)) } catch {}
    if (pane === splitPane) splitPane = undefined
    if (pane === planSplit) planSplit = undefined
  }
}

/** Writes what the plan sidebar draws from */
async function writePlanFeed($: Engine): Promise<void> {
  const home = await homeOf($)
  if (!home) return
  const [first, also] = await shownPlans($)
  const feed: PlanFeed = { ...first!, at: await $.clock.now(), ...(also ? { also } : {}) }
  await $.fs.write(`${home}/${planFeedFile(spendId)}`, JSON.stringify(feed))
}

/**
 * Opens the plan sidebar in a narrow tmux split on the right, or finds the one open (and focuses it when `focus` asks: a command typed for it, not a run's start);
 * false outside tmux or where that fails
 */
async function openPlanSplit($: Engine, o: { inside?: boolean; focus?: boolean } = {}): Promise<boolean> {
  if (!(await inTmux($))) return false
  const home = await homeOf($)
  if (!home) return false
  await writePlanFeed($)
  const key = splitKeyOf('plan', spendId)
  const open = await viewPane($, key)
  if (open) {
    planSplit = open
    if (o.focus) await focusPane($, open)
    return true
  }
  const node = await nodeOf($)
  if (!node) return false
  const run = `exec ${commandLine([node, `${$.plugin.root}/bin/plan-viewer.ts`, `${home}/${planFeedFile(spendId)}`])}`
  // Under the Pace split, half its height; else beside Claude, two plans side by side taking twice the width
  const under = !!o.inside && !!splitPane
  const beside = under ? splitPane : await $.env.get('TMUX_PANE')
  const width = (await shownPlans($)).length > 1 ? SIDEBAR_COLUMNS * 2 + 3 : SIDEBAR_COLUMNS
  const pane = await openMarked($, key, { direction: under ? 'down' : 'right', detached: true, size: under ? '50%' : String(width), beside, run })
  if (pane === null) return false
  planSplit = pane || undefined
  return true
}

/** Opens the plan's timeline as a sidebar: a tmux split inside tmux (focused when it was open and `focus` asks), else a pane, docked beside a fullscreen transcript */
async function openPlan($: Engine, focus = false): Promise<'split' | 'pane'> {
  if (await openPlanSplit($, { focus }).catch(() => false)) return 'split'
  await $.ui.open({ id: PLAN_PANE, title: 'Pace · plan', rows: 24, columns: 72, closeOnEscape: true })
  // Open on the step under way, not the top of a long plan
  try {
    const { plan, auto } = await shownPlan($)
    const steps = underway((await planState(planIO($), plan)).steps, auto != null && !auto.paused)
    const row = nowRow(planLines(steps, { plan, auto, cols: 70, now: await $.clock.now(), rows: Infinity }))
    await $.ui.scroll({ in: PLAN_PANE, to: { key: `pace-plan-${row}` }, block: 'center' })
  } catch {}
  return 'pane'
}

/** The plan's timeline: its checklist from the file as it stands, animated where the surface runs surface modules */
async function drawPlan($: Engine, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const els = $.ui.resolve(e)
  const { Box, Text } = els
  const Client = 'Client' in els ? els.Client : undefined
  const plans = await shownPlans($)
  const now = (await read($, nowA)) || (await $.clock.now())
  const cols = e.props.bodyColumns ?? 60
  const width = plans.length > 1 ? pairWidth(cols) : cols
  let done = 0
  // Every step: the engine scrolls a pane taller than its room, which beats folding steps away
  const drawn = await Promise.all(plans.map(async ({ plan, auto }) => {
    const steps = underway((await planState(planIO($), plan)).steps, auto != null && !auto.paused)
    done += steps.filter(s => s.state === 'done').length
    return planLines(steps, { plan, auto, cols: width, now, rows: Infinity })
  }))
  const lines = drawn.length > 1 ? sideBySide(drawn[0]!, drawn[1]!, width) : drawn[0]!
  if (Client) return <Client key="pace-plan" module="./plan-client.tsx" props={{ lines, done }} />
  return (
    <Box flexDirection="column">
      {lines.map((segs, i) => <Text key={`pace-plan-${i}`} wrap="truncate-end">{segs.length ? toText(Text, segs) : ' '}</Text>)}
    </Box>
  )
}

/** The session's model, which auto mode paces by: only the quotas it draws on hold or steer it */
const modelOf = async ($: Engine): Promise<string | undefined> => $.session.model().catch(() => undefined)

/** The session's model as the band reads it, '' while it is not known; written only when it changed */
let seenModel = ''
async function setModel($: Engine, model: string | undefined): Promise<void> {
  const next = model ?? ''
  if (next === seenModel) return
  seenModel = next
  await update($, modelA, () => next)
}

async function holdUntil($: Engine, until: number): Promise<void> {
  holdTimer?.cancel()
  const t = $.clock.after(Math.max(0, until - (await $.clock.now())), () => { void endHold($).catch(() => {}) })
  holdTimer = t
  timers.push(t)
}

/** Subagents out on a fan-out that the engine no longer lists at work have reported, as far as pace can tell: said to the run, which waits for none of them */
async function reportMissing($: Engine, r: Runner): Promise<void> {
  const f = r.state().ultra?.fanout
  if (!f) return
  const listed = await $.agent.list().catch(() => null)
  if (!listed) return
  const atWork = new Set(listed.filter(a => AT_WORK.has(a.status)).map(a => a.id))
  for (const id of f.agentIds) if (!(f.reported ?? []).includes(id) && !atWork.has(id)) await r.dispatch({ at: await $.clock.now(), kind: 'report', agentId: id })
}

/** A hold or a wait is over: fresh figures, then the run decides again, with no turn to judge */
async function endHold($: Engine): Promise<void> {
  const auto = await storedAutoOf($)
  if (!auto || auto.paused || (auto.heldUntil == null && auto.waitingUntil == null)) return
  // A turn under way ends by deciding: the run knows it is under way, and does not prompt on top of it
  if (!working) await refreshAll($)
  const r = await runnerOf($)
  await reportMissing($, r)
  await r.dispatch({ at: await $.clock.now(), kind: 'timer', name: auto.heldUntil != null ? 'hold' : 'stall' })
}

/** The turn that has begun, said to the run: its prompt was pace's if one was in flight, else it is another's (the user's, a background task's) */
async function turnStarted($: Engine): Promise<void> {
  const auto = await storedAutoOf($)
  if (!auto) return
  // A plan file as it stands as the turn begins is what a person left it: an edit between turns is theirs, accepted
  if (isJsonPlan(auto.plan)) planBaseline = { path: auto.plan, text: await fileText($, auto.plan).catch(() => '') }
  // A branch checked out since the last turn replaced the plan with another's: what it holds is the new baseline, no one's edit
  if (auto.ultra) {
    const branch = await branchOf($)
    if (branchMark != null && branch != null && branch !== branchMark) planMark = await planState(planIO($), auto.plan).catch(() => planMark)
    branchMark = branch
  }
  const r = await runnerOf($)
  await r.dispatch({ at: await $.clock.now(), kind: 'turn.start', owner: r.state().sent ? 'pace' : 'other' })
}

/** After a turn of the main loop: the run's next move, else on pace mode's upkeep */
/**
 * A plan file the model changed during the turn by anything but pace_replan (a shell command: the Edit tools are refused as they are called) is put back as the turn began, the edit kept beside it,
 * and said. What pace wrote itself moved the baseline, and a person's edit between turns was taken as the baseline when the turn began. The message for the review, or undefined when nothing was changed.
 */
async function guardPlan($: Engine, plan: string): Promise<string | undefined> {
  const base = planBaseline
  if (!base || base.path !== plan || !isJsonPlan(plan)) return undefined
  const said = await guardPlanText({ read: p => fileText($, p), write: (p, text) => $.fs.write(absPath(p), text) }, plan, base.text)
  if (said) $.ui.toast('pace: ' + said)
  return said
}

async function afterTurn($: Engine, answer: string, aborted: boolean, inFlight?: string): Promise<void> {
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  await refreshLine($)
  const auto = prefs.auto
  if (auto && !auto.paused) {
    const edited = await guardPlan($, auto.plan)
    if (auto.heldUntil != null) return
    const now = await planState(planIO($), auto.plan)
    // A plan file that is not valid is said once, with its paths (a run file that is refused is said by the store, when it cannot keep the run)
    if (now.refused && now.refused.startsWith(auto.plan) && now.refused !== refusedSaid) $.ui.toast('pace: ' + now.refused)
    refusedSaid = now.refused
    const before = planMark ?? now
    planMark = now
    // A branch checked out during the turn rewrote the plan: that is no one's edit of a ticked step, so the lock stays out of it
    const branch = auto.ultra ? await branchOf($) : null
    const checkedOut = branchMark != null && branch != null && branch !== branchMark
    if (auto.ultra) branchMark = branch
    const moved = await progressed($, auto.plan)
    const turnMoved = planMoved(before, now)
    const r = await runnerOf($)
    if (!r.state().turn) await r.dispatch({ at: await $.clock.now(), kind: 'turn.start', owner: r.state().sent ? 'pace' : 'other' })
    const model = await modelOf($)
    const events = markerEvents(answer, {
      at: await $.clock.now(), steps: now.steps, mode: auto.ultra ? 'ultra' : 'auto', why: aborted ? 'interrupt' : 'answer', revision: now.revision, ticks: now.ticks,
      ...(moved ? { progressed: true } : {}), ticked: turnMoved.ticked, ...(inFlight ? { running: true } : {}), ...(edited ? { edited } : {}),
      lock: auto.ultra && !checkedOut ? turnMoved.lock : [],
    })
    for (const e of events) await r.dispatch(e.kind === 'turn.end' ? { ...e, ...(model ? { model } : {}), effort: lastEffort } : e)
    // A Check the model started with the tool is detached and wakes the session; one a marker started holds the turn, as it always did
    if (events.some(e => e.kind === 'tool' && e.call.tool === 'pace_goal')) await checkSettled()
    return
  }
  if (prefs.onPace && upkeep(published!) === 'compact') {
    $.ui.toast('pace: compacting a heavy context while its cache is warm')
    await $.command.run({ command: 'compact' })
  }
}


/** Agent statuses that are still at work, or about to be */
const AT_WORK = new Set(['pending', 'running', 'waiting'])

/** The last lines of a check's output a review is handed */

/**
 * Runs the goal's check as captured at the start, outside the permission prompts: an edited Check: line changes nothing.
 * It is spawned, not run: `$.process.run` stops at ten minutes whatever it is asked, and pace's own timer holds the
 * plan's limit instead (`minutes`), leaving the child's loop to kill it. A check that outlasts the limit and one that
 * could not start are told apart.
 */
async function runCheck($: Engine, check: Check, plan: string, at?: string): Promise<{ ok: boolean; tail: string; ended: 'pass' | 'fail' | 'timeout' | 'unstarted'; exit: number | null }> {
  const minutes = check.timeoutMinutes
  const command = shownOf(check)
  const facts = await planFacts(planIO($), plan)
  if (isGoalOf(check) && facts.ok && facts.facts.goal?.check !== command) {
    $.ui.toast(`pace: the plan's Check: line changed; ultra pace runs the one captured at the start: ${command}`)
  }
  // A Check from a plan file runs in its folder inside the worktree with only the environment it lists; a Markdown plan's `Check:` line keeps the whole environment, as it always did
  // The worktree is the session's folder, or the one a step for the fleet is checked in: where its task was done
  const start = isJsonPlan(plan) ? checkStart(check, at ?? cwd) : null
  if (start && !start.ok) return checkEnd({ code: null, error: start.why }, '', minutes, check.pass)
  const child = $.process.spawn(start?.ok ? { argv: confinedArgv(start.env, start.argv), cwd: start.cwd } : { argv: checkArgv(check) })
  const it = child[Symbol.asyncIterator]()
  let out = ''
  let timer: { cancel: () => void } | undefined
  const outcome = await new Promise<{ code: number | null; timedOut?: true; error?: string }>(resolve => {
    timer = $.clock.after(minutes * 60_000, () => {
      // Leaving the loop kills the child; the answer does not wait for it to be gone
      void Promise.resolve(it.return?.(undefined as never)).catch(() => {})
      resolve({ code: null, timedOut: true })
    })
    void (async () => {
      try {
        for (;;) {
          const r = await it.next()
          if (r.done) return resolve({ code: r.value?.code ?? null })
          out = (out + r.value.text).slice(-CHECK_TAIL_CHARS)
        }
      } catch (e) {
        resolve({ code: null, error: String(e instanceof Error ? e.message : e) })
      }
    })()
  })
  timer?.cancel()
  return checkEnd(outcome, out, minutes, check.pass)
}

/** Whether a Check is the goal's, the one the `Check:` line says and the last step starts */
const isGoalOf = (c: Check): boolean => c.gate === 'goal' && c.when === 'last-step'

/** A Check as the person reads it: its shell line, or its argv as one line */
const shownOf = (c: Check): string => ('shell' in c.command ? c.command.shell : c.command.argv.join(' '))

/** A subagent out on the fan-out reported: once the last has, the run decides again */
async function fanoutReported($: Engine, agentId: string): Promise<void> {
  const auto = await autoOf($)
  if (!auto?.ultra?.fanout?.agentIds.includes(agentId)) return
  if (!working) await refreshAll($)
  const r = await runnerOf($)
  await r.dispatch({ at: await $.clock.now(), kind: 'report', agentId })
}

/** The onboarding pane: what auto mode does and what it costs, before it starts the first time */
function drawOnboarding($: Engine, e: RenderInput<'Pane'>): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const plan = pendingPlan?.plan ?? 'the plan'
  const u = pendingPlan?.ultra
  // A plan file says its own numbers; a Markdown plan has the defaults
  const policy = pendingPlan?.extra?.policy
  const every = policy?.reviewEvery ?? REVIEW_EVERY
  const fails = policy?.checkFailLimit ?? CHECK_FAILS
  const lines = u ? [
    `Ultra pace works toward the goal in ${plan} with no one at the keyboard: ${u.goal}`,
    `• Claude writes the steps, works them red first, reviews the plan every ${every} steps and revises it, logging each change`,
    u.check ? `• it stops once the goal's check passes: ${u.check}, run by pace as it is now` : '• with no Check: line, Claude verifies each Done when line against the code before it stops',
    `• it spends faster while a quota is under pace: a stronger model (up to ${u.models.ceiling}), more thinking, subagents in parallel; lighter (down to ${u.models.floor}) while one is over`,
    `• it holds while a quota is gassed out or the rate would gas one out, and stops after ${pendingPlan?.max ?? ULTRA_TURNS} turns, ${fails} failed checks or ${QUIET_REVIEWS} reviews in a row with nothing done`,
  ] : [
    `Auto mode works through ${plan} with no one at the keyboard:`,
    `• after each turn pace sends the next prompt, until Claude says PACE: DONE or BLOCKED, ends a turn waiting on you, or after ${pendingPlan?.max ?? AUTO_TURNS} turns`,
    "• it answers Claude's questions with the recommended option",
    '• it has Claude hand searches and routine edits to subagents on lighter models, and hands a heavy context off to a fresh one through .pace/handoff.md',
    '• it holds while the rate would get a quota gassed out, and while one is gassed out, until it resets',
    '• it turns on pace mode: a heavy context is compacted while its cache is warm, an idle cache kept warm, and the effort lowered a level while the rate would run a quota out',
  ]
  return (
    <Box flexDirection="column">
      {lines.map((l, i) => <Text key={`pace-auto-${i}`}>{l}</Text>)}
      <Text key="pace-auto-cost" color="warning" bold>{`It spends quota on its own while you are away. Watch the band; /pace ${u ? 'ultra' : 'auto'} off stops it.`}</Text>
      <Box key="pace-auto-buttons">
        <Button key="pace-auto-start" label="Start" hotkey="s" variant="primary" onPress={async () => {
          const p = pendingPlan
          pendingPlan = null
          await setPrefs($, x => ({ ...x, onboarded: true }))
          await $.ui.close({ id: AUTO_PANE })
          if (p) await startAuto($, p.plan, p.max, p.ultra, p.extra)
        }} />
        <Button key="pace-auto-cancel" label="Cancel" hotkey="c" onPress={async () => {
          pendingPlan = null
          await $.ui.close({ id: AUTO_PANE })
        }} />
      </Box>
    </Box>
  )
}

/** `/pace on | off | auto …`: on pace mode and auto mode; null for any other argument */
/** `/pace auto off` and `/pace ultra off` */
async function stopCommand($: Engine, ultra: boolean): Promise<string> {
  dropPending()
  await runCommand($, at => ({ at, kind: 'stop' }))
  await setAuto($, null)
  return ultra ? 'Ultra pace off' : 'Auto mode off'
}

/** A plan file as a run keeps it, by its name on disk (`resolvePlan`, core/plan.ts), or why there is none */
const planOnDisk = ($: Engine, typed: string) => resolvePlan(async dir => (await $.fs.list(dir)).map(e => e.name), cwd, typed)

/** `/pace auto [plan] [turns]`: the first run of all shows what auto mode does before it starts */
async function autoCommand($: Engine, typed: string, given: number, turnsGiven: boolean): Promise<string> {
  const found = await planOnDisk($, typed)
  if ('error' in found) return found.error
  const plan = found.plan
  const facts = await planFacts(planIO($), plan)
  if (!facts.ok) return facts.error
  const lacks = lacksOf('auto', facts.facts, plan)
  if (lacks) return lacks
  // A plan file's policy drives the run, with the turns the command gave over it
  const policy = facts.facts.policy ? policyStart(facts.facts.policy, turnsGiven ? { max: given } : {}) : null
  const max = policy ? policy.max : given
  const extra = extraOf(policy)
  if (!((await read($, prefsA)) ?? DEFAULT_PREFS).onboarded) {
    pendingPlan = { plan, max, ...(extra ? { extra } : {}) }
    await $.ui.open({ id: AUTO_PANE, title: 'Pace · auto mode', rows: 12, focus: true, closeOnEscape: true })
    return 'Auto mode: read what it does and press Start'
  }
  const stopped = await startAuto($, plan, max, undefined, extra)
  return `${stopped ? `${stopped}. ` : ''}Auto mode on: ${plan}${overriddenText(policy)}`
}

/** `/pace auto resume` and `/pace ultra resume`: a paused or finished run picks back up, with more turns if it ran out */
/** The run kept in the run file of a plan file: null when there is none to go on from (no plan file, no run, one that ended), the run, or why its file is refused */
async function keptRun($: Engine, plan: string): Promise<Run | string | null> {
  if (!isJsonPlan(plan) || !(await $.fs.exists(inCwd(plan)))) return null
  const got = await recallRun(planIO($), plan)
  if (got.kind === 'refused') return got.why
  return got.kind === 'ok' && got.run.phase !== 'idle' && got.run.phase !== 'done' ? got.run : null
}

async function resumeAuto($: Engine): Promise<string> {
  // A run on a plan file is kept in its run file, which is the run when the prefs hold none (a new session) and when the two differ; what is in flight is not kept
  const held = await autoOf($)
  const kept = await keptRun($, held?.plan ?? PLAN_FILE)
  if (typeof kept === 'string') return `${kept}. Restore it from its .prev, or /pace auto <plan file> starts a run on the plan with the steps it has done`
  const stored = kept ? autoOfRun({ ...kept, turn: held?.run?.turn ?? null, sent: held?.run?.sent ?? false }) : held
  if (!stored) return 'Auto mode is not running: /pace auto <plan file> starts it'
  // The prefs mirror the run the file holds, for the views and the hooks that read them
  if (kept) await setAuto($, stored)
  // The plan may have gone, or lost what the run needs, while it was paused: it resumes on the plan as it is on disk
  const mode = stored.ultra ? 'ultra' : 'auto'
  const found = await planOnDisk($, stored.plan)
  if ('error' in found) return `${found.error}. /pace ${mode} <plan file> starts a run on another file, /pace ${mode} off ends this one`
  const facts = await planFacts(planIO($), found.plan)
  const lacks = facts.ok ? lacksOf(mode, facts.facts, found.plan) : facts.error
  if (lacks) return `${lacks}. Fix the plan and /pace ${mode} resume, or /pace ${mode} off ends this run`
  // Named as it is on disk from here on
  const auto = { ...stored, plan: found.plan }
  await runCommand($, at => ({ at, kind: 'resume', lacks: null }), auto)
  return `${auto.ultra ? 'Ultra pace' : 'Auto mode'} resumed: ${auto.plan}`
}

/** `/pace auto burst [off]`: the run stops holding for pacing; a pacing hold under way ends at once */
async function burstCommand($: Engine, on: boolean): Promise<string> {
  const auto = await autoOf($)
  if (!auto) return 'Auto mode is not running: /pace auto <plan file> starts it'
  holdTimer?.cancel()
  await runCommand($, at => ({ at, kind: 'burst', on }))
  return on
    ? 'Burst on: auto mode no longer holds for pacing, only for a quota gassed out. /pace auto burst off brings the holds back'
    : 'Burst off: auto mode holds again while the rate would gas a quota out'
}

/** `/pace auto ignore <model> [off]`: the run decides without that model's own week; a hold under way ends at once, to be decided again without it */
async function ignoreCommand($: Engine, model: string, on: boolean): Promise<string> {
  const auto = await autoOf($)
  if (!auto) return 'Auto mode is not running: /pace auto <plan file> starts it'
  holdTimer?.cancel()
  await runCommand($, at => ({ at, kind: 'ignore', model, on }))
  return ignoreText(model, on)
}

/** `/pace status`: where the run is, and how to resume or stop it; changes nothing */
async function statusCommand($: Engine): Promise<string> {
  const auto = await autoOf($)
  const steps = auto ? (await planState(planIO($), auto.plan)).steps : []
  return statusText(auto, { steps, now: await $.clock.now() })
}

/** `/pace ultra preview`: ultra pace's push on the band for a while */
async function previewCommand($: Engine): Promise<string> {
  await update($, previewA, () => 0)
  const now = await $.clock.now()
  await update($, previewA, () => now + PREVIEW_MS)
  timers.push($.clock.after(PREVIEW_MS, () => { void update($, previewA, () => 0).catch(() => {}) }))
  return `Preview: ultra pace in push on the band for ${PREVIEW_MS / 1000} seconds`
}

/** `/pace ultra [plan] [turns] [floor..ceiling]` */
async function ultraCommand($: Engine, c: Extract<PaceCommand, { kind: 'ultra' }>): Promise<string> {
  const found = await planOnDisk($, c.plan)
  if ('error' in found) return found.error
  const plan = found.plan
  const got = await planFacts(planIO($), plan)
  if (!got.ok) return got.error
  const facts = got.facts
  const lacks = lacksOf('ultra', facts, plan)
  if (lacks) return lacks
  const goal = facts.goal!
  // A plan file's policy drives the run (its turns, models, who ends it), with what the command gave over it
  const policy = facts.policy ? policyStart(facts.policy, { ...(c.turnsGiven ? { max: c.max } : {}), ...(c.floor && c.ceiling ? { floor: c.floor, ceiling: c.ceiling } : {}) }) : null
  const max = policy ? policy.max : c.max
  const extra = extraOf(policy)
  const ceiling = policy ? policy.models.ceiling : c.ceiling ?? (await modelOf($)) ?? ULTRA_FLOOR
  const models = policy ? policy.models : { floor: c.floor ?? ULTRA_FLOOR, ceiling }
  const ultra: PaceUltra = {
    goal: goal.text, check: goal.check, ...(goal.reviewers ? { reviewers: goal.reviewers } : {}), ...(goal.checkTimeout ? { checkTimeout: goal.checkTimeout } : {}), phase: 'plan', sinceReview: 0, quietReviews: 0, checkFails: 0, models,
    gear: clampGear(startingGear({ ...models, model: policy?.main ?? ceiling, effort: lastEffort }), policy?.policy), headroomStreak: 0, ...(policy ? { finish: policy.finish } : {}),
  }
  if (!((await read($, prefsA)) ?? DEFAULT_PREFS).onboarded) {
    pendingPlan = { plan, max, ultra, ...(extra ? { extra } : {}) }
    await $.ui.open({ id: AUTO_PANE, title: 'Pace · ultra pace', rows: 12, focus: true, closeOnEscape: true })
    return 'Ultra pace: read what it does and press Start'
  }
  const stopped = await startAuto($, plan, max, ultra, extra)
  const named = namedChecks(facts.checks)
  // The Check runs through sh when the goal is claimed, so what starts the run says which command it is
  return `${stopped ? `${stopped}. ` : ''}Ultra pace on: ${plan}${named ? ` (${named})` : ''}${overriddenText(policy)}`
}

// ======================================================================
// Hooks
// ======================================================================

/** `/pace …` run: what it answers, from the prompt or from a button in the window; `columns` sizes the pane */
async function paceCommand($: Engine, args: string, columns: number): Promise<string> {
  const c = commandOf(args)
  const a = route(c, await claudeHost($))
  switch (a.kind) {
    case 'say': return a.text
    case 'prefs': {
      const { band, line, onPace, warm } = a.prefs
      await setPrefs($, p => ({ ...p, ...(band != null ? { band } : {}), ...(line != null ? { line } : {}), ...(onPace != null ? { onPace } : {}), ...(warm ? { warm } : {}) }))
      if (warm) warmActions = 0
      return a.text
    }
    case 'stop': return stopCommand($, a.ultra)
    case 'resume': return resumeAuto($)
    case 'burst': return burstCommand($, a.on)
    case 'ignore': return ignoreCommand($, a.model, a.on)
    case 'status': return statusCommand($)
    // The person's say and task: on the board as the person, written by the Node bin
    case 'tell': case 'assign': return tellViaBin($, a)
    case 'approve': case 'deny': return answerViaBin($, a)
    case 'auto': return autoCommand($, a.plan, a.max, a.turnsGiven === true)
    case 'ultra': return ultraCommand($, a)
    case 'preview': return previewCommand($)
    case 'refresh': {
      const ok = await refreshAll($)
      return ok ? a.text : 'Could not reach the usage endpoint; showing the latest local figures'
    }
    case 'close':
      // The viewer quitting: its timeline pane goes with it, and the next /pace opens a fresh split
      await killPanes($, [planSplit])
      splitPane = undefined
      feeding = false
      return 'Pace split closed'
    case 'open':
      if (a.view === 'plan') return c.kind === 'timeline' ? timelineCommand($) : planCommand($, c.kind === 'plan' ? c.files : [])
      await tick($)
      return openAt($, a, columns)
  }
}

/** Claude Code as pace's host: tmux where it runs in it, its pane, a window, the band, the status line, toasts; pace drives it all */
async function claudeHost($: Engine): Promise<Host> {
  const surfaces: Surface[] = [...((await inTmux($)) ? ['split' as const] : []), 'pane', 'window', 'band', 'status', 'toast']
  return { name: 'Claude Code', input: 'prompt', surfaces, drives: ['prompt', 'compact', 'clear', 'effort', 'model', 'ping'], cache: true }
}

async function planCommand($: Engine, files: readonly string[]): Promise<string> {
  planShown = files.join(' ') || null
  const where = await openPlan($, true)
  return `Plan timeline opened ${where === 'split' ? 'in a tmux sidebar' : 'in a pane'}: ${(await shownPlans($)).map(p => p.plan).join(' beside ')}`
}

/** The split's timeline button: the plan's timeline under the Pace split, closed again when it is open; the sidebar beside Claude without a split */
async function timelineCommand($: Engine): Promise<string> {
  if (planSplit && (await $.process.run(paneExistsCommand(planSplit))).exitCode === 0) {
    await killPanes($, [planSplit])
    return 'Plan timeline closed'
  }
  if (splitPane && (await openPlanSplit($, { inside: true }).catch(() => false))) return `Plan timeline opened under the Pace split: ${(await shownPlans($)).map(p => p.plan).join(' beside ')}`
  return planCommand($, [])
}

/** A view opened where core/api.ts routed it: a tmux split or a window, each falling back to Claude's own pane */
async function openAt($: Engine, a: Extract<PaceAction, { kind: 'open' }>, columns: number): Promise<string> {
  // Activity runs bin/activity.ts in a split or a window (ADR 0025)
  if (a.view === 'activity') return openLive($, 'activity', a.surface === 'split' ? 'split' : 'window')
  // The fleet in tmux is bin/fleet.ts in a split, as /pace split is the viewer in one
  if (a.view === 'fleet' && a.surface === 'split') return openLive($, 'fleet', 'split')
  switch (a.surface) {
    case 'split': {
      let split: 'opened' | 'open' | false = false
      try { split = await openSplit($) } catch {}
      if (split === 'opened') return 'Pace opened in a tmux split; q there closes it'
      if (split === 'open') return 'Pace is already open in a tmux split'
      return openPane($, columns, 'Not inside tmux; ')
    }
    case 'window': {
      let opened = false
      try { opened = await openWindow($) } catch {}
      return opened ? 'Pace window opened; q closes it' : openPane($, columns, 'Could not open a terminal window; ')
    }
    default: return openPane($, columns, a.note ? `${a.note}; ` : '')
  }
}

/** Activity or the fleet, live (liveOf), in a tmux split beside Claude or a terminal window of its own; what to say */
async function openLive($: Engine, view: 'activity' | 'fleet', where: 'split' | 'window'): Promise<string> {
  const name = view === 'activity' ? 'Activity' : 'Fleet'
  const key = splitKeyOf(view, spendId)
  const split = where === 'split' && (await inTmux($))
  const open = split ? await viewPane($, key) : undefined
  if (open) {
    await focusPane($, open)
    return `${name} is already open in a tmux split`
  }
  const node = await nodeOf($)
  const home = await homeOf($)
  const failed = view === 'activity' ? ACTIVITY_WHERE : 'Could not open the fleet: run `node bin/fleet.ts` in a terminal'
  if (!node || !home) return failed
  const run = liveOf(view, '')
  const script = `${home}/.claude/pace-${view}.command`
  await $.fs.write(script, `#!/bin/sh\nprintf '\\033]0;Pace ${view}\\007'\nexec ${commandLine([node, `${$.plugin.root}/${run.bin}`, ...run.args])}\n`)
  await $.process.run(['chmod', '755', script])
  if (split) {
    const pane = await openMarked($, key, { direction: 'right', detached: true, size: view === 'activity' ? '55%' : '45%', beside: await $.env.get('TMUX_PANE'), run: script })
    if (pane !== null) return `${name} opened in a tmux split; q there closes it`
  }
  const r = await $.process.run(['open', '-a', terminalApp, script])
  return r.exitCode === 0 ? `${name} opened in a terminal window; q closes it` : failed
}

/** Claude's own pace pane, saying `why` it opened there instead */
async function openPane($: Engine, columns: number, why: string): Promise<string> {
  const now = await $.clock.now()
  await refreshShared($, now)
  const lines = paneLines(await snapshot($, now), now, paneLayout(Math.max(40, columns - 4), DEFAULT_PREFS))
  await $.ui.open({ id: PANE, title: 'Pace', rows: lines.length + 4, columns: 80, focus: true, closeOnEscape: true })
  if (surface !== 'terminal') return 'Pace pane opened'
  return `${why}Pace pane opened${why ? ' here' : ''}`
}

/** /pace answers in a toast: no transcript row, so the model never reads it and the context stays as it was */
function say($: Engine, text: string): {} {
  $.ui.toast(text)
  return {}
}

export const register: Register = (on, options) => {
  placement = options.placement === 'status' ? 'status' : 'above'
  ttlOption = options.cacheTtl === '5m' || options.cacheTtl === '1h' ? options.cacheTtl : 'auto'
  terminalApp = typeof options.terminal === 'string' && options.terminal ? options.terminal : 'Terminal'
  lastRow = undefined

  // $.pace: what pace knows, for other plugins, as of the last reply, reading or minute tick
  on('engine.create', async (_$, e, next) => {
    const pace: Pace = { snapshot: async () => published ?? snapshotOf(EMPTY, 0) }
    return { ...(await next(e)), pace }
  })

  on('session.start', async ($, e, next) => {
    cwd = e.cwd ?? ''
    // A new session says its own limits afresh
    lastLimits = ''
    surface = e.surface ?? 'terminal'
    spendId = await $.session.id().catch(() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
    await $.command.register({ name: 'pace', description: 'Rate-limit pace, prompting rate and the prompt cache, charted', argumentHint: USAGE, immediate: true })
    // The tools a run is driven by, listed from the first prompt in every session, refused while no run is on
    for (const t of [...TOOLS, ...BOARD_TOOLS]) {
      try { await $.tool.register({ name: t.name, description: t.description, inputSchema: t.input as unknown as Record<string, unknown>, isDeferred: false }) } catch {}
    }
    // A fresh set of timers before `load`, which re-arms a resumed run's hold among them
    for (const t of timers) t.cancel()
    boardAt = undefined
    boardSession = undefined
    noRepoUntil = 0
    boardKnown = false
    boardSeen = undefined
    wakeTold = ''
    askTold = ''
    startWake($)
    hostState = newHostState()
    keysTimer = undefined
    homeDir = null
    terminalId = null
    accountSeen = undefined
    // A new session knows its own model (or none yet): the band's weeks follow it
    seenModel = '\0'
    try { await setModel($, await modelOf($)) } catch {}
    timers = [
      $.clock.every(MIN, () => { void tick($).catch(() => {}) }),
      $.clock.every(15_000, () => { void cacheTick($).catch(() => {}) }),
      $.clock.every(5 * MIN, () => { void sampleCache($).catch(() => {}) }),
      // Per-model quotas only move through the endpoint: ask again every 3 minutes, and only after a prompt or any
      // session's spend since the last ask (another session's subagents spend without prompting)
      $.clock.every(3 * MIN, () => {
        void (async () => {
          // The minute's tick, which merges the store, has just run: this does not run it again
          const prompts = (await read($, promptsA)) ?? []
          const spent = (await read($, spendA)) ?? []
          const latest = Math.max(prompts[prompts.length - 1] ?? 0, ...spent.map(x => x.t))
          if (latest <= lastFetchPrompt) return
          lastFetchPrompt = latest
          await sampleUsageApi($)
        })().catch(() => {})
      }),
    ]
    try { await load($) } catch {}
    try {
      const usage = await $.session.usage()
      lastUsd = usage.cost?.usd ?? null
      await recordRateLimits($, usage.rateLimits)
    } catch {}
    try { await sampleCache($) } catch {}
    try { await sampleUsageApi($) } catch {}
    // The log and the feeds are pruned once a day, from here and in the background: never in a drawing
    void (async () => {
      const home = await homeOf($)
      if (home) await prune($, home, await $.clock.now())
    })().catch(() => {})
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    try { await recordRateLimits($, e.rateLimits) } catch {}
    // A reply's cost is what the ledger grew by since the last measurement, when the context moved with it
    const usd = e.cost && lastUsd != null && e.changed.includes('cost') ? e.cost.usd - lastUsd : undefined
    if (e.cost) {
      // Every reply counts toward the shared spend, a subagent's too; only the main thread's price the cache
      if (lastUsd != null && e.cost.usd > lastUsd) {
        try { await recordSpend($, e.cost.usd - lastUsd) } catch {}
      }
      lastUsd = e.cost.usd
    }
    if (e.changed.includes('context')) {
      try { await recordContext($, e.context.tokens, e.context.window, usd) } catch {}
    }
    return next(e)
  })

  // The cache TTL is said only when the model changes: keep it for the cache timer
  on('classic.PostModelSwitch', async ($, e, next) => {
    try {
      const ttl = e.cache_ttl === '5m' ? '5m' : '1h'
      await update($, ttlA, () => ttl)
      await $.store.set('ttl', ttl)
    } catch {}
    // The weeks the band shows are the new model's
    try { await setModel($, e.to_model); await refreshLine($) } catch {}
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    // A subagent's turn is not the session's: its end is never heard as one
    if (e.agentId !== undefined) return next(e)
    working = true
    if (!wakeTimer) startWake($)
    try { await turnStarted($) } catch {}
    return next(e)
  })

  // A turn that stops with background work or a cron set is waiting on it, not stalled: what ends it starts the next turn
  on('classic.Stop', async (_$, e, next) => {
    const tasks = (e.background_tasks ?? []).map(t => `${t.type} ${t.description}`.slice(0, 80))
    const crons = (e.session_crons ?? []).map(c => `cron ${c.schedule}`)
    inFlight = [...tasks, ...crons].join('; ') || undefined
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // The turn's tokens, a subagent's too: what it spent on the account (core/log.ts)
    try { await recordTokens($, e.usage) } catch {}
    if (e.agentId !== undefined) {
      active.delete(e.agentId)
      const r = await next(e)
      try { await fanoutReported($, e.agentId) } catch {}
      try { await subagentReported($, e.agentId, e.reason) } catch {}
      return r
    }
    working = false
    const r = await next(e)
    const waitingOn = inFlight
    inFlight = undefined
    try { await afterTurn($, e.answer, e.isAborted, waitingOn) } catch {}
    // A message that came during the turn is told as it ends
    void wakeCheck($).catch(() => {})
    return r
  })

  // On pace mode in a burst: each request thinks one effort level lighter, back as soon as the rate is steady.
  // Ultra pace instead runs the main thread at its gear's effort, and on its model once the cache is cold.
  on('turn.step', async function* ($, e, next) {
    const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
    if (e.agentId === undefined && typeof e.effort === 'string') lastEffort = e.effort
    // The model, where the session did not say it: the first main-thread request does
    if (e.agentId === undefined && !seenModel && e.model) { try { await setModel($, e.model) } catch {} }
    const ultra = prefs.auto && !prefs.auto.paused ? prefs.auto.ultra : undefined
    let step = e
    if (e.agentId === undefined && ultra) {
      mainModel = mainModelFor(ultra.gear, mainModel, !published || coldAt(published, await $.clock.now()))
      // Claude Code's gears come from Claude's ladder (core/gears.ts), so the effort is one of its own
      step = { ...e, model: requestModel(mainModel, e.model), ...(e.effort != null ? { effort: ultra.gear.effort as NonNullable<typeof e.effort> } : {}) }
    } else if (prefs.onPace && published && e.effort != null) {
      step = { ...e, effort: effortFor(Q.forModel(published, e.model), e.effort) }
    }
    const r = yield* next(step)
    // Whose the next dollars are: subagents' requests come through here too
    if (r.usage?.model) answered.push(r.usage.model)
    return r
  })

  // Auto mode's instructions: fixed text after the engine's sections, so the prompt cache keeps them
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
    if (!auto || auto.paused) return r
    const section = auto.ultra ? { id: 'pace:ultra', text: ultraProtocol() } : { id: 'pace:auto', text: protocol() }
    return { sections: [...r.sections, { ...section, scope: 'session' as const }] }
  })

  // No one is at the keyboard in auto mode: take the recommended answer
  // The plan file changes only through pace_replan while a run follows it: a model's Edit, Write or NotebookEdit of it is refused (a shell command is seen when the turn ends, guardPlan)
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
    on('tool.call', { tool } as never, ((async ($: Engine, e: Record<string, unknown>, next: (e: unknown) => unknown) => {
      const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
      const target = e.file_path ?? e.notebook_path
      if (auto && !auto.paused && isJsonPlan(auto.plan) && typeof target === 'string' && resolveFrom(cwd, target) === resolveFrom(cwd, auto.plan)) return { deny: planEditDenied(auto.plan) }
      return next(e)
    }) as never))
  }

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
    if (!auto || auto.paused) return next(e)
    // Some questions are the user's: declined, with what to do instead
    const topic = askedAbout(e.questions, auto.neverAnswer)
    if (topic) return { deny: neverAnswerMessage(topic) }
    return { result: { questions: e.questions, answers: answerQuestions(e.questions) } }
  })

  for (const t of [...TOOLS, ...BOARD_TOOLS]) {
    on('tool.call', { tool: `mcp__pace__${t.name}` } as never, ((async ($: Engine, e: Record<string, unknown>) => {
      const turn = toolChain.then(() => paceTool($, t.name, e))
      toolChain = turn.catch(() => undefined)
      return turn
    }) as never))
  }

  // Ultra pace's gear on the Agent tool: subagents on its model, and no more at once than it allows
  on('agent.spawn', async ($, e, next) => {
    const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
    const g = auto && !auto.paused ? auto.ultra?.gear : undefined
    if (!g) return next(e)
    // A quality gate the goal named is no worker: it runs on the model it asks for and the gear does not count it
    if (isReviewer(e.subagentType, auto?.ultra?.reviewers)) return next(e)
    if (!spawnAllowed(g, active.size)) {
      return { deny: `Pace allows ${g.subagents} subagent${g.subagents === 1 ? '' : 's'} at a time while the quota is at this pace: wait for one to finish, or do this inline.` }
    }
    const r = await next({ ...e, model: subagentModelFor(g, e.model) })
    if (r.agentId) active.add(r.agentId)
    return r
  })

  on('ui.render', { component: 'Pane', requestId: AUTO_PANE }, async ($, e) => drawOnboarding($, e))
  on('ui.render', { component: 'Pane', requestId: PLAN_PANE }, async ($, e) => drawPlan($, e))

  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') { try { await notified($) } catch {} }
    if (!e.command && !e.isMeta) {
      warmActions = 0
      try {
        await recordPrompt($)
        await refreshLine($)
      } catch {}
    }
    return next(e)
  })

  on('command.run', { command: 'pace' }, async ($, e) => say($, await paceCommand($, e.args ?? '', e.presentation?.columns ?? 80)))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || placement !== 'above') return next(e)
    const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
    if (!prefs.band) return next(e)
    const now = (await read($, nowA)) || (await $.clock.now())
    const preview = (await read($, previewA)) > (await $.clock.now())
    const ours = drawBand($, e, await snapshot($), now, preview)
    const below = await next(e)
    const { Box } = $.ui.resolve(e)
    return <Box flexDirection="column">{ours}{below ?? null}</Box>
  })

  // The split's viewer would show stale figures once the session that feeds it is gone
  on('session.end', async ($, e, next) => {
    await killPanes($, [splitPane, planSplit])
    wakeTimer?.cancel()
    wakeTimer = undefined
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
    const now = (await read($, nowA)) || (await $.clock.now())
    if (e.surface !== 'terminal') return drawSplit($, e, await feedOf($, await snapshot($), now), now)
    return drawPane($, e, await snapshot($), prefs, now)
  })
}
