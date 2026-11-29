// The run host glue: auto and ultra state, the turn hooks, checks and holds
import type { PacePolicy, PaceAuto, PaceUltra } from '../../types'
import { type EngineInterface as Engine, read, update, atom } from 'claude-code'
import { type HostPort, planState, HANDOFF_FILE, type RunEngine, roomRunOf, type Runner, runOfAuto, idle, runner, type RunHost, engineRunHost, autoOfRun, fanoutPrompt, type RunEvent, clearedBy, planFacts, guardPlanText, planMoved, markerEvents, upkeep, checkEnd, CHECK_TAIL_CHARS, type PolicyStart, sessionKey, prefsFrom, resolveFrom, isJsonPlan, type Room, roomOf, snapshotOf, DEFAULT_PLAN, type Check, checkStart, confinedArgv, checkArgv } from '../../core/api.ts'
import { DEFAULT_PREFS } from './state.ts'
import { refreshAll, setPrefs, tell } from './samples.ts'
import { openPlan, writePlanFeed } from './planpane.ts'
import { boardReading, viaBoardBin } from './tools.ts'
import { refreshLine, terminalOf } from './feed.ts'
import { branchOf, snapshot } from './logs.ts'
import { feedSt, planpaneSt, runhostSt } from './state.ts'

const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)
const modelA = atom({ plugin: 'pace', key: 'model' } as const, '')

export const AUTO_PANE = 'pace-auto'

export const PLAN_PANE = 'pace-plan'

/** Columns the plan sidebar takes in tmux */
export const SIDEBAR_COLUMNS = 46

/** The model ultra pace drops to at its lightest, unless told otherwise */
export const ULTRA_FLOOR = 'sonnet'

/** A plan waiting on the onboarding pane's Start, and ultra pace's run on it */
/** What a plan file's policy adds to a start: the policy the run keeps, and its burst and ignored weeks (core/plan/policy.ts) */
export type StartExtra = { policy: PacePolicy; burst?: true; ignore?: string[] }

export const extraOf = (p: PolicyStart | null): StartExtra | undefined => (p ? { policy: p.policy, ...(p.burst ? { burst: true as const } : {}), ...(p.ignore.length ? { ignore: p.ignore } : {}) } : undefined)

/** What the command overrode of the plan's policy, as the answer ends */
export const overriddenText = (p: PolicyStart | null): string => (p?.policy.overrides ? ` · the command overrides the plan: ${p.policy.overrides.join('; ')}` : '')

/** Subagents at work that the Agent tool started, by id: ultra pace's gear caps how many */
export const active = new Set<string>()

/** How long `/pace ultra preview` plays push on the band */
export const PREVIEW_MS = 20_000

export async function autoOf($: Engine): Promise<PaceAuto | null> {
  return ((await read($, prefsA)) ?? DEFAULT_PREFS).auto ?? null
}

/**
 * The run as stored, for what moves it: read from the store, which every hook sees alike, not from the atom, which the hook of a timer, a probe or the Check may see
 * as it was when it began. The views read the atom, as they always did.
 */
export async function storedAutoOf($: Engine): Promise<PaceAuto | null> {
  const stored = await $.store.get(sessionKey(feedSt.spendId))
  if (stored !== undefined) return prefsFrom(await $.store.get('prefs'), stored).auto ?? null
  return autoOf($)
}

export async function setAuto($: Engine, auto: PaceAuto | null): Promise<void> {
  await setPrefs($, p => ({ ...p, auto }))
  // swallowed: the plan pane's feed is a view: a failed write leaves the last one, and the next change writes it again
  if (planpaneSt.planSplit) await writePlanFeed($).catch(() => {})
}

/** A file's text, its path relative to the session's working directory; empty when it is not there */
export const inCwd = (path: string): string => (path.startsWith('/') ? path : `${runhostSt.cwd}/${path}`)

export async function fileText($: Engine, path: string): Promise<string> {
  const at = inCwd(path)
  return (await $.fs.exists(at)) ? String(await $.fs.read(at)) : ''
}

/** The plan files through the engine, as core/plan/planread.ts reads them: a file that is not there reads as empty */
export function planIO($: Engine) {
  return { read: (path: string) => fileText($, path).catch(() => ''), exists: (path: string) => Promise.resolve($.fs.exists(inCwd(path))) }
}

