// The pi extension: pi loads it in its own process (`~/.pi/agent/extensions/`, TypeScript through jiti). It listens to
// pi's events, writes the session's feed, ~/.local/state/pace/feeds/pi-<session>.json, draws the band above pi's
// editor and the quotas in its footer, says each warning once per window, answers `/pace` (adapters/pi/commands.ts)
// in a notification, never in the transcript, and runs auto mode: after each run, core/auto.ts's decision.
//
// pi is told no readings, so the session estimates them from what it spends (adapters/pi/feed.ts, core/estimate.ts).
// What a window holds is learned from a usage limit reached or a live feed's real readings, and kept for every pi
// session in ~/.local/state/pace/pi/<provider>.json. It never gets in pi's way: an error writing or drawing is
// dropped, and the next event tries again.

import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import type { PaceAuto } from '../../types'
import { alertsOf } from '../../core/alerts.ts'
import { runsOut } from '../../core/throttle.ts'
import { commandOf, DEFAULT_PLAN, USAGE } from '../../core/command.ts'
import { learn, type Capacities } from '../../core/estimate.ts'
import { FEED_STALE, feedFile, fleetOf, harnessIdOf, snapshotFor, type PaceFeed, type PaceProvider } from '../../core/host.ts'
import { eventsOf, type Tokens } from '../../core/log.ts'
import { snapshotOf } from '../../core/model.ts'
import { isJsonPlan } from '../../core/paths.ts'
import { bandLines, fleetLines, lineText, paneLayout, paneLines, planLines, toAnsi, type Line } from '../../core/view.ts'
import { showInSplit } from '../tmux.ts'
import { stepsOf, planState, type PlanState, HOST_PREFS, route, warmStep, liveOf, drive, idle, markerEvents, callOf, boardCallOf, BOARD_TOOLS, isBoardTool, NO_RUN, TOOLS, runner, runOfAuto, autoOfRun, roomRunOf, protocol, ultraProtocol, upkeep, type Host, type HostPrefs, type PaceAction, type Runner } from '../../core/api.ts'
import { answerBoardSpawn, assignBoard, boardReading, closeBoard, callBoard, tellBoard, type Session } from '../board-port.ts'
import { nodeReapPort } from '../reap.ts'
import { startBoardWake } from '../board-wake.ts'
import { nodeRunHost } from '../run-host.ts'
import { planGuard, type PlanGuard } from '../plan-guard.ts'
import { PI_THINKING, thinkingFor } from './commands.ts'
import { roomOf } from '../../core/throttle.ts'
import { paneOfEnv } from '../../core/tmux.ts'
import { hostKeyOf } from '../../core/viewspec.ts'
import { emailOfJwt, soleAccount } from '../../core/account.ts'
import { accountFor } from '../account.ts'
import { appendLog, pruneLog, readFeeds, sessionFeeds, writeFeed } from '../log.ts'
import { isLimit, nextFeed, piMetered, providerOf } from './feed.ts'

/** What the extension uses of pi's extension context */
type Ctx = {
  cwd: string
  hasUI?: boolean
  model?: { provider: string; id?: string }
  modelRegistry: { isUsingOAuth(model: unknown): boolean; getAvailable?(): { provider: string; id: string }[]; find?(provider: string, id: string): unknown }
  sessionManager: { getSessionId(): string }
  getContextUsage(): { tokens: number | null; contextWindow: number } | undefined
  compact(): void
  isIdle?(): boolean
  ui: {
    setWidget(key: string, lines: string[] | undefined): void
    setStatus(key: string, text: string | undefined): void
    notify(text: string, type?: 'info' | 'warning' | 'error'): void
    custom(factory: (tui: { requestRender(): void }, theme: unknown, keys: unknown, done: (r: undefined) => void) => Overlay, options?: { overlay?: boolean }): Promise<unknown>
  }
}

/** What pi draws over itself: lines for its width, closed by q or Escape */
type Overlay = { render(width: number): string[]; handleInput?(data: string): void; invalidate(): void }

