// The run as a state machine (.agents/decisions/0027-meter-driver-tools.md): `step(state, event, room)` returns the next state and the
// effects to carry out, as data and in the order they run. Pure: nothing here reads a clock (every event says when it
// happened), a file or the model's words; a host carries the effects out and feeds back what happened. This is auto mode's
// rules; ultra pace's phases come in their own step. The state is versioned and reads back equal through JSON.

import type { PaceGear, PacePolicy, PaceRun, PaceTurnOwner, PaceUltra } from '../types'
import { clampGear, gitNote } from './policy.ts'
import { isJsonPlan } from './paths.ts'
import type { PaceAuto } from '../types'
import { AUTO_TURNS, ULTRA_TURNS } from './command.ts'
import { clockOf as clockAt } from './status.ts'
import { continueWith, HANDOFF_FILE, ignoreText, markerOf, withIgnore, handoffWith, needsHandoff, startPrompt, stallWait, STALL_LIMIT } from './auto.ts'
import { gearFor } from './gearing.ts'
import { checkMinutes, type Step } from './plan.ts'
import { attemptOf, checkOf, lineCheck, recordRun, seenChecks, streakText, type Check, type CheckRun, type ChecksState, type Owed } from './checks.ts'
import type { Room } from './throttle.ts'
import {
  blockResult, checkPassedResult, checkRunningResult, checkStartedResult, checkWake, goalResult, NO_RUN, replanResult, resolveStep, resolveSubstep, roomResult, stepDoneResult, substepDoneResult, waitResult, type PlanPatch, type ToolCall, type ToolResult,
} from './tools.ts'
import {
  closingPrompt, gearNote, integratePrompt, planPrompt, reviewPrompt, REVIEW_EVERY, verifyPrompt, workPrompt,
} from './ultra.ts'
import { clearedBy, describeItem, endsAtMax, WAIT_MAX_S, type WaitItem } from './waits.ts'

/** Failed checks in a row, and reviews in a row with no new step done, before an ultra pace run stops */
const WAIT_CHECK = 15 * 60_000
/** How long pace waits on subagents out on a fan-out before checking in, in case one hung without reporting */
const FANOUT_CHECK = 15 * 60_000
export const CHECK_FAILS = 3

/** The goal's Check as the run captured it: the plan's `Check:` line and its limit; null when there is none */
const isGoalCheck = (c: Check): boolean => c.gate === 'goal' && c.when === 'last-step'
const goalCheck = (s: Run): Check | null => (s.planChecks ?? []).find(isGoalCheck) ?? (s.ultra?.check ? lineCheck(s.ultra.check, checkMinutes(s.ultra.checkTimeout)) : null)

/**
 * Where the plan stands for `checkOf`: its revision and its ticks (a step ticked, reopened or dropped makes a pass stale: a host that counts them says so, and the count of steps done stands in for
 * a Markdown plan, which does not); a claim or a Check that ended says the steps are done on a Markdown plan, since the plan's own Check is what says the goal holds, whatever steps are left (ADR 0028),
 * and on a plan file a run is done only with every step, as its run file says (the caller says whether they are)
 */
const checksAt = (s: Run, revision: number, asked: string[], ticks = s.done, allDone = true): ChecksState => ({ revision, ticks, allDone, reviewing: false, asked, failLimit: s.policy?.checkFailLimit ?? CHECK_FAILS, checks: s.checks ?? {} })

/** The Check to run for `id` (the goal's when none is named): the goal's as the run captured it, or one of the plan's other checks as data; null when the run has no such check */
export function checkOfRun(s: Run, id?: string): Check | null {
  const goal = goalCheck(s)
  if (id === undefined || id === goal?.id) return goal
  return (s.planChecks ?? []).find(c => c.id === id) ?? null
}

/** The goal's Check, when pace is the one that starts it on the last tick (`finish` is pace's unless the run asks the model to claim the goal) */
const finishCheck = (s: Run): Check | null => (s.ultra && s.ultra.finish !== 'model' ? goalCheck(s) : null)

/**
 * Whether pace starts the goal's Check now: the last step is ticked, which asks for it, so not while one runs or once it passed on this very plan.
 * A failure of the plan as it stands does not stop it: the step was ticked again, and that is new work
 */
const startsAtLastTick = (s: Run, revision: number, ticks: number, at: number): boolean => {
  const check = finishCheck(s)
  return !!check && !s.check && checkOf([check], checksAt(s, revision, [check.id], ticks), at).start.length > 0
}

/** How many of the plan's steps are done */
const doneOf = (steps: readonly Step[]): number => steps.filter(x => x.state === 'done').length

/** Where the plan stands: how many steps are done, of how many, and the first that is not (none when all are) */
const progressOf = (steps: readonly Step[]): Pick<Run, 'done' | 'total' | 'step'> => {
  const next = steps.find(x => x.state !== 'done')
  return { done: doneOf(steps), ...(steps.length ? { total: steps.length } : {}), ...(next ? { step: next.text } : {}) }
}

/** The run with the plan's progress as it is now: a step under way that is no longer one is dropped, not left, and a plan with no steps has no total */
const withProgress = (s: Run, p: Pick<Run, 'done' | 'total' | 'step'>): Run => ({ ...drop(s, 'step', 'total'), ...p })

/** Starts a Check: its effect, and the run noting it under way and since when; `probe`: the model asked for it (`pace_check`), so its end only wakes the session */
function startCheck(s: Run, fx: Effect[], check: Check, revision: number, ticks: number, at: number, probe = false): Run {
  fx.push({ kind: 'check', revision })
  const prev = s.checks?.[check.id] ?? { last: null, running: null, runs: 0, streak: 0 }
  return { ...s, check: { revision, ...(probe ? { probe: true as const } : {}) }, checks: { ...s.checks, [check.id]: { ...prev, running: { startedAt: at, revision, ticks } } } }
}

/** Whether the one Check asked about failed an attempt with retries left, so it starts again at once */
const retries = (owed: Owed): boolean => owed.verdicts.some(v => v.kind === 'start' && v.why === 'retry')
/** What the run says when a failed Check starts again: which attempt of how many */
const retryToast = (c: Check, last: CheckRun): Effect => toast('The check ' + c.id + ' failed: running it again (attempt ' + (last.attempt + 1) + ' of ' + (c.retries + 1) + ')')

/** The plan's checks other than the goal's, which run by id as their moment comes (core/checks.ts says when) */
const extrasOf = (s: Run): Check[] => { const goal = goalCheck(s)?.id; return (s.planChecks ?? []).filter(c => c.id !== goal) }
/**
 * Whether every plan check other than the goal's that gates the goal has passed on the plan as it stands: the run ends only then, as its run file says (one that has not run, is running, failed or
 * ran on a plan that has changed since has not passed)
 */
const otherGoalsPass = (s: Run, revision: number, ticks: number, allDone: boolean, at: number): boolean =>
  checkOf(extrasOf(s).filter(c => c.gate === 'goal'), checksAt(s, revision, [], ticks, allDone), at).verdicts.every(v => v.kind === 'pass')
/** The ids of the checks other than the goal's that are running now */
const extrasRunning = (s: Run): string[] => { const goal = goalCheck(s)?.id; return Object.entries(s.checks ?? {}).filter(([id, st]) => st.running && id !== goal).map(([id]) => id) }
/** Whether any Check is out: the goal's, with its marker, or another's, in its state */
/** Whether a check other than the goal's that gates the goal is running: the run waits for it as it does for the goal's own, and the pass of the one that ended first wakes nobody */
const goalExtraOut = (s: Run): boolean => extrasRunning(s).some(id => (s.planChecks ?? []).find(c => c.id === id)?.gate === 'goal')
const checkOut = (s: Run): boolean => !!s.check || extrasRunning(s).length > 0
/** The plan's revision and ticks as the run last saw them, for a check that starts where no event carries them */
const seenOf = (s: Run): { revision: number; ticks: number } => s.seen ?? { revision: 0, ticks: s.done }

/** Starts a Check other than the goal's: its effect, named by its id, and the run noting it under way in its own state; \`probe\`: the model asked for it, so its end only wakes the session */
function startExtra(s: Run, fx: Effect[], check: Check, revision: number, ticks: number, at: number, probe = false): Run {
  fx.push({ kind: 'check', revision, id: check.id })
  const prev = s.checks?.[check.id] ?? { last: null, running: null, runs: 0, streak: 0 }
  return { ...s, checks: { ...s.checks, [check.id]: { ...prev, running: { startedAt: at, revision, ticks, ...(probe ? { probe: true as const } : {}) } } } }
}

/**
 * Starts the plan's other checks whose moment has come on the plan as it stands: an each-step check after a tick it has not seen, one that runs at the last step when every step is done, a review check
 * when a review is sent; a manual one never (it runs when asked). They run at once, each in its own state, and none holds the run: its end is what speaks.
 */
function startExtras(s: Run, fx: Effect[], at: number, o: { revision: number; ticks: number; allDone: boolean; reviewing?: boolean }): Run {
  const extra = extrasOf(s)
  if (!extra.length) return s
  const owed = checkOf(extra, { ...checksAt(s, o.revision, [], o.ticks, o.allDone), reviewing: o.reviewing === true }, at)
  let n = s
  for (const id of owed.start) n = startExtra(n, fx, extra.find(c => c.id === id)!, o.revision, o.ticks, at)
  return n
}

