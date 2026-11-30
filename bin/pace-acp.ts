#!/usr/bin/env node
// pace as an ACP proxy (.agents/decisions/0019-acp-adapter.md): `pace-acp [--host h] [--provider p] -- <agent command>`.
// An ACP client (Zed, a JetBrains IDE, any client that starts its agent by a command) runs this in the agent's place; it runs the agent, passes every message through
// (adapters/acp/proxy.ts), and meters the sessions into their feeds (core/history/meter.ts). `/pace` is answered here and
// never reaches the agent; auto mode's next prompts go to the agent from here. Under `agy`, pace starts it with a
// CSRF token of its own (ANTIGRAVITY_CSRF_TOKEN), so it can ask its language server for each model's quota.

import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'

import type { PaceSample } from '../types'
import { DEFAULT_HOST, providerOfCommand, autoOfRun, drive, idle, turnEndEvents, runOfStored, roomRunOf, runner, ultraProtocol, protocol, type Host, type PaceAction, type Run, type Runner, needsCsrfToken, agentNameOf, actionOf, roomOf, paneOfEnv, feedFile, HOSTS, PROVIDERS, type PaceFeed, type PaceHost, type PaceProvider, eventsOf, meter, type Metered, snapshotOf } from '../core/api.ts'
import { accountFor } from '../adapters/account.ts'
import { answerPrompt, fromAgent, fromClient, PROXY_START, sendPrompt, setOption, type McpServer, type Rpc } from '../adapters/acp/proxy.ts'
import { diskFiles as files } from '../adapters/mcp/disk.ts'
import { fileHost, pump } from '../adapters/mcp/state.ts'
import { nodeRunHost } from '../adapters/run-host.ts'
import { answerBoardSpawn, assignBoard, boardReading, closeBoard, tellBoard } from '../adapters/board-port.ts'
import { nodeReapPort } from '../adapters/reap.ts'
import { startBoardWake } from '../adapters/board-wake.ts'
import { keepSteps, readSteps } from '../adapters/plan-steps.ts'
import { planGuard, type PlanGuard } from '../adapters/plan-guard.ts'
import { readingNow } from '../adapters/antigravity/server.ts'
import { appendLog, pruneLog, sessionFeeds, writeFeed } from '../adapters/log.ts'
import { liveFeeds, openView } from '../adapters/views.ts'

const ASK_EVERY_MS = 60_000

/** The arguments: the host and provider pace meters for (from the agent's name when not given), and the agent's command */
function argsOf(argv: readonly string[]): { host: PaceHost; provider: PaceProvider; command: string[] } {
  const at = argv.indexOf('--')
  const own = at < 0 ? [] : argv.slice(0, at)
  const command = at < 0 ? [...argv] : argv.slice(at + 1)
  const flag = (name: string) => { const i = own.indexOf(name); return i >= 0 ? own[i + 1] : undefined }
  const name = basename(command[0] ?? '')
  const guess: PaceProvider = providerOfCommand(name) ?? DEFAULT_HOST
  const provider = (flag('--provider') as PaceProvider | undefined) ?? guess
  return { host: (flag('--host') as PaceHost | undefined) ?? provider, provider, command }
}

const { host, provider, command } = argsOf(process.argv.slice(2))
// A feed no reader accepts would be metered and never shown: refuse it at the start
if (!PROVIDERS.includes(provider) || !HOSTS.includes(host) || !command.length) {
  process.stderr.write(`pace-acp [--host h] [--provider p] -- <agent command>\n--provider takes ${PROVIDERS.slice(0, -1).join(', ')} or ${PROVIDERS.at(-1)}; --host takes ${HOSTS.join(', ')}\n`)
  process.exit(2)
}
const home = homedir()
const token = needsCsrfToken(provider) ? process.env.ANTIGRAVITY_CSRF_TOKEN || randomBytes(16).toString('hex') : undefined
const agent = spawn(command[0]!, command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...(token ? { ANTIGRAVITY_CSRF_TOKEN: token } : {}) } })
let state = PROXY_START
const sessions = new Map<string, { cwd: string; feed: PaceFeed | null }>()
let lastAsk = 0
let readings: PaceSample[] = []
let account: string | undefined

