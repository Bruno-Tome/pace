// The Codex hook: run by Codex on SessionStart, UserPromptSubmit, PostToolUse, Stop and Interrupt with the event's
// JSON on stdin. Reads the session's rollout on from where it last stopped and writes the session's feed,
// ~/.local/state/pace/feeds/codex-<session>.json, for the band and Herdr's fleet. Run by Node, which strips the
// types: `node adapters/codex/hook.ts`.
//
// It always exits 0: pace never gets in Codex's way. Async hooks can overlap, so a lock keeps one writer at a time.
// What it says goes on stdout as the event's JSON: a warning as `systemMessage`, once per window.
//
// A prompt that is `/pace` or `$pace` (the pace skill by name; the custom prompt sends `/pace <args>`) is pace's
// (core/api.ts routes it for Codex as a host): its answer blocks the prompt, so the model never gets it, except auto mode's start and
// resume, which go on to Codex with auto mode's instructions. At a turn's end (Stop, run synchronously) auto mode
// steps the run (core/run.ts, the machine every host shares): the next prompt keeps Codex going, a short hold or wait
// is waited out in the hook, a longer one is looked at again by the next hook. The agent's tool calls come from pace's
// MCP server (bin/pace-mcp.ts) through a file this hook is the one writer of. In Herdr every view opens there first (.agents/decisions/0001-herdr-first.md).

import { execFileSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import type { PaceAuto } from '../../types'
import { alertsOf } from '../../core/alerts.ts'
import { revisionsOf, stepsOf } from '../../core/plan.ts'
import { commandOf } from '../../core/command.ts'
import { feedFile, harnessIdOf, type PaceFeed } from '../../core/host.ts'
import { eventsOf } from '../../core/log.ts'
import { snapshotOf } from '../../core/model.ts'
import { drive, idle, markerEvents, plainText, plansFor, route, viewLines, liveOf, autoOfRun, protocol, type Host, type PaceAction, type PaceView, type Run, type RunEvent } from '../../core/api.ts'
import { paceArgsOf } from '../../core/command.ts'
import { emailOfJwt } from '../../core/account.ts'
import { accountFor } from '../account.ts'
import { appendLog, pruneLog, sessionFeeds, writeFeed } from '../log.ts'
import { diskFiles } from '../mcp/disk.ts'
import { inboxFrom, readRunFile, runPath, type RunFile } from '../mcp/state.ts'
import { paneOfEnv } from '../../core/tmux.ts'
import { hostKeyOf } from '../../core/viewspec.ts'
import { showInSplit } from '../tmux.ts'
import { openInHerdr } from './open.ts'
import { carry, dueEvents, live, lookAtWait, roomFor, runOfFeed } from './run.ts'
import { codexMetered, hookInputOf, nextFeed, rolloutOf, type HookInput, type RolloutLast } from './rollout.ts'

/** Where the hook keeps how far into a session's rollout it has read, relative to the home directory */
const cursorFile = (session: string) => `.local/state/pace/codex/${session.replace(/[^A-Za-z0-9_-]/g, '_')}.json`

/** Where the hook keeps the warnings already said, shared by Codex's sessions, relative to the home directory */
const ALERTED_FILE = '.local/state/pace/codex/alerted.json'
/** How long the Stop hook may wait out a hold: under the 600 seconds Codex gives a hook by default */
const HOOK_BUDGET_MS = Number(process.env.PACE_HOOK_BUDGET_MS) || 9 * 60_000
/** The MCP server's folder and this host's key in it: Codex's config names one key, so one run at a time is served */
const MCP_DIR = '.local/state/pace/mcp'
const MCP_KEY = 'codex'
/** Columns a view drawn into an answer takes */
const TEXT_COLS = 90

const root = join(import.meta.dirname, '../..')

/** What a hook says back to Codex, as the event's JSON */
type Output = { decision?: 'block'; reason?: string; systemMessage?: string; hookSpecificOutput?: { hookEventName: string; additionalContext: string } }

/** How long to wait for another hook's lock, and when a lock left behind counts as abandoned */
const LOCK_WAIT_MS = 2000
const LOCK_STALE_MS = 10_000

type Cursor = { path: string; offset: number; last?: RolloutLast }

function cursorOf(path: string): Cursor | null {
  try {
    const c = JSON.parse(readFileSync(path, 'utf8')) as Partial<Cursor>
    if (typeof c.path !== 'string' || typeof c.offset !== 'number') return null
    // The token totals the last read ended on; a cursor from before them reads on from none
    const last = c.last && typeof c.last === 'object' ? (c.last as RolloutLast) : undefined
    return { path: c.path, offset: c.offset, ...(last ? { last } : {}) }
  } catch {
    return null
  }
}

/** The rollout's whole lines from `offset` on, and the offset after the last of them; a torn last line waits */
function readFrom(path: string, offset: number): { text: string; offset: number } {
  const size = statSync(path).size
  const from = size < offset ? 0 : offset
  const fd = openSync(path, 'r')
  try {
    const bytes = Buffer.alloc(size - from)
    readSync(fd, bytes, 0, bytes.length, from)
    const end = bytes.lastIndexOf(0x0a) + 1
    return { text: bytes.subarray(0, end).toString('utf8'), offset: from + end }
  } finally {
    closeSync(fd)
  }
}

function writeAtomically(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, text)
  renameSync(`${path}.tmp`, path)
}