/** How each Check ended, for the closing report: what it last did, none of it still under way */
const endedChecks = (s: Run): string[] => seenChecks(Object.fromEntries(Object.entries(s.checks ?? {}).map(([id, st]) => [id, { ...st, running: null }])), 0).map(c => c.id + ' ' + c.text)

/** The id of the Check's next run: its runs so far, and one */
const runIdOf = (s: Run, check: Check): string => check.id + '-' + ((s.checks?.[check.id]?.runs ?? 0) + 1)
export const QUIET_REVIEWS = 3

/** How long a turn that ended on an error waits before it is sent again */
const BACK_OFF = 30_000

export type Run = PaceRun
export type TurnOwner = PaceTurnOwner

export type RunEvent = { at: number } & (
  /** `lacks`: what the plan lacks (planLacks, resolvePlan), null when it has what the run needs */
  /** `turnUnderway`: a turn is running as the run starts (the user's, say): the run sends nothing on top of it */
  /** `steps`: the plan's steps as the start read them: a first step that is the fleet's is asked of the fleet before any prompt */
  | { kind: 'start'; plan: string; max: number; lacks: string | null; checks?: Check[]; policy?: PacePolicy; steps?: Step[]; turnUnderway?: true; burst?: true; ignore?: string[]; neverAnswer?: string[]; ultra?: UltraStart }
  | { kind: 'stop' }
  | { kind: 'resume'; lacks: string | null }
  /** A tool call that passed its schema, with the plan's steps as they are now and its revision (the count of lines under ## Revisions) */
  /** `refused`: why the plan file or its run file is refused, when it is (core/planread.ts `PlanState.refused`): a step cannot be ticked in a plan that is not there to tick */
  | { kind: 'tool'; call: ToolCall; steps: readonly Step[]; revision?: number; ticks?: number; refused?: string }
  | { kind: 'turn.start'; owner: TurnOwner }
  /** `running`: a script, a shell, a subagent or a monitor still running; `progressed`: the plan or the handoff file changed */
  /** `ticked`: the turn ticked a step in the plan (a model that edits the file itself); `lock`: ticked steps it changed with no revision logged; `edited`: a plan file changed in the turn by anything but pace_replan, which the host put back (what it says, for the review); `waitingOn`: what a script or shell it left running is for */
  | { kind: 'turn.end'; why: 'answer' | 'error' | 'interrupt'; running: boolean; progressed?: boolean; ticked?: boolean; lock?: readonly string[]; edited?: string; waitingOn?: string; model?: string; effort?: PaceGear['effort']; steps?: readonly Step[]; revision?: number; ticks?: number }
  /** Subagents sent out on a fan-out, and one reporting */
  /** `started`: the steps whose subagents started (one that came back with no id, a remote one, is still out; the check-in covers it); absent: those with an id */
  | { kind: 'agents'; ids: string[]; started?: string[] }
  | { kind: 'report'; agentId: string }
  /** What came of asking the fleet for step `id` (an `assign` effect): the task it was delegated as (with the spawn waiting for the person, when the agent is not started yet), or why it could not go */
  | { kind: 'assigned'; id: string; task?: string; spawn?: string; refused?: string }
  /**
   * What came of the check of step `id` run in the worktree of the task it went as (a `verify` effect): `by` and `summary` say who reported the task and what they said; `why`, for `unstarted`, that the task was
   * not back to be checked or the check could not be had; `closeFailed`, on a pass, why the host could not close the task on the board (the step is ticked all the same); `steps`, `revision` and `ticks` are the plan as it stands, which the tick that follows a pass is made on
   */
  | { kind: 'verified'; id: string; result: 'pass' | 'fail' | 'timeout' | 'unstarted'; by?: { agent: string; host: string }; summary?: string; output?: string; exit?: number | null; why?: string; closeFailed?: string; revision: number; ticks: number; steps: readonly Step[] }
  /** An item of the wait `id` cleared, or reached its maximum */
  /** `quiet`: cleared by a turn the engine starts for it, which says so itself: no prompt of pace's says it again */
  | { kind: 'wait.item'; id: string; index: number; text: string; timedOut?: boolean; quiet?: true }
  /** `check`: the id of the Check that ended, the goal's when absent */
  | { kind: 'check.finished'; check?: string; result: 'pass' | 'fail' | 'timeout' | 'unstarted'; revision: number; current: number; allTicked: boolean; ticks?: number; exit?: number | null; output?: string }
  /**
   * What came of a patch the host was asked to apply (the `replan` effect): the revision it made and what it did, or why nothing was changed. The review that is owed says it.
   */
  | { kind: 'plan.patched'; ok: true; revision: number; summary: string }
  | { kind: 'plan.patched'; ok: false; why: string }
  | { kind: 'compaction' }
  /** The run is over: the plan is done (the marker fallback's `DONE` in auto mode); `why` is what is said */
  | { kind: 'done'; why?: string }
  /** The person's two calls about the meter, on and off */
  | { kind: 'burst'; on: boolean }
  | { kind: 'ignore'; model: string; on: boolean }
  | { kind: 'timer'; name: Timer }
)

export type Timer = 'hold' | 'stall' | 'retry'

export type Effect =
  /** The state, before the effects that follow it */
  | { kind: 'store' }
  | { kind: 'send'; prompt: string; clear?: true }
  /** Send subagents out, one on each of these steps */
  | { kind: 'fanout'; steps: string[] }
  /** Ask the fleet for the step: its plan's step `id`, its title and the template it is started as; the host answers with an `assigned` event */
  | { kind: 'assign'; plan: string; id: string; title: string; use: string }
  /** Run the plan's check `check` for step `id` in the worktree of the task it went as (read off the board by the host), and say how it ended with a `verified` event */
  | { kind: 'verify'; plan: string; id: string; check: string; task: string }
  /** Take back a prompt that is queued and has not started its turn */
  | { kind: 'recall' }
  /** Tick the step at `index`; `evidence`: how the model knows it is done, for a host that keeps it; `by`: the agent that did the step, when it was not the session */
  | { kind: 'tick'; index: number; evidence?: string; substep?: string; by?: { agent: string; host: string } }
  /** Apply the model's patch to the plan file (core/planread.ts `patchPlan`); what came of it returns as a `plan.patched` event */
  | { kind: 'replan'; why: string; patch: PlanPatch }
  /** What a tool call answers the model */
  | { kind: 'answer'; result: ToolResult }
  | { kind: 'arm'; timer: Timer; at: number }
  | { kind: 'disarm'; timer: Timer | 'all' }
  /** Arm the probes and maximums of a wait's items; `indexes` are the positions in the wait they stand for, when some have cleared (a reload) */
  | { kind: 'poll'; id: string; items: WaitItem[]; indexes?: number[] }
  | { kind: 'unpoll'; id: string }
  /** Start a Check, the goal's when `id` is absent; `revision`: the plan's, as it starts */
  | { kind: 'check'; revision: number; id?: string }
  | { kind: 'killCheck' }
  | { kind: 'toast'; text: string }

/**
 * Who started a turn, read from `prompt.submit`'s `origin` and never guessed: the user's own Enter (or their message through the
 * Remote Control bridge) is theirs, a plugin of the name `self` is pace's own, and anything else (a task's answer, a schedule, a peer,
 * an unclassified channel) is neither.
 */
export function ownerOf(origin: { kind: string; name?: string } | undefined, self = 'pace'): TurnOwner {
  if (origin?.kind === 'composer' || origin?.kind === 'bridge') return 'user'
  return origin?.kind === 'plugin' && origin.name === self ? 'pace' : 'other'
}

/** How a turn ended, from `turn.complete`'s reason: `aborted` is the interrupt; a refusal ends it as an answer, which made no progress. */
export const turnEndOf = (reason: 'answer' | 'aborted' | 'refusal' | 'error'): 'answer' | 'error' | 'interrupt' =>
  reason === 'aborted' ? 'interrupt' : reason === 'error' ? 'error' : 'answer'

/** What an ultra pace start brings: the goal and its Check as the host read them, the user's bounds and the gear to begin at; `phase` plan when the plan has no steps yet */
export type UltraStart = Pick<PaceUltra, 'goal' | 'check' | 'models' | 'gear'> & Partial<Pick<PaceUltra, 'checkTimeout' | 'reviewers' | 'finish'>> & { phase: 'plan' | 'work' }

const modeName = (m: Run['mode']) => (m === 'ultra' ? 'Ultra pace' : 'Auto mode')

/** What a start says: what it stopped of the other mode, and what the run does and costs */
const startText = (m: Run['mode'], plan: string, stopped?: Run['mode']) =>
  (stopped ? modeName(stopped) + ' stopped. ' : '') + (m === 'ultra'
    ? 'Ultra pace on: works toward the goal in ' + plan + ' on its own and spends quota while you are away. /pace ultra off stops it.'
    : 'Auto mode on: works through ' + plan + ' on its own and spends quota while you are away. /pace auto off stops it.')

/** No run */
export const idle = (): Run => ({ v: 1, mode: 'auto', plan: '', phase: 'idle', turns: 0, max: 0, turn: null, sent: false, ticked: false, stalls: 0, wait: null, waitSeq: 0, wake: null, block: null, check: null, reviews: 0, done: 0 })