/** What the plan is made of and the handoff file's text: a turn that changed neither made no progress */
export async function progressText($: Engine, plan: string): Promise<string> {
  return `${(await planState(planIO($), plan)).mark}\u0000${await fileText($, HANDOFF_FILE)}`
}

/** Whether the turn just ended moved the plan or the handoff file; undefined when there is nothing to compare with */
export async function progressed($: Engine, plan: string): Promise<boolean | undefined> {
  const now = await progressText($, plan).catch(() => null)
  const before = runhostSt.progressMark
  runhostSt.progressMark = now
  return before == null || now == null ? undefined : now !== before
}

export const absPath = (p: string) => (p.startsWith('/') ? p : `${runhostSt.cwd}/${p}`)

/** The few things of the engine the host uses */
export function engineOf($: Engine): RunEngine {
  return {
    now: () => $.clock.now(),
    after: (ms, fn) => { const t = $.clock.after(ms, fn); feedSt.timers.push(t); return t },
    submit: text => $.prompt.submit({ text }),
    clear: () => $.command.run({ command: 'clear' }),
    toast: text => { if (!runhostSt.muted) void tell($, text) },
    later: () => runhostSt.inCommand,
    board: () => boardReading($),
    readFile: path => fileText($, path).catch(() => ''),
    writeFile: async (path, text) => {
      await $.fs.write(absPath(path), text)
      // What pace writes (a patch to the plan) is what pace knows: no one's edit
      if (onPlanBaseline(path)) runhostSt.planBaseline = { ...runhostSt.planBaseline!, text }
    },
    exists: path => $.fs.exists(absPath(path)),
    run: async argv => { const r = await $.process.run(argv); return { exitCode: r.exitCode, stdout: r.stdout } },
    spawnAgent: o => $.agent.spawn(o).catch(() => null),
    // A step of the plan for the fleet: asked of the board by the Node bin (the engine cannot lock the board), as the one identity the board's tools register this session under
    assign: async o => {
      if (!runhostSt.cwd) return { refused: "the session's folder is not known, and the board is the repo's" }
      const who = { host: 'claude', provider: 'claude', session: await $.session.id().catch(() => null), pane: (await terminalOf($)) ?? null }
      const r = await viaBoardBin($, { assign: o, who, cwd: runhostSt.cwd })
      const a = r.assigned
      return a && typeof a === 'object' && ('task' in a || 'spawn' in a || 'refused' in a) ? a : { refused: r.text }
    },
    // The task of a step whose check passed is closed by the session that delegated it, through the same bin (the engine cannot lock the board)
    close: async o => {
      if (!runhostSt.cwd) return { ok: false, why: "the session's folder is not known, and the board is the repo's" }
      const who = { host: 'claude', provider: 'claude', session: await $.session.id().catch(() => null), pane: (await terminalOf($)) ?? null }
      const r = await viaBoardBin($, { close: { task: o.task }, who, cwd: runhostSt.cwd })
      return r.ok ? { ok: true } : { ok: false, why: r.text }
    },
  }
}

/** Whether a path is the plan file whose text the turn began with, or pace last wrote */
const onPlanBaseline = (path: string): boolean => !!runhostSt.planBaseline && resolveFrom(runhostSt.cwd, path) === resolveFrom(runhostSt.cwd, runhostSt.planBaseline.path)

/** The plan file as the turn began or as pace last wrote it: what a patch must find on disk; undefined for another file or outside a turn */
export function planBaselineOf(plan: string): string | undefined {
  return onPlanBaseline(plan) ? runhostSt.planBaseline!.text : undefined
}

/** The Claude Code mod's Host port (ADR 0032): what pace asks of this session, over the engine's own calls. Every member is here, so no feature is off */
export function hostPortOf($: Engine): Required<Omit<HostPort, 'absent'>> {
  const eng = engineOf($)
  return {
    prompt: text => eng.submit(text),
    tick: (ms, fn) => eng.after(ms, fn),
    probe: async p => p.kind === 'file' ? { exists: await eng.exists(p.path) }
      : p.kind === 'board' ? { board: (await eng.board?.()) ?? null }
      : await eng.run([p.command, ...p.args]).then(r => ({ code: r.exitCode, stdout: r.stdout })),
    runCheck: (check, plan, at) => { $.ui.toast(`pace: running ${isGoalOf(check) ? "the goal's check" : `the check ${check.id}`}: ${shownOf(check)}`); return runCheck($, check, plan, at) },
    toast: text => eng.toast(text),
    readUsage: async () => {
      try { return { rateLimits: (await $.session.usage()).rateLimits ?? [] } } catch { return null /* the limits are sampled again on the next tick */ }
    },
    guardPlan: planBaselineOf,
  }
}

