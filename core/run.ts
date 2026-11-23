// The run as a state machine (.agents/decisions/0027-meter-driver-tools.md): `step(state, event, room)` returns the next state and the
// effects to carry out, as data and in the order they run. Pure: nothing here reads a clock (every event says when it
// happened), a file or the model's words; a host carries the effects out and feeds back what happened. This is auto mode's
// rules; ultra pace's phases come in their own step. The state is versioned and reads back equal through JSON.

import { AUTO_TURNS } from './command.ts'
import { continueWith, ignoreText, withIgnore, handoffWith, needsHandoff, startPrompt, stallWait, STALL_LIMIT } from './auto.ts'
import type { Step } from './plan.ts'
import type { Room } from './throttle.ts'
import {
  blockResult, NO_RUN, replanResult, resolveStep, roomResult, stepDoneResult, waitResult, type ToolCall, type ToolResult,
} from './tools.ts'
import type { WaitItem } from './waits.ts'

/** How long a turn that ended on an error waits before it is sent again */
const BACK_OFF = 30_000

export type TurnOwner = 'pace' | 'user' | 'other'

export type Run = {
  v: 1
  mode: 'auto'
  plan: string
  /** idle: no run; running; waiting (a wait set, work running, or turns that made no progress); held (a quota, until a timer); parked (on a block); paused (an interrupt or the cap); done */
  phase: 'idle' | 'running' | 'waiting' | 'held' | 'parked' | 'paused' | 'done'
  /** Prompts pace has sent, and the most it may */
  turns: number
  max: number
  /** The turn under way, who started it, the pace calls it made and whether any of them (or a file) moved the plan */
  turn: { owner: TurnOwner; calls: number; progressed: boolean } | null
  /** A prompt sent whose turn has not started: at most one is in flight */
  sent: boolean
  last?: { prompt: string; clear?: true }
  stalls: number
  wait: { id: string; items: WaitItem[]; any: boolean; cleared: Record<number, string> } | null
  waitSeq: number
  /** What cleared a wait, to say in the next prompt */
  wake: string[] | null
  block: { task: string; why: string } | null
  check: { revision: number } | null
  reviews: number
  /** What the Check said when it failed, for the review */
  due?: string
  /** The steps ticked, and the first not */
  done: number
  step?: string
  hold?: { until: number; why: string }
  why?: string
  burst?: true
  ignore?: string[]
  neverAnswer?: string[]
}