const live = (s: Run) => s.phase !== 'idle' && s.phase !== 'done'
const toast = (text: string): Effect => ({ kind: 'toast', text })
/** The step the run is at when it is the fleet's: the first not done, with its template; `asked` is kept while it is the same step. A step with no fleet agent is the session's, and the sequence goes no further */
function fleetOf(steps: readonly Step[], was: Run['fleet']): Run['fleet'] {
  const next = steps.find(x => x.state !== 'done')
  if (!next || next.agent?.where !== 'fleet' || next.agent.use === null || next.id === undefined) return undefined
  const same = was?.id === next.id
  return {
    step: next.text, id: next.id, use: next.agent.use, ...(next.verify ? { verify: next.verify } : {}),
    ...(same && was.asked ? { asked: true as const } : {}), ...(same && was.answered ? { answered: true as const } : {}),
    ...(same && was.task !== undefined ? { task: was.task } : {}), ...(same && was.verifying ? { verifying: true as const } : {}), ...(same && was.verified ? { verified: was.verified } : {}),
  }
}

/**
 * A step for the fleet whose task came back and whose check has ended: on a pass it is ticked, as the agent that did it, and the run goes on (to the next step, which may be the fleet's too, or to the goal's Check
 * when it was the last); otherwise nothing is ticked, and the session is told who the step went to, what the check said and what it may do, in the next prompt
 */
function checkedStep(s: Run, e: Extract<RunEvent, { kind: 'verified' }>, room: Room, at: number, fx: Effect[]): Run {
  const f = s.fleet
  if (!live(s) || !f?.verifying || f.id !== e.id || f.task === undefined) return s
  const { verifying: _, ...rest } = f
  const from = e.by ? e.by.agent + ' (task ' + f.task + ')' : 'task ' + f.task
  if (e.result !== 'pass') {
    const what = e.result === 'unstarted'
      ? 'its check ' + f.verify + ' could not be run: ' + (e.why ?? 'it could not start')
      : 'its check ' + f.verify + (e.result === 'fail' ? ' failed' + (typeof e.exit === 'number' ? ' (exit ' + e.exit + ')' : '') : ' timed out') + (e.output ? ':\n' + e.output : '.')
    const note = 'Step "' + f.step + '" was handed to ' + from + ', but ' + what + (e.output ? '\n' : ' ') + 'Tell the agent what is wrong with pace_say and wait for its report again, or take the step yourself'
    return proceed({ ...s, fleet: { ...rest, verified: e.result }, wake: [...(s.wake ?? []), note], phase: 'running' }, room, at, fx)
  }
  const index = e.steps.findIndex(x => x.id === f.id)
  const here = index >= 0 ? e.steps[index] : undefined
  const ticking = here !== undefined && here.state !== 'done'
  const said = 'Step "' + f.step + '" came back from ' + from + ' and its check ' + f.verify + ' passed' + (ticking ? ', so it is ticked' : here ? ' (it was ticked meanwhile)' : ' (it is no longer in the plan)') + (e.closeFailed ? '; its task could not be closed on the board: ' + e.closeFailed : '')
  const stepsNow = ticking ? e.steps.map((x, i) => (i === index ? { ...x, state: 'done' as const } : x)) : e.steps
  let n: Run = { ...drop(s, 'fleet'), wake: [...(s.wake ?? []), said], phase: 'running' }
  const next = fleetOf(stepsNow, undefined)
  if (next) n = { ...n, fleet: next }
  if (ticking) {
    fx.push({ kind: 'tick', index, evidence: 'the check ' + f.verify + ' passed in the worktree of task ' + f.task + (e.by ? '; ' + e.by.agent + ' reported' + (e.summary ? ': ' + e.summary : '') : ''), ...(e.by ? { by: e.by } : {}) })
    n = afterTick(n, { steps: e.steps, index, revision: e.revision, ticksNow: e.ticks + 1, at }, fx)
    if (n.phase === 'done') return n
  }
  return proceed(n, room, at, fx)
}

const drop = (s: Run, ...keys: (keyof Run)[]): Run => { const n = { ...s }; for (const k of keys) delete n[k]; return n }

const NUDGE = (plan: string) => 'Say what you did with a pace tool: pace_step_done for a step you finished, pace_wait to wait on something, pace_block if you need the user, pace_replan if the plan is wrong. Then continue with the next unfinished step of ' + plan + '.'
const REVIEW = (plan: string, due?: { reason: string; tail?: string }) => 'Review the plan in ' + plan + ' against its goal: ' + (isJsonPlan(plan) ? 'change the steps with pace_replan (add, split, drop or reorder them) and say why in its why.' : 'add, split, drop or reorder steps, and log each change.') + (due ? ' ' + due.reason + '.' + (due.tail ? '\n' + due.tail : '') : '') + ' Then continue with the next unfinished step.'

function send(s: Run, fx: Effect[], prompt: string, clear = false): Run {
  // The plan file's git policy rides on every prompt of the run that has one
  const text = prompt + gitNote(s.policy?.git)
  const last = { prompt: text, ...(clear ? { clear: true as const } : {}) }
  fx.push({ kind: 'send', ...last })
  return { ...s, sent: true, last, turns: s.turns + 1, phase: 'running' }
}

/**
 * What to do when nothing is in the way of the next prompt: a turn is not under way and none is in flight; the run is not
 * parked, at its cap, held by the room, waiting (a wait set, work running) or stalled. `t` is a turn's end.
 */
function proceed(s: Run, room: Room, at: number, fx: Effect[], t?: { running: boolean; progressed: boolean; waitingOn?: string }): Run {
  if (s.turn || s.sent) return s
  if (s.block) return { ...s, phase: 'parked' }
  if (s.turns >= s.max) {
    const why = 'Reached ' + s.max + ' turns: /pace ' + s.mode + ' resume for more'
    fx.push(toast(why))
    return { ...s, phase: 'paused', why }
  }
  // Each subagent ending starts a turn: nothing to prompt until the last of them has reported
  const fan = s.ultra?.phase === 'fanout' ? s.ultra.fanout : undefined
  if (fan && fan.agentIds.length !== (fan.reported?.length ?? 0)) return { ...s, phase: 'waiting' }
  // The next step is the fleet's: it is asked for once, and the run waits for the host's answer (a task, a spawn waiting for the person, or a refusal). The room is the session's own, and
  // the step is for another agent: its provider's room is asked where the agent is started, so a hold on this session's quota does not hold a step that is not its
  if (s.fleet && !s.fleet.asked && !s.wait && !s.check) {
    fx.push({ kind: 'assign', plan: s.plan, id: s.fleet.id, title: s.fleet.step, use: s.fleet.use })
    return { ...drop(s, 'hold', 'why', 'until'), fleet: { ...s.fleet, asked: true }, phase: 'waiting', why: 'Waiting on the fleet for ' + s.fleet.step }
  }
  if (room.hold) {
    fx.push({ kind: 'arm', timer: 'hold', at: room.hold.until }, toast('Auto mode holding until ' + clockAt(room.hold.until, room.hold.until - at >= 86400_000) + '. ' + room.hold.why))
    return { ...s, phase: 'held', hold: { until: room.hold.until, why: room.hold.why } }
  }
  if (s.wait || s.check || goalExtraOut(s)) return { ...s, phase: 'waiting' }
  if (t?.running) {
    // Work still running reports by starting a turn of its own; pace checks in after a while, in case it hung without reporting
    const until = at + WAIT_CHECK
    const why = 'Waiting on ' + (t.waitingOn ?? 'background work')
    fx.push({ kind: 'arm', timer: 'stall', at: until }, toast('auto mode sends nothing until ' + clockAt(until, false) + ' or a turn of its own. ' + why))
    return { ...s, phase: 'waiting', until, why }
  }
  if (t && !t.progressed && !s.wake && s.stalls >= STALL_LIMIT) {
    const until = at + stallWait(s.stalls)
    const why = 'No progress in ' + s.stalls + ' turns: waiting for background work to report'
    fx.push({ kind: 'arm', timer: 'stall', at: until }, toast('auto mode sends nothing until ' + clockAt(until, false) + ' or a turn of its own. ' + why))
    // Under ultra pace the quiet turn also owes a review of the plan, carried until pace prompts again
    return { ...s, phase: 'waiting', until, why, ...(s.ultra && !s.reviews ? { reviews: 1, due: { reason: 'the last turn made no progress' } } : {}) }
  }
  const go = drop(s, 'hold', 'why', 'until')
  // Asked, and the host has not answered; or the task back and its check running: nothing is prompted about the step meanwhile, and a host that never answers is looked for again after a while
  if (go.fleet && ((go.fleet.asked && !go.fleet.answered) || go.fleet.verifying)) {
    // The check may run as long as it is allowed to: the host is looked for after that
    const until = at + (go.fleet.verifying ? Math.max(WAIT_CHECK, ((checkOfRun(go, go.fleet.verify)?.timeoutMinutes ?? 0) + 1) * 60_000) : WAIT_CHECK)
    fx.push({ kind: 'arm', timer: 'stall', at: until })
    return { ...go, phase: 'waiting', until, why: (go.fleet.verifying ? 'Checking ' : 'Waiting on the fleet for ') + go.fleet.step }
  }
  // A step whose check did not pass has said so in the wake: it is not said again as handed over
  const handed = go.fleet && !go.fleet.verified ? ' Step "' + go.fleet.step + '" was handed to the fleet: read what came back with pace_board before you tick it, or take it back.' : ''
  if (go.wake) return send({ ...go, wake: null }, fx, go.wake.join('; ') + '. Continue with the next unfinished step of ' + go.plan + '.' + handed + room.notes)
  if (go.ultra) return ultraSend(go, room, at, fx)
  if (go.reviews > 0) return startExtras(send(drop({ ...go, reviews: go.reviews - 1 }, 'due'), fx, REVIEW(go.plan, go.due)), fx, at, { ...seenOf(go), allDone: false, reviewing: true })
  if (needsHandoff(room)) return send(go, fx, handoffWith(go.plan, room.notes), true)
  return send(go, fx, continueWith(go.plan, room.notes))
}

