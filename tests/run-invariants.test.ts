import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { CLAUDE_LADDER, gearOf } from '../core/gears.ts'
import { autoOfRun, idle, runOfAuto, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/throttle.ts'
import { WAIT_MAX_S, WAIT_MIN_S, type WaitItem } from '../core/waits.ts'

// Seeded random sequences of events through `step`, and what must hold after each. A failure prints its seed and the event it
// broke on: run that seed alone to reproduce it, and keep it as a named test.

const SEEDS = 150
const LENGTH = 70
const T0 = Date.UTC(2026, 10, 23, 12)

/** mulberry32: a small seeded generator, no dependency */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const GEAR = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false } as const
const ULTRA = { goal: 'g', check: 'npm test', models: { floor: 'sonnet', ceiling: 'opus' }, gear: GEAR, phase: 'work' as const }

function events(seed: number): { at: number; e: RunEvent; room: Room }[] {
  const r = rng(seed)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!
  const chance = (p: number) => r() < p
  const out: { at: number; e: RunEvent; room: Room }[] = []
  let at = T0
  let waitId = 'w1'
  for (let i = 0; i < LENGTH; i++) {
    at += Math.floor(r() * 10 * 60_000)
    const steps: Step[] = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, k) => ({ text: 'step ' + k, state: chance(0.4) ? 'done' : 'next', section: 'A', ...(chance(0.3) ? { parallel: true as const } : {}) }))
    const items = (): WaitItem[] => [pick<WaitItem>([{ kind: 'process', pid: 7, max: WAIT_MIN_S }, { kind: 'time', max: WAIT_MAX_S }, { kind: 'file', path: 'f', max: 600 }, { kind: 'subagent', agent: 'a1', max: 60 }])]
    const k = pick(['start', 'start-ultra', 'stop', 'resume', 'tool', 'tool', 'tool', 'turn.start', 'turn.start', 'turn.end', 'turn.end', 'turn.end', 'wait.item', 'wait.item', 'stale', 'check', 'compaction', 'timer', 'burst', 'ignore', 'agents', 'report'] as const)
    let e: RunEvent
    switch (k) {
      case 'start': e = { at, kind: 'start', plan: 'P.md', max: 1 + Math.floor(r() * 8), lacks: chance(0.1) ? 'lacks' : null, ...(chance(0.5) ? { burst: true as const, ignore: ['fable'], neverAnswer: ['x'] } : {}) }; break
      case 'start-ultra': e = { at, kind: 'start', plan: 'P.md', max: 1 + Math.floor(r() * 8), lacks: null, ultra: { ...ULTRA, gear: chance(0.5) ? gearOf('push', CLAUDE_LADDER, { ...ULTRA.models, model: 'opus', effort: 'high' }) : GEAR, phase: pick(['plan', 'work', 'work'] as const), ...(chance(0.3) ? { check: null } : {}) } }; break
      case 'stop': e = chance(0.5) ? { at, kind: 'stop' } : { at, kind: 'compaction' }; break
      case 'resume': e = { at, kind: 'resume', lacks: chance(0.2) ? 'gone' : null }; break
      case 'tool': {
        const t = pick(['step', 'step', 'replan', 'room', 'wait', 'block', 'goal'] as const)
        const call = t === 'step' ? { tool: 'pace_step_done' as const, step: 1 + Math.floor(r() * 5), evidence: 'x' }
          : t === 'replan' ? { tool: 'pace_replan' as const, why: 'x' } : t === 'room' ? { tool: 'pace_room' as const }
          : t === 'wait' ? { tool: 'pace_wait' as const, items: items(), any: chance(0.5) }
          : t === 'block' ? { tool: 'pace_block' as const, task: 't', why: 'x' } : { tool: 'pace_goal' as const, summary: 's' }
        e = { at, kind: 'tool', call, steps, revision: Math.floor(r() * 3) }
        break
      }
      case 'turn.start': e = { at, kind: 'turn.start', owner: pick(['pace', 'pace', 'user', 'other'] as const) }; break
      case 'turn.end': e = { at, kind: 'turn.end', why: pick(['answer', 'answer', 'answer', 'error', 'interrupt'] as const), running: chance(0.15), progressed: chance(0.3), steps }; break
      case 'wait.item': e = { at, kind: 'wait.item', id: waitId, index: Math.floor(r() * 2), text: 'x', ...(chance(0.2) ? { timedOut: true } : {}) }; break
      case 'stale': e = { at, kind: 'wait.item', id: 'w0', index: 0, text: 'late' }; break
      case 'check': e = { at, kind: 'check.finished', result: pick(['pass', 'pass', 'fail', 'timeout', 'unstarted'] as const), revision: Math.floor(r() * 3), current: Math.floor(r() * 3), allTicked: chance(0.6), ...(chance(0.5) ? { output: 'a\nb' } : {}) }; break
      case 'compaction': e = { at, kind: 'compaction' }; break
      case 'timer': e = { at, kind: 'timer', name: pick(['hold', 'stall', 'retry'] as const) }; break
      case 'burst': e = { at, kind: 'burst', on: chance(0.5) }; break
      case 'ignore': e = { at, kind: 'ignore', model: pick(['fable', 'Opus']), on: chance(0.5) }; break
      case 'agents': e = { at, kind: 'agents', ids: ['a1', 'a2'] }; break
      case 'report': e = { at, kind: 'report', agentId: pick(['a1', 'a2', 'zz']) }; break
    }
    if (e.kind === 'wait.item' && e.id !== 'w0') waitId = 'w' + (1 + Math.floor(r() * 4))
    const hold = chance(0.15) ? { kind: 'pacing' as const, until: at + 15 * 60_000, why: 'Pacing' } : null
    const room: Room = { headroom: hold ? 'hold' : pick(['push', 'push', 'cruise', 'ease'] as const), gear: null, subagents: null, hold, fill: chance(0.1) ? 0.9 : 0.2, cache: null, cold: chance(0.1), notes: '' }
    out.push({ at, e, room })
  }
  return out
}