/** Runs `body` holding the session's lock; gives up on a lock it cannot get, rather than hold Codex up */
function withLock(path: string, body: () => void): void {
  mkdirSync(dirname(path), { recursive: true })
  const until = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      closeSync(openSync(path, 'wx'))
      break
    } catch {
      if (existsSync(path) && Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) rmSync(path, { force: true })
      else if (Date.now() > until) return
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  try {
    body()
  } finally {
    rmSync(path, { force: true })
  }
}

/** The email Codex is signed in with: its id token's claim; null signed out or on an API key */
function codexEmail(home: string): string | null {
  const auth = readJson(join(home, '.codex/auth.json')) as { tokens?: { id_token?: unknown } } | null
  return typeof auth?.tokens?.id_token === 'string' ? emailOfJwt(auth.tokens.id_token) : null
}

/** The session's own feed and the other live ones, each with its quota's history (Codex's, and pi's signed in with ChatGPT) */
const feedsOf = (home: string, session: string, now: number) => sessionFeeds(home, now, f => f.host === 'codex' && f.session === session)

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** The session's feed after the event; written, and returned */
function update(home: string, input: HookInput): PaceFeed {
  const feedPath = join(home, feedFile('codex', input.session))
  const cursorPath = join(home, cursorFile(input.session))
  const last = cursorOf(cursorPath)
  const start = last && last.path === input.transcript ? last.offset : 0
  const read = input.transcript && existsSync(input.transcript) ? readFrom(input.transcript, start) : { text: '', offset: start }
  const now = Date.now()
  const { own, others } = feedsOf(home, input.session, now)
  const rolled = rolloutOf(read.text, last && last.path === input.transcript ? last.last : undefined)
  const terminal = paneOfEnv(process.env.TMUX_PANE)
  const account = accountFor(home, 'codex', codexEmail(home))
  const feed = nextFeed(own, input, rolled, now, terminal, others, account)
  // The events after the feed is worked out from the log, so none is counted twice
  // Each reply's tokens at its own time, as the rollout says
  const replies = rolled.usage.map(u => ({ at: u.at, tokens: u.tokens, ...(u.model ? { model: u.model } : {}) }))
  appendLog(home, 'codex', { provider: 'codex', ...(account ? { account } : {}), session: input.session, host: 'codex', cwd: input.cwd }, [...eventsOf(codexMetered(input, rolled, now, terminal, account)), ...replies], now)
  writeFeed(feedPath, feed)
  pruneLog(home, now)
  if (input.transcript) writeAtomically(cursorPath, JSON.stringify({ path: input.transcript, offset: read.offset, last: rolled.last }))
  return feed
}

/** The feed with auto mode's run set, or ended with null; written */
function withAuto(home: string, feed: PaceFeed, auto: PaceAuto | null): PaceFeed {
  const { auto: _, ...rest } = feed.snapshot
  const next = { ...feed, snapshot: auto ? { ...rest, auto } : rest }
  writeFeed(join(home, feedFile('codex', feed.session)), next)
  return next
}

