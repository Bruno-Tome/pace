#!/usr/bin/env node
// pace's bridge for Hermes Agent: pace's Hermes plugin (adapters/hermes/plugin) runs it once per Hermes process and
// hands it, a JSON line each, what Hermes does: a session starting, a prompt, each API call's usage, the account
// windows Hermes reads, a turn's end and `/pace`. The bridge runs the core on them (core/history/meter.ts, core/api.ts) and
// answers on stdout: a command's reply by its id, and `_pace/inject` for the plugin to send into the session or the
// bot's chat (auto mode's next prompt). Session mode is `hermes chat`; bot mode is Hermes's messaging gateway.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'

import type { PaceSample } from '../types'
import { autoOfRun, drive, idle, turnEndEvents, protocol, roomRunOf, runner, runOfStored, type Run, type Runner, ownsFeed, actionOf, roomOf, paneOfEnv, emailOfJwt, soleAccount, feedFile, type PaceFeed, type PaceProvider, eventsOf, meter, type Metered, snapshotOf } from '../core/api.ts'
import { accountFor, accountForIdentity } from '../adapters/account.ts'
import { readJson } from '../adapters/fsutil.ts'
import { cacheTtlOf, hermesHost, quotaOf, readingsOf, type HermesWindow } from '../adapters/hermes/events.ts'
import { appendLog, pruneLog, readFeeds, writeFeed } from '../adapters/log.ts'
import { diskFiles as files } from '../adapters/mcp/disk.ts'
import { fileHost, pump } from '../adapters/mcp/state.ts'
import { nodeRunHost } from '../adapters/run-host.ts'
import { answerBoardSpawn, assignBoard, closeBoard, boardReading, tellBoard } from '../adapters/board-port.ts'
import { nodeReapPort } from '../adapters/reap.ts'
import { startBoardWake } from '../adapters/board-wake.ts'
import { keepSteps, readSteps } from '../adapters/plan-steps.ts'
import { planGuard, type PlanGuard } from '../adapters/plan-guard.ts'
import { liveFeeds, openView } from '../adapters/views.ts'

type Mode = 'session' | 'bot'
/** A Hermes session: where it runs, the quota it spends now, and its feed on each quota it has spent, so a move between Claude and ChatGPT keeps both */
type Session = { cwd: string; mode: Mode; key?: string; provider?: PaceProvider; feed: PaceFeed | null; feeds: Map<PaceProvider, PaceFeed>; prompted: number; busy?: boolean; run?: { runner: Runner; applied: { n: number }; protocol: boolean; kept: ReturnType<typeof keepSteps>; filed: ReturnType<typeof fileHost>; guard: PlanGuard } }

const home = homedir()
const sessions = new Map<string, Session>()
/** The newest account reading of each quota, joined to the next feed written on it */
const readings = new Map<PaceProvider, PaceSample>()
/** The account each quota's last reading was for, where Hermes names it (its credential pool rotates them) */
const accounts = new Map<PaceProvider, string>()

/**
 * The account a reading's identity names. Hermes names a ChatGPT credential `codex:<account>:<user>`: when Codex is
 * signed in here on that account, it is Codex's own (its email's hash), so the two harnesses meet; otherwise the
 * identity is hashed as it is
 */
function accountOfIdentity(q: PaceProvider, identity: string): string | undefined {
  const acct = /^codex:([^:]+):/.exec(identity)?.[1]
  // host-word: Hermes names a ChatGPT credential codex:<account>, and the bridge to Codex's own auth file is Hermes's logic, not a branch on a host's kind
  if (q === 'codex' && acct) {
    try {
      const auth = readJson(join(home, '.codex/auth.json')) as { tokens?: { account_id?: unknown; id_token?: unknown } } | null
      if (auth?.tokens?.account_id === acct && typeof auth.tokens.id_token === 'string') {
        const email = accountFor(home, q, emailOfJwt(auth.tokens.id_token))
        if (email) return email
      }
    } catch { /* a token that is no JWT: no account name is shown */ }
  }
  return accountForIdentity(home, q, identity)
}