/** Ultra pace's next prompt: a review owed or due, integrating a fan-out, verifying a claimed goal, or the next step, at the gear the room allows */
function ultraSend(s: Run, room: Room, at: number, fx: Effect[]): Run {
  const u = s.ultra!
  const plan = s.plan
  let ultra: PaceUltra = u
  let reviews = s.reviews
  let review: { reason: string; tail?: string } | null = null
  if (reviews > 0) { review = s.due ?? { reason: 'the last turn asked for one' }; reviews -= 1 }
  else if (u.sinceReview >= (s.policy?.reviewEvery ?? REVIEW_EVERY)) review = { reason: (s.policy?.reviewEvery ?? REVIEW_EVERY) + ' steps since the last review' }
  let phase: PaceUltra['phase']
  let prompt: string
  if (review) {
    if (u.quietReviews + 1 >= QUIET_REVIEWS) {
      const why = QUIET_REVIEWS + ' reviews in a row with no new step done: the plan is stuck'
      fx.push(toast(why))
      return { ...s, phase: 'paused', why }
    }
    ultra = { ...ultra, sinceReview: 0, quietReviews: u.quietReviews + 1 }
    phase = 'review'
    prompt = reviewPrompt(plan, review.reason, review.tail)
  } else if (u.phase === 'fanout') {
    const { fanout: _f, ...rest } = ultra
    ultra = rest
    phase = 'integrate'
    prompt = integratePrompt(plan, u.fanout?.steps ?? [])
  } else if (s.verify) {
    phase = 'verify'
    prompt = verifyPrompt(plan)
  } else {
    phase = 'work'
    prompt = workPrompt(plan, u.reviewers)
  }
  const bounds = { ...u.models, model: s.model ?? u.models.ceiling, effort: s.effort ?? 'high' }
  const heavy = needsHandoff(room)
  const { gear: ranged, streak } = gearFor(room.headroom, bounds, { gear: u.gear, streak: u.headroomStreak, cold: heavy || room.cold })
  // The plan's policy holds the gear: its subagents and its effort
  const gear = clampGear(ranged, s.policy)
  ultra = { ...ultra, phase, gear, headroomStreak: streak }
  // With room to push and a step just done, the parallel steps ahead go to subagents while the main thread waits
  const steps = (s.parallel ?? []).slice(0, gear.subagents)
  const rest: Run = drop({ ...s, reviews, ultra, ...(phase === 'verify' ? {} : {}) }, 'due', 'verify', 'hold', 'why')
  if (phase === 'work' && s.ticked && gear.fanout && steps.length) {
    const until = at + FANOUT_CHECK
    const why = 'Waiting on ' + steps.length + ' subagents'
    fx.push({ kind: 'fanout', steps }, { kind: 'arm', timer: 'stall', at: until }, toast(steps.length + ' subagents out on parallel steps; the main thread waits for their reports'))
    return { ...rest, ultra: { ...ultra, phase: 'fanout', fanout: { agentIds: [], steps } }, phase: 'waiting', until, why }
  }
  prompt += room.notes + gearNote(gear)
  const out = heavy ? send(rest, fx, 'Resume from ' + HANDOFF_FILE + ': it says what is done, what is next and what you need to know. The goal: ' + u.goal + ' Then: ' + prompt, true) : send(rest, fx, prompt)
  // A review check starts as the review goes out
  return review ? startExtras(out, fx, at, { ...seenOf(s), allDone: false, reviewing: true }) : out
}

/**
 * What follows the tick of the step at `index` of `steps` (the plan before it): the run is done when it was the last of an auto run; or the last tick is pace's cue to start the goal's Check, whose pass ends the run,
 * and the plan's other checks that run on a tick start with it. `mark` is what the tick does to the turn it was made in (nothing, where no turn made it)
 */
function afterTick(s: Run, o: { steps: readonly Step[]; index: number; revision: number; ticksNow: number; at: number }, fx: Effect[], mark: { done(n: Run): Run; ticked(n: Run): Run } = { done: n => n, ticked: n => n }): Run {
  const { steps, index, revision, ticksNow, at } = o
  const next = steps.find((x, i) => i !== index && x.state !== 'done')
  const after = progressOf(steps.map((x, i) => (i === index ? { ...x, state: 'done' as const } : x)))
  if (!next && s.mode === 'auto') {
    fx.push({ kind: 'disarm', timer: 'all' }, toast('Plan done: ' + s.plan))
    if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
    return withProgress({ ...mark.done(s), phase: 'done', wait: null }, after)
  }
  const ticked = withProgress({ ...mark.ticked(s), stalls: 0, seen: { revision, ticks: ticksNow } }, after)
  const goal = !next && startsAtLastTick(s, revision, ticksNow, at) ? startCheck(ticked, fx, finishCheck(s)!, revision, ticksNow, at) : ticked
  return startExtras(goal, fx, at, { revision, ticks: ticksNow, allDone: !next })
}

