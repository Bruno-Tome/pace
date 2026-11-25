// The Codex hook: run by Codex on SessionStart, UserPromptSubmit, PostToolUse, Stop and Interrupt with the event's
// JSON on stdin. Reads the session's rollout on from where it last stopped and writes the session's feed,
// ~/.local/state/pace/feeds/codex-<session>.json, for the band and the fleet. Run by Node, which strips the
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
// MCP server (bin/pace-mcp.ts) through a file this hook is the one writer of. In tmux a view opens in a split (adapters/tmux.ts).

import { execFileSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import type { PaceAuto } from '../../types'
import { alertsOf } from '../../core/alerts.ts'
import { isJsonPlan } from '../../core/paths.ts'
import { commandOf } from '../../core/command.ts'
import { feedFile, harnessIdOf, type PaceFeed } from '../../core/host.ts'
import { eventsOf } from '../../core/log.ts'
import { snapshotOf } from '../../core/model.ts'
import { boardtools } from '../../core/api.ts'
import { hookModeOf } from '../../core/spawn.ts'
import { guardPlanText, planState, keepRun, drive, idle, markerEvents, plainText, plansFor, route, viewLines, liveOf, autoOfRun, protocol, type Host, type PaceAction, type PaceView, type Run, type RunEvent } from '../../core/api.ts'
import { paceArgsOf } from '../../core/command.ts'
import { emailOfJwt } from '../../core/account.ts'
import { accountFor } from '../account.ts'
import { appendLog, pruneLog, sessionFeeds, writeFeed } from '../log.ts'
import { diskFiles } from '../mcp/disk.ts'
import { inboxFrom, readRunFile, runPath, type RunFile } from '../mcp/state.ts'
import { commandLine, paneOfEnv } from '../../core/tmux.ts'
import { hostKeyOf } from '../../core/viewspec.ts'
import { showInSplit } from '../tmux.ts'
import { answerBoardSpawn, boardReading, tellBoard } from '../board-port.ts'
import { carry, codexWho, dueEvents, fileIO, live, lookAtWait, roomFor, runOfFeed } from './run.ts'
import { codexMetered, hookInputOf, nextFeed, rolloutOf, type HookInput, type RolloutLast } from './rollout.ts'

/** Where the hook keeps how far into a session's rollout it has read, relative to the home directory */
const cursorFile = (session: string) => `.local/state/pace/codex/${session.replace(/[^A-Za-z0-9_-]/g, '_')}.json`

/** Where the hook keeps the plan file's text as the turn began, for the Stop to compare with: a hook lives one event at a time */
const planBaseFile = (session: string) => cursorFile(session).replace(/\.json$/, '.plan-base.json')
/** Where the hook keeps the refusals already said in a session (a run file refused, a tick refused), so each is said once */
const toldFile = (session: string) => cursorFile(session).replace(/\.json$/, '.told.json')

/** Where the hook keeps what the board has already told the session (the told of core/boardtools.ts wakeOf): the unread messages it was woken for, so each is told once */
const boardToldFile = (session: string) => cursorFile(session).replace(/\.json$/, '.board-told.json')
const askToldFile = (session: string) => cursorFile(session).replace(/\.json$/, '.ask-told.json')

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

/** The program that shows `view` live, in a split or a window: its argv, for the host to quote */
function liveCommand(home: string, feed: PaceFeed, view: PaceView, files?: readonly string[]): string[] {
  const feedPath = join(home, feedFile('codex', feed.session))
  if (view !== 'plan') {
    const run = liveOf(view, feedPath, harnessIdOf(feed))
    return ['node', join(root, run.bin), ...run.args]
  }
  // The timeline's sidebar reads a plan feed: the plans shown, and auto mode's run on the first
  const [plan, also] = plansFor(feed, files ?? [])
  const planFeed = join(home, `.local/state/pace/codex/${feed.session.replace(/[^A-Za-z0-9_-]/g, '_')}.plan.json`)
  const entry = (p: string) => ({ plan: p, path: join(feed.cwd, p), auto: feed.snapshot.auto?.plan === p ? feed.snapshot.auto : null })
  writeAtomically(planFeed, JSON.stringify({ ...entry(plan!), at: Date.now(), ...(also ? { also: entry(also) } : {}) }))
  return ['node', join(root, 'bin/plan-viewer.ts'), planFeed]
}

/** Codex as pace's host: no pane or band of its own, so a split, a window or the answer; it can only be sent prompts */
function codexHost(): Host {
  const surfaces: Host['surfaces'] = [...(process.env.TMUX ? ['split' as const] : []), 'answer', ...(process.platform === 'darwin' ? ['window' as const] : [])]
  return { name: 'Codex', input: 'prompt', surfaces, drives: ['prompt'], cache: false, holdUpTo: HOOK_BUDGET_MS }
}

/** A view opened on one of Codex's surfaces; what to say back */
function show(home: string, feed: PaceFeed, a: Extract<PaceAction, { kind: 'open' }>): string {
  const note = a.note ? `${a.note}\n\n` : ''
  if (a.surface === 'split') {
    try {
      const where = showInSplit(hostKeyOf(a.view, feed), liveCommand(home, feed, a.view, a.files), a.view)
      return note + (where === 'opened' ? 'Pace opened in a tmux split; q there closes it' : 'Pace is already open in a tmux split')
    } catch {
      return note + viewText(home, feed, a.view, a.files)
    }
  }
  if (a.surface === 'window') {
    const file = join(home, `.local/state/pace/codex/${feed.session.replace(/[^A-Za-z0-9_-]/g, '_')}.command`)
    writeAtomically(file, `#!/bin/sh\nexec ${commandLine(liveCommand(home, feed, a.view, a.files))}\n`)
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
  /** The refusals of a run file or of a tick that this hook call has to say: new ones only, each said once in a session */
  refusals: string[] = []
  applied: number
  private home: string
  private cwd: string
  private feed: PaceFeed
  private told: Set<string>
  constructor(home: string, cwd: string, feed: PaceFeed) {
    this.home = home
    this.cwd = cwd
    this.feed = feed
    this.run = runOfFeed(feed)
    const told = readJson(join(home, toldFile(feed.session)))
    this.told = new Set(Array.isArray(told) ? told.filter((x): x is string => typeof x === 'string') : [])
    this.applied = readRunFile(diskFiles, join(home, MCP_DIR), MCP_KEY)?.applied ?? 0
  }
  async dispatch(events: readonly RunEvent[]): Promise<void> {
    const c = await carry(this.run, events, roomFor(this.feed, Date.now()), this.cwd, { session: this.feed.session, host: 'codex', model: this.feed.model ?? null, agent: null }, hookModeOf('codex', this.feed.permission), this.baseOf(this.run.plan))
    this.run = c.run
    this.prompts.push(...c.prompts)
    this.says.push(...c.says)
    this.refuse(...c.refused)
    if (c.planText !== undefined) this.moveBase(c.planText)
  }
  /** A turn begins on a plan file: the file as it stands is what a person left it, and the Stop compares with it */
  async begin(): Promise<void> {
    const path = join(this.home, planBaseFile(this.feed.session))
    rmSync(path, { force: true })
    if (!live(this.run) || !isJsonPlan(this.run.plan)) return
    writeAtomically(path, JSON.stringify({ path: this.run.plan, text: await fileIO(this.cwd).read(this.run.plan) }))
  }
  /** The turn's baseline, or none (no turn was begun here, or the file cannot be read) */
  private base(): { path: string; text: string } | null {
    const b = readJson(join(this.home, planBaseFile(this.feed.session)))
    const o = b && typeof b === 'object' ? (b as Record<string, unknown>) : {}
    return typeof o.path === 'string' && typeof o.text === 'string' ? { path: o.path, text: o.text } : null
  }
  /** What a patch must find on disk: the turn's baseline for this plan, or none */
  private baseOf(plan: string): string | undefined {
    const b = this.base()
    return b && b.path === plan ? b.text : undefined
  }
  /** pace wrote the plan file (a patch it carried out): its text is pace's own, no one's edit */
  private moveBase(text: string): void {
    const b = this.base()
    if (b && b.path === this.run.plan) writeAtomically(join(this.home, planBaseFile(this.feed.session)), JSON.stringify({ ...b, text }))
  }
  /** The turn ends: a plan file changed by anything but pace is put back as the turn began; what is said, or undefined. The baseline is spent */
  async end(): Promise<string | undefined> {
    const b = this.base()
    rmSync(join(this.home, planBaseFile(this.feed.session)), { force: true })
    if (!b || b.path !== this.run.plan || !isJsonPlan(b.path)) return undefined
    const said = await guardPlanText(fileIO(this.cwd), b.path, b.text)
    if (said) this.refusals.push(said)
    return said
  }
  /** A refusal to say: not one this session has said before */
  refuse(...texts: string[]): void {
    const fresh = texts.filter((t, i) => !this.told.has(t) && texts.indexOf(t) === i)
    if (!fresh.length) return
    for (const t of fresh) this.told.add(t)
    this.refusals.push(...fresh)
    writeAtomically(join(this.home, toldFile(this.feed.session)), JSON.stringify([...this.told].slice(-50)))
  }
  /** What a hook call says back with what it has to say of its own: the refusals, beside whatever the output already says */
  said(out: Output): Output {
    return this.refusals.length ? { ...out, systemMessage: [out.systemMessage, ...this.refusals].filter(Boolean).join('. ') } : out
  }
  /** What fell due while no hook ran: a wait past its maximum, a hold that is over */
  async due(): Promise<void> {
    const now = Date.now()
    if (!live(this.run)) return
    const events = dueEvents(this.run, now)
    if (this.run.phase === 'held' && this.run.hold && this.run.hold.until <= now) events.push({ at: now, kind: 'timer', name: 'hold' })
    if (events.length) await this.dispatch(events)
  }
  /** A turn exists for what follows, whoever started it */
  async turn(owner?: 'user'): Promise<void> {
    if (!live(this.run) || this.run.turn) return
    await this.dispatch([{ at: Date.now(), kind: 'turn.start', owner: owner ?? (this.run.sent ? 'pace' : 'other') }])
  }
  /** The agent's calls the MCP server queued, applied in order */
  async tools(): Promise<void> {
    const events = inboxFrom(diskFiles, join(this.home, MCP_DIR), MCP_KEY, this.applied)
    this.applied += events.length
    if (live(this.run) && events.length) await this.dispatch(events)
  }
  /** A run starting leaves the calls of an earlier one behind */
  fresh(): void { this.applied = inboxFrom(diskFiles, join(this.home, MCP_DIR), MCP_KEY, 0).length }
  /** The plan as the shared reader has it: a Markdown plan's lines, or a plan file's steps with the run file's ticks */
  plan() { return planState(fileIO(this.cwd), this.run.plan) }
  /** Stores the run in the feed and in the MCP server's file; none for a run that ended */
  async save(): Promise<void> {
    const r = this.run
    const gone = r.phase === 'idle' || (r.phase === 'done' && !r.closing)
    this.feed = withAuto(this.home, this.feed, gone ? null : autoOfRun(r))
    if (!gone) {
      const plan = await this.plan()
      // A plan file that is not valid is said once in the session, and the server is told, so a step done is answered with why (a run file that is refused is said below, where it cannot be kept)
      const refused = plan.refused && plan.refused.startsWith(r.plan) ? plan.refused : undefined
      if (refused) this.refuse(`pace: ${refused}`)
      const file: RunFile = { run: r, room: roomFor(this.feed, Date.now()), steps: plan.steps, applied: this.applied, ticks: plan.ticks, ...(refused ? { refused } : {}) }
      diskFiles.write(runPath(join(this.home, MCP_DIR), MCP_KEY), JSON.stringify(file))
      // A run on a plan file is kept in its run file too; a run file that cannot be kept is said once in the session (the run goes on in the feed)
      if (isJsonPlan(r.plan)) {
        const kept = await keepRun(fileIO(this.cwd), r.plan, r, Date.now()).catch(e => ({ ok: false as const, why: String(e) }))
        if (!kept.ok) this.refuse(`pace: the run is not kept in its run file: ${kept.why}`)
      }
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
    // The person's say and task are the user's on the board, from nobody
    case 'tell': case 'assign': return block(await tellBoard(a, cwd).catch(e => 'pace: the board could not be written: ' + (e instanceof Error ? e.message : String(e))))
    case 'approve': case 'deny': return block(await answerBoardSpawn(a, cwd).catch(e => 'pace: the board could not be written: ' + (e instanceof Error ? e.message : String(e))))
    default: {
      const d = await drive(a, {
        cwd, now: Date.now(), stored: feed.snapshot.auto ?? null,
        // Codex ranks no model: the models a plan file names are Codex's own ids, taken as given
        ladder: null,
        list: async dir => { try { return readdirSync(dir) } catch { return [] } },
        read: async p => { try { return readFileSync(p, 'utf8') } catch { return '' } },
      })
      if (!d) return block('pace does not know this command in Codex')
      const first = d.events[0]
      if (first) {
        const s = new Session(home, cwd, feed)
        if (first.kind === 'start') { s.run = idle(); s.fresh() }
        if (first.kind === 'resume' && d.plan) s.run = { ...s.run, plan: d.plan }
        await s.dispatch(d.events)
        if (first.kind === 'start' || first.kind === 'resume') await s.begin()
        await s.save()
        // The first prompt of a run is the one this prompt carries on to Codex, with the instructions
        if ((first.kind === 'start' || first.kind === 'resume') && s.prompts.length) return s.said(goOn(`${protocol()}\n\n${s.prompts.join('\n\n')}`))
        return s.said(block(d.say))
      }
      return block(d.say)
    }
  }
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms))

/** A turn's end: the run decides on the agent's calls and its marker; a wait or a hold short enough is waited out here, else the next hook looks again */
async function atStop(home: string, input: HookInput, feed: PaceFeed): Promise<Output> {
  const s = new Session(home, input.cwd, feed)
  if (!live(s.run)) return {}
  const deadline = Date.now() + HOOK_BUDGET_MS
  await s.due()
  await s.turn()
  await s.tools()
  const edited = await s.end()
  const plan = await s.plan()
  await s.dispatch(markerEvents(input.answer ?? '', { at: Date.now(), steps: plan.steps, mode: s.run.mode, why: 'answer', revision: plan.revision, ticks: plan.ticks, ...(edited ? { edited } : {}) }))
  for (;;) {
    const now = Date.now()
    if (s.prompts.length || !live(s.run)) break
    if (s.run.phase === 'held' && s.run.hold && s.run.hold.until <= deadline) {
      sleep(s.run.hold.until - now)
      await s.dispatch([{ at: Date.now(), kind: 'timer', name: 'hold' }])
      continue
    }
    if (s.run.wait && now < deadline) {
      const events = [...dueEvents(s.run, now), ...lookAtWait(s.run, input.cwd, now)]
      if (events.length) { await s.dispatch(events); continue }
      sleep(Math.min(500, deadline - now))
      continue
    }
    break
  }
  // The turn goes on with no prompt of a person's to begin it: the plan as it stands now is the baseline of the one that follows
  if (s.prompts.length) await s.begin()
  await s.save()
  if (s.prompts.length) return s.said(block(s.prompts.join('\n\n')))
  const held = s.run.phase === 'held' ? ['/pace auto resume goes on now'] : []
  const said = [...s.says, ...s.refusals, ...held].join('. ')
  return said ? { systemMessage: said } : {}
}

/**
 * What the board has for the session that it has not been told: the wake text (it says who wrote and never what), and what was told is kept in the session's own file so a message is told once.
 * Nothing can wake an idle Codex session: there is no process to speak to it, so the text goes where Codex asks a hook, at a Stop (the turn goes on) and a prompt (as context).
 */
function boardWake(home: string, input: HookInput): string | null {
  try {
    const path = join(home, boardToldFile(input.session))
    const told = readJson(path)
    const r = boardtools.wakeOf(boardReading(codexWho(), input.cwd), typeof told === 'string' ? told : '')
    if (r.told !== told) writeAtomically(path, JSON.stringify(r.told))
    return r.text
  } catch {
    return null
  }
}

/** What an agent asked the person, as a toast (a systemMessage) once for the questions open, and again for a new one: what was told is kept in the session's own file */
function boardAsk(home: string, input: HookInput): string | null {
  try {
    const path = join(home, askToldFile(input.session))
    const told = readJson(path)
    const r = boardtools.askOf(boardReading(codexWho(), input.cwd), typeof told === 'string' ? told : '')
    if (r.told !== told) writeAtomically(path, JSON.stringify(r.told))
    return r.text
  } catch {
    return null
  }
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
    if (input.event === 'Stop') out = await atStop(home, input, feed)
    else if (args != null) out = await command(home, feed, args, input.cwd)
    else if (input.event === 'UserPromptSubmit') out = await atPrompt(home, input, feed)
    else if (input.event === 'Interrupt') {
      const s = new Session(home, input.cwd, feed)
      if (live(s.run)) { await s.turn(); await s.dispatch([{ at: Date.now(), kind: 'turn.end', why: 'interrupt', running: false }]); await s.save(); out = s.said(out) }
    }
  }
  // A message on the board goes on where nothing else decides: a Stop that would end the turn goes on with it; a prompt of the person's carries it as context
  if (input.event === 'Stop' && !out.decision) {
    const text = boardWake(home, input)
    if (text) out = { ...out, decision: 'block', reason: text }
  } else if (input.event === 'UserPromptSubmit' && args == null) {
    const text = boardWake(home, input)
    if (text) out = { ...out, hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: [out.hookSpecificOutput?.additionalContext, text].filter(Boolean).join('\n\n') } }
  }
  const warning = [warnings(home, feed), boardAsk(home, input)].filter(Boolean).join('\n')
  if (warning) out = { ...out, systemMessage: out.systemMessage ? `${out.systemMessage}\n${warning}` : warning }
  if (Object.keys(out).length) process.stdout.write(JSON.stringify(out))
}

/** A prompt of the person's on a live run: what fell due, a wait that has cleared since the last turn, then their turn */
async function atPrompt(home: string, input: HookInput, feed: PaceFeed): Promise<Output> {
  const s = new Session(home, input.cwd, feed)
  if (!live(s.run)) return {}
  await s.due()
  if (s.run.wait) await s.dispatch(lookAtWait(s.run, input.cwd, Date.now()))
  await s.turn(s.prompts.length ? undefined : 'user')
  await s.begin()
  await s.save()
  return s.said(s.prompts.length ? goOn(s.prompts.join('\n\n')) : {})
}

main().catch(() => {
  // A feed not written this time is written on the next event
})