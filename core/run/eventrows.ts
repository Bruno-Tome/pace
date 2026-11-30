// The run's events: one row per kind of event, and `advance`, which looks its row up. Split from core/run.ts (the audit's refactor); core/run.ts re-exports it.

import { AUTO_TURNS, ULTRA_TURNS } from '../command.ts'
import { ignoreText, withIgnore, startPrompt, STALL_LIMIT } from './auto.ts'
import { attemptOf, checkOf, recordRun, streakText } from '../checks.ts'
import type { Room } from '../pacing/throttle.ts'
import { checkWake } from './tools.ts'
import { closingPrompt, gearNote, planPrompt, workPrompt } from './ultra.ts'
import { WAIT_MAX_S, type WaitItem } from './waits.ts'
import { goalCheck, checksAt, finishCheck, startsAtLastTick, doneOf, progressOf, withProgress, startCheck, retries, retryToast, otherGoalsPass, goalExtraOut, checkOut, startExtras, endedChecks } from './goal.ts'
import { BACK_OFF, startText, idle, live, toast, drop, NUDGE } from './base.ts'
import type { Run, RunEvent, Effect } from '../run.ts'
import { fleetOf, checkedStep, send, proceed, release, finish } from './moves.ts'
import { tool } from './toolrows.ts'
import { clearedBy } from './waits.ts'
import { extrasOf, seenOf, startExtra } from './goal.ts'