function tool(s: Run, call: ToolCall, steps: readonly Step[], room: Room, at: number, fx: Effect[], revision = 0, ticks = doneOf(steps), refused?: string): Run {
  if (!live(s)) { fx.push({ kind: 'answer', result: NO_RUN }); return s }
  const refuse = (text: string) => { fx.push({ kind: 'answer', result: { ok: false, text: text + ' Nothing was changed.' } }); return s }
  // A pace call is made in a turn: one that was not heard to start (a host that missed it) is taken to be pace's own
  const tickedOf = (n: Run): Run => (n.turn ? { ...n, turn: { ...n.turn, ticked: true as const } } : n)
  const counted = (n: Run): Run => ({ ...n, sent: false, turn: { owner: n.turn?.owner ?? 'pace', calls: (n.turn?.calls ?? 0) + 1, progressed: true, ...(n.turn?.ticked ? { ticked: true as const } : {}) } })
  switch (call.tool) {
    case 'pace_step_done': {
      // A plan that is refused has no step to tick: the answer says why, and not that the plan has no steps
      if (refused) return refuse(refused + '.')
      const r = resolveStep(steps, call.step)
      if ('refusal' in r) return refuse(r.refusal + '.')
      const was = steps[r.index]!.state === 'done'
      // A step that goes to the fleet with a check is ticked by that check, on the task coming back: while the task is out (the run waits on it) or the check runs, the session's own tick would
      // skip it and leave the agent's task open. Once the check has failed, or with no check, the step is the session's, as it was
      const f = s.fleet
      if (!was && call.substep === undefined && f && f.id !== undefined && f.id === steps[r.index]!.id && f.verify !== undefined && f.task !== undefined && !f.verified
        && (f.verifying || s.wait?.items.some(i => i.kind === 'delegated' && i.task === f.task))) {
        return refuse('Step ' + (r.index + 1) + ' went to the fleet, and its check ' + f.verify + ' ticks it when task ' + f.task + ' comes back and the check passes. Wait on the task (pace_wait with the item delegated). If the check fails the step is yours.')
      }
      // A step with sub-steps is ticked one sub-step at a time, and with its last: whole, it is refused while any is left
      const subs = steps[r.index]!.substeps ?? []
      const open = (at?: number) => subs.map((x, i) => ({ x, i })).filter(({ x, i }) => i !== at && x.state !== 'done')
      let sub: number | undefined
      if (!was && call.substep === undefined && open().length) return refuse('Step ' + (r.index + 1) + ' has ' + open().length + (open().length === 1 ? ' sub-step' : ' sub-steps') + ' not yet ticked: ' + open().map(({ x, i }) => (i + 1) + ': ' + x.title).join('; ') + ". Tick each with pace_step_done and its substep; the step is ticked with its last one.")
      if (!was && call.substep !== undefined) {
        if (!subs.length) return refuse('Step ' + (r.index + 1) + ' has no sub-steps.')
        const q = resolveSubstep(subs, call.substep)
        if ('refusal' in q) return refuse(q.refusal + '.')
        sub = q.index
        if (subs[sub]!.state === 'done') { fx.push({ kind: 'answer', result: substepDoneResult(steps, r.index, sub, true) }); return counted(s) }
        // Others left: the sub-step is ticked, and the step, the run's counters and the Check wait for the last
        if (open(sub).length) {
          fx.push({ kind: 'tick', index: r.index, substep: subs[sub]!.id, evidence: call.evidence }, { kind: 'answer', result: substepDoneResult(steps, r.index, sub, false) })
          return withProgress({ ...tickedOf(counted(s)), stalls: 0 }, progressOf(steps))
        }
      }
      const lastTick = !was && !steps.some((x, i) => i !== r.index && x.state !== 'done')
      // The ticks as this tick leaves them
      const ticksNow = ticks + (was ? 0 : 1)
      const starts = lastTick && startsAtLastTick(s, revision, ticksNow, at)
      const result = stepDoneResult(steps, r.index, was, starts)
      if (was) { fx.push({ kind: 'answer', result }); return counted(s) }
      // The step is ticked in the plan before the model is told it is
      fx.push({ kind: 'tick', index: r.index, evidence: call.evidence, ...(sub !== undefined ? { substep: subs[sub]!.id } : {}) }, { kind: 'answer', result })
      return afterTick(s, { steps, index: r.index, revision, ticksNow, at }, fx, { done: counted, ticked: n => tickedOf(counted(n)) })
    }
    case 'pace_replan':
      // The patch is applied before the model is told it is; what came of it returns as an event and goes into the review this call owes
      if (call.patch) fx.push({ kind: 'replan', why: call.why, patch: call.patch })
      fx.push({ kind: 'answer', result: replanResult(call.patch !== undefined) })
      return counted({ ...s, reviews: s.reviews + 1, due: { reason: call.why } })
    case 'pace_room':
      fx.push({ kind: 'answer', result: roomResult(room, at) })
      return counted(s)
    case 'pace_wait': {
      // A wait on a Check that is not running would never clear: the Check's end is what clears it
      const goalId = goalCheck(s)?.id
      const out = (id: string | undefined): boolean => (id === undefined ? checkOut(s) : id === goalId ? !!s.check : !!s.checks?.[id]?.running)
      const dead = call.items.find(i => i.kind === 'check' && !out(i.check))
      if (dead) return refuse('No Check is running' + (dead.kind === 'check' && dead.check ? ' with the id ' + dead.check : '') + ': a wait on one would never clear. pace_check starts one.')
      const id = 'w' + (s.waitSeq + 1)
      if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
      fx.push({ kind: 'poll', id, items: call.items }, { kind: 'answer', result: waitResult(id, call.items, call.any) })
      return counted({ ...s, waitSeq: s.waitSeq + 1, wait: { id, items: call.items, any: call.any, cleared: {}, at }, phase: 'waiting' })
    }
    case 'pace_block':
      fx.push({ kind: 'answer', result: blockResult(call.task, call.why) })
      return counted({ ...s, block: { task: call.task, why: call.why }, phase: 'parked' })
    case 'pace_check': {
      const goal = goalCheck(s)
      const all = [...(goal ? [goal] : []), ...extrasOf(s)]
      if (!all.length) return refuse("This run has no Check to run: ultra pace runs the plan's Check: line, and there is none here.")
      const ids = all.map(c => c.id).join(', ')
      const check = call.check === undefined ? goal : all.find(c => c.id === call.check)
      if (!check) return refuse(call.check === undefined ? 'The plan has no goal check: name one of its checks: ' + ids + '.' : 'The plan has no check "' + call.check + '": its checks are ' + ids + '.')
      if (check === goal ? s.check : s.checks?.[check.id]?.running) { fx.push({ kind: 'answer', result: checkRunningResult(runIdOf(s, check)) }); return counted(s) }
      // Asking runs it, unless it already passed on this very plan
      if (!checkOf([check], checksAt(s, revision, [check.id], ticks), at).start.length) { fx.push({ kind: 'answer', result: checkPassedResult(check.id) }); return counted(s) }
      fx.push({ kind: 'answer', result: checkStartedResult(runIdOf(s, check)) })
      return counted(withProgress(check === goal ? startCheck(s, fx, check, revision, ticks, at, true) : startExtra(s, fx, check, revision, ticks, at, true), progressOf(steps)))
    }
    case 'pace_goal': {
      const u = s.ultra
      if (!u) return refuse("pace_goal is ultra pace's: this is an auto mode run, which ends when the plan's last step is ticked.")
      if (s.check) return refuse('The Check is already running: pace wakes you with what it says.')
      fx.push({ kind: 'answer', result: goalResult() })
      const check = goalCheck(s)
      if (check) {
        // Asking runs it, unless it already passed on this very plan
        // and runs every other check that gates the goal and has not passed on it, none already out
        const others = (n: Run): Run => extrasOf(n).filter(c => c.gate === 'goal' && !n.checks?.[c.id]?.running && checkOf([c], checksAt(n, revision, [c.id], ticks), at).start.length > 0).reduce((m, c) => startExtra(m, fx, c, revision, ticks, at), n)
        if (!checkOf([check], checksAt(s, revision, [check.id], ticks), at).start.length) {
          // A pass already on this plan ends the run unless the plan is a plan file with steps left, or another goal check has not passed
          if (!otherGoalsPass(s, revision, ticks, true, at)) return counted(withProgress(others(s), progressOf(steps)))
          if (isJsonPlan(s.plan) && steps.some(x => x.state !== 'done')) return counted(withProgress(s, progressOf(steps)))
          return finish(s, fx, 'Goal reached: ' + u.goal)
        }
        return counted(withProgress(others(startCheck(s, fx, check, revision, ticks, at)), progressOf(steps)))
      }
      if (u.phase === 'verify') return finish(s, fx, 'Goal verified: ' + u.goal)
      return counted({ ...s, verify: true })
    }
  }
}

const MARKED = /^PACE: (NEXT|DONE|BLOCKED|WAITING|GOAL|REPLAN)\b/m

/**
 * What a turn's answer stands for, for a host with no tools yet and as the fallback after them: the last `PACE:` line mapped onto the events the tools
 * would have made, then the turn's end. `NEXT` is a turn with progress; `DONE` ends an auto mode run and claims the goal in ultra pace, where `GOAL` does
 * too (auto mode reads it as `NEXT`); `BLOCKED` parks the run, as does a turn that ends on a question; `WAITING` is a turn ended with work running;
 * `REPLAN` owes a review in ultra pace (auto mode reads it as `NEXT`); no marker is a turn that made no pace call. A turn that ended on an error or an
 * interrupt is that, whatever it said. Deprecated, like the markers: the tools are the way.
 */
export function markerEvents(answer: string, o: { at: number; steps: readonly Step[]; mode: Run['mode']; why?: 'answer' | 'error' | 'interrupt'; revision?: number; ticks?: number; progressed?: boolean; ticked?: boolean; lock?: readonly string[]; edited?: string; running?: boolean }): RunEvent[] {
  const { at, steps } = o
  if (o.why && o.why !== 'answer') return [{ at, kind: 'turn.end', why: o.why, running: false }]
  const m = markerOf(answer)
  const end = (extra: { running?: boolean; progressed?: boolean; waitingOn?: string } = {}): RunEvent => ({
    at, kind: 'turn.end', why: 'answer', running: extra.running ?? o.running ?? false, steps,
    ...(extra.progressed || o.progressed ? { progressed: true } : {}), ...(o.ticked ? { ticked: true } : {}), ...(o.revision !== undefined ? { revision: o.revision } : {}), ...(o.ticks !== undefined ? { ticks: o.ticks } : {}), ...(o.lock?.length ? { lock: o.lock } : {}), ...(o.edited ? { edited: o.edited } : {}), ...(extra.waitingOn ? { waitingOn: extra.waitingOn } : {}),
  })
  const tool = (call: ToolCall): RunEvent => ({ at, kind: 'tool', call, steps, ...(o.revision !== undefined ? { revision: o.revision } : {}), ...(o.ticks !== undefined ? { ticks: o.ticks } : {}) })
  const marked = MARKED.test(answer)
  if (!marked && m.kind === 'next') return [end()]
  switch (m.kind) {
    // The markers' old meaning: a turn that needs the user ends the run, which says why (pace_block parks it instead)
    case 'blocked': return [{ at, kind: 'done', why: 'Blocked: ' + (m.reason ?? 'no reason given') }, end()]
    case 'waiting': return [end({ running: true, ...(m.reason ? { waitingOn: m.reason } : {}) })]
    case 'done': case 'goal':
      if (o.mode === 'ultra') return [tool({ tool: 'pace_goal', summary: 'claimed with PACE: ' + m.kind.toUpperCase() }), end()]
      return m.kind === 'done' ? [{ at, kind: 'done' }, end()] : [end({ progressed: true })]
    case 'replan':
      return o.mode === 'ultra' ? [tool({ tool: 'pace_replan', why: m.reason ?? 'the last turn asked for one' }), end()] : [end({ progressed: true })]
    case 'next': return [end({ progressed: true })]
  }
}

/** A wait on a Check that has ended is cleared, and the wake says how it ended; null when the run waits on none */
function endWait(s: Run, check: string, status: string, detail: string, room: Room, at: number, fx: Effect[]): Run | null {
  const w = s.wait
  if (!w) return null
  let n = s
  let cleared = false
  w.items.forEach((item, index) => {
    const text = clearedBy(item, { kind: 'check', check, status })
    if (text === null || !n.wait) return
    cleared = true
    n = advance(n, { at, kind: 'wait.item', id: w.id, index, text: text + '. ' + detail }, room, fx)
  })
  return cleared ? n : null
}

/**
 * How a Check other than the goal's ended. A run the model asked for (\`pace_check\`) is kept as the last run and only wakes the session; a pass of the rest says nothing but clears a wait on it; a failure,
 * a timeout or one that could not start goes to the next prompt with its tail, like the goal's (a review is owed), and the run is parked when it happens as often as the limit in a row. A verdict for a
 * Check the run no longer waits on, or after the run is over, says nothing.
 */