/** What the run must satisfy after the event, given the state before it; the reason a seed fails, or null */
function violation(before: Run, e: RunEvent, after: Run, fx: Effect[], flight: { sent: boolean }): string | null {
  // The state is stored before its effects, when it changed, and reads back equal
  const changed = JSON.stringify(before) !== JSON.stringify(after)
  if (changed !== (fx[0]?.kind === 'store')) return 'the state ' + (changed ? 'changed with no store first' : 'was stored unchanged')
  if (JSON.stringify(JSON.parse(JSON.stringify(after))) !== JSON.stringify(after)) return 'the state does not read back equal'
  if (after.turns > after.max) return 'turns ' + after.turns + ' past the cap ' + after.max
  // At most one prompt in flight, and none while a turn is under way, the run is parked, paused, held or waiting
  for (const f of fx) {
    if (f.kind === 'recall') flight.sent = false
    if (f.kind === 'send') {
      if (flight.sent) return 'a prompt sent with one already in flight'
      flight.sent = true
      if (after.turn) return 'a prompt sent while a turn is under way'
      if (after.block) return 'a prompt sent while parked'
      if (after.wait) return 'a prompt sent while a wait is set'
      if (after.phase === 'paused' || after.phase === 'held' || after.phase === 'idle') return 'a prompt sent while ' + after.phase
    }
  }
  // A pace call proves its turn has begun, so the prompt that started it is no longer in flight
  if (e.kind === 'turn.start' || (e.kind === 'tool' && after.turn)) flight.sent = false
  if (after.phase === 'idle') flight.sent = false
  // A wake from a wait that was replaced or cleared is dropped, by id
  if (e.kind === 'wait.item' && before.wait?.id !== e.id && (changed || fx.length)) return 'a wake from a wait that is not the one set changed something'
  // The run is done only on a passing Check of the plan as it stands with every step ticked, or on the last step of an auto mode run, or a verified goal
  if (before.phase !== 'done' && after.phase === 'done') {
    const byCheck = e.kind === 'check.finished' && e.result === 'pass' && e.revision === e.current
    const byStep = e.kind === 'tool' && (e.call.tool === 'pace_step_done' || e.call.tool === 'pace_goal') && (before.mode === 'auto' ? e.call.tool === 'pace_step_done' : e.call.tool === 'pace_goal' && !before.ultra?.check && before.ultra?.phase === 'verify')
    if (!byCheck && !byStep) return 'done without a passing Check, a last step or a verified goal'
  }
  // A field a transition did not change is kept
  if (e.kind !== 'start' && e.kind !== 'stop' && before.phase !== 'idle') {
    for (const k of ['burst', 'ignore', 'neverAnswer', 'plan', 'mode'] as const) {
      if (JSON.stringify(before[k]) !== JSON.stringify(after[k]) && !(k === 'burst' && e.kind === 'burst') && !(k === 'ignore' && e.kind === 'ignore')) return k + ' changed by ' + e.kind
    }
  }
  return null
}

describe('the run holds its invariants on random sequences of events', () => {
  test(SEEDS + ' seeded sequences of ' + LENGTH + ' events', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      let state = idle()
      const flight = { sent: false }
      let n = 0
      for (const { e, room } of events(seed)) {
        n++
        const out = step(state, e, room)
        const why = violation(state, e, out.state, out.effects, flight)
        if (why) throw new Error('seed ' + seed + ', event ' + n + ' (' + e.kind + (e.kind === 'tool' ? ' ' + e.call.tool : '') + '): ' + why)
        state = out.state
      }
    }
  })

  test('what the views read of a run is what they read of it after it is stored without its state and lifted again', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      let state = idle()
      let n = 0
      for (const { e, room } of events(seed)) {
        n++
        state = step(state, e, room).state
        const { run: _, ...legacy } = autoOfRun(state)
        const { run: __, ...again } = autoOfRun(runOfAuto(legacy))
        if (JSON.stringify(again) !== JSON.stringify(legacy) && JSON.stringify(Object.entries(again).sort()) !== JSON.stringify(Object.entries(legacy).sort())) throw new Error('seed ' + seed + ', event ' + n + ': ' + JSON.stringify(legacy) + ' lifted reads ' + JSON.stringify(again))
      }
    }
  })

  test('the generator reaches the rules: starts, sends, waits, holds, checks and a done run all occur across the seeds', () => {
    const seen = new Set<string>()
    for (let seed = 1; seed <= SEEDS; seed++) {
      let state = idle()
      for (const { e, room } of events(seed)) {
        const out = step(state, e, room)
        for (const f of out.effects) seen.add(f.kind)
        seen.add('phase:' + out.state.phase)
        state = out.state
      }
    }
    const missing = ['send', 'tick', 'poll', 'unpoll', 'check', 'arm', 'recall', 'fanout', 'phase:held', 'phase:parked', 'phase:paused', 'phase:done', 'phase:waiting'].filter(k => !seen.has(k))
    expect(missing).toEqual([])
  })
})