const toClient = (m: Rpc) => process.stdout.write(`${JSON.stringify(m)}\n`)

/** What an agent asked the person, said to the client as a message of the session, unasked: ACP has no toast, and a message the client shows is what it has */
const toast = (session: string, text: string) => toClient({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `\n${text}\n` } } } })
const toAgent = (m: Rpc) => agent.stdin.write(`${JSON.stringify(m)}\n`)

/** Every live feed but this session's */
const own = (session: string) => (f: PaceFeed) => f.host === host && f.session === session
const othersOf = (session: string, now: number): PaceFeed[] => liveFeeds(home, now, own(session))

/** Antigravity's readings, at most once a minute, from the agy pace started */
async function readNow(now: number): Promise<PaceSample[]> {
  if (!token || !agent.pid || now - lastAsk < ASK_EVERY_MS) return []
  lastAsk = now
  const read = await readingNow(readings, now, { pid: agent.pid, csrf: token }).catch(() => null)
  if (!read) return []
  account = accountFor(home, provider, read.email) ?? account
  readings = [...readings, read.sample].slice(-500)
  return [read.sample]
}

/** Metering in order: each event's feed builds on the last one's, so two events never race */
let queue: Promise<unknown> = Promise.resolve()
function record(session: string, e: Parameters<typeof recordNow>[1]): Promise<PaceFeed | null> {
  const next = queue.then(() => recordNow(session, e))
  queue = next.catch(() => null)
  return next
}

/** A session's feed after what was metered */
async function recordNow(session: string, e: { prompted?: boolean; spent?: number; context?: { tokens: number; window: number } }): Promise<PaceFeed | null> {
  const s = sessions.get(session)
  if (!s) return null
  const now = Date.now()
  const samples = await readNow(now)
  const metered: Metered = {
    host, provider, ...(account ? { account } : {}), session, cwd: s.cwd, now,
    ...(paneOfEnv(process.env.TMUX_PANE) ? { terminal: paneOfEnv(process.env.TMUX_PANE)! } : {}),
    samples, ...e,
    ...(modelOf(session) ? { sessionModel: modelOf(session)! } : {}),
  }
  // A proxy started again carries on from the session's own history
  const feeds = sessionFeeds(home, now, own(session))
  const feed = meter(s.feed ?? feeds.own, metered, feeds.others, { cache: false, estimate: !token })
  // The events after the feed is worked out from the log, so none is counted twice
  appendLog(home, host, { provider, ...(account ? { account } : {}), session, host, ...(s.cwd ? { cwd: s.cwd } : {}) }, eventsOf(metered), now)
  writeFeed(join(home, feedFile(host, session)), feed)
  pruneLog(home, now)
  s.feed = feed
  return feed
}

/** The host this agent is, over ACP: an answer, tmux, a window; pace sends its prompts, and sets its gear where it offers one */
function acpHost(session?: string): Host {
  const o = session ? state.options[session] : undefined
  const surfaces: Host['surfaces'] = [...(process.env.TMUX ? ['split' as const] : []), 'answer', ...(process.platform === 'darwin' ? ['window' as const] : [])]
  const drives: Host['drives'] = ['prompt', ...(o?.model ? ['model' as const] : []), ...(o?.thought ? ['effort' as const] : [])]
  // The proxy keeps no modes of its own: auto mode and ultra pace live in the feed, on pace and warm mode nowhere yet
  return { name: agentNameOf(host), input: 'prompt', surfaces, drives, cache: false, keeps: [] }
}

/** A view opened where the core routed it (adapters/views.ts); what to say back */
const show = (feed: PaceFeed, a: Extract<PaceAction, { kind: 'open' }>) =>
  openView({ home, feed, feedPath: join(home, feedFile(host, feed.session)), hostName: host, others: () => othersOf(feed.session, Date.now()) }, a)

function setAuto(session: string, auto: PaceFeed['snapshot']['auto'] | null): void {
  const s = sessions.get(session)
  if (!s?.feed) return
  const { auto: _, ...rest } = s.feed.snapshot
  s.feed = { ...s.feed, snapshot: auto ? { ...rest, auto } : rest }
  writeFeed(join(home, feedFile(host, session)), s.feed)
}