/** What the extension uses of pi's extension API */
type Pi = {
  on(event: string, handler: (event: any, ctx: Ctx) => unknown): void
  registerCommand(name: string, options: { description: string; handler: (args: string, ctx: Ctx) => unknown }): void
  registerTool?(tool: { name: string; label: string; description: string; parameters: unknown; execute(id: string, params: unknown): Promise<unknown> }): void
  sendUserMessage(text: string, options?: { deliverAs?: 'steer' | 'followUp' }): void
  getThinkingLevel(): string
  setThinkingLevel(level: string): void
  setModel?(model: unknown): Promise<boolean>
}

/** What an event adds to the feed */
type Happened = { prompted?: boolean; spent?: number; limit?: boolean; cached?: number; tokens?: Tokens }

const KEY = 'pace'
/** How often the band is drawn again while pi is idle, for the clocks and the other sessions' feeds */
const TICK_MS = 30_000

/** Where pi's sessions keep the capacities learned on a provider, relative to the home directory */
const capacityFile = (provider: PaceProvider) => `.local/state/pace/pi/${provider}.json`

/** pi's preferences, and the warnings already said, shared by its sessions */
const PREFS_FILE = '.local/state/pace/pi/prefs.json'
const ALERTED_FILE = '.local/state/pace/pi/alerted.json'

function writeAtomically(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, text)
  renameSync(`${path}.tmp`, path)
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** The capacities kept, those that parse */
function capacitiesIn(path: string): Capacities {
  const v = readJson(path)
  if (typeof v !== 'object' || v == null) return {}
  const out: Capacities = {}
  for (const [key, c] of Object.entries(v as Record<string, any>)) {
    if (c && Number.isFinite(c.usd) && c.usd > 0 && Number.isFinite(c.at) && (c.source === 'limit' || c.source === 'reading')) out[key] = { usd: c.usd, at: c.at, source: c.source }
  }
  return out
}

const ROOT = join(import.meta.dirname, '../..')

/** A plan's text, as named from the session's folder; empty when it cannot be read */
function planText(cwd: string, plan: string): string {
  try {
    return readFileSync(join(cwd, plan), 'utf8')
  } catch {
    return ''
  }
}

/** The plan reader's port on the session's folder: a path's text, '' when it is not there */
const planIO = (cwd: string) => ({ read: async (path: string) => planText(cwd, path) })

/** The preferences kept, what of them parses */
function prefsIn(path: string): HostPrefs {
  const v = readJson(path) as Partial<Record<keyof HostPrefs, unknown>> | null
  const flag = (k: 'band' | 'line' | 'onPace') => (typeof v?.[k] === 'boolean' ? (v[k] as boolean) : HOST_PREFS[k])
  const warm = v?.warm === 'compact' || v?.warm === 'off' ? v.warm : HOST_PREFS.warm
  return { band: flag('band'), line: flag('line'), onPace: flag('onPace'), warm }
}

/** Every live feed, each with its quota's history */
const liveIn = (home: string, now: number): PaceFeed[] => readFeeds(home, now).filter(f => f.at >= now - FEED_STALE)

/** The account pi is signed in with on `provider`: its token's email, where the token carries one (ChatGPT's does not) */
function piAccount(home: string, provider: PaceProvider, piProvider: string | undefined): string | undefined {
  const auth = readJson(join(home, '.pi/agent/auth.json')) as Record<string, Record<string, unknown>> | null
  const entry = piProvider ? auth?.[piProvider] : undefined
  const token = [entry?.id_token, entry?.idToken, entry?.access].find((t): t is string => typeof t === 'string')
  return token ? accountFor(home, provider, emailOfJwt(token)) : undefined
}

/** pi as pace's host: its own overlay, band and footer, a split in tmux; pace sends its prompts, compacts it and lowers its thinking */
function piHost(): Host {
  const surfaces: Host['surfaces'] = ['overlay', ...(process.env.TMUX ? ['split' as const] : []), 'band', 'status', 'toast']
  return { name: 'pi', input: 'editor', surfaces, drives: ['prompt', 'compact', 'effort', 'model'], cache: true }
}