/** A plan's text, as named from the session's folder; empty when it cannot be read */
function planText(cwd: string, plan: string): string {
  try {
    return readFileSync(join(cwd, plan), 'utf8')
  } catch {
    return ''
  }
}

/** A view drawn as text, for an answer */
function viewText(home: string, feed: PaceFeed, view: PaceView, files: readonly string[] = []): string {
  const now = Date.now()
  const plans = view === 'plan' ? plansFor(feed, files).map(plan => ({ plan, text: planText(feed.cwd, plan) })) : []
  return plainText(viewLines(view, { feed, others: view === 'fleet' ? feedsOf(home, feed.session, now).others : [], plans, now, cols: TEXT_COLS }))
}

/** The command that shows `view` live, in a split or a window */
function liveCommand(home: string, feed: PaceFeed, view: PaceView, files?: readonly string[]): string {
  const feedPath = join(home, feedFile('codex', feed.session))
  if (view !== 'plan') {
    const run = liveOf(view, feedPath, harnessIdOf(feed))
    return ['node', join(root, run.bin), ...run.args].map(p => (p === 'node' ? p : `'${p}'`)).join(' ')
  }
  // The timeline's sidebar reads a plan feed: the plans shown, and auto mode's run on the first
  const [plan, also] = plansFor(feed, files ?? [])
  const planFeed = join(home, `.local/state/pace/codex/${feed.session.replace(/[^A-Za-z0-9_-]/g, '_')}.plan.json`)
  const entry = (p: string) => ({ plan: p, path: join(feed.cwd, p), auto: feed.snapshot.auto?.plan === p ? feed.snapshot.auto : null })
  writeAtomically(planFeed, JSON.stringify({ ...entry(plan!), at: Date.now(), ...(also ? { also: entry(also) } : {}) }))
  return `node '${join(root, 'bin/plan-viewer.ts')}' '${planFeed}'`
}

/** Codex as pace's host: no pane or band of its own, so a split, a window or the answer; it can only be sent prompts */
function codexHost(): Host {
  const surfaces: Host['surfaces'] = [...(process.env.HC_TERMINAL_ID ? ['herdr' as const] : []), ...(process.env.TMUX ? ['split' as const] : []), 'answer', ...(process.platform === 'darwin' ? ['window' as const] : [])]
  return { name: 'Codex', input: 'prompt', surfaces, drives: ['prompt'], cache: false, holdUpTo: HOOK_BUDGET_MS }
}

/** A view opened on one of Codex's surfaces, or Herdr's with its fallback; what to say back */
function show(home: string, feed: PaceFeed, a: Extract<PaceAction, { kind: 'open' }>): string {
  const note = a.note ? `${a.note}\n\n` : ''
  if (a.surface === 'herdr') {
    const r = openInHerdr(a.view === 'pane' ? '' : a.view, 'codex', 'Codex', feed.account)
    return r.opened || !a.fallback || a.fallback.kind !== 'open' ? r.text : `${r.text}\n\n${show(home, feed, a.fallback)}`
  }
  if (a.surface === 'split') {
    try {
      const where = showInSplit(hostKeyOf(a.view, feed), liveCommand(home, feed, a.view, a.files))
      return note + (where === 'opened' ? 'Pace opened in a tmux split; q there closes it' : 'Pace is already open in a tmux split')
    } catch {
      return note + viewText(home, feed, a.view, a.files)
    }
  }
  if (a.surface === 'window') {
    const file = join(home, `.local/state/pace/codex/${feed.session.replace(/[^A-Za-z0-9_-]/g, '_')}.command`)
    writeAtomically(file, `#!/bin/sh\nexec ${liveCommand(home, feed, a.view, a.files)}\n`)
    chmodSync(file, 0o755)
    try {
      execFileSync('open', [file], { stdio: 'ignore', timeout: 5000 })
      return `${note}Pace window opened; q closes it`
    } catch {
      return note + viewText(home, feed, a.view, a.files)
    }
  }
  return note + viewText(home, feed, a.view, a.files)
}

const block = (reason: string): Output => ({ decision: 'block', reason })
const goOn = (context: string): Output => ({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } })
/** What one hook call does to the run: lifts it from the feed, carries events out on it, stores it (and the file the MCP server reads) once */
class Session {
  run: Run
  prompts: string[] = []
  says: string[] = []
  applied: number
  private home: string
  private cwd: string
  private feed: PaceFeed
  constructor(home: string, cwd: string, feed: PaceFeed) {
    this.home = home
    this.cwd = cwd
    this.feed = feed
    this.run = runOfFeed(feed)
    this.applied = readRunFile(diskFiles, join(home, MCP_DIR), MCP_KEY)?.applied ?? 0
  }
  dispatch(events: readonly RunEvent[]): void {
    const c = carry(this.run, events, roomFor(this.feed, Date.now()), this.cwd)
    this.run = c.run
    this.prompts.push(...c.prompts)
    this.says.push(...c.says)
  }
  /** What fell due while no hook ran: a wait past its maximum, a hold that is over */
  due(): void {
    const now = Date.now()
    if (!live(this.run)) return
    const events = dueEvents(this.run, now)
    if (this.run.phase === 'held' && this.run.hold && this.run.hold.until <= now) events.push({ at: now, kind: 'timer', name: 'hold' })
    if (events.length) this.dispatch(events)
  }
  /** A turn exists for what follows, whoever started it */
  turn(owner?: 'user'): void {
    if (!live(this.run) || this.run.turn) return
    this.dispatch([{ at: Date.now(), kind: 'turn.start', owner: owner ?? (this.run.sent ? 'pace' : 'other') }])
  }
  /** The agent's calls the MCP server queued, applied in order */
  tools(): void {
    const events = inboxFrom(diskFiles, join(this.home, MCP_DIR), MCP_KEY, this.applied)
    this.applied += events.length
    if (live(this.run) && events.length) this.dispatch(events)
  }
  /** A run starting leaves the calls of an earlier one behind */
  fresh(): void { this.applied = inboxFrom(diskFiles, join(this.home, MCP_DIR), MCP_KEY, 0).length }
  planText(): string {
    try { return readFileSync(join(this.cwd, this.run.plan), 'utf8') } catch { return '' }
  }
  /** Stores the run in the feed and in the MCP server's file; none for a run that ended */
  save(): void {
    const r = this.run
    const gone = r.phase === 'idle' || (r.phase === 'done' && !r.closing)
    this.feed = withAuto(this.home, this.feed, gone ? null : autoOfRun(r))
    if (!gone) {
      const file: RunFile = { run: r, room: roomFor(this.feed, Date.now()), steps: stepsOf(this.planText(), false), applied: this.applied }
      diskFiles.write(runPath(join(this.home, MCP_DIR), MCP_KEY), JSON.stringify(file))
    }
  }
}

/** `/pace <args>` in Codex, carried out; what to say back */
async function command(home: string, feed: PaceFeed, args: string, cwd: string): Promise<Output> {
  const a = route(commandOf(args), codexHost())
  switch (a.kind) {
    case 'say': case 'refresh': case 'prefs': return block(a.text)
    case 'open': return block(show(home, feed, a))
    case 'close': return block('Close the pace split with q there')
    case 'ultra': case 'preview': return block('Ultra pace is not in Codex')
    default: {
      const d = await drive(a, {
        cwd, now: Date.now(), stored: feed.snapshot.auto ?? null,
        list: async dir => { try { return readdirSync(dir) } catch { return [] } },
        read: async p => { try { return readFileSync(p, 'utf8') } catch { return '' } },
      })
      if (!d) return block('pace does not know this command in Codex')
      const first = d.events[0]
      if (first) {
        const s = new Session(home, cwd, feed)
        if (first.kind === 'start') { s.run = idle(); s.fresh() }
        if (first.kind === 'resume' && d.plan) s.run = { ...s.run, plan: d.plan }
        s.dispatch(d.events)
        s.save()
        // The first prompt of a run is the one this prompt carries on to Codex, with the instructions
        if ((first.kind === 'start' || first.kind === 'resume') && s.prompts.length) return goOn(`${protocol()}\n\n${s.prompts.join('\n\n')}`)
      }
      return block(d.say)
    }
  }
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms))