/** A wait on a Check that has ended is cleared, and the wake says how it ended; null when the run waits on none */
export function endWait(s: Run, check: string, status: string, detail: string, room: Room, at: number, fx: Effect[]): Run | null {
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
export function extraFinished(s: Run, e: Extract<RunEvent, { kind: 'check.finished' }>, room: Room, at: number, fx: Effect[]): Run {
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
    const allDone = e.allTicked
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

/** What the engine knows of the moment an event is heard in: the room the quotas leave, the effects the row adds to, the event's time, and the mode a stop took away */
export type EventCtx = { room: Room; fx: Effect[]; at: number; stoppedMode?: Run['mode'] }

/** What each kind of event does to a run: one row per kind (testing/run-table.node-test.ts holds that none is missing or untested), and `advance` looks its row up */
export const EVENT_ROWS: { [K in RunEvent['kind']]: (s: Run, e: Extract<RunEvent, { kind: K }>, c: EventCtx) => Run } = {
  'start': (s, e, { room, fx, stoppedMode }) => {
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
  },
  'stop': (s, _e, { fx }) => {
    if (s.sent) fx.push({ kind: 'recall' })
    if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
    if (checkOut(s)) fx.push({ kind: 'killCheck' })
    fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off'))
    return idle()
  },
  'resume': (s, e, { room, fx, at }) => {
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
  },
  'tool': (s, e, { room, fx, at }) => tool(s, e.call, e.steps, room, at, fx, e.revision, e.ticks, e.refused),
  'turn.start': (s, e) => {
    // The answer to a task parked on arrives as a turn of the user's or the engine's: either lifts the block
    const lifted = e.owner !== 'pace' && s.block
    return { ...s, turn: { owner: e.owner, calls: 0, progressed: false }, sent: false, block: lifted ? null : s.block, phase: lifted ? 'running' : s.phase }
  },
  'turn.end': (s, e, { room, fx, at }) => {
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
    // A plan the turn edited by hand was put back, so its text reads unchanged: the turn did work, and the review it owes goes next
    const progressed = !!t?.progressed || e.progressed === true || !!e.edited
    const ticked = !!t.ticked || e.ticked === true
    const waiting = !!n.wait || e.running || !!n.block || !!n.wake
    const stalls = progressed ? 0 : waiting ? n.stalls : n.stalls + 1
    const u = n.ultra
    const m0: Run = {
      ...(e.steps ? withProgress(n, progressOf(e.steps)) : n), stalls, ticked, ...(e.steps ? { seen: { revision: e.revision ?? n.seen?.revision ?? 0, ticks: e.ticks ?? doneOf(e.steps) } } : {}), // A plan file the model edited by hand was put back by the host: the review says so, and where the change goes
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
  },
  'wait.item': (s, e, { room, fx, at }) => {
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
  },
  'check.finished': (s, e, { room, fx, at }) => {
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
    const owed = checkOf([check], checksAt(ran, e.current, [], e.ticks ?? ran.done, e.allTicked), at)
    // The plan's own Check is what says the goal holds, on the plan as it stands
    if (owed.done && otherGoalsPass(ran, e.current, e.ticks ?? ran.done, e.allTicked, at)) return finish(ran, fx, 'Goal reached: ' + u.goal)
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
  },
  'agents': (s, e, { room, fx, at }) => {
    const f = s.ultra?.fanout
    if (!s.ultra || !f) return s
    const started = e.started ?? (e.ids.length ? f.steps : [])
    const sent: Run = { ...s, ultra: { ...s.ultra, fanout: { ...f, agentIds: e.ids, steps: started } } }
    // None started: nothing to wait for, so the main thread takes the next step itself
    return started.length ? sent : proceed(sent, room, at, fx)
  },
  'assigned': (s, e, { fx, at }) => {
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
  },
  'verified': (s, e, { room, fx, at }) => checkedStep(s, e, room, at, fx),
  'report': (s, e, { room, fx, at }) => {
    const f = s.ultra?.fanout
    if (!s.ultra || !f || !f.agentIds.includes(e.agentId) || f.reported?.includes(e.agentId)) return s
    return proceed({ ...s, ultra: { ...s.ultra, fanout: { ...f, reported: [...(f.reported ?? []), e.agentId] } } }, room, at, fx)
  },
  'plan.patched': (s, e) => {
    // The review owed is the model's replan: what came of its patch is said there, and where no review is owed there is nothing to say it in
    if (!live(s)) return s
    // In a review the patch was its answer: an applied one owes nothing more, a refused one owes a review that says why
    if (!s.reviews && (s.ultra?.phase === 'review' || s.ultra?.phase === 'plan')) {
      return e.ok ? s : { ...s, reviews: 1, due: { reason: 'Your patch was refused and nothing was changed: ' + e.why + '. Send it again, corrected' } }
    }
    if (!s.due) return s
    const said = e.ok ? 'Your patch was applied: ' + e.summary + '; the plan is at revision ' + e.revision : 'Your patch was refused and nothing was changed: ' + e.why + '. Send it again, corrected'
    return { ...s, due: { ...s.due, reason: s.due.reason + '. ' + said } }
  },
  'compaction': (s, _e) => s,
  'done': (s, e, { fx }) => {
    if (!live(s)) return s
    if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
    if (checkOut(s)) fx.push({ kind: 'killCheck' })
    fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off. ' + (e.why ?? 'Plan done: ' + s.plan)))
    // What was under way is gone with the run: a Check is not running on a run that has ended
    const ended = s.checks ? { checks: Object.fromEntries(Object.entries(s.checks).map(([id, st]) => [id, { ...st, running: null }])) } : {}
    return { ...s, ...ended, phase: 'done', wait: null, check: null }
  },
  'burst': (s, e, { room, fx, at }) => {
    if (!live(s)) { fx.push(toast('No run: /pace auto <plan file> starts one')); return s }
    fx.push(toast(e.on ? 'Burst on: auto mode no longer holds for pacing, only for a quota gassed out. /pace auto burst off brings the holds back' : 'Burst off: auto mode holds again while the rate would gas a quota out'))
    const set: Run = e.on ? { ...s, burst: true as const } : drop(s, 'burst')
    // A pacing hold under way ends at once: the rate is the person's call now
    return e.on && s.phase === 'held' && s.hold?.why.startsWith('Pacing') ? release(set, room, at, fx) : set
  },
  'ignore': (s, e, { room, fx, at }) => {
    if (!live(s)) { fx.push(toast('No run: /pace auto <plan file> starts one')); return s }
    fx.push(toast(ignoreText(e.model, e.on)))
    const { ignore, ...rest } = withIgnore({ plan: s.plan, turns: 0, max: 0, ...(s.ignore ? { ignore: s.ignore } : {}) }, e.model, e.on)
    const set = ignore ? { ...s, ignore } : drop({ ...s, ...rest, plan: s.plan, turns: s.turns, max: s.max }, 'ignore')
    // A hold under way ends at once, to be decided again without that week
    return e.on && s.phase === 'held' ? release(set, room, at, fx) : set
  },
  'timer': (s, e, { room, fx, at }) => {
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
  },
}

export function advance(s: Run, e: RunEvent, room: Room, fx: Effect[], stoppedMode?: Run['mode']): Run {
  return (EVENT_ROWS[e.kind] as (s: Run, e: RunEvent, c: EventCtx) => Run)(s, e, { room, fx, at: e.at, ...(stoppedMode ? { stoppedMode } : {}) })
}