/** Sends a prompt of pace's own to the agent */
function prompt(session: string, text: string): void {
  const [next, m] = sendPrompt(state, session, text)
  state = next
  toAgent(m)
  void record(session, { prompted: true })
}

const sessionsRun = new Map<string, { runner: Runner; applied: { n: number }; protocol: boolean; kept: ReturnType<typeof keepSteps>; filed: ReturnType<typeof fileHost>; guard: PlanGuard }>()

/** pace's tools' server (bin/pace-mcp.ts), as the agent starts it: one run at a time per proxy shares its files with it; the host, provider and pane tell its board calls who calls (no session id: the agent's session does not exist yet when its servers are named) */
const MCP_DIR = join(home, '.local/state/pace/mcp')
const MCP_KEY = `acp-${process.pid}`
const mcp: McpServer = { name: 'pace', command: process.execPath, args: [join(import.meta.dirname, 'pace-mcp.ts')], env: [{ name: 'PACE_MCP_DIR', value: MCP_DIR }, { name: 'PACE_MCP_KEY', value: MCP_KEY }, { name: 'PACE_HOST', value: host }, { name: 'PACE_PROVIDER', value: provider }, ...(process.env.TMUX_PANE ? [{ name: 'TMUX_PANE', value: process.env.TMUX_PANE }] : [])] }
let runSession: string | null = null

/** Who the board knows this proxy's agent as: the same host, provider and pane as the tools' server above registers under (adapters/mcp/session.ts atOf: no session here) */
const who = { host, provider, session: null, pane: process.env.TMUX_PANE || null }
/** The session a board message wakes: the run's, or else the one that began last (the board knows one agent for all the sessions here) */
let latest: string | null = null
const wakeTarget = () => runSession ?? latest
const wakes = new Map<string, ReturnType<typeof startBoardWake>>()
/** A session is idle when no prompt of it, the person's or pace's, waits for its end */
const idleSession = (session: string) => !Object.values(state.pending).includes(session)

const textOf = (path: string): string => { try { return readFileSync(path, 'utf8') } catch { return '' } }
const absolute = (session: string, p: string) => (p.startsWith('/') ? p : join(sessions.get(session)?.cwd ?? '', p))
const modelOf = (session: string) => state.options[session]?.model?.current

/** A turn begins on a live run: the plan file as it stands is what a person left it, noted before the prompt reaches the agent */
function beginTurn(session: string): void {
  const e = sessionsRun.get(session)
  const run = e?.runner.state()
  if (e && run && run.phase !== 'idle' && run.phase !== 'done') e.guard.begin(run.plan)
}

/** The run a session has: built from what its feed stores, or from nothing when `fresh`; its host is the Node host over this proxy's ways of sending and storing */
function runnerOf(session: string, from?: Run): { runner: Runner; applied: { n: number }; protocol: boolean } {
  const have = sessionsRun.get(session)
  if (have && !from) return have
  const stored = sessions.get(session)?.feed?.snapshot.auto
  const applied = { n: 0 }
  const entry = { runner: undefined as unknown as Runner, applied, protocol: false, kept: keepSteps(), filed: undefined as unknown as ReturnType<typeof fileHost>, guard: planGuard(sessions.get(session)?.cwd ?? process.cwd()) }
  const room = () => {
    const feed = sessions.get(session)?.feed
    const auto = feed?.snapshot.auto
    return roomOf(snapshotOf(feed?.snapshot ?? ({} as PaceFeed['snapshot']), Date.now()), modelOf(session), auto ? roomRunOf(auto) : {})
  }
  const inner = nodeRunHost({
    cwd: sessions.get(session)?.cwd ?? process.cwd(),
    board: () => boardReading(who, sessions.get(session)?.cwd ?? process.cwd()),
    assign: step => assignBoard(step, who, sessions.get(session)?.cwd ?? process.cwd(), Date.now(), { reap: nodeReapPort() }),
    close: o => closeBoard(o.task, who, sessions.get(session)?.cwd ?? process.cwd()),
    // A prompt goes after the command's answer: the client's `/pace` turn ends first
    // swallowed: nothing waits on a dispatch: the run takes the next event as it comes
    send: async text => { setTimeout(() => { const first = entry.protocol; entry.protocol = false; beginTurn(session); prompt(session, first ? `${entry.runner.state().ultra ? ultraProtocol() : protocol()}\n\n${text}` : text); void entry.runner.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'pace' }).catch(() => {}) }, 0) },
    say: () => {},
    // A plan pace itself writes (a pace_replan carried out) is no one's edit: the turn's baseline moves with it
    wrote: (p, t) => entry.guard.wrote(p, t),
  }, {
    run: () => entry.runner.state(),
    baseline: plan => entry.guard.baseline(plan),
    save: async r => { setAuto(session, r.phase === 'idle' || (r.phase === 'done' && !r.closing) ? null : autoOfRun(r)) },
    // swallowed: nothing waits on a dispatch: the run takes the next event as it comes
    dispatch: e => { void entry.runner.dispatch(e).catch(() => {}) },
    answer: () => {},
  })
  // The plan file read with its run file's ticks: the last reading is what the run file keeps, read again before each store
  const filed = fileHost(files, MCP_DIR, MCP_KEY, inner, { room, steps: entry.kept.steps, applied: () => applied.n, refused: entry.kept.refused, ticks: entry.kept.ticks })
  entry.filed = filed
  const host = { ...filed, store: (s: Run) => entry.kept.store(absolute(session, s.plan), () => filed.store(s)) }
  entry.runner = runner(host, room, from ?? runOfStored(stored))
  sessionsRun.set(session, entry)
  return entry
}

