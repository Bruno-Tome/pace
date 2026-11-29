// Seeded random sequences of events for the run: a small generator, no dependency, and what each seed produces (the same, every time). The invariants of the run
// are held on them (tests/run-invariants.test.ts), and so is its file's round trip (tests/runfile.test.ts).

import type { Step } from '../core/plan.ts'
import { CLAUDE_LADDER, gearOf } from '../core/pacing/gears.ts'
import type { RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'
import { WAIT_MAX_S, WAIT_MIN_S, type WaitItem } from '../core/run/waits.ts'

export const SEEDS = 150
export const LENGTH = 70
export const T0 = Date.UTC(2026, 10, 23, 12)

/** mulberry32: a small seeded generator, no dependency */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const GEAR = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false } as const
export const ULTRA = { goal: 'g', check: 'npm test', models: { floor: 'sonnet', ceiling: 'opus' }, gear: GEAR, phase: 'work' as const }

export function events(seed: number): { at: number; e: RunEvent; room: Room }[] {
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
