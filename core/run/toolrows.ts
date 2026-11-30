// The run tools: one row per tool, and `tool`, which looks its row up. Split from core/run.ts (the audit's refactor); core/run.ts re-exports it.

import type { Step } from '../plan.ts'
import { checkOf } from '../checks.ts'
import type { Room } from '../pacing/throttle.ts'
import { blockResult, checkPassedResult, checkRunningResult, checkStartedResult, goalResult, NO_RUN, replanResult, resolveStep, resolveSubstep, roomResult, stepDoneResult, substepDoneResult, waitResult, type ToolCall } from './tools.ts'
import { goalCheck, checksAt, startsAtLastTick, doneOf, progressOf, withProgress, startCheck, extrasOf, otherGoalsPass, checkOut, startExtra, runIdOf } from './goal.ts'
import type { Run, Effect } from '../run.ts'
import { live } from './base.ts'
import { afterTick, finish } from './moves.ts'

/** What a run tool is given: the run, the call, what the engine knows of the moment, and the three small things every tool does (refuse, count the call, mark the tick) */
export type ToolCtx<C extends ToolCall = ToolCall> = {
  s: Run; call: C; steps: readonly Step[]; room: Room; at: number; fx: Effect[]; revision: number; ticks: number; refused?: string
  refuse(text: string): Run
  counted(n: Run): Run
  tickedOf(n: Run): Run
}

/** What each run tool does to a run: one row per tool (testing/run-table.node-test.ts holds that none is missing), and `tool` looks its row up */
export const TOOL_ROWS: { [K in ToolCall['tool']]: (c: ToolCtx<Extract<ToolCall, { tool: K }>>) => Run } = {
  'pace_step_done': ({ s, call, steps, at, fx, revision, ticks, refused, refuse, counted, tickedOf }) => {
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
  },
  'pace_replan': ({ s, call, fx, counted }) => {
    // The patch is applied before the model is told it is; what came of it returns as an event and goes into the review this call owes
    if (call.patch) fx.push({ kind: 'replan', why: call.why, patch: call.patch })
    // A replan in a review is the review's answer: it owes no other, or reviews that replan would pause the run as stuck. A refused patch still owes one, to say why
    const reviewing = s.ultra?.phase === 'review' || s.ultra?.phase === 'plan'
    fx.push({ kind: 'answer', result: replanResult(call.patch !== undefined, reviewing) })
    if (reviewing) return counted(s)
    return counted({ ...s, reviews: s.reviews + 1, due: { reason: call.why } })
  },
  'pace_room': ({ s, room, at, fx, counted }) => {
    fx.push({ kind: 'answer', result: roomResult(room, at) })
    return counted(s)
  },
  'pace_wait': ({ s, call, at, fx, refuse, counted }) => {
    // A wait on a Check that is not running would never clear: the Check's end is what clears it
    const goalId = goalCheck(s)?.id
    const out = (id: string | undefined): boolean => (id === undefined ? checkOut(s) : id === goalId ? !!s.check : !!s.checks?.[id]?.running)
    const dead = call.items.find(i => i.kind === 'check' && !out(i.check))
    if (dead) return refuse('No Check is running' + (dead.kind === 'check' && dead.check ? ' with the id ' + dead.check : '') + ': a wait on one would never clear. pace_check starts one.')
    const id = 'w' + (s.waitSeq + 1)
    if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
    fx.push({ kind: 'poll', id, items: call.items }, { kind: 'answer', result: waitResult(id, call.items, call.any) })
    return counted({ ...s, waitSeq: s.waitSeq + 1, wait: { id, items: call.items, any: call.any, cleared: {}, at }, phase: 'waiting' })
  },
  'pace_block': ({ s, call, fx, counted }) => {
    fx.push({ kind: 'answer', result: blockResult(call.task, call.why) })
    return counted({ ...s, block: { task: call.task, why: call.why }, phase: 'parked' })
  },
  'pace_check': ({ s, call, steps, at, fx, revision, ticks, refuse, counted }) => {
    const goal = goalCheck(s)
    const all = [...(goal ? [goal] : []), ...extrasOf(s)]
    if (!all.length) return refuse("This run has no Check to run: ultra pace runs the plan's goal check, and the plan file names none.")
    const ids = all.map(c => c.id).join(', ')
    const check = call.check === undefined ? goal : all.find(c => c.id === call.check)
    if (!check) return refuse(call.check === undefined ? 'The plan has no goal check: name one of its checks: ' + ids + '.' : 'The plan has no check "' + call.check + '": its checks are ' + ids + '.')
    if (check === goal ? s.check : s.checks?.[check.id]?.running) { fx.push({ kind: 'answer', result: checkRunningResult(runIdOf(s, check)) }); return counted(s) }
    // Asking runs it, unless it already passed on this very plan
    if (!checkOf([check], checksAt(s, revision, [check.id], ticks), at).start.length) { fx.push({ kind: 'answer', result: checkPassedResult(check.id) }); return counted(s) }
    fx.push({ kind: 'answer', result: checkStartedResult(runIdOf(s, check)) })
    return counted(withProgress(check === goal ? startCheck(s, fx, check, revision, ticks, at, true) : startExtra(s, fx, check, revision, ticks, at, true), progressOf(steps)))
  },
  'pace_goal': ({ s, steps, at, fx, revision, ticks, refuse, counted }) => {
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
        if (steps.some(x => x.state !== 'done')) return counted(withProgress(s, progressOf(steps)))
        return finish(s, fx, 'Goal reached: ' + u.goal)
      }
      return counted(withProgress(others(startCheck(s, fx, check, revision, ticks, at)), progressOf(steps)))
    }
    if (u.phase === 'verify') return finish(s, fx, 'Goal verified: ' + u.goal)
    return counted({ ...s, verify: true })
  },
}

export function tool(s: Run, call: ToolCall, steps: readonly Step[], room: Room, at: number, fx: Effect[], revision = 0, ticks = doneOf(steps), refused?: string): Run {
  if (!live(s)) { fx.push({ kind: 'answer', result: NO_RUN }); return s }
  const refuse = (text: string) => { fx.push({ kind: 'answer', result: { ok: false, text: text + ' Nothing was changed.' } }); return s }
  // A pace call is made in a turn: one that was not heard to start (a host that missed it) is taken to be pace's own
  const tickedOf = (n: Run): Run => (n.turn ? { ...n, turn: { ...n.turn, ticked: true as const } } : n)
  const counted = (n: Run): Run => ({ ...n, sent: false, turn: { owner: n.turn?.owner ?? 'pace', calls: (n.turn?.calls ?? 0) + 1, progressed: true, ...(n.turn?.ticked ? { ticked: true as const } : {}) } })
  return (TOOL_ROWS[call.tool] as (c: ToolCtx) => Run)({ s, call, steps, room, at, fx, revision, ticks, ...(refused !== undefined ? { refused } : {}), refuse, counted, tickedOf })
}