function extraFinished(s: Run, e: Extract<RunEvent, { kind: 'check.finished' }>, room: Room, at: number, fx: Effect[]): Run {
  const id = e.check!
  const check = extrasOf(s).find(c => c.id === id)
  const prev = s.checks?.[id]
  if (!live(s) || !check || !prev?.running) return s
  const probe = prev.running.probe === true
  const recorded = recordRun(prev, { result: e.result, revision: e.revision, ticks: prev.running.ticks, attempt: attemptOf(check, prev.last, e.revision, prev.running.ticks), at, output: e.output ?? '' }, check.retries)
  // A run the model asked for is none of the run's, and nor is one that ran on a plan that changed since: the streak that parks the run stays as it was
  const checks = { ...s.checks, [id]: probe || e.revision !== e.current ? { ...recorded, streak: prev.streak } : recorded }
  const ran: Run = { ...s, checks, seen: { revision: e.current, ticks: e.ticks ?? seenOf(s).ticks } }
  const detail = checkWake(id, { result: e.result, exit: e.exit ?? null, seconds: (at - prev.running.startedAt) / 1000, current: e.revision === e.current, output: e.output ?? '' })
  const status = { pass: 'passed', fail: 'failed', timeout: 'timed out', unstarted: 'could not start' }[e.result]
  const wakeWith = (n: Run, wake?: string): Run => (s.phase === 'paused' ? { ...n, ...(wake ? { wake: [...(n.wake ?? []), wake] } : {}) } : endWait(n, id, status, detail, room, at, fx) ?? proceed(wake ? { ...n, wake: [...(n.wake ?? []), wake] } : n, room, at, fx))
  // A goal-gated check ending last, with the goal's own already passed on the plan as it stands, is the goal reached: the run ends on every one of them
  const u = ran.ultra
  const goal = finishCheck(ran)
  if (e.result === 'pass' && e.revision === e.current && check.gate === 'goal' && u && goal) {
    const ticks = e.ticks ?? ran.seen!.ticks
    const allDone = !isJsonPlan(ran.plan) || e.allTicked
    if (checkOf([goal], checksAt(ran, e.current, [], ticks, allDone), at).done && otherGoalsPass(ran, e.current, ticks, allDone, at)) return finish(ran, fx, 'Goal reached: ' + u.goal)
  }
  if (probe || e.revision !== e.current) return wakeWith(ran, detail)
  if (e.result === 'pass') return endWait(ran, id, status, detail, room, at, fx) ?? ran
  const owed = checkOf([check], checksAt(ran, e.current, [], e.ticks ?? ran.seen!.ticks), at)
  // A failed attempt with retries to go starts again at once and says nothing more
  if (retries(owed)) { fx.push(retryToast(check, recorded.last!)); return startExtra(ran, fx, check, e.current, e.ticks ?? ran.seen!.ticks, at) }
  if (owed.parked) {
    const why = 'The check ' + id + ' ' + streakText(e.result, checks[id]!.streak) + ': ' + (e.output?.trim().split('\n').pop() ?? e.result)
    fx.push(toast(why))
    return { ...ran, phase: 'paused', why }
  }
  const reason = 'the check ' + id + (e.result === 'fail' ? ' failed' : e.result === 'timeout' ? ' timed out' : ' could not start')
  return wakeWith({ ...ran, reviews: s.reviews + 1, due: { reason, ...(e.output ? { tail: e.output } : {}) } })
}

/** A hold ended early: its timer goes, and the run decides again */
function release(s: Run, room: Room, at: number, fx: Effect[]): Run {
  fx.push({ kind: 'disarm', timer: 'hold' })
  return proceed({ ...drop(s, 'hold', 'why'), phase: 'running' }, room, at, fx)
}

/** An ultra pace run whose goal holds: the closing report is its last prompt */
function finish(s: Run, fx: Effect[], why: string): Run {
  fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off. ' + why))
  // The closing report is the last prompt, unless a turn is under way or a prompt waits: it would land on top
  if (s.turn || s.sent) return { ...drop(s, 'verify'), check: null, phase: 'done', closing: true, ...(s.wait ? { wait: null } : {}) }
  fx.push({ kind: 'send', prompt: closingPrompt(s.plan, s.ultra?.goal ?? '', endedChecks(s)) })
  return { ...drop(s, 'verify'), check: null, phase: 'done', sent: true, ...(s.wait ? { wait: null } : {}) }
}

/**
 * What a run read back from storage arms again, so no wake is lost to an unload: its wait's items with what is left of each maximum (an item past it
 * times out at once, as an event, a time being over instead), a Check under way, and a hold. `now` is when it was read.
 */
export function rearm(s: Run, now: number): { effects: Effect[]; events: RunEvent[] } {
  const effects: Effect[] = []
  const events: RunEvent[] = []
  if (!live(s)) return { effects, events }
  const w = s.wait
  if (w) {
    const items: WaitItem[] = []
    const indexes: number[] = []
    w.items.forEach((item, index) => {
      if (w.cleared[index] !== undefined) return
      const left = item.max * 1000 - (now - w.at)
      if (left > 0) { items.push({ ...item, max: Math.ceil(left / 1000) }); indexes.push(index); return }
      events.push({ at: now, kind: 'wait.item', id: w.id, index, text: describeItem(item) + (endsAtMax(item) ? ' is up' : ''), ...(endsAtMax(item) ? {} : { timedOut: true }) })
    })
    if (items.length) effects.push({ kind: 'poll', id: w.id, items, indexes })
  }
  if (s.check) effects.push({ kind: 'check', revision: s.check.revision })
  for (const id of extrasRunning(s)) effects.push({ kind: 'check', revision: s.checks![id]!.running!.revision, id })
  if (s.hold) effects.push({ kind: 'arm', timer: 'hold', at: s.hold.until })
  return { effects, events }
}

/**
 * The run as the views read it, a `PaceAuto`: the plan, the turns and the cap, and what the run is doing as the fields the band, the timeline and `/pace status` have
 * always read (paused, held until, waiting until, and why), with the run itself riding along as `run`
 */
export function autoOfRun(s: Run): PaceAuto {
  const base: PaceAuto = {
    plan: s.plan, turns: s.turns, max: s.max, run: s,
    ...(s.stalls ? { stalls: s.stalls } : {}),
    ...(s.burst ? { burst: true as const } : {}),
    ...(s.ignore ? { ignore: s.ignore } : {}),
    ...(s.neverAnswer ? { neverAnswer: s.neverAnswer } : {}),
    ...(s.ultra ? { ultra: { ...s.ultra, ...(s.due ? { due: s.due } : {}) } } : {}),
  }
  switch (s.phase) {
    case 'paused': return { ...base, paused: true, ...(s.why ? { why: s.why } : {}) }
    case 'parked': return { ...base, paused: true, why: s.why ?? 'Blocked on task ' + s.block?.task + ': ' + s.block?.why }
    case 'held': return s.hold ? { ...base, heldUntil: s.hold.until, why: s.hold.why } : base
    case 'waiting': {
      const w = s.wait
      if (!w) return { ...base, ...(s.until != null ? { waitingUntil: s.until } : {}), ...(s.why ? { why: s.why } : {}) }
      const left = w.items.map((item, i) => [item, i] as const).filter(([, i]) => w.cleared[i] === undefined)
      const ends = left.map(([item]) => w.at + item.max * 1000)
      const until = ends.length ? (w.any ? Math.min(...ends) : Math.max(...ends)) : w.at
      return { ...base, waitingUntil: until, why: s.why ?? 'Waiting on ' + left.map(([item]) => describeItem(item)).join(w.any ? ' or ' : ' and ') }
    }
    default: return base
  }
}

/**
 * A run stored without its state (an older pace's), lifted onto the machine: running, paused, held or waiting as it was, its fields and its review owed
 * kept. What the views read of it, `autoOfRun` gives back. One that has its state is that state.
 */
export function runOfAuto(a: PaceAuto): Run {
  // The machine's state, unless the fields the views read were changed since it was stored (another pace's turn path, a person): those win
  if (a.run) {
    const { run, ...stored } = a
    const { run: _, ...read } = autoOfRun(run)
    const same = (x: object, y: object) => JSON.stringify(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) === JSON.stringify(Object.entries(y).sort(([p], [q]) => (p < q ? -1 : 1)))
    if (same(stored, read)) return run
    return runOfAuto(stored)
  }
  const phase: Run['phase'] = a.paused ? 'paused' : a.heldUntil != null ? 'held' : a.waitingUntil != null ? 'waiting' : 'running'
  const due = a.ultra?.due
  return {
    ...idle(), mode: a.ultra ? 'ultra' : 'auto', plan: a.plan, phase, turns: a.turns, max: a.max,
    ...(a.stalls ? { stalls: a.stalls } : {}),
    ...(a.burst ? { burst: true as const } : {}),
    ...(a.ignore ? { ignore: a.ignore } : {}),
    ...(a.neverAnswer ? { neverAnswer: a.neverAnswer } : {}),
    ...(a.ultra ? { ultra: a.ultra } : {}),
    ...(due ? { reviews: 1, due } : {}),
    ...(a.heldUntil != null ? { hold: { until: a.heldUntil, why: a.why ?? '' } } : {}),
    ...(a.waitingUntil != null && !a.paused ? { until: a.waitingUntil } : {}),
    ...(a.why && !(a.heldUntil != null) ? { why: a.why } : {}),
  }
}

/** The next state and the effects, in the order they run; a state that changed is stored first */
export function step(state: Run, e: RunEvent, room: Room): { state: Run; effects: Effect[] } {
  const fx: Effect[] = []
  const next = advance(state, e, room, fx)
  const changed = JSON.stringify(next) !== JSON.stringify(state)
  return { state: next, effects: changed ? [{ kind: 'store' }, ...fx] : fx }
}

