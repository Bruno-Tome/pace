// What a run does between events: send a prompt, proceed to the next turn, climb or ease ultra pace's gear, tick a step, end a wait, finish. Split from core/run.ts (the audit's refactor); core/run.ts re-exports it.

import type { PaceUltra } from '../../types'
import { clampGear, gitNote } from '../plan/policy.ts'
import { clockAt } from '../format.ts'
import { continueWith, HANDOFF_FILE, handoffWith, needsHandoff, stallWait, STALL_LIMIT } from '../auto.ts'
import { gearFor } from '../pacing/gearing.ts'
import type { Step } from '../plan.ts'
import type { Room } from '../pacing/throttle.ts'
import { closingPrompt, gearNote, integratePrompt, reviewPrompt, REVIEW_EVERY, verifyPrompt, workPrompt } from '../ultra.ts'
import { WAIT_CHECK, FANOUT_CHECK, QUIET_REVIEWS, live, toast, drop, REVIEW } from './base.ts'
import {  checkOfRun, finishCheck, startsAtLastTick, progressOf, withProgress, startCheck, goalExtraOut, seenOf, startExtras, endedChecks } from './goal.ts'
import type { Run, TurnOwner, RunEvent, Effect } from '../run.ts'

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

/** The step the run is at when it is the fleet's: the first not done, with its template; `asked` is kept while it is the same step. A step with no fleet agent is the session's, and the sequence goes no further */
export function fleetOf(steps: readonly Step[], was: Run['fleet']): Run['fleet'] {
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
export function checkedStep(s: Run, e: Extract<RunEvent, { kind: 'verified' }>, room: Room, at: number, fx: Effect[]): Run {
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

export function send(s: Run, fx: Effect[], prompt: string, clear = false): Run {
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
export function proceed(s: Run, room: Room, at: number, fx: Effect[], t?: { running: boolean; progressed: boolean; waitingOn?: string }): Run {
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
export function ultraSend(s: Run, room: Room, at: number, fx: Effect[]): Run {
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
export function afterTick(s: Run, o: { steps: readonly Step[]; index: number; revision: number; ticksNow: number; at: number }, fx: Effect[], mark: { done(n: Run): Run; ticked(n: Run): Run } = { done: n => n, ticked: n => n }): Run {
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

/** A hold ended early: its timer goes, and the run decides again */
export function release(s: Run, room: Room, at: number, fx: Effect[]): Run {
  fx.push({ kind: 'disarm', timer: 'hold' })
  return proceed({ ...drop(s, 'hold', 'why'), phase: 'running' }, room, at, fx)
}

/** An ultra pace run whose goal holds: the closing report is its last prompt */
export function finish(s: Run, fx: Effect[], why: string): Run {
  fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off. ' + why))
  // The closing report is the last prompt, unless a turn is under way or a prompt waits: it would land on top
  if (s.turn || s.sent) return { ...drop(s, 'verify'), check: null, phase: 'done', closing: true, ...(s.wait ? { wait: null } : {}) }
  fx.push({ kind: 'send', prompt: closingPrompt(s.plan, s.ultra?.goal ?? '', endedChecks(s)) })
  return { ...drop(s, 'verify'), check: null, phase: 'done', sent: true, ...(s.wait ? { wait: null } : {}) }
}