const say = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`)
const where = () => ({ tmux: !!process.env.TMUX, mac: process.platform === 'darwin' })
/** A session's feed on a quota: one file per session and quota, so a move between Claude and ChatGPT keeps both */
const fileOf = (session: string, q: PaceProvider) => feedFile('hermes', `${session}-${q}`)
/** The live feeds but this session's (core/history/meter.ts leaves its own out by host and session) */
const othersOf = (session: string) => liveFeeds(home, Date.now(), f => ownsFeed('hermes', f) && f.session === session)

const sessionOf = (id: string): Session => {
  const known = sessions.get(id)
  if (known) return known
  const s: Session = { cwd: '', mode: 'session', feed: null, feeds: new Map(), prompted: 0 }
  sessions.set(id, s)
  return s
}

/** The session's feed after what was metered; none until its provider is one pace paces */
function record(id: string, e: Partial<Metered> = {}): PaceFeed | null {
  const s = sessionOf(id)
  if (!s.provider) return null
  const now = Date.now()
  const others = othersOf(id)
  const reading = readings.get(s.provider)
  const account = accounts.get(s.provider) ?? soleAccount(others, s.provider)
  const prompted = s.prompted > 0 || !!e.prompted
  s.prompted = 0
  const metered: Metered = {
    host: 'hermes', provider: s.provider, ...(account ? { account } : {}), session: id, cwd: s.cwd, now,
    ...(paneOfEnv(process.env.TMUX_PANE) ? { terminal: paneOfEnv(process.env.TMUX_PANE)! } : {}),
    ...e, prompted, samples: reading ? [reading] : [],
  }
  // A bridge started again carries on from the session's own history on this quota
  const prev = s.feeds.get(s.provider) ?? (s.feed?.provider === s.provider ? s.feed : null)
    ?? readFeeds(home, now).find(f => ownsFeed('hermes', f) && f.session === id && f.provider === s.provider) ?? null
  const feed = meter(prev, metered, others, { cache: true, estimate: false })
  // The events after the feed is worked out from the log, so none is counted twice
  appendLog(home, 'hermes', { provider: s.provider, ...(account ? { account } : {}), session: id, host: 'hermes', ...(s.cwd ? { cwd: s.cwd } : {}) }, eventsOf(metered), now)
  writeFeed(join(home, fileOf(id, s.provider)), feed)
  pruneLog(home, now)
  s.feed = feed
  s.feeds.set(s.provider, feed)
  return feed
}

function setAuto(id: string, auto: PaceFeed['snapshot']['auto'] | null): void {
  const s = sessionOf(id)
  if (!s.feed) return
  const { auto: _, ...rest } = s.feed.snapshot
  s.feed = { ...s.feed, snapshot: auto ? { ...rest, auto } : rest }
  s.feeds.set(s.feed.provider, s.feed)
  writeFeed(join(home, fileOf(id, s.feed.provider)), s.feed)
}

/** A prompt for the plugin to send into the session, or the bot's chat */
const inject = (id: string, text: string) => { sessionOf(id).busy = true; say({ method: '_pace/inject', params: { session: id, ...(sessionOf(id).key ? { key: sessionOf(id).key } : {}), text } }) }

/** What an agent asked the person, for the plugin to show them: not a prompt, the model never gets it (Hermes has no toast for a plugin; the plugin writes it to the terminal Hermes runs in) */
const notice = (id: string, text: string) => say({ method: '_pace/notice', params: { session: id, ...(sessionOf(id).key ? { key: sessionOf(id).key } : {}), text } })

/** Who the board knows this bridge's agent as: the same host, provider and pane as the tools' server (key hermes) registers under (adapters/mcp/session.ts atOf: no session here) */
const who = { host: 'hermes', provider: 'hermes', session: null, pane: process.env.TMUX_PANE || null }
/** The session a board message wakes: the run's, or else the one last begun or prompted (the board knows one agent for all the sessions here) */
let latest: string | null = null
const wakes = new Map<string, ReturnType<typeof startBoardWake>>()

/** A session's wake: idle once its turn (the person's, or one pace injected) has ended */
function watch(id: string): void {
  wakes.get(id)?.stop()
  wakes.set(id, startBoardWake({ who, cwd: sessionOf(id).cwd || process.cwd(), idle: () => (runSession ?? latest) === id && !sessionOf(id).busy, wake: text => inject(id, text), ask: text => notice(id, text), ...(Number(process.env.PACE_BOARD_WAKE_MS) ? { every: Number(process.env.PACE_BOARD_WAKE_MS) } : {}) }))
}

/** pace's tools' server (bin/pace-mcp.ts) shares the run through this folder and key, which Hermes's config names: one run at a time is served */
const MCP_DIR = join(home, '.local/state/pace/mcp')
const MCP_KEY = 'hermes'
let runSession: string | null = null

const textOf = (path: string): string => { try { return readFileSync(path, 'utf8') } catch { return '' } }
const planPath = (s: Session, plan: string) => (plan.startsWith('/') ? plan : join(s.cwd, plan))

/** A turn begins on a live run: the plan file as it stands is what a person left it, noted before the prompt reaches the agent */
function beginTurn(id: string): void {
  const e = sessions.get(id)?.run
  const run = e?.runner.state()
  if (e && run && run.phase !== 'idle' && run.phase !== 'done') e.guard.begin(run.plan)
}

/** A session's run: core/run.ts's machine on the Node host, its prompts injected into the session or the chat, stored in the feed; rebuilt `from` a run, else from the feed */
function runOf(id: string, from?: Run): NonNullable<Session['run']> {
  const s = sessionOf(id)
  if (s.run && !from) return s.run
  const applied = { n: 0 }
  const entry = { runner: undefined as unknown as Runner, applied, protocol: false, kept: keepSteps(), filed: undefined as unknown as ReturnType<typeof fileHost>, guard: planGuard(s.cwd || process.cwd()) }
  const room = () => roomOf(snapshotOf(s.feed?.snapshot ?? ({} as PaceFeed['snapshot']), Date.now()), undefined, s.feed?.snapshot.auto ? roomRunOf(s.feed.snapshot.auto) : {})
  const inner = nodeRunHost({
    cwd: s.cwd || process.cwd(),
    board: () => boardReading(who, s.cwd || process.cwd()),
    assign: step => assignBoard(step, who, s.cwd || process.cwd(), Date.now(), { reap: nodeReapPort() }),
    close: o => closeBoard(o.task, who, s.cwd || process.cwd()),
    // A prompt goes after the command's answer
    // swallowed: nothing waits on a dispatch: the run takes the next event as it comes
    send: async text => { setTimeout(() => { const first = entry.protocol; entry.protocol = false; beginTurn(id); inject(id, first ? `${protocol()}\n\n${text}` : text); void entry.runner.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'pace' }).catch(() => {}) }, 0) },
    say: () => {},
    // A plan pace itself writes (a pace_replan carried out) is no one's edit: the turn's baseline moves with it
    wrote: (p, t) => entry.guard.wrote(p, t),
  }, {
    run: () => entry.runner.state(),
    baseline: plan => entry.guard.baseline(plan),
    save: async r => { setAuto(id, r.phase === 'idle' || (r.phase === 'done' && !r.closing) ? null : autoOfRun(r)) },
    // swallowed: nothing waits on a dispatch: the run takes the next event as it comes
    dispatch: e => { void entry.runner.dispatch(e).catch(() => {}) },
    answer: () => {},
  })
  // The plan file read with its run file's ticks: the last reading is what the run file keeps, read again before each store
  const filed = fileHost(files, MCP_DIR, MCP_KEY, inner, { room, steps: entry.kept.steps, applied: () => applied.n, refused: entry.kept.refused, ticks: entry.kept.ticks })
  entry.filed = filed
  const host = { ...filed, store: (st: Run) => entry.kept.store(planPath(s, st.plan), () => filed.store(st)) }
  entry.runner = runner(host, room, from ?? runOfStored(s.feed?.snapshot.auto))
  s.run = entry
  return entry
}

/** The tools' calls the agent made, applied to the run in order */
setInterval(() => {
  const s = runSession ? sessions.get(runSession) : undefined
  const e = s?.run
  if (s && e) {
    // The plan moved between stores (a plan file that broke, a count of ticks that went up): the file the tools' server answers from says so now, not at the next store
    void e.kept.refresh(planPath(s, e.runner.state().plan)).then(changed => {
      const phase = e.runner.state().phase
      if (changed && phase !== 'idle' && phase !== 'done') e.filed.refile(e.runner.state())
      return pump(files, MCP_DIR, MCP_KEY, e.runner, e.applied)
    }).catch(() => 0)
  }
}, 300).unref()

/** `/pace <args>` in a session, carried out; what to say back */
async function command(id: string, args: string): Promise<string> {
  const s = sessionOf(id)
  const feed = s.feed ?? record(id)
  if (!feed) return 'pace paces a Claude or ChatGPT sign-in: this session has not used one yet'
  const a = actionOf(args, hermesHost(s.mode, where()))
  switch (a.kind) {
    case 'say': case 'refresh': case 'prefs': return a.text
    case 'open': return openView({ home, feed, feedPath: join(home, fileOf(id, feed.provider)), hostName: 'Hermes', others: () => othersOf(id) }, a)
    case 'ultra': return 'Ultra pace is not in Hermes yet'
    case 'close': return 'Hermes has no pane of pace\'s own to close'
    case 'preview': return 'Ultra pace\'s preview is not in Hermes yet'
    case 'tell': case 'assign': return tellBoard(a, s.cwd || process.cwd())
    case 'approve': case 'deny': return answerBoardSpawn(a, s.cwd || process.cwd())
    default: {
      const stored = feed.snapshot.auto ?? null
      const d = await drive(a, {
        cwd: s.cwd || process.cwd(), now: Date.now(), stored,
        // Hermes has its own models, which pace does not rank: a plan file's are taken as given
        ladder: null,
        list: async dir => { try { return readdirSync(dir) } catch { return [] } },
        read: async p => textOf(p),
      })
      if (!d) return 'pace does not know this command in Hermes'
      const said: string[] = []
      const first = d.events[0]
      if (first) {
        const starts = first.kind === 'start'
        const kept = !starts && d.plan && stored ? runOfStored(stored, t => said.push(t)) : null
        const e = starts ? runOf(id, idle()) : kept ? runOf(id, kept.phase === 'idle' ? kept : { ...kept, plan: d.plan! }) : runOf(id)
        if (starts || first.kind === 'resume') { e.protocol = true; runSession = id }
        for (const ev of d.events) await e.runner.dispatch(ev)
      }
      return said.length ? said.join('\n') + '\n' + d.say : d.say
    }
  }
}

/** A turn's end: the run's events, the tools' calls first, then the marker fallback for a turn that made none */
async function afterTurn(id: string): Promise<void> {
  const s = sessionOf(id)
  const e = s.run
  if (!e || e.runner.state().phase === 'idle' || e.runner.state().phase === 'done') return
  await pump(files, MCP_DIR, MCP_KEY, e.runner, e.applied).catch(() => 0)
  // After the tools' calls: a pace_replan carried out in the turn has moved the baseline. The bridge answers no permission request, so a plan file the model rewrote is put back only now
  const edited = await e.guard.end(e.runner.state().plan)
  const now = Date.now()
  const r = e.runner
  if (!r.state().turn) await r.dispatch({ at: now, kind: 'turn.start', owner: 'other' })
  const read = await readSteps(planPath(s, r.state().plan))
  for (const ev of turnEndEvents({ at: now, steps: read.steps, mode: r.state().mode, why: 'answer', revision: read.revision, ...(read.ticks !== undefined ? { ticks: read.ticks } : {}), ...(edited ? { edited } : {}) })) await r.dispatch(ev)
}

createInterface({ input: process.stdin }).on('line', line => {
  let m: { id?: number; method?: string; params?: any }
  try { m = JSON.parse(line) } catch { return }
  const p = m.params ?? {}
  const id = typeof p.session === 'string' ? p.session : ''
  try {
    switch (m.method) {
      case 'session/new': {
        const s = sessionOf(id)
        s.cwd = String(p.cwd ?? s.cwd)
        s.mode = p.mode === 'bot' ? 'bot' : 'session'
        if (typeof p.key === 'string' && p.key) s.key = p.key
        latest = id
        watch(id)
        break
      }
      case 'session/prompt': {
        const s = sessionOf(id)
        s.prompted += 1
        s.busy = true
        latest = id
        if (!wakes.has(id)) watch(id)
        // Before the agent's turn on it begins
        beginTurn(id)
        if (s.provider) record(id)
        break
      }
      case '_pace/usage': {
        const q = quotaOf(String(p.provider ?? ''))
        if (!q) break
        const s = sessionOf(id)
        // A background call (compression, titling, Mixture of Agents) or a subagent's: its quota's figures refreshed,
        // the session's own context and cache left as they are
        const u = p.usage ?? {}
        const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
        // Every call's tokens spend the account, a background one's and a subagent's too (core/history/log.ts)
        const tokens = { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_tokens), cacheWrite: n(u.cache_write_tokens), reasoning: n(u.reasoning_tokens) }
        const spent = tokens.input || tokens.output || tokens.cacheRead || tokens.cacheWrite ? { tokens, ...(p.model ? { model: String(p.model) } : {}) } : {}
        if (p.aux || p.sub) {
          if (!s.provider) s.provider = q
          if (s.provider === q) record(id, spent)
          break
        }
        s.provider = q
        const held = n(u.input_tokens) + n(u.cache_read_tokens) + n(u.cache_write_tokens)
        const window = n(p.context_length)
        record(id, {
          ...spent,
          ...(p.model ? { sessionModel: String(p.model) } : {}),
          ...(n(u.cache_read_tokens) + n(u.cache_write_tokens) > 0 ? { cached: { tokens: held, ttl: cacheTtlOf(q) } } : {}),
          ...(window > 0 ? { context: { tokens: held, window } } : {}),
        })
        break
      }
      case '_pace/reading': {
        const q = quotaOf(String(p.provider ?? ''))
        const sample = q ? readingsOf(p.windows as HermesWindow[], Date.now()) : null
        if (!q || !sample) break
        readings.set(q, sample)
        const account = typeof p.identity === 'string' && p.identity ? accountOfIdentity(q, p.identity) : undefined
        if (account) accounts.set(q, account)
        for (const [sid, s] of sessions) if (s.provider === q) record(sid)
        break
      }
      case 'turn_end': {
        sessionOf(id).busy = false
        // A message that came in the turn wakes the session as the turn ends, not at the next poll
        // swallowed: the turn-end bookkeeping is redone at the next turn, and the wake check below still runs
        void afterTurn(id).catch(() => {}).then(() => { const t = runSession ?? latest; if (t) void wakes.get(t)?.check() })
        break
      }
      case '_pace/command': { const reply = m.id; void command(id, String(p.args ?? '')).then(t => say({ id: reply, result: { text: t } }), e => say({ id: reply, result: { text: `pace: ${(e as Error).message}` } })); break }
    }
  } catch (e) {
    if (m.id != null) say({ id: m.id, result: { text: `pace: ${(e as Error).message}` } })
  }
}).on('close', () => { wakes.forEach(w => w.stop()); process.exit(0) })
