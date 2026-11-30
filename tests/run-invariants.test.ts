import { describe, expect, test } from 'claude-code/testing'

import { autoOfRun, idle, runOfAuto, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import { LENGTH, SEEDS, events } from '../testing/run-sequences.ts'

// Seeded random sequences of events through `step`, and what must hold after each. A failure prints its seed and the event it
// broke on: run that seed alone to reproduce it, and keep it as a named test.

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

  test('a run is what its stored form says it is: stored with its state it comes back whole, stored without it it is no run', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      let state = idle()
      let n = 0
      for (const { e, room } of events(seed)) {
        n++
        state = step(state, e, room).state
        const stored = autoOfRun(state)
        if (JSON.stringify(runOfAuto(JSON.parse(JSON.stringify(stored)))) !== JSON.stringify(state)) throw new Error('seed ' + seed + ', event ' + n + ': the stored run did not come back whole')
        const { run: _, ...bare } = stored
        if (runOfAuto(bare) !== null) throw new Error('seed ' + seed + ', event ' + n + ': a run stored without its state was lifted')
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