/** A turn's end: the run decides on the agent's calls and its marker; a wait or a hold short enough is waited out here, else the next hook looks again */
function atStop(home: string, input: HookInput, feed: PaceFeed): Output {
  const s = new Session(home, input.cwd, feed)
  if (!live(s.run)) return {}
  const deadline = Date.now() + HOOK_BUDGET_MS
  s.due()
  s.turn()
  s.tools()
  const text = s.planText()
  s.dispatch(markerEvents(input.answer ?? '', { at: Date.now(), steps: stepsOf(text, false), mode: s.run.mode, why: 'answer', revision: revisionsOf(text) }))
  for (;;) {
    const now = Date.now()
    if (s.prompts.length || !live(s.run)) break
    if (s.run.phase === 'held' && s.run.hold && s.run.hold.until <= deadline) {
      sleep(s.run.hold.until - now)
      s.dispatch([{ at: Date.now(), kind: 'timer', name: 'hold' }])
      continue
    }
    if (s.run.wait && now < deadline) {
      const events = [...dueEvents(s.run, now), ...lookAtWait(s.run, input.cwd, now)]
      if (events.length) { s.dispatch(events); continue }
      sleep(Math.min(500, deadline - now))
      continue
    }
    break
  }
  s.save()
  if (s.prompts.length) return block(s.prompts.join('\n\n'))
  const held = s.run.phase === 'held' ? ['/pace auto resume goes on now'] : []
  const said = [...s.says, ...held].join('. ')
  return said ? { systemMessage: said } : {}
}

/** The warnings not yet said in this window, said once across Codex's sessions */
function warnings(home: string, feed: PaceFeed): string | null {
  const path = join(home, ALERTED_FILE)
  const said = readJson(path)
  const seen = new Set<string>(Array.isArray(said) ? said.filter((x): x is string => typeof x === 'string') : [])
  const fresh = alertsOf(snapshotOf(feed.snapshot, Date.now())).filter(a => !seen.has(a.id))
  if (!fresh.length) return null
  for (const a of fresh) seen.add(a.id)
  writeAtomically(path, JSON.stringify([...seen].slice(-200)))
  return fresh.map(a => `pace: ${a.text}`).join('\n')
}

/** Runs `body` holding the session's lock; null when the lock could not be had */
function locked<T>(home: string, input: HookInput, body: () => T): T | null {
  let out: T | null = null
  withLock(join(home, `${cursorFile(input.session)}.lock`), () => { out = body() })
  return out
}

async function main(): Promise<void> {
  const input = hookInputOf(readFileSync(0, 'utf8'))
  if (!input) return
  const home = homedir()
  const args = input.event === 'UserPromptSubmit' ? paceArgsOf(input.prompt ?? '') : null
  let out: Output = {}
  const feed = locked(home, input, () => update(home, input))
  if (!feed) return
  {
    if (input.event === 'Stop') out = atStop(home, input, feed)
    else if (args != null) out = await command(home, feed, args, input.cwd)
    else if (input.event === 'UserPromptSubmit') out = atPrompt(home, input, feed)
    else if (input.event === 'Interrupt') {
      const s = new Session(home, input.cwd, feed)
      if (live(s.run)) { s.turn(); s.dispatch([{ at: Date.now(), kind: 'turn.end', why: 'interrupt', running: false }]); s.save() }
    }
  }
  const warning = warnings(home, feed)
  if (warning) out = { ...out, systemMessage: out.systemMessage ? `${out.systemMessage}\n${warning}` : warning }
  if (Object.keys(out).length) process.stdout.write(JSON.stringify(out))
}

/** A prompt of the person's on a live run: what fell due, a wait that has cleared since the last turn, then their turn */
function atPrompt(home: string, input: HookInput, feed: PaceFeed): Output {
  const s = new Session(home, input.cwd, feed)
  if (!live(s.run)) return {}
  s.due()
  if (s.run.wait) s.dispatch(lookAtWait(s.run, input.cwd, Date.now()))
  s.turn(s.prompts.length ? undefined : 'user')
  s.save()
  return s.prompts.length ? goOn(s.prompts.join('\n\n')) : {}
}

main().catch(() => {
  // A feed not written this time is written on the next event
})