/** The tools' calls the agent made, applied to the run in order */
async function pumpTools(): Promise<void> {
  const e = runSession ? sessionsRun.get(runSession) : undefined
  if (e) {
    // The plan moved between stores (a plan file that broke, a count of ticks that went up): the file the tools' server answers from says so now, not at the next store
    const changed = await e.kept.refresh(absolute(runSession!, e.runner.state().plan))
    const phase = e.runner.state().phase
    if (changed && phase !== 'idle' && phase !== 'done') e.filed.refile(e.runner.state())
    await pump(files, MCP_DIR, MCP_KEY, e.runner, e.applied).catch(() => 0)
  }
}
setInterval(() => { void pumpTools() }, 300).unref()

/** An ultra run's gear set on the agent's own options, where it offers a value that is the gear's */
function applyGear(session: string): void {
  const g = sessionsRun.get(session)?.runner.state().ultra?.gear
  const o = state.options[session]
  if (!g || !o) return
  for (const [option, value] of [[o.model, o.model?.values.find(v => v.includes(g.model))], [o.thought, o.thought?.values.find(v => v === g.effort)]] as const) {
    if (!option || !value || value === option.current) continue
    const [next, m] = setOption(state, session, option.id, value)
    state = next
    toAgent(m)
  }
}

/** `/pace <args>` for a session: carried out, and what to say back */
async function paceCommand(session: string, args: string): Promise<string> {
  const feed = sessions.get(session)?.feed ?? (await record(session, {}))
  if (!feed) return 'pace has not seen this session start'
  const a = actionOf(args, acpHost(session))
  switch (a.kind) {
    case 'say': case 'refresh': case 'prefs': return a.text
    case 'open': return show(feed, a)
    case 'close': return 'ACP has no pane of pace\'s own to close'
    case 'preview': return 'Ultra pace\'s preview is not over ACP yet'
    case 'tell': case 'assign': return tellBoard(a, sessions.get(session)?.cwd ?? process.cwd())
    case 'approve': case 'deny': return answerBoardSpawn(a, sessions.get(session)?.cwd ?? process.cwd())
    default: {
      const cwd = sessions.get(session)?.cwd ?? process.cwd()
      const d = await drive(a, {
        cwd, now: Date.now(), stored: feed.snapshot.auto ?? null, ...(modelOf(session) ? { model: modelOf(session) } : {}),
        // The agent behind the proxy has its own models, which pace does not rank: a plan file's are taken as given
        ladder: null,
        list: async dir => { try { return readdirSync(dir) } catch { return [] } },
        read: async p => textOf(p),
      })
      if (!d) return 'pace does not know this command over ACP'
      const first = d.events[0]
      const starts = first?.kind === 'start'
      // A start is a new run; a resume goes on under the plan's name on disk
      const stored = feed.snapshot.auto
      const said: string[] = []
      const kept = !starts && d.plan && stored ? runOfStored(stored, t => said.push(t)) : null
      const e = starts ? runnerOf(session, idle()) : kept ? runnerOf(session, kept.phase === 'idle' ? kept : { ...kept, plan: d.plan! }) : runnerOf(session)
      if (first && (starts || first.kind === 'resume')) { e.protocol = true; runSession = session }
      for (const ev of d.events) await e.runner.dispatch(ev)
      applyGear(session)
      return said.length ? said.join('\n') + '\n' + d.say : d.say
    }
  }
}

