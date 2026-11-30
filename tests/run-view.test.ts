import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto } from '../types'
import type { Step } from '../core/plan.ts'
import { autoOfRun, idle, OLD_RUN_SAID, runOfAuto, runOfStored, step, type Run, type RunEvent } from '../core/run.ts'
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

describe('a run stored without the machine own state is no run', () => {
  const OLD: PaceAuto = { plan: 'PLAN.md', turns: 4, max: 40 }

  test('a stored run of the view fields alone is refused, never lifted onto the machine', () => {
    expect(runOfAuto(OLD)).toBe(null)
    expect(runOfAuto({ ...OLD, stalls: 1, burst: true, ignore: ['fable'], neverAnswer: ['pricing'] })).toBe(null)
    expect(runOfAuto({ ...OLD, paused: true, why: 'You interrupted' })).toBe(null)
    expect(runOfAuto({ ...OLD, heldUntil: T, why: 'Pacing' })).toBe(null)
    expect(runOfAuto({ ...OLD, waitingUntil: T, why: 'Waiting on a build' })).toBe(null)
    expect(runOfAuto({ ...OLD, ultra: { ...ULTRA, sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0 } })).toBe(null)
  })

  test('a stored run that has the machine state is that state', () => {
    const run = play([START, TURN])
    expect(runOfAuto(autoOfRun(run))).toEqual(run)
  })

  test('the machine state is the truth: view fields that differ from it do not lift a run', () => {
    const run = play([START, TURN])
    expect(runOfAuto({ ...autoOfRun(run), turns: 80, max: 80 })).toEqual(run)
    expect(runOfAuto({ ...autoOfRun(run), paused: true, why: 'x' })).toEqual(run)
  })

  test('a host reading it takes an idle run and says once that the stored one was dropped', () => {
    const said: string[] = []
    expect(runOfStored(OLD, t => said.push(t))).toEqual(idle())
    expect(said).toEqual([OLD_RUN_SAID])
    expect(OLD_RUN_SAID).toMatch(/older shape.*dropped.*\/pace auto or \/pace ultra/)
    const run = play([START, TURN])
    expect(runOfStored(autoOfRun(run), t => said.push(t))).toEqual(run)
    expect(runOfStored(null, t => said.push(t))).toEqual(idle())
    expect(said.length).toBe(1)
  })
})
