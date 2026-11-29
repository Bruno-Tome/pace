import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto, PaceUltra } from '../types'
import type { Step } from '../core/plan.ts'
import { autoOfRun, idle, runOfAuto, step, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'

const T = Date.UTC(2026, 10, 23, 12)
const MIN = 60_000
const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const STEPS: Step[] = [{ text: 'Read', state: 'done', section: null }, { text: 'Draw', state: 'now', section: null }, { text: 'Ship', state: 'next', section: null }]
const ULTRA = { goal: 'ship', check: 'npm test', phase: 'work' as const, models: { floor: 'sonnet', ceiling: 'opus' }, gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false } }

const play = (events: Record<string, unknown>[], room: Room = ROOM, from: Run = idle()): Run => events.reduce<Run>((s, e) => step(s, { at: T, ...e } as RunEvent, room).state, from)
const START = { kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }
const TURN = { kind: 'turn.start', owner: 'pace' }
const END = { kind: 'turn.end', why: 'answer', running: false }
const tool = (call: Record<string, unknown>) => ({ kind: 'tool', call, steps: STEPS })

describe('the run as the views read it (PaceAuto)', () => {
  test('a run under way is its plan, its turns and its cap, with none of a pause, a hold or a wait', () => {
    const a = autoOfRun(play([START, TURN]))
    expect(a).toMatchObject({ plan: 'PLAN.md', turns: 1, max: 40 })
    for (const k of ['paused', 'heldUntil', 'waitingUntil', 'why', 'stalls', 'ultra', 'burst', 'ignore', 'neverAnswer']) expect(k in a).toBe(false)
  })

  test('the run itself rides along, so a reader that knows it need not lift it', () => {
    const run = play([START, TURN])
    expect(autoOfRun(run).run).toEqual(run)
  })

  test('an interrupt is paused, with why', () => {
    const a = autoOfRun(play([START, TURN, { kind: 'turn.end', why: 'interrupt', running: false }]))
    expect(a.paused).toBe(true)
    expect(a.why).toContain('You interrupted')
  })

  test('a hold is heldUntil, with why; a hold over is not', () => {
    const hold = { kind: 'pacing' as const, until: T + 15 * MIN, why: 'Pacing: at this rate' }
    const held = play([START, TURN, tool({ tool: 'pace_room' }), END], { ...ROOM, hold })
    expect(autoOfRun(held)).toMatchObject({ heldUntil: T + 15 * MIN, why: 'Pacing: at this rate' })
    expect('heldUntil' in autoOfRun(play([{ kind: 'timer', name: 'hold' }, TURN], ROOM, held))).toBe(false)
  })

  test('a wait is waitingUntil its first maximum (all: its last), with what it waits on', () => {
    const items = [{ kind: 'process', pid: 9, max: 300 }, { kind: 'file', path: 'a', max: 900 }]
    const all = autoOfRun(play([START, TURN, tool({ tool: 'pace_wait', items, any: false }), END]))
    expect(all.waitingUntil).toBe(T + 900_000)
    expect(all.why).toContain('process 9')
    const any = autoOfRun(play([START, TURN, tool({ tool: 'pace_wait', items, any: true }), END]))
    expect(any.waitingUntil).toBe(T + 300_000)
  })

  test('turns that made no progress are a wait until the stall timer, with the stalls', () => {
    const a = autoOfRun(play([START, TURN, END, TURN, END]))
    expect(a.waitingUntil).toBe(T + 5 * MIN)
    expect(a.stalls).toBe(2)
    expect(a.why).toContain('No progress in 2 turns')
  })

  test('a block is why the run is parked', () => {
    const a = autoOfRun(play([START, TURN, tool({ tool: 'pace_block', task: 't1', why: 'needs the key' })]))
    expect(a.why).toContain('needs the key')
  })

  test('burst, ignore and what auto mode never answers are the run\'s, carried', () => {
    const a = autoOfRun(play([{ ...START, burst: true, ignore: ['fable'], neverAnswer: ['pricing'] }]))
    expect(a).toMatchObject({ burst: true, ignore: ['fable'], neverAnswer: ['pricing'] })
  })

  test('ultra pace is the run\'s ultra part, with a review owed as its due', () => {
    const a = autoOfRun(play([{ ...START, ultra: ULTRA }, TURN, tool({ tool: 'pace_replan', why: 'a step is missing' })]))
    expect(a.ultra).toMatchObject({ goal: 'ship', phase: 'work', due: { reason: 'a step is missing' } })
  })
})

describe('a run stored by an older pace, lifted onto the machine', () => {
  const OLD: PaceAuto = { plan: 'PLAN.md', turns: 4, max: 40 }

  test('a plain auto mode run is a running run with its turns, cap and fields', () => {
    const run = runOfAuto({ ...OLD, stalls: 1, burst: true, ignore: ['fable'], neverAnswer: ['pricing'] })
    expect(run).toMatchObject({ v: 1, mode: 'auto', plan: 'PLAN.md', phase: 'running', turns: 4, max: 40, stalls: 1, burst: true, ignore: ['fable'], neverAnswer: ['pricing'], turn: null, wait: null, block: null })
  })

  test('paused, held and waiting runs keep their state', () => {
    expect(runOfAuto({ ...OLD, paused: true, why: 'You interrupted' })).toMatchObject({ phase: 'paused', why: 'You interrupted' })
    expect(runOfAuto({ ...OLD, heldUntil: T, why: 'Pacing' })).toMatchObject({ phase: 'held', hold: { until: T, why: 'Pacing' } })
    expect(runOfAuto({ ...OLD, waitingUntil: T, why: 'Waiting on a build' })).toMatchObject({ phase: 'waiting', until: T })
  })

  test('an ultra pace run is an ultra run, its review owed carried', () => {
    const ultra: PaceUltra = { ...ULTRA, sinceReview: 2, quietReviews: 1, checkFails: 0, headroomStreak: 1, due: { reason: 'the check failed', tail: 'FAIL' } }
    const run = runOfAuto({ ...OLD, ultra })
    expect(run.mode).toBe('ultra')
    expect(run.ultra).toEqual(ultra)
    expect(run).toMatchObject({ reviews: 1, due: { reason: 'the check failed', tail: 'FAIL' } })
  })

  test('a stored run that has the machine\'s state is that state', () => {
    const run = play([START, TURN])
    expect(runOfAuto(autoOfRun(run))).toEqual(run)
  })

  test('a stored run whose view fields were changed since is lifted from them, not taken whole', () => {
    const run = play([START, TURN])
    const stored = { ...autoOfRun(run), turns: 80, max: 80 }
    expect(runOfAuto(stored)).toMatchObject({ turns: 80, max: 80, phase: 'running' })
    expect(runOfAuto(stored).turn).toBe(null)
    expect(runOfAuto({ ...autoOfRun(run), paused: true, why: 'x' }).phase).toBe('paused')
  })

  test('what the views read of a lifted run is what they read of the old one', () => {
    const olds: PaceAuto[] = [OLD, { ...OLD, stalls: 2, burst: true }, { ...OLD, paused: true, why: 'x' }, { ...OLD, heldUntil: T, why: 'h' }, { ...OLD, waitingUntil: T + 1, why: 'w', stalls: 1 }, { ...OLD, ignore: ['fable'], neverAnswer: ['a'] }]
    for (const old of olds) {
      const { run: _, ...seen } = autoOfRun(runOfAuto(old))
      expect(seen).toEqual(old)
    }
  })
})