/** The room the quotas leave a run, as of now */
export async function roomFor($: Engine, auto: PaceAuto | null): Promise<Room> {
  const snap = feedSt.published ?? snapshotOf(await snapshot($), await $.clock.now())
  return roomOf(snap, await modelOf($), auto ? roomRunOf(auto) : {})
}

/**
 * A runner on the run stored in the prefs (or `stored`, named another way, for its first event): each event is stepped on the run as it stands when its turn
 * comes, and its effects go out on the host. `state()` is the run as the last event left it.
 */
export async function runnerOf($: Engine, stored?: PaceAuto | null): Promise<Runner> {
  const host = hostFor($)
  let override = stored
  const at = async () => (override === undefined ? await storedAutoOf($) : override)
  let last = (await at()) ? runOfAuto((await at())!) : idle()
  return {
    state: () => last,
    dispatch(e) {
      const run = runhostSt.runQueue.then(async () => {
        const auto = await at()
        override = undefined
        runhostSt.currentRun = auto ? runOfAuto(auto) : idle()
        const room = await roomFor($, auto)
        const r = runner(host, () => room, runhostSt.currentRun)
        const effects = await r.dispatch(e)
        last = r.state()
        return effects
      })
      // swallowed: the caller of run gets the failure; the queue only keeps the order of what follows
      runhostSt.runQueue = run.catch(() => undefined)
      return run
    },
  }
}

/** Claude Code's host for the run, over this call's engine and the state it keeps between calls */
export function hostFor($: Engine): RunHost {
  const port = hostPortOf($)
  return engineRunHost(engineOf($), {
    run: () => runhostSt.currentRun,
    save: async s => { runhostSt.currentRun = s; await setAuto($, s.phase === 'idle' || (s.phase === 'done' && !s.closing) ? null : autoOfRun(s)) },
    dispatch: e => (async () => {
      // A timer comes with fresh figures, and a fan-out's check-in with what the engine says of its subagents
      if (e.kind === 'timer') await refreshAll($)
      const r = await runnerOf($)
      if (e.kind === 'timer') await reportMissing($, r)
      await r.dispatch(e)
    })().catch(e => $.ui.toast('pace: an event of the run could not be dealt with: ' + (e instanceof Error ? e.message : String(e)))),
    answer: () => {},
    who: () => ({ session: feedSt.spendId, host: 'claude', model: runhostSt.seenModel || null, agent: null }),
    baseline: planBaselineOf,
    runCheck: port.runCheck,
    fanoutPrompt,
  }, runhostSt.hostState)
}

/** Steps the run by a command's event; the toasts of what it does are the command's answer, not said twice */
export async function runCommand($: Engine, e: (at: number) => RunEvent, stored?: PaceAuto | null): Promise<void> {
  const r = await runnerOf($, stored)
  runhostSt.muted = true
  runhostSt.inCommand = true
  try { await r.dispatch(e(await $.clock.now())) } finally { runhostSt.muted = false; runhostSt.inCommand = false }
}

/** Subagents heard to report: a wait set after a report clears at once */
export const reportedAgents = new Set<string>()