export default function pace(pi: Pi): void {
  let prev: PaceFeed | null = null
  let last: Ctx | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const clear = (ctx: Ctx) => {
    ctx.ui.setWidget(KEY, undefined)
    ctx.ui.setStatus(KEY, undefined)
  }

  function draw(ctx: Ctx, feed: PaceFeed, now: number): void {
    if (ctx.hasUI === false) return
    const prefs = prefsIn(join(homedir(), PREFS_FILE))
    const cols = process.stdout.columns || 100
    ctx.ui.setWidget(KEY, prefs.band ? bandLines(snapshotFor(feed), now, cols).map(toAnsi) : undefined)
    ctx.ui.setStatus(KEY, prefs.line ? lineText(snapshotFor(feed), now) : undefined)
  }

  /** Says each warning once per window across pi's sessions */
  function announce(ctx: Ctx, feed: PaceFeed, now: number): void {
    const path = join(homedir(), ALERTED_FILE)
    const said = readJson(path)
    const seen = new Set<string>(Array.isArray(said) ? said.filter((x): x is string => typeof x === 'string') : [])
    const fresh = alertsOf(snapshotOf(feed.snapshot, now)).filter(a => !seen.has(a.id))
    if (!fresh.length) return
    for (const a of fresh) seen.add(a.id)
    writeAtomically(path, JSON.stringify([...seen].slice(-200)))
    for (const a of fresh) ctx.ui.notify(`pace: ${a.text}`, a.level === 'urgent' ? 'error' : 'warning')
  }

  function update(ctx: Ctx, happened: Happened = {}): void {
    last = ctx
    const provider = ctx.model ? providerOf(ctx.model.provider, ctx.modelRegistry.isUsingOAuth(ctx.model)) : null
    if (!provider) return clear(ctx)
    const home = homedir()
    const now = Date.now()
    const session = ctx.sessionManager.getSessionId()
    const path = join(home, feedFile('pi', session))
    const feeds = sessionFeeds(home, now, f => f.host === 'pi' && f.session === session)
    const before = prev?.session === session ? prev : feeds.own
    const others = feeds.others
    const account = piAccount(home, provider, ctx.model?.provider) ?? soleAccount(others, provider)
    const event = {
      session, provider, ...(account ? { account } : {}), cwd: ctx.cwd, now, prompted: happened.prompted ?? false, spent: happened.spent ?? 0,
      ...(happened.cached ? { cached: happened.cached } : {}),
      ...(ctx.model?.id ? { sessionModel: ctx.model.id } : {}),
      ...(happened.tokens ? { tokens: happened.tokens, ...(ctx.model?.id ? { model: ctx.model.id } : {}) } : {}),
      context: ctx.getContextUsage() ?? null,
      ...(paneOfEnv(process.env.TMUX_PANE) ? { terminal: paneOfEnv(process.env.TMUX_PANE)! } : {}),
    }
    const capPath = join(home, capacityFile(provider))
    const known = capacitiesIn(capPath)
    const seen = nextFeed(before, event, others, known)
    const learned = learn(known, { ...seen.snapshot, spend: seen.snapshot.spend ?? [], ...(happened.limit ? { limitAt: now } : {}) }, now)
    const changed = JSON.stringify(learned) !== JSON.stringify(known)
    if (changed) writeAtomically(capPath, JSON.stringify(learned))
    const feed = changed ? nextFeed(before, event, others, learned) : seen
    // The events after the feed is worked out from the log, so none is counted twice
    appendLog(home, 'pi', { provider, ...(account ? { account } : {}), session, host: 'pi', cwd: ctx.cwd }, eventsOf(piMetered(event)), now)
    writeFeed(path, feed)
    pruneLog(home, now)
    prev = feed
    draw(ctx, feed, now)
    announce(ctx, feed, now)
  }

  const safely = (ctx: Ctx, happened?: Happened) => {
    try {
      update(ctx, happened)
    } catch {
      // A feed not written this time is written on the next event
    }
  }

  /** Opens `lines` over pi, drawn again for its width; q or Escape closes it */
  function overlay(ctx: Ctx, lines: (width: number) => Line[]): void {
    void ctx.ui.custom((_tui, _theme, _keys, done) => ({
      render: width => lines(width).map(toAnsi),
      handleInput: data => { if (data === 'q' || data === '\x1b') done(undefined) },
      invalidate: () => {},
    }), { overlay: true })
  }

  /** `/pace <args>`, carried out and answered in a notification */
  function command(args: string, ctx: Ctx): void {
    carry(route(commandOf(args), piHost()), ctx)
  }

  /** Carries out what /pace decided */
  function carry(action: PaceAction, ctx: Ctx): void {
    const home = homedir()
    const say = (text: string) => ctx.ui.notify(text, 'info')
    switch (action.kind) {
      case 'say': return say(action.text)
      case 'prefs': {
        writeAtomically(join(home, PREFS_FILE), JSON.stringify({ ...prefsIn(join(home, PREFS_FILE)), ...action.prefs }))
        safely(ctx)
        if (prev) draw(ctx, prev, Date.now())
        return say(action.text)
      }
      case 'refresh':
        safely(ctx)
        return say(action.text)
      case 'auto': case 'ultra': case 'resume': case 'stop': case 'burst': case 'ignore': case 'status': return void runCommand(action, ctx)
      case 'close': case 'preview': return say('Not in pi')
      // The person's say and task are the user's on the board, from nobody
      case 'tell': case 'assign': return void tellBoard(action, ctx.cwd).then(say, e => say('pace: the board could not be written: ' + (e instanceof Error ? e.message : String(e))))
      case 'approve': case 'deny': return void answerBoardSpawn(action, ctx.cwd).then(say, e => 'pace: the board could not be written: ' + (e instanceof Error ? e.message : String(e)))
      case 'open': {
        if (action.note) say(action.note)
        if (action.surface === 'split') {
          const feed = prev ? join(home, feedFile('pi', prev.session)) : ''
          // Whose session this is: the harness it spends on, which the charts draw every live session of
          const harness = harnessIdOf({ provider: prev?.provider ?? 'codex', account: prev?.account })
          const who = { session: prev?.session ?? ctx.sessionManager.getSessionId(), ...harness }
          const run = action.view === 'plan' ? null : liveOf(action.view, feed, harness)
          const command = !run ? ['node', join(ROOT, 'bin/plan-viewer.ts'), planFeed(home, ctx.cwd, action.files ?? [])] : ['node', join(ROOT, run.bin), ...run.args]
          const what = action.view === 'plan' ? 'plan timeline' : 'view'
          try {
            const where = showInSplit(hostKeyOf(action.view, who), command, action.view)
            return say(where === 'opened' ? `Pace ${what} opened in a tmux split; q there closes it` : `Pace ${what} is already open in a tmux split`)
          } catch {
            return say('Could not open a tmux split')
          }
        }
        safely(ctx)
        const now = Date.now()
        if (action.view === 'fleet') overlay(ctx, width => fleetLines(fleetOf(liveIn(home, now), now), now, width))
        else if (action.view === 'plan') {
          const plans = plansOf(action.files ?? [])
          // A Markdown plan is read again at each draw, so the timeline follows an edit; a plan file (plan.json with run.json) is read through the run's reader once, when the timeline opens
          const open = (states: (PlanState | null)[]) => overlay(ctx, width => plans.flatMap((plan, i) => [
            ...(i ? [[] as Line] : []),
            ...planLines(states[i]?.steps ?? stepsOf(planText(ctx.cwd, plan), false), { plan, auto: prev?.snapshot.auto?.plan === plan ? prev.snapshot.auto : null, cols: width, now: Date.now() }),
          ]))
          if (!plans.some(isJsonPlan)) open(plans.map(() => null))
          else void Promise.all(plans.map(plan => isJsonPlan(plan) ? planState(planIO(ctx.cwd), plan) : null)).then(open).catch(e => say(`pace: could not read the plan: ${e instanceof Error ? e.message : String(e)}`))
        }
        else overlay(ctx, width => (prev ? paneLines(snapshotFor(prev), Date.now(), paneLayout(Math.max(40, width - 4))) : [[{ t: 'pace has no quota to pace on this sign-in', dim: true }]]))
        return
      }
      // Every kind is named above: a kind added to PaceAction that pi does not carry fails here, in tsc
      default: { const unnamed: never = action; return unnamed }
    }
  }

  /** The plans a timeline shows: those named, else auto mode's, else the roadmap */
  const plansOf = (files: readonly string[]) => (files.length ? [...files] : [prev?.snapshot.auto?.plan ?? DEFAULT_PLAN])

  /** The plan feed bin/plan-viewer.ts reads: the plans shown, and auto mode's run on each; written, its path returned */
  function planFeed(home: string, cwd: string, files: readonly string[]): string {
    const [plan, also] = plansOf(files)
    const auto = prev?.snapshot.auto ?? null
    const entry = (p: string) => ({ plan: p, path: join(cwd, p), auto: auto?.plan === p ? auto : null })
    const path = join(home, `.local/state/pace/pi/${(prev?.session ?? 'pi').replace(/[^A-Za-z0-9_-]/g, '_')}.plan.json`)
    writeAtomically(path, JSON.stringify({ ...entry(plan!), at: Date.now(), ...(also ? { also: entry(also) } : {}) }))
    return path
  }

  pi.registerCommand('pace', {
    description: `Rate-limit pace and the prompting rate, charted: ${USAGE}`,
    handler: (args, ctx) => command(args ?? '', ctx),
  })

  /** The last reply's text and whether it was interrupted: how auto mode's run ended */
  let answer = ''
  let aborted = false
  let holdTimer: ReturnType<typeof setTimeout> | null = null

  /** The session's feed with auto mode's run set, or ended with null; written, and drawn */
  function setAuto(ctx: Ctx, auto: PaceAuto | null): void {
    if (!auto && holdTimer) clearTimeout(holdTimer)
    if (!prev) update(ctx)
    if (!prev) return
    const { auto: _, ...rest } = prev.snapshot
    prev = { ...prev, snapshot: auto ? { ...rest, auto } : rest }
    writeFeed(join(homedir(), feedFile('pi', prev.session)), prev)
    draw(ctx, prev, Date.now())
  }

  /** A prompt for pi: now when it is idle, after the run under way otherwise */
  const send = (ctx: Ctx, text: string) => pi.sendUserMessage(text, ctx.isIdle && !ctx.isIdle() ? { deliverAs: 'followUp' } : undefined)

  /** Who pi is on the board: its host, its session id and its pane (none outside tmux); the one identity its board tools register under and the board is read as */
  const boardWho = (): Session => ({ host: 'pi', provider: 'pi', session: last?.sessionManager.getSessionId() ?? null, pane: process.env.TMUX_PANE || null })
  /** A turn is under way, from the prompt reaching the model to pi settling: the board does not wake the session meanwhile */
  let busy = false
  let wake: { check(): Promise<boolean>; stop(): void } | null = null

  /** The run: core/run.ts's machine on the Node host, over pi's ways of sending a prompt and saying a thing; rebuilt at each session start from what the feed stores */
  let rn: Runner | null = null
  /** The plan file's guard, made with the runner: pace's own writes of the plan move its baseline, a model's do not */
  let guard: PlanGuard | null = null
  /** The toasts of the effects are held back while a command answers in its own words */
  let muted = false
  /** Whether the first prompt of a run is yet to go: the instructions are in the system prompt, so nothing more is added */
  function runnerOf(ctx: Ctx): Runner {
    if (rn) return rn
    const room = () => roomOf(snapshotOf((prev ?? ({} as PaceFeed)).snapshot ?? ({} as PaceFeed['snapshot']), Date.now()), (last ?? ctx).model?.id, prev?.snapshot.auto ? roomRunOf(prev.snapshot.auto) : {})
    const g = planGuard(ctx.cwd)
    guard = g
    const host = nodeRunHost({
      cwd: ctx.cwd,
      send: async text => { send(last ?? ctx, text) },
      say: text => { if (!muted) (last ?? ctx).ui.notify(`pace: ${text}`, 'info') },
      wrote: (path, text) => g.wrote(path, text),
      board: () => boardReading(boardWho(), (last ?? ctx).cwd),
      assign: step => assignBoard(step, boardWho(), (last ?? ctx).cwd, Date.now(), { reap: nodeReapPort() }),
      close: o => closeBoard(o.task, boardWho(), (last ?? ctx).cwd),
    }, {
      run: () => rn!.state(),
      baseline: plan => g.baseline(plan),
      save: async r => { setAuto(last ?? ctx, r.phase === 'idle' || (r.phase === 'done' && !r.closing) ? null : autoOfRun(r)) },
      dispatch: e => { void rn!.dispatch(e).catch(() => {}) },
      answer: () => {},
      who: () => ({ session: prev?.session ?? (last ?? ctx).sessionManager.getSessionId(), host: 'pi', model: (last ?? ctx).model?.id ?? null, agent: null }),
    })
    rn = runner(host, room, prev?.snapshot.auto ? runOfAuto(prev.snapshot.auto) : idle())
    return rn
  }

  /** `/pace auto`, `ultra`, `resume`, `off`, `burst`, `ignore` and `status`: read once in core/driver.ts, carried out as events on the run */
  async function runCommand(action: PaceAction, ctx: Ctx): Promise<void> {
    if (!prev) update(ctx)
    const say = (text: string) => ctx.ui.notify(text, 'info')
    const stored = prev?.snapshot.auto ?? null
    const d = await drive(action, {
      cwd: ctx.cwd, now: Date.now(), stored, ...(ctx.model?.id ? { model: ctx.model.id } : {}), effort: pi.getThinkingLevel(),
      // pi ranks no model: the models a plan file names are pi's own ids, taken as given
      ladder: null,
      list: async dir => { try { return readdirSync(dir) } catch { return [] } },
      read: async p => { try { return readFileSync(p, 'utf8') } catch { return '' } },
    })
    if (!d) return say('pace does not know this command in pi')
    const first = d.events[0]
    if (first) {
      let r = runnerOf(ctx)
      if (first.kind === 'start') { rn = null; prev = prev && { ...prev, snapshot: (({ auto: _a, ...rest }) => rest)(prev.snapshot) }; r = runnerOf(ctx) }
      if (first.kind === 'resume' && d.plan && stored) { rn = null; prev = prev && { ...prev, snapshot: { ...prev.snapshot, auto: { ...stored, plan: d.plan } } }; r = runnerOf(ctx) }
      if (holdTimer) clearTimeout(holdTimer)
      muted = true
      try { for (const e of d.events) await r.dispatch(e) } finally { muted = false }
      applyGear(ctx)
    }
    say(d.say)
  }

  /** An ultra run's gear on pi: the thinking level where pi has it, the model where one of pi's names holds the gear's */
  function applyGear(ctx: Ctx): void {
    const g = rn?.state().ultra?.gear
    if (!g) return
    if ((PI_THINKING as readonly string[]).includes(g.effort) && g.effort !== pi.getThinkingLevel()) pi.setThinkingLevel(g.effort)
    const wanted = ctx.model && (ctx.modelRegistry.getAvailable?.() ?? []).find(m => m.provider === ctx.model!.provider && m.id.includes(g.model))
    if (wanted && wanted.id !== ctx.model?.id) { const model = ctx.modelRegistry.find?.(wanted.provider, wanted.id); if (model) void pi.setModel?.(model) }
  }

  /** The refusal of the run file said last, so it is said once */
  let refusedSaid: string | null = null
  /** The run's turn ended: the agent's tool calls are in already; a turn that made none reads as its last `PACE:` line, the fallback */
  async function turnEnded(ctx: Ctx, said: string, interrupted: boolean): Promise<void> {
    const auto = prev?.snapshot.auto
    if (!auto || !rn) return
    const r = rn
    const now = Date.now()
    if (!r.state().turn) await r.dispatch({ at: now, kind: 'turn.start', owner: r.state().sent ? 'pace' : 'other' })
    // Before the plan is read: a plan changed by anything but pace_replan is put back first
    const edited = await guard?.end(r.state().plan)
    if (edited) ctx.ui.notify(`pace: ${edited}`, 'info')
    const plan = await planState(planIO(ctx.cwd), r.state().plan)
    if (plan.refused && plan.refused !== refusedSaid) ctx.ui.notify(`pace: ${plan.refused}`, 'info')
    refusedSaid = plan.refused
    for (const e of markerEvents(said, { at: now, steps: plan.steps, mode: r.state().mode, why: interrupted ? 'interrupt' : 'answer', revision: plan.revision, ticks: plan.ticks, ...(edited ? { edited } : {}) })) await r.dispatch(e)
    applyGear(ctx)
  }

  /** pi's thirteen tools, built from core/tools.ts: a refusal is an error, an answer is the machine's; a board tool is answered on the repo's board with no run on */
  for (const t of [...TOOLS, ...BOARD_TOOLS]) {
    pi.registerTool?.({
      name: t.name, label: t.name, description: t.description, parameters: t.input,
      async execute(_id: string, params: unknown) {
        if (isBoardTool(t.name)) {
          const c = boardCallOf(t.name, params ?? {})
          const said = 'result' in c ? c.result : await callBoard(c.call, boardWho(), last?.cwd ?? process.cwd(), Date.now(), { reap: nodeReapPort() })
          if (!said.ok) throw new Error(said.text)
          return { content: [{ type: 'text', text: said.text }], details: {} }
        }
        const read = callOf(t.name, params ?? {})
        if ('result' in read) throw new Error(read.result.text)
        if (!rn || !prev?.snapshot.auto) throw new Error(NO_RUN.text)
        const plan = await planState(planIO(last?.cwd ?? ''), rn.state().plan)
        if (plan.refused) throw new Error(plan.refused)
        const effects = await rn.dispatch({ at: Date.now(), kind: 'tool', call: read.call, steps: plan.steps, revision: plan.revision, ticks: plan.ticks })
        const answer = effects.find(x => x.kind === 'answer')
        if (!answer || answer.kind !== 'answer') return { content: [{ type: 'text', text: '' }], details: {} }
        if (!answer.result.ok) throw new Error(answer.result.text)
        return { content: [{ type: 'text', text: answer.result.text }], details: {} }
      },
    })
  }

  /** On pace mode's thinking level holds for one run; the level before it comes back when the run settles */
  let ownLevel: string | null = null
  /** Warm mode's compactions since the last prompt, and the cache (its `at`) it last compacted for */
  let warmActions = 0
  let warmFor: number | null = null

  const compact = (ctx: Ctx, why: string) => {
    ctx.ui.notify(`pace: ${why}`, 'info')
    ctx.compact()
  }

  /** On pace mode after a run: compact a heavy context while its cache is warm, when reading it is cheapest */
  function upkeepAfter(ctx: Ctx): void {
    if (!prev || !prefsIn(join(homedir(), PREFS_FILE)).onPace) return
    if (upkeep(snapshotOf(prev.snapshot, Date.now())) === 'compact') compact(ctx, 'compacting a heavy context while its cache is warm')
  }

  /** Warm mode on pi's clock: compact an idle cache about to lapse */
  function keepWarm(ctx: Ctx): void {
    const cache = prev?.snapshot.cache ?? null
    if (!prev || !cache) return
    const now = Date.now()
    const prefs = prefsIn(join(homedir(), PREFS_FILE))
    const act = warmStep({ prefs, snap: snapshotOf(prev.snapshot, now), cache, now, working: ctx.isIdle ? !ctx.isIdle() : false, actions: warmActions, lastFor: warmFor }, piHost())
    if (!act) return
    warmActions += 1
    warmFor = cache.at
    compact(ctx, 'compacting to keep the cache warm')
  }

  pi.on('before_agent_start', e => {
    busy = true
    if (!prev) return undefined
    if (prefsIn(join(homedir(), PREFS_FILE)).onPace) {
      const level = pi.getThinkingLevel()
      const lower = thinkingFor(level, runsOut(snapshotOf(prev.snapshot, Date.now())))
      if (lower !== level) {
        ownLevel = level
        pi.setThinkingLevel(lower)
      }
    }
    // Auto mode's instructions, a section of the system prompt while it runs: fixed text, so the cache keeps it
    const auto = prev.snapshot.auto
    if (auto && !auto.paused && typeof e?.systemPrompt === 'string') return { systemPrompt: `${e.systemPrompt}\n\n${auto.ultra ? ultraProtocol() : protocol()}` }
    return undefined
  })

  pi.on('session_start', (_e, ctx) => {
    prev = null
    rn = null
    safely(ctx)
    // A message on the board wakes the session once its turn is over, with a run or none: told by the poll and as each turn settles; pi is asked too, for a prompt that has not yet begun a turn
    wake?.stop()
    busy = false
    wake = startBoardWake({
      who: boardWho(), cwd: ctx.cwd,
      idle: () => !busy && (last?.isIdle ? last.isIdle() : true),
      wake: text => pi.sendUserMessage(text),
      // What an agent asked the person reaches them whatever pi is doing
      ask: text => ctx.ui.notify(text, 'info'),
    })
    if (timer) clearInterval(timer)
    timer = setInterval(() => {
      if (!last) return
      safely(last)
      try { keepWarm(last) } catch {}
    }, TICK_MS)
    timer.unref?.()
  })
  pi.on('input', (e, ctx) => {
    if (e?.source !== 'extension') warmActions = 0
    if (rn && prev?.snapshot.auto) guard?.begin(rn.state().plan)
    if (rn && prev?.snapshot.auto) void rn.dispatch({ at: Date.now(), kind: 'turn.start', owner: e?.source === 'extension' ? 'pace' : 'user' }).catch(() => {})
    safely(ctx, { prompted: e?.source !== 'extension' })
  })
  pi.on('message_end', (e, ctx) => {
    const m = e?.message
    if (m?.role !== 'assistant') return
    answer = Array.isArray(m.content) ? m.content.filter((c: any) => c?.type === 'text').map((c: any) => String(c.text)).join('\n') : ''
    aborted = m.stopReason === 'aborted'
    const usd = Number(m.usage?.cost?.total)
    const n = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0)
    // The prompt's tokens, when the reply read or wrote the cache: what the cache holds now
    const touched = n(m.usage?.cacheRead) + n(m.usage?.cacheWrite)
    // The reply's tokens as pi reports them; its output counts the reasoning, which pi does not say apart
    const tokens = { input: n(m.usage?.input), output: n(m.usage?.output), cacheRead: n(m.usage?.cacheRead), cacheWrite: n(m.usage?.cacheWrite), reasoning: 0 }
    safely(ctx, {
      spent: Number.isFinite(usd) && usd > 0 ? usd : 0, limit: m.stopReason === 'error' && isLimit(m.errorMessage),
      ...(touched > 0 ? { cached: n(m.usage?.input) + touched } : {}),
      ...(tokens.input || tokens.output || tokens.cacheRead || tokens.cacheWrite ? { tokens } : {}),
    })
  })
  // A model's write or edit of the plan file is refused where pi sees the call before it runs
  pi.on('tool_call', e => {
    const auto = prev?.snapshot.auto
    if (!rn || !guard || !auto || auto.paused || (e?.toolName !== 'write' && e?.toolName !== 'edit')) return undefined
    const reason = guard.denies(rn.state().plan, e.input?.path ?? e.input?.file_path)
    return reason ? { block: true, reason } : undefined
  })
  pi.on('model_select', (_e, ctx) => safely(ctx))
  pi.on('agent_settled', (_e, ctx) => {
    if (ownLevel != null) pi.setThinkingLevel(ownLevel)
    ownLevel = null
    busy = false
    safely(ctx)
    void wake?.check()
    try {
      if (prev?.snapshot.auto) void turnEnded(ctx, answer, aborted).catch(() => {})
      else upkeepAfter(ctx)
    } catch {}
  })
  pi.on('session_shutdown', (_e, ctx) => {
    wake?.stop()
    wake = null
    busy = false
    if (timer) clearInterval(timer)
    if (holdTimer) clearTimeout(holdTimer)
    holdTimer = null
    timer = null
    last = null
    clear(ctx)
  })
}