export type RunEvent = { at: number } & (
  /** `lacks`: what the plan lacks (planLacks, resolvePlan), null when it has what the run needs */
  | { kind: 'start'; plan: string; max: number; lacks: string | null; burst?: true; ignore?: string[]; neverAnswer?: string[] }
  | { kind: 'stop' }
  | { kind: 'resume'; lacks: string | null }
  /** A tool call that passed its schema, with the plan's steps as they are now */
  | { kind: 'tool'; call: ToolCall; steps: readonly Step[] }
  | { kind: 'turn.start'; owner: TurnOwner }
  /** `running`: a script, a shell, a subagent or a monitor still running; `progressed`: the plan or the handoff file changed */
  | { kind: 'turn.end'; why: 'answer' | 'error' | 'interrupt'; running: boolean; progressed?: boolean }
  /** An item of the wait `id` cleared, or reached its maximum */
  | { kind: 'wait.item'; id: string; index: number; text: string; timedOut?: boolean }
  | { kind: 'check.finished'; result: 'pass' | 'fail' | 'timeout' | 'unstarted'; revision: number; current: number; allTicked: boolean; output?: string }
  | { kind: 'compaction' }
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
  /** Take back a prompt that is queued and has not started its turn */
  | { kind: 'recall' }
  | { kind: 'tick'; index: number }
  /** What a tool call answers the model */
  | { kind: 'answer'; result: ToolResult }
  | { kind: 'arm'; timer: Timer; at: number }
  | { kind: 'disarm'; timer: Timer | 'all' }
  | { kind: 'poll'; id: string; items: WaitItem[] }
  | { kind: 'unpoll'; id: string }
  | { kind: 'check'; revision: number }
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

/** No run */
export const idle = (): Run => ({ v: 1, mode: 'auto', plan: '', phase: 'idle', turns: 0, max: 0, turn: null, sent: false, stalls: 0, wait: null, waitSeq: 0, wake: null, block: null, check: null, reviews: 0, done: 0 })

const live = (s: Run) => s.phase !== 'idle' && s.phase !== 'done'
const toast = (text: string): Effect => ({ kind: 'toast', text })
const drop = (s: Run, ...keys: (keyof Run)[]): Run => { const n = { ...s }; for (const k of keys) delete n[k]; return n }

const NUDGE = (plan: string) => 'Say what you did with a pace tool: pace_step_done for a step you finished, pace_wait to wait on something, pace_block if you need the user, pace_replan if the plan is wrong. Then continue with the next unfinished step of ' + plan + '.'
const REVIEW = (plan: string, due?: string) => 'Review the plan in ' + plan + ' against its goal: add, split, drop or reorder steps, and log each change.' + (due ? ' ' + due : '') + ' Then continue with the next unfinished step.'

function send(s: Run, fx: Effect[], prompt: string, clear = false): Run {
  const last = { prompt, ...(clear ? { clear: true as const } : {}) }
  fx.push({ kind: 'send', ...last })
  return { ...s, sent: true, last, turns: s.turns + 1, phase: 'running' }
}

/**
 * What to do when nothing is in the way of the next prompt: a turn is not under way and none is in flight; the run is not
 * parked, at its cap, held by the room, waiting (a wait set, work running) or stalled. `t` is a turn's end.
 */
function proceed(s: Run, room: Room, at: number, fx: Effect[], t?: { running: boolean; progressed: boolean }): Run {
  if (s.turn || s.sent) return s
  if (s.block) return { ...s, phase: 'parked' }
  if (s.turns >= s.max) {
    const why = 'Reached ' + s.max + ' turns: /pace auto resume for more'
    fx.push(toast(why))
    return { ...s, phase: 'paused', why }
  }
  if (room.hold) {
    fx.push({ kind: 'arm', timer: 'hold', at: room.hold.until }, toast(room.hold.why))
    return { ...s, phase: 'held', hold: { until: room.hold.until, why: room.hold.why } }
  }
  if (s.wait || t?.running) return { ...s, phase: 'waiting' }
  if (t && !t.progressed && !s.wake && s.stalls >= STALL_LIMIT) {
    fx.push({ kind: 'arm', timer: 'stall', at: at + stallWait(s.stalls) }, toast('No progress in ' + s.stalls + ' turns: waiting for background work to report'))
    return { ...s, phase: 'waiting' }
  }
  const go = drop(s, 'hold', 'why')
  if (go.wake) return send({ ...go, wake: null }, fx, go.wake.join('; ') + '. Continue with the next unfinished step of ' + go.plan + '.' + room.notes)
  if (go.reviews > 0) return send(drop({ ...go, reviews: go.reviews - 1 }, 'due'), fx, REVIEW(go.plan, go.due))
  if (needsHandoff(room)) return send(go, fx, handoffWith(go.plan, room.notes), true)
  return send(go, fx, continueWith(go.plan, room.notes))
}

function tool(s: Run, call: ToolCall, steps: readonly Step[], room: Room, at: number, fx: Effect[]): Run {
  if (!live(s)) { fx.push({ kind: 'answer', result: NO_RUN }); return s }
  const refuse = (text: string) => { fx.push({ kind: 'answer', result: { ok: false, text: text + ' Nothing was changed.' } }); return s }
  const counted = (n: Run): Run => (n.turn ? { ...n, turn: { ...n.turn, calls: n.turn.calls + 1, progressed: true } } : n)
  switch (call.tool) {
    case 'pace_step_done': {
      const r = resolveStep(steps, call.step)
      if ('refusal' in r) return refuse(r.refusal + '.')
      const was = steps[r.index]!.state === 'done'
      fx.push({ kind: 'answer', result: stepDoneResult(steps, r.index, was) })
      if (was) return counted(s)
      fx.push({ kind: 'tick', index: r.index })
      const done = steps.filter(x => x.state === 'done').length + 1
      const next = steps.find((x, i) => i !== r.index && x.state !== 'done')
      if (!next) {
        fx.push({ kind: 'disarm', timer: 'all' }, toast('Plan done: ' + s.plan))
        if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
        return { ...counted(s), phase: 'done', done, wait: null }
      }
      return { ...counted(s), done, step: next.text, stalls: 0 }
    }
    case 'pace_replan':
      fx.push({ kind: 'answer', result: replanResult() })
      return counted({ ...s, reviews: s.reviews + 1 })
    case 'pace_room':
      fx.push({ kind: 'answer', result: roomResult(room, at) })
      return counted(s)
    case 'pace_wait': {
      const id = 'w' + (s.waitSeq + 1)
      if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
      fx.push({ kind: 'poll', id, items: call.items }, { kind: 'answer', result: waitResult(id, call.items, call.any) })
      return counted({ ...s, waitSeq: s.waitSeq + 1, wait: { id, items: call.items, any: call.any, cleared: {} }, phase: 'waiting' })
    }
    case 'pace_block':
      fx.push({ kind: 'answer', result: blockResult(call.task, call.why) })
      return counted({ ...s, block: { task: call.task, why: call.why }, phase: 'parked' })
    case 'pace_goal':
      return refuse("pace_goal is ultra pace's: this is an auto mode run, which ends when the plan's last step is ticked.")
  }
}

/** The next state and the effects, in the order they run; a state that changed is stored first */
export function step(state: Run, e: RunEvent, room: Room): { state: Run; effects: Effect[] } {
  const fx: Effect[] = []
  const next = advance(state, e, room, fx)
  const changed = JSON.stringify(next) !== JSON.stringify(state)
  return { state: next, effects: changed ? [{ kind: 'store' }, ...fx] : fx }
}

function advance(s: Run, e: RunEvent, room: Room, fx: Effect[]): Run {
  const at = e.at
  switch (e.kind) {
    case 'start': {
      if (e.lacks) { fx.push(toast(e.lacks)); return s }
      if (live(s)) {
        // A start over a run replaces it: what it had out is taken back
        if (s.sent) fx.push({ kind: 'recall' })
        if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
        if (s.check) fx.push({ kind: 'killCheck' })
        fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode on ' + e.plan + ' replaces the run on ' + s.plan))
        return advance({ ...idle(), turn: s.turn }, { ...e, lacks: null }, room, fx)
      }
      const base: Run = { ...idle(), plan: e.plan, max: e.max, phase: 'running', turn: s.turn, ...(e.burst ? { burst: true as const } : {}), ...(e.ignore ? { ignore: e.ignore } : {}), ...(e.neverAnswer ? { neverAnswer: e.neverAnswer } : {}) }
      fx.push(toast('Auto mode on: ' + e.plan))
      return s.turn ? base : send({ ...base, turns: 0 }, fx, startPrompt(e.plan))
    }
    case 'stop': {
      if (s.sent) fx.push({ kind: 'recall' })
      if (s.wait) fx.push({ kind: 'unpoll', id: s.wait.id })
      if (s.check) fx.push({ kind: 'killCheck' })
      fx.push({ kind: 'disarm', timer: 'all' }, toast('Auto mode off'))
      return idle()
    }
    case 'resume': {
      if (!live(s)) { fx.push(toast('No run to resume: /pace auto <plan file> starts one')); return s }
      if (e.lacks) { fx.push(toast(e.lacks)); return s }
      fx.push({ kind: 'disarm', timer: 'all' })
      const woke: Run = { ...drop(s, 'hold', 'why'), phase: 'running', stalls: 0, turns: s.turns + 1, max: s.turns >= s.max ? s.turns + AUTO_TURNS : s.max }
      if (woke.turn || woke.sent || woke.block) return { ...woke, turns: s.turns, phase: woke.block ? 'parked' : 'running' }
      return { ...send({ ...woke, turns: s.turns }, fx, continueWith(s.plan, room.notes)) }
    }
    case 'tool': return tool(s, e.call, e.steps, room, at, fx)
    case 'turn.start': {
      const lifted = e.owner === 'user' && s.block
      return { ...s, turn: { owner: e.owner, calls: 0, progressed: false }, sent: false, block: lifted ? null : s.block, phase: lifted ? 'running' : s.phase }
    }
    case 'turn.end': {
      const t = s.turn
      const n: Run = { ...s, turn: null }
      if (!live(n) || n.phase === 'held' || n.phase === 'paused') return n
      if (e.why === 'interrupt') {
        const why = 'You interrupted: /pace auto resume picks the plan back up'
        fx.push({ kind: 'disarm', timer: 'all' }, toast(why))
        return { ...n, phase: 'paused', why }
      }
      if (e.why === 'error') {
        fx.push({ kind: 'arm', timer: 'retry', at: at + BACK_OFF })
        return n
      }
      if (t && t.owner !== 'pace') return proceed(n, room, at, fx)
      const progressed = !!t?.progressed || e.progressed === true
      const waiting = !!n.wait || e.running || !!n.block || !!n.wake
      const stalls = progressed ? 0 : waiting ? n.stalls : n.stalls + 1
      const m: Run = { ...n, stalls }
      if (!progressed && !waiting && stalls < STALL_LIMIT) {
        fx.push({ kind: 'send', prompt: NUDGE(m.plan) })
        return { ...m, sent: true, last: { prompt: NUDGE(m.plan) } }
      }
      return proceed(m, room, at, fx, { running: e.running, progressed })
    }
    case 'wait.item': {
      const w = s.wait
      if (!w || w.id !== e.id) return s
      const cleared = { ...w.cleared, [e.index]: e.text + (e.timedOut ? ' (timed out)' : '') }
      if (!w.any && Object.keys(cleared).length < w.items.length) return { ...s, wait: { ...w, cleared } }
      fx.push({ kind: 'unpoll', id: w.id })
      const woke: Run = { ...s, wait: null, wake: Object.keys(cleared).map(Number).sort((a, b) => a - b).map(i => cleared[i]!), phase: 'running' }
      return proceed(woke, room, at, fx)
    }
    case 'check.finished': {
      if (!s.check) return s
      if (e.result === 'pass' && e.revision === e.current && e.allTicked) {
        fx.push(toast('Plan done: ' + s.plan))
        return { ...s, check: null, phase: 'done' }
      }
      if (e.result === 'pass' && e.revision !== e.current) {
        fx.push({ kind: 'check', revision: e.current })
        return { ...s, check: { revision: e.current } }
      }
      const due = e.output ? 'The Check said: ' + e.output : undefined
      return proceed({ ...drop(s, 'due'), check: null, reviews: s.reviews + 1, ...(due ? { due } : {}) }, room, at, fx)
    }
    case 'compaction': return s
    case 'burst': {
      if (!live(s)) { fx.push(toast('No run: /pace auto <plan file> starts one')); return s }
      fx.push(toast(e.on ? 'Burst on: the run holds only for a quota gassed out' : 'Burst off: the run holds for pacing again'))
      return e.on ? { ...s, burst: true } : drop(s, 'burst')
    }
    case 'ignore': {
      if (!live(s)) { fx.push(toast('No run: /pace auto <plan file> starts one')); return s }
      fx.push(toast(ignoreText(e.model, e.on)))
      const { ignore, ...rest } = withIgnore({ plan: s.plan, turns: 0, max: 0, ...(s.ignore ? { ignore: s.ignore } : {}) }, e.model, e.on)
      return ignore ? { ...s, ignore } : drop({ ...s, ...rest, plan: s.plan, turns: s.turns, max: s.max }, 'ignore')
    }
    case 'timer': {
      if (!live(s)) return s
      if (e.name === 'retry') {
        if (s.turn || s.sent || !s.last) return s
        fx.push({ kind: 'send', ...s.last })
        return { ...s, sent: true }
      }
      // A timer that fires after its cause is gone (a pause, a stop, a resume) is dropped
      if (s.phase !== (e.name === 'hold' ? 'held' : 'waiting')) return s
      return proceed(s.phase === 'held' ? drop({ ...s, phase: 'running' }, 'hold') : { ...s, phase: 'running' }, room, at, fx)
    }
  }
}