/** A subagent's report clears its item of the wait set, by id, whatever it reports */
export async function subagentReported($: Engine, agentId: string, status?: string): Promise<void> {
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
export async function notified($: Engine): Promise<void> {
  const w = (await storedAutoOf($))?.run?.wait
  if (!w || !w.items.some(i => i.kind === 'task' || i.kind === 'shell')) return
  const r = await runnerOf($)
  // The turn is coming: what clears is held to its end, and nothing is sent on top of it
  if (!r.state().turn) await r.dispatch({ at: await $.clock.now(), kind: 'turn.start', owner: 'other' })
  for (const [index, item] of w.items.entries()) {
    if (w.cleared[index] === undefined && (item.kind === 'task' || item.kind === 'shell')) await r.dispatch({ at: await $.clock.now(), kind: 'wait.item', id: w.id, index, text: '', quiet: true })
  }
}

/** A turn's hook holds the turn until the Check the run started is done, its end told to the run (and any Check that sends it again) */
export async function checkSettled(): Promise<void> {
  for (let d = runhostSt.hostState.checkDone; d; d = runhostSt.hostState.checkDone) {
    await d
    if (runhostSt.hostState.checkDone === d) runhostSt.hostState.checkDone = undefined
  }
}

/** The run's own timers and the prompt it had not yet sent, taken back: what stopping a run ends */
export function dropPending(): void {
  runhostSt.holdTimer?.cancel()
}

/** Starts a run; what it stopped of the other mode, if anything, for the answer */
export async function startAuto($: Engine, plan: string, max: number, ultra?: PaceUltra, extra?: StartExtra): Promise<string | undefined> {
  const was = await autoOf($)
  const stopped = was && !!was.ultra !== !!ultra ? (was.ultra ? 'Ultra pace stopped' : 'Auto mode stopped') : undefined
  dropPending()
  runhostSt.planMark = await planState(planIO($), plan).catch(() => null)
  // What the plan says pace never answers is captured with the run, like the Check: an edited line changes nothing
  const facts = await planFacts(planIO($), plan)
  const never = facts.ok ? facts.facts.neverAnswer : []
  await setPrefs($, p => ({ ...p, onPace: true }))
  runhostSt.progressMark = await progressText($, plan).catch(() => null)
  runhostSt.mainModel = null
  runhostSt.planShown = null
  try { await openPlan($) } catch { /* the plan pane is a view: the run starts without it */ }
  // A turn under way ends by deciding: a prompt now would queue on top of it, and the turn's end sends the next one
  const r = await runnerOf($, null)
  runhostSt.inCommand = true
  // Last, with nothing awaited after it: a prompt sent while the command's hook still runs is refused and lost (the host sends it once the hook has returned)
  await r.dispatch({
    at: await $.clock.now(), kind: 'start', plan, max, lacks: null, ...(facts.ok ? { steps: facts.facts.steps } : {}), ...(feedSt.working ? { turnUnderway: true as const } : {}), ...(never.length ? { neverAnswer: never } : {}), ...(facts.ok && facts.facts.kind === 'json' ? { checks: facts.facts.checks } : {}), ...(extra ? { policy: extra.policy, ...(extra.burst ? { burst: true as const } : {}), ...(extra.ignore ? { ignore: extra.ignore } : {}) } : {}),
    ...(ultra ? { ultra: { goal: ultra.goal, check: ultra.check, models: ultra.models, gear: ultra.gear, phase: 'plan' as const, ...(ultra.reviewers ? { reviewers: ultra.reviewers } : {}), ...(ultra.checkTimeout ? { checkTimeout: ultra.checkTimeout } : {}), ...(ultra.finish ? { finish: ultra.finish } : {}) } } : {}),
  })
  runhostSt.inCommand = false
  return stopped
}

export type ShownPlan = { plan: string; path: string; auto: PaceAuto | null }

/**
 * The plans the timeline shows, each with its full path and auto mode's run when it is on that plan: the one or two
 * `/pace plan` named, else the roadmap beside an ultra run's own plan, else auto mode's plan or the roadmap
 */
export async function shownPlans($: Engine): Promise<ShownPlan[]> {
  const run = await autoOf($)
  const names = runhostSt.planShown ? runhostSt.planShown.split(/\s+/).slice(0, 2)
    : run?.ultra && run.plan !== DEFAULT_PLAN ? [DEFAULT_PLAN, run.plan]
    : [run?.plan ?? DEFAULT_PLAN]
  return names.map(plan => ({ plan, path: plan.startsWith('/') ? plan : `${runhostSt.cwd}/${plan}`, auto: run?.plan === plan ? run : null }))
}

/** The first plan the timeline shows */
export async function shownPlan($: Engine): Promise<ShownPlan> {
  return (await shownPlans($))[0]!
}

/** The session's model, which auto mode paces by: only the quotas it draws on hold or steer it */
export async function modelOf($: Engine): Promise<string | undefined> {
  // swallowed: a session with no model to ask reads as none
  return $.session.model().catch(() => undefined)
}

export async function setModel($: Engine, model: string | undefined): Promise<void> {
  const next = model ?? ''
  if (next === runhostSt.seenModel) return
  runhostSt.seenModel = next
  await update($, modelA, () => next)
}

export async function holdUntil($: Engine, until: number): Promise<void> {
  runhostSt.holdTimer?.cancel()
  const t = $.clock.after(Math.max(0, until - (await $.clock.now())), () => { void endHold($).catch(e => $.ui.toast('pace: the hold could not be ended: ' + (e instanceof Error ? e.message : String(e)))) })
  runhostSt.holdTimer = t
  feedSt.timers.push(t)
}

/** Subagents out on a fan-out that the engine no longer lists at work have reported, as far as pace can tell: said to the run, which waits for none of them */
export async function reportMissing($: Engine, r: Runner): Promise<void> {
  const f = r.state().ultra?.fanout
  if (!f) return
  const listed = await $.agent.list().catch(() => null)
  if (!listed) return
  const atWork = new Set(listed.filter(a => AT_WORK.has(a.status)).map(a => a.id))
  for (const id of f.agentIds) if (!(f.reported ?? []).includes(id) && !atWork.has(id)) await r.dispatch({ at: await $.clock.now(), kind: 'report', agentId: id })
}

/** A hold or a wait is over: fresh figures, then the run decides again, with no turn to judge */
export async function endHold($: Engine): Promise<void> {
  const auto = await storedAutoOf($)
  if (!auto || auto.paused || (auto.heldUntil == null && auto.waitingUntil == null)) return
  // A turn under way ends by deciding: the run knows it is under way, and does not prompt on top of it
  if (!feedSt.working) await refreshAll($)
  const r = await runnerOf($)
  await reportMissing($, r)
  await r.dispatch({ at: await $.clock.now(), kind: 'timer', name: auto.heldUntil != null ? 'hold' : 'stall' })
}

/** The turn that has begun, said to the run: its prompt was pace's if one was in flight, else it is another's (the user's, a background task's) */
export async function turnStarted($: Engine): Promise<void> {
  const auto = await storedAutoOf($)
  if (!auto) return
  // A plan file as it stands as the turn begins is what a person left it: an edit between turns is theirs, accepted
  if (isJsonPlan(auto.plan)) runhostSt.planBaseline = { path: auto.plan, text: await fileText($, auto.plan).catch(() => '') }
  // A branch checked out since the last turn replaced the plan with another's: what it holds is the new baseline, no one's edit
  if (auto.ultra) {
    const branch = await branchOf($)
    if (runhostSt.branchMark != null && branch != null && branch !== runhostSt.branchMark) runhostSt.planMark = await planState(planIO($), auto.plan).catch(() => runhostSt.planMark)
    runhostSt.branchMark = branch
  }
  const r = await runnerOf($)
  await r.dispatch({ at: await $.clock.now(), kind: 'turn.start', owner: r.state().sent ? 'pace' : 'other' })
}

/** After a turn of the main loop: the run's next move, else on pace mode's upkeep */
/**
 * A plan file the model changed during the turn by anything but pace_replan (a shell command: the Edit tools are refused as they are called) is put back as the turn began, the edit kept beside it,
 * and said. What pace wrote itself moved the baseline, and a person's edit between turns was taken as the baseline when the turn began. The message for the review, or undefined when nothing was changed.
 */
export async function guardPlan($: Engine, plan: string): Promise<string | undefined> {
  const base = runhostSt.planBaseline
  if (!base || base.path !== plan || !isJsonPlan(plan)) return undefined
  const said = await guardPlanText({ read: p => fileText($, p), write: (p, text) => $.fs.write(absPath(p), text) }, plan, base.text)
  if (said) $.ui.toast('pace: ' + said)
  return said
}

export async function afterTurn($: Engine, answer: string, aborted: boolean, inFlight?: string): Promise<void> {
  const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
  await refreshLine($)
  const auto = prefs.auto
  if (auto && !auto.paused) {
    const edited = await guardPlan($, auto.plan)
    if (auto.heldUntil != null) return
    const now = await planState(planIO($), auto.plan)
    // A plan file that is not valid is said once, with its paths (a run file that is refused is said by the store, when it cannot keep the run)
    if (now.refused && now.refused.startsWith(auto.plan) && now.refused !== runhostSt.refusedSaid) $.ui.toast('pace: ' + now.refused)
    runhostSt.refusedSaid = now.refused
    const before = runhostSt.planMark ?? now
    runhostSt.planMark = now
    // A branch checked out during the turn rewrote the plan: that is no one's edit of a ticked step, so the lock stays out of it
    const branch = auto.ultra ? await branchOf($) : null
    const checkedOut = runhostSt.branchMark != null && branch != null && branch !== runhostSt.branchMark
    if (auto.ultra) runhostSt.branchMark = branch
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
    for (const e of events) await r.dispatch(e.kind === 'turn.end' ? { ...e, ...(model ? { model } : {}), effort: runhostSt.lastEffort } : e)
    // A Check the model started with the tool is detached and wakes the session; one a marker started holds the turn, as it always did
    if (events.some(e => e.kind === 'tool' && e.call.tool === 'pace_goal')) await checkSettled()
    return
  }
  if (prefs.onPace && upkeep(feedSt.published!) === 'compact') {
    $.ui.toast('pace: compacting a heavy context while its cache is warm')
    await $.command.run({ command: 'compact' })
  }
}

/** Agent statuses that are still at work, or about to be */
export const AT_WORK = new Set(['pending', 'running', 'waiting'])

/** The last lines of a check's output a review is handed */

/**
 * Runs the goal's check as captured at the start, outside the permission prompts: an edited Check: line changes nothing.
 * It is spawned, not run: `$.process.run` stops at ten minutes whatever it is asked, and pace's own timer holds the
 * plan's limit instead (`minutes`), leaving the child's loop to kill it. A check that outlasts the limit and one that
 * could not start are told apart.
 */
export async function runCheck($: Engine, check: Check, plan: string, at?: string): Promise<{ ok: boolean; tail: string; ended: 'pass' | 'fail' | 'timeout' | 'unstarted'; exit: number | null }> {
  const minutes = check.timeoutMinutes
  const command = shownOf(check)
  const facts = await planFacts(planIO($), plan)
  if (isGoalOf(check) && facts.ok && facts.facts.goal?.check !== command) {
    $.ui.toast(`pace: the plan's Check: line changed; ultra pace runs the one captured at the start: ${command}`)
  }
  // A Check from a plan file runs in its folder inside the worktree with only the environment it lists; a Markdown plan's `Check:` line keeps the whole environment, as it always did
  // The worktree is the session's folder, or the one a step for the fleet is checked in: where its task was done
  const start = isJsonPlan(plan) ? checkStart(check, at ?? runhostSt.cwd) : null
  if (start && !start.ok) return checkEnd({ code: null, error: start.why }, '', minutes, check.pass)
  const child = $.process.spawn(start?.ok ? { argv: confinedArgv(start.env, start.argv), cwd: start.cwd } : { argv: checkArgv(check) })
  const it = child[Symbol.asyncIterator]()
  let out = ''
  let timer: { cancel: () => void } | undefined
  const outcome = await new Promise<{ code: number | null; timedOut?: true; error?: string }>(resolve => {
    timer = $.clock.after(minutes * 60_000, () => {
      // Leaving the loop kills the child; the answer does not wait for it to be gone
      // swallowed: a child that is already gone has nothing to stop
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
export const isGoalOf = (c: Check): boolean => c.gate === 'goal' && c.when === 'last-step'

/** A Check as the person reads it: its shell line, or its argv as one line */
export const shownOf = (c: Check): string => ('shell' in c.command ? c.command.shell : c.command.argv.join(' '))

/** A subagent out on the fan-out reported: once the last has, the run decides again */
export async function fanoutReported($: Engine, agentId: string): Promise<void> {
  const auto = await autoOf($)
  if (!auto?.ultra?.fanout?.agentIds.includes(agentId)) return
  if (!feedSt.working) await refreshAll($)
  const r = await runnerOf($)
  await r.dispatch({ at: await $.clock.now(), kind: 'report', agentId })
}