/** A turn's end: the run's events, the tools' calls first, then the turn's end */
async function afterTurn(session: string, stopReason: string): Promise<void> {
  const e = sessionsRun.get(session)
  const r = e?.runner
  if (!e || !r || r.state().phase === 'idle' || r.state().phase === 'done') return
  await pump(files, MCP_DIR, MCP_KEY, r, e.applied).catch(() => 0)
  // After the tools' calls: a pace_replan carried out in the turn has moved the baseline. The proxy answers no permission request, so a plan file the model rewrote is put back only now
  const edited = await e.guard.end(r.state().plan)
  const now = Date.now()
  if (!r.state().turn) await r.dispatch({ at: now, kind: 'turn.start', owner: 'other' })
  const read = await readSteps(absolute(session, r.state().plan))
  const why = stopReason === 'cancelled' ? 'interrupt' : stopReason === 'error' ? 'error' : 'answer'
  for (const ev of turnEndEvents({ at: now, steps: read.steps, mode: r.state().mode, why, revision: read.revision, ...(read.ticks !== undefined ? { ticks: read.ticks } : {}), ...(edited ? { edited } : {}) })) await r.dispatch(ev)
  applyGear(session)
}

createInterface({ input: process.stdin }).on('line', line => {
  let m: Rpc
  try { m = JSON.parse(line) } catch { return }
  const [next, out] = fromClient(state, m, mcp)
  state = next
  // The plan file's baseline is taken before the person's prompt reaches the agent
  for (const e of out.meter) if (e.kind === 'prompt') beginTurn(e.session)
  out.toAgent.forEach(toAgent)
  for (const e of out.meter) {
    if (e.kind !== 'prompt') continue
    void record(e.session, { prompted: true })
    // The person's own prompt starts a turn of theirs on a live run
    const r = sessionsRun.get(e.session)?.runner
    // swallowed: nothing waits on a dispatch: the run takes the next event as it comes
    if (r && r.state().phase !== 'idle') void r.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'user' }).catch(() => {})
  }
  if (out.command) {
    const c = out.command
    void paceCommand(c.session, c.args).then(text => answerPrompt(c.session, c.id, text).forEach(toClient))
  }
}).on('close', () => { wakes.forEach(w => w.stop()); agent.stdin.end() })

createInterface({ input: agent.stdout }).on('line', line => {
  let m: Rpc
  try { m = JSON.parse(line) } catch { return }
  const [next, out] = fromAgent(state, m)
  state = next
  out.toClient.forEach(toClient)
  for (const e of out.meter) {
    if (e.kind === 'session') {
      sessions.set(e.session, { cwd: e.cwd, feed: null })
      latest = e.session
      const s = e.session
      wakes.get(s)?.stop()
      wakes.set(s, startBoardWake({ who, cwd: e.cwd, idle: () => wakeTarget() === s && idleSession(s), wake: text => prompt(s, text), ask: text => toast(s, text), ...(Number(process.env.PACE_BOARD_WAKE_MS) ? { every: Number(process.env.PACE_BOARD_WAKE_MS) } : {}) }))
      void record(e.session, {})
    }
    if (e.kind === 'usage') void record(e.session, { spent: e.spent, context: e.context })
  }
  // A message that came in the turn wakes the session as the turn ends, not at the next poll
  // swallowed: the turn-end bookkeeping is redone at the next turn, and the wake check below still runs
  if (out.turnEnd) void afterTurn(out.turnEnd.session, out.turnEnd.stopReason).catch(() => {}).then(() => { const t = wakeTarget(); if (t) void wakes.get(t)?.check() })
})

agent.on('exit', code => process.exit(code ?? 0))