function advance(s: Run, e: RunEvent, room: Room, fx: Effect[], stoppedMode?: Run['mode']): Run {
  const at = e.at
  switch (e.kind) {
    case 'start': {
      if (e.lacks) { fx.push(toast(e.lacks)); return s }
      if (!live(s) && s.sent) fx.push({ kind: 'recall' })
      if (live(s)) {
        // A start over a run replaces it: what it had out is taken back
        if (s.sent) fx.push({ kind: 'recall' })
        if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
        if (checkOut(s)) fx.push({ kind: 'killCheck' })
        fx.push({ kind: 'disarm', timer: 'all' })
        // Another mode's run stops first, and the start says so; the same mode's is simply replaced
        return advance({ ...idle(), turn: s.turn }, { ...e, lacks: null }, room, fx, s.mode !== (e.ultra ? 'ultra' : 'auto') ? s.mode : undefined)
      }
      const u = e.ultra
      const underway = s.turn ?? (e.turnUnderway ? { owner: 'other' as const, calls: 0, progressed: false } : null)
      const base: Run = { ...idle(), plan: e.plan, max: e.max, phase: 'running', turn: underway, mode: u ? 'ultra' : 'auto', ...(e.checks?.length ? { planChecks: e.checks } : {}), ...(e.policy ? { policy: e.policy } : {}),
        ...(u ? { ultra: { goal: u.goal, check: u.check, models: u.models, gear: u.gear, phase: u.phase, sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0, ...(u.checkTimeout ? { checkTimeout: u.checkTimeout } : {}), ...(u.reviewers ? { reviewers: u.reviewers } : {}), ...(u.finish ? { finish: u.finish } : {}) } } : {}), ...(e.burst ? { burst: true as const } : {}), ...(e.ignore ? { ignore: e.ignore } : {}), ...(e.neverAnswer ? { neverAnswer: e.neverAnswer } : {}) }
      fx.push(toast(startText(base.mode, e.plan, stoppedMode)))
      // A first step that is the fleet's is asked for before any prompt, as a later one is: the session would otherwise do it in its first turn. An ultra start that is to plan first has no steps to ask for yet
      const fleet = e.steps && !(u && u.phase === 'plan') ? fleetOf(e.steps, undefined) : undefined
      if (fleet) {
        const asking = { ...base, turns: 0, fleet: { ...fleet, ...(underway ? {} : { asked: true as const }) } }
        if (underway) return asking
        fx.push({ kind: 'assign', plan: e.plan, id: fleet.id, title: fleet.step, use: fleet.use })
        return { ...asking, phase: 'waiting', why: 'Waiting on the fleet for ' + fleet.step }
      }
      if (underway) return base
      const first = u ? (u.phase === 'plan' ? planPrompt(e.plan) : workPrompt(e.plan, u.reviewers) + gearNote(u.gear)) : startPrompt(e.plan)
      return send({ ...base, turns: 0 }, fx, first)
    }
    case 'stop': {
      if (s.sent) fx.push({ kind: 'recall' })
      if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
      if (checkOut(s)) fx.push({ kind: 'killCheck' })
      fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off'))
      return idle()
    }
    case 'resume': {
      if (!live(s)) { fx.push(toast('No run to resume: /pace auto <plan file> starts one')); return s }
      if (e.lacks) { fx.push(toast(e.lacks)); return s }
      fx.push({ kind: 'disarm', timer: 'all' })
      const fan = s.ultra?.fanout
      const integrate: Partial<Run> = s.ultra && fan ? { ultra: { ...s.ultra, fanout: { ...fan, reported: fan.agentIds } } } : {}
            // A resume gives the Check its tries back: what parked the run on it is not held against the next claim
      const kept = drop({ ...s, ...integrate }, 'hold', 'why')
      const cleared: Run = kept.checks ? { ...kept, checks: Object.fromEntries(Object.entries(kept.checks).map(([id, st]) => [id, { ...st, streak: 0 }])) } : kept
      const woke: Run = { ...cleared, ...(cleared.ultra ? { ultra: { ...cleared.ultra, checkFails: 0 } } : {}), phase: 'running', stalls: 0, turns: s.turns + 1, max: s.turns >= s.max ? s.turns + (s.mode === 'ultra' ? ULTRA_TURNS : AUTO_TURNS) : s.max }
      if (woke.turn || woke.sent || woke.block) return { ...woke, turns: s.turns, phase: woke.block ? 'parked' : 'running' }
      return proceed({ ...woke, turns: s.turns }, room, at, fx)
    }
    case 'tool': return tool(s, e.call, e.steps, room, at, fx, e.revision, e.ticks, e.refused)
    case 'turn.start': {
      // The answer to a task parked on arrives as a turn of the user's or the engine's: either lifts the block
      const lifted = e.owner !== 'pace' && s.block
      return { ...s, turn: { owner: e.owner, calls: 0, progressed: false }, sent: false, block: lifted ? null : s.block, phase: lifted ? 'running' : s.phase }
    }
    case 'turn.end': {
      const t = s.turn
      // An end with no turn under way is none: nothing to judge, nothing to send
      if (!t) return s
      const n: Run = { ...s, turn: null }
      // A goal reached under way: its closing report goes now the turn is over
      if (n.phase === 'done' && n.closing && !n.sent) {
        fx.push({ kind: 'send', prompt: closingPrompt(n.plan, n.ultra?.goal ?? '', endedChecks(n)) })
        return { ...drop(n, 'closing'), sent: true }
      }
      if (!live(n) || n.phase === 'held' || n.phase === 'paused') return n
      if (e.why === 'interrupt') {
        const why = 'You interrupted: /pace auto resume picks the plan back up'
        fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode paused. ' + why))
        return { ...n, phase: 'paused', why }
      }
      if (e.why === 'error') {
        fx.push({ kind: 'arm', timer: 'retry', at: at + BACK_OFF })
        return n
      }
      if (t && t.owner !== 'pace') return proceed(n, room, at, fx, { running: e.running, progressed: true, ...(e.waitingOn ? { waitingOn: e.waitingOn } : {}) })
      const progressed = !!t?.progressed || e.progressed === true
      const ticked = !!t.ticked || e.ticked === true
      const waiting = !!n.wait || e.running || !!n.block || !!n.wake
      const stalls = progressed ? 0 : waiting ? n.stalls : n.stalls + 1
      const u = n.ultra
      const m0: Run = {
        ...(e.steps ? withProgress(n, progressOf(e.steps)) : n), stalls, ticked, ...(e.steps ? { seen: { revision: e.revision ?? n.seen?.revision ?? 0, ticks: e.ticks ?? doneOf(e.steps) } } : {}), ...(e.lock?.length ? { reviews: n.reviews + 1, due: { reason: 'ticked steps changed with no revision logged (' + e.lock.join('; ') + '): restore them, or log why under ## Revisions' } } : {}),
        // A plan file the model edited by hand was put back by the host: the review says so, and where the change goes
        ...(e.edited ? { reviews: n.reviews + 1, due: { reason: e.edited } } : {}),
        ...(e.steps ? { parallel: e.steps.filter(x => x.state !== 'done' && x.parallel).map(x => x.text), fleet: fleetOf(e.steps, n.fleet) } : {}),
        ...(e.model ? { model: e.model } : {}), ...(e.effort ? { effort: e.effort } : {}),
        ...(u ? { ultra: { ...u, quietReviews: ticked ? 0 : u.quietReviews, sinceReview: u.sinceReview + (u.phase === 'work' ? 1 : 0) } } : {}),
      }
      // A model that ticked in the file itself: the plan's other checks that run on a tick start as its turn ends
      const m = ticked && e.steps ? startExtras(m0, fx, at, { revision: e.revision ?? 0, ticks: e.ticks ?? doneOf(e.steps), allDone: e.steps.length > 0 && e.steps.every(x => x.state === 'done') }) : m0
      // A model that ticked the last step in the plan file itself: pace starts the goal's Check as its turn ends
      if (ticked && e.steps?.length && e.steps.every(x => x.state === 'done') && startsAtLastTick(m, e.revision ?? 0, e.ticks ?? e.steps.length, at)) {
        return proceed(startCheck(m, fx, finishCheck(m)!, e.revision ?? 0, e.ticks ?? e.steps.length, at), room, at, fx, { running: e.running, progressed, ...(e.waitingOn ? { waitingOn: e.waitingOn } : {}) })
      }
      if (!progressed && !waiting && stalls < STALL_LIMIT) {
        fx.push({ kind: 'send', prompt: NUDGE(m.plan) })
        return { ...m, sent: true, last: { prompt: NUDGE(m.plan) } }
      }
      return proceed(m, room, at, fx, { running: e.running, progressed, ...(e.waitingOn ? { waitingOn: e.waitingOn } : {}) })
    }
    case 'wait.item': {
      const w = s.wait
      if (!w || w.id !== e.id) return s
      const cleared = { ...w.cleared, [e.index]: e.quiet ? '' : e.text + (e.timedOut ? ' (timed out)' : '') }
      if (!w.any && Object.keys(cleared).length < w.items.length) return { ...s, wait: { ...w, cleared } }
      fx.push({ kind: 'unpoll', id: w.id })
      // What woke the run before (a verdict that came while this wait was set) is said with what cleared it
      const woke: Run = { ...s, wait: null, wake: [...(s.wake ?? []), ...Object.keys(cleared).map(Number).sort((a, b) => a - b).map(i => cleared[i]!).filter(Boolean)], phase: 'running' }
      if (!woke.wake!.length) woke.wake = null
      // The task a step for the fleet went as is back: the plan's check for the step is run on its work before anyone is prompted, and the step is ticked on its pass
      const f = s.fleet
      // A report after a check that did not pass is checked again: the session waits on the task once more, having said what was wrong
      if (f?.answered && f.task !== undefined && f.verify !== undefined && !f.verifying && w.items.some(i => i.kind === 'delegated' && i.task === f.task)) {
        fx.push({ kind: 'verify', plan: s.plan, id: f.id, check: f.verify, task: f.task })
        const { verified: _, ...again } = f
        return { ...woke, fleet: { ...again, verifying: true }, phase: 'waiting', why: 'Checking ' + f.step }
      }
      return proceed(woke, room, at, fx)
    }
    case 'check.finished': {
      if (e.check !== undefined && e.check !== goalCheck(s)?.id) return extraFinished(s, e, room, at, fx)
      const u = s.ultra
      const check = u && goalCheck(s)
      if (!s.check || !u || !check) return s
      const prev = s.checks?.[check.id]
      const probe = s.check.probe === true
      const ticksRun = prev?.running?.ticks ?? 0
      const recorded = recordRun(prev, { result: e.result, revision: e.revision, ticks: ticksRun, attempt: attemptOf(check, prev?.last, e.revision, ticksRun), at, output: e.output ?? '' }, check.retries)
      // A run the model asked for is kept as the last run, but it is none of the goal's; nor is one that ran on a plan that changed since: the streak that parks the run stays as it was
      const checks = { ...s.checks, [check.id]: probe || e.revision !== e.current ? { ...recorded, streak: prev?.streak ?? 0 } : recorded }
      const ran = { ...s, check: null, checks }
      const detail = checkWake(check.id, { result: e.result, exit: e.exit ?? null, seconds: prev?.running ? (at - prev.running.startedAt) / 1000 : 0, current: e.revision === e.current, output: e.output ?? '' })
      const status = { pass: 'passed', fail: 'failed', timeout: 'timed out', unstarted: 'could not start' }[e.result]
      // An interrupt paused the run: what the Check says waits for the resume, and wakes nothing before
      const wakeWith = (n: Run, wake?: string): Run => (s.phase === 'paused' ? { ...n, ...(wake ? { wake: [...(n.wake ?? []), wake] } : {}) } : endWait(n, check.id, status, detail, room, at, fx) ?? proceed(wake ? { ...n, wake: [...(n.wake ?? []), wake] } : n, room, at, fx))
      if (probe) {
        // With every step ticked, a pass on the plan as it stands is the goal reached all the same
        if (e.result === 'pass' && e.revision === e.current && e.allTicked && otherGoalsPass(ran, e.current, e.ticks ?? ran.done, true, at)) return finish(ran, fx, 'Goal reached: ' + u.goal)
        return wakeWith(ran, detail)
      }
      const owed = checkOf([check], checksAt(ran, e.current, [], e.ticks ?? ran.done, !isJsonPlan(ran.plan) || e.allTicked), at)
      // The plan's own Check is what says the goal holds, on the plan as it stands
      if (owed.done && otherGoalsPass(ran, e.current, e.ticks ?? ran.done, !isJsonPlan(ran.plan) || e.allTicked, at)) return finish(ran, fx, 'Goal reached: ' + u.goal)
      // A step changed while the Check ran: its pass, or its failure, says nothing of the plan as it stands, so it runs again; so does a failed attempt with retries to go
      if (owed.start.length) {
        if (retries(owed)) fx.push(retryToast(check, recorded.last!))
        return startCheck(ran, fx, check, e.current, e.ticks ?? ran.done, at)
      }
      // On a plan file a pass with a step reopened while it ran is no failure and not the goal reached: the work goes on, and the last tick starts the Check again
      if (e.result === 'pass') return wakeWith(ran, goalExtraOut(ran) ? undefined : detail)
      const streak = checks[check.id]!.streak
      if (owed.parked) {
        const why = 'The goal\'s check ' + streakText(e.result, streak) + ': ' + (e.output?.trim().split('\n').pop() ?? e.result)
        fx.push(toast(why))
        return { ...ran, ultra: { ...u, checkFails: streak }, phase: 'paused', why }
      }
      const reason = e.result === 'fail' ? 'the goal\'s check failed' : e.result === 'timeout' ? 'the goal\'s check timed out' : 'the goal\'s check could not start'
      return wakeWith({ ...ran, ultra: { ...u, checkFails: streak }, reviews: s.reviews + 1, due: { reason, ...(e.output ? { tail: e.output } : {}) } })
    }
    case 'agents': {
      const f = s.ultra?.fanout
      if (!s.ultra || !f) return s
      const started = e.started ?? (e.ids.length ? f.steps : [])
      const sent: Run = { ...s, ultra: { ...s.ultra, fanout: { ...f, agentIds: e.ids, steps: started } } }
      // None started: nothing to wait for, so the main thread takes the next step itself
      return started.length ? sent : proceed(sent, room, at, fx)
    }
    case 'assigned': {
      const f = s.fleet
      if (!f?.asked || f.answered || f.id !== e.id || s.wait) return s
      if (e.refused !== undefined) {
        fx.push(toast('Step "' + f.step + '" could not go to the fleet: ' + e.refused))
        return { ...s, fleet: { ...f, answered: true }, block: { task: f.step, why: e.refused }, phase: 'parked' }
      }
      // The task is what the step waits on, whether its agent is started or still waits for the person: a spawn that is denied or fails cancels it. An answer with a spawn alone waits on the spawn
      const item: WaitItem | null = e.task !== undefined ? { kind: 'delegated', task: e.task, max: WAIT_MAX_S } : e.spawn !== undefined ? { kind: 'spawn', spawn: e.spawn, max: WAIT_MAX_S } : null
      if (!item) return s
      const id = 'w' + (s.waitSeq + 1)
      fx.push({ kind: 'poll', id, items: [item] })
      return { ...s, fleet: { ...f, answered: true, ...(e.task !== undefined ? { task: e.task } : {}) }, waitSeq: s.waitSeq + 1, wait: { id, items: [item], any: false, cleared: {}, at }, phase: 'waiting' }
    }
    case 'verified': return checkedStep(s, e, room, at, fx)
    case 'report': {
      const f = s.ultra?.fanout
      if (!s.ultra || !f || !f.agentIds.includes(e.agentId) || f.reported?.includes(e.agentId)) return s
      return proceed({ ...s, ultra: { ...s.ultra, fanout: { ...f, reported: [...(f.reported ?? []), e.agentId] } } }, room, at, fx)
    }
    case 'plan.patched': {
      // The review owed is the model's replan: what came of its patch is said there, and where no review is owed there is nothing to say it in
      if (!live(s) || !s.due) return s
      const said = e.ok ? 'Your patch was applied: ' + e.summary + '; the plan is at revision ' + e.revision : 'Your patch was refused and nothing was changed: ' + e.why + '. Send it again, corrected'
      return { ...s, due: { ...s.due, reason: s.due.reason + '. ' + said } }
    }
    case 'compaction': return s
    case 'done': {
      if (!live(s)) return s
      if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
      if (checkOut(s)) fx.push({ kind: 'killCheck' })
      fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off. ' + (e.why ?? 'Plan done: ' + s.plan)))
      // What was under way is gone with the run: a Check is not running on a run that has ended
      const ended = s.checks ? { checks: Object.fromEntries(Object.entries(s.checks).map(([id, st]) => [id, { ...st, running: null }])) } : {}
      return { ...s, ...ended, phase: 'done', wait: null, check: null }
    }
    case 'burst': {
      if (!live(s)) { fx.push(toast('No run: /pace auto <plan file> starts one')); return s }
      fx.push(toast(e.on ? 'Burst on: auto mode no longer holds for pacing, only for a quota gassed out. /pace auto burst off brings the holds back' : 'Burst off: auto mode holds again while the rate would gas a quota out'))
      const set: Run = e.on ? { ...s, burst: true as const } : drop(s, 'burst')
      // A pacing hold under way ends at once: the rate is the person's call now
      return e.on && s.phase === 'held' && s.hold?.why.startsWith('Pacing') ? release(set, room, at, fx) : set
    }
    case 'ignore': {
      if (!live(s)) { fx.push(toast('No run: /pace auto <plan file> starts one')); return s }
      fx.push(toast(ignoreText(e.model, e.on)))
      const { ignore, ...rest } = withIgnore({ plan: s.plan, turns: 0, max: 0, ...(s.ignore ? { ignore: s.ignore } : {}) }, e.model, e.on)
      const set = ignore ? { ...s, ignore } : drop({ ...s, ...rest, plan: s.plan, turns: s.turns, max: s.max }, 'ignore')
      // A hold under way ends at once, to be decided again without that week
      return e.on && s.phase === 'held' ? release(set, room, at, fx) : set
    }
    case 'timer': {
      if (!live(s)) return s
      if (e.name === 'retry') {
        if (s.turn || s.sent || !s.last || s.phase !== 'running' || s.block || s.wait || s.check) return s
        fx.push({ kind: 'send', ...s.last })
        return { ...s, sent: true }
      }
      // A timer that fires after its cause is gone (a pause, a stop, a resume) is dropped
      if (s.phase !== (e.name === 'hold' ? 'held' : 'waiting')) return s
      // The check of a step for the fleet that the host never said it ended (a reload took it): the session is told it could not be had
      if (e.name === 'stall' && s.fleet?.verifying) return checkedStep(s, { at, kind: 'verified', id: s.fleet.id, result: 'unstarted', why: 'the host did not say how it ended', revision: s.seen?.revision ?? 0, ticks: s.done, steps: [] }, room, at, fx)
      return proceed(s.phase === 'held' ? drop({ ...s, phase: 'running' }, 'hold') : { ...s, phase: 'running' }, room, at, fx)
    }
  }
}
