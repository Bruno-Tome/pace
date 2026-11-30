import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { HANDOFF_FILE, startPrompt } from '../core/run/auto.ts'
import { idle, markerEvents, ownerOf, rearm, step, turnEndOf, type Effect, type Run, type RunEvent } from '../core/run.ts'
import { CLAUDE_LADDER, gearOf } from '../core/pacing/gears.ts'
import type { Room } from '../core/pacing/throttle.ts'

const T = Date.UTC(2026, 10, 23, 12)
const MIN = 60_000

const room = (r: Partial<Room> = {}): Room => ({ headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '', ...r })
const STEPS: Step[] = [
  { text: 'Read the feed', state: 'done', section: 'A' },
  { text: 'Draw the band', state: 'now', section: 'A' },
  { text: 'Ship it', state: 'next', section: 'A' },
]

type In = Record<string, unknown> & { kind: string }
/** Plays events in order, each at T plus its own `+min`, against one room; the state at the end and the effects of the last */
function play(events: In[], r: Room = room(), from: Run = idle()) {
  let state = from
  let effects: Effect[] = []
  const all: Effect[] = []
  for (const e of events) {
    const out = step(state, { at: T + Number(e.min ?? 0) * MIN, ...e } as RunEvent, r)
    state = out.state
    effects = out.effects
    all.push(...effects)
  }
  return { state, effects, all }
}
const kinds = (fx: Effect[]) => fx.map(e => e.kind)
const sent = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send')
const answered = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'answer' }> => e.kind === 'answer').map(e => e.result)

const START = { kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }
const PACE_TURN = { kind: 'turn.start', owner: 'pace' }
const USER_TURN = { kind: 'turn.start', owner: 'user' }
const END = { kind: 'turn.end', why: 'answer', running: false }
const DONE_STEP = { kind: 'tool', call: { tool: 'pace_step_done', step: 2, evidence: 'ran it' }, steps: STEPS }
/** A run under way with a turn in flight that has made one pace call */
const under = () => play([START, PACE_TURN, DONE_STEP]).state

describe('the run, start and stop', () => {
  test('a start sends the first prompt, once the state is stored, and says so', () => {
    const { state, effects } = play([START])
    expect(kinds(effects)).toEqual(['store', 'toast', 'send'])
    expect(sent(effects)[0]!.prompt).toBe(startPrompt('PLAN.md'))
    expect(state.phase).toBe('running')
    expect(state.plan).toBe('PLAN.md')
    expect(state.max).toBe(40)
  })

  test('a start the plan refuses sends nothing and says what the plan lacks', () => {
    const { state, effects } = play([{ ...START, lacks: 'PLAN.md has no step left' }])
    expect(kinds(effects)).toEqual(['toast'])
    expect(JSON.stringify(effects)).toContain('PLAN.md has no step left')
    expect(state).toEqual(idle())
  })

  test('a start under a turn in flight sends nothing: the turn\'s end sends', () => {
    const a = play([USER_TURN, START])
    expect(sent(a.effects)).toEqual([])
    const b = play([END], room(), a.state)
    expect(sent(b.effects).length).toBe(1)
  })

  test('a stop ends the run: it takes back a prompt not yet out, cancels its timers and says so', () => {
    const { state, effects } = play([START, { kind: 'stop' }])
    expect(state).toEqual(idle())
    expect(kinds(effects)).toContain('disarm')
    expect(kinds(effects)).toContain('toast')
    const after = play([PACE_TURN, END], room(), state)
    expect(sent(after.effects)).toEqual([])
  })

  test('a stop kills the Check and the wait that were under way', () => {
    const { effects } = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 60 }], any: false }, steps: STEPS }, { kind: 'stop' }])
    expect(effects.some(e => e.kind === 'unpoll')).toBe(true)
  })
})

describe('the run, resume', () => {
  const paused = () => play([START, PACE_TURN, { kind: 'turn.end', why: 'interrupt', running: false }]).state

  test('a resume sends the next prompt and counts the turn', () => {
    const p = paused()
    expect(p.phase).toBe('paused')
    const { state, effects } = play([{ kind: 'resume', lacks: null }], room(), p)
    expect(state.phase).toBe('running')
    expect(state.turns).toBe(p.turns + 1)
    expect(sent(effects).length).toBe(1)
    expect(effects[0]!.kind).toBe('store')
  })

  test('a run that hit the cap gets more turns on resume', () => {
    const capped = play([{ ...START, max: 1 }, PACE_TURN, DONE_STEP, END]).state
    expect(capped.phase).toBe('paused')
    expect(capped.why).toContain('1 turns')
    expect(play([{ kind: 'resume', lacks: null }], room(), capped).state.max).toBeGreaterThan(1)
  })

  test('a resume whose plan has gone says so and sends nothing; with no run it says there is none', () => {
    const a = play([{ kind: 'resume', lacks: 'PLAN.md is gone' }], room(), paused())
    expect(sent(a.effects)).toEqual([])
    expect(JSON.stringify(a.effects)).toContain('PLAN.md is gone')
    const b = play([{ kind: 'resume', lacks: null }])
    expect(JSON.stringify(b.effects)).toContain('No run')
  })
})

describe('the tools, as events', () => {
  test('pace_step_done ticks the step in the plan file, counts progress and answers', () => {
    const { state, effects } = play([START, PACE_TURN, DONE_STEP])
    // The effect carries the evidence the model gave, for a host that keeps it (run.json says how a step is known to be done)
    expect(effects.find(e => e.kind === 'tick')).toEqual({ kind: 'tick', index: 1, evidence: 'ran it' })
    expect(answered(effects)[0]!.text).toContain('Ticked step 2')
    expect(state.turn).toEqual({ owner: 'pace', calls: 1, progressed: true, ticked: true })
    expect(state.done).toBe(2)
  })

  test('a step already ticked changes nothing and ticks nothing', () => {
    const { effects } = play([START, PACE_TURN, { ...DONE_STEP, call: { tool: 'pace_step_done', step: 1, evidence: 'x' } }])
    expect(effects.some(e => e.kind === 'tick')).toBe(false)
    expect(answered(effects)[0]!.text).toContain('already ticked')
  })

  test('a step the plan has not is refused with why, and ticks nothing', () => {
    const { effects } = play([START, PACE_TURN, { ...DONE_STEP, call: { tool: 'pace_step_done', step: 'Ship', evidence: 'x' } }, { ...DONE_STEP, call: { tool: 'pace_step_done', step: 'Nothing', evidence: 'x' } }])
    expect(effects.some(e => e.kind === 'tick')).toBe(false)
    expect(answered(effects)[0]!.ok).toBe(false)
  })

  test('the last step ticked finishes the run', () => {
    const last: Step[] = [{ ...STEPS[0]!, state: 'done' }, { ...STEPS[1]!, state: 'done' }, STEPS[2]!]
    const { state, effects } = play([START, PACE_TURN, { ...DONE_STEP, call: { tool: 'pace_step_done', step: 3, evidence: 'x' }, steps: last }])
    expect(state.phase).toBe('done')
    expect(JSON.stringify(effects.filter(e => e.kind === 'toast'))).toContain('Plan done')
  })

  test('pace_replan owes a review, and pace_room answers from the room and changes nothing', () => {
    const a = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_replan', why: 'a step is missing' }, steps: STEPS }])
    expect(a.state.reviews).toBe(1)
    const before = play([START, PACE_TURN]).state
    const b = play([{ kind: 'tool', call: { tool: 'pace_room' }, steps: STEPS }], room({ headroom: 'ease' }), before)
    expect(answered(b.effects)[0]!.text).toContain('Headroom: ease')
    expect(b.state.reviews).toBe(before.reviews)
  })

  test('pace_wait sets the one wait with a new id, arms its probes and answers; a second replaces it', () => {
    const wait = (items: unknown) => ({ kind: 'tool', call: { tool: 'pace_wait', items, any: false }, steps: STEPS })
    const a = play([START, PACE_TURN, wait([{ kind: 'process', pid: 9, max: 600 }])])
    expect(a.state.wait?.id).toBe('w1')
    expect(a.effects.find(e => e.kind === 'poll')).toMatchObject({ kind: 'poll', id: 'w1' })
    expect(answered(a.effects)[0]!.text).toContain('w1')
    const b = play([wait([{ kind: 'time', max: 60 }])], room(), a.state)
    expect(b.state.wait?.id).toBe('w2')
    expect(b.effects.find(e => e.kind === 'unpoll')).toEqual({ kind: 'unpoll', id: 'w1' })
  })

  test('pace_block parks the run on the task', () => {
    const { state, effects } = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_block', task: 't1', why: 'needs you' }, steps: STEPS }])
    expect(state.block).toEqual({ task: 't1', why: 'needs you' })
    expect(state.phase).toBe('parked')
    expect(answered(effects)[0]!.text).toContain('t1')
  })

  test('pace_goal is ultra pace\'s: auto mode refuses it', () => {
    const { effects } = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_goal', summary: 'done' }, steps: STEPS }])
    expect(answered(effects)[0]!.ok).toBe(false)
  })

  test('with no run on, a call is answered with how to start one', () => {
    const { state, effects } = play([{ kind: 'tool', call: { tool: 'pace_room' }, steps: STEPS }])
    expect(answered(effects)[0]!.text).toContain('/pace auto')
    expect(state).toEqual(idle())
  })
})

describe('the run, a turn ending', () => {
  test('a turn that made a pace call is spent: the next prompt goes out, the turn counted', () => {
    const { state, effects } = play([END], room(), under())
    expect(sent(effects)[0]!.prompt).toContain('Continue with the next unfinished step of PLAN.md')
    expect(state.turns).toBe(2)
    expect(state.stalls).toBe(0)
  })

  test('the prompt carries the room\'s notes', () => {
    expect(sent(play([END], room({ notes: ' The week is over pace.' }), under()).effects)[0]!.prompt).toContain('The week is over pace.')
  })

  test('a turn that made none is nudged once to say what it did, then read as no progress', () => {
    const quiet = play([START, PACE_TURN, END])
    expect(sent(quiet.effects)[0]!.prompt).toContain('pace tool')
    expect(quiet.state.turns).toBe(1)
    const again = play([PACE_TURN, END], room(), quiet.state)
    expect(again.state.stalls).toBe(2)
    expect(again.effects.find(e => e.kind === 'arm')).toEqual({ kind: 'arm', timer: 'stall', at: T + 5 * MIN })
    expect(sent(again.effects)).toEqual([])
  })

  test('a plan or handoff file that changed is progress, with no pace call', () => {
    const { effects } = play([START, PACE_TURN, { ...END, progressed: true }])
    expect(sent(effects)[0]!.prompt).toContain('Continue with the next unfinished step')
  })

  test('the stall wait doubles each time, to half an hour', () => {
    let s = play([START, PACE_TURN, END, PACE_TURN, END]).state
    const waits: number[] = []
    for (let i = 0; i < 5; i++) {
      const out = play([{ kind: 'timer', name: 'stall' }, PACE_TURN, END], room(), s)
      s = out.state
      const arm = out.all.find(e => e.kind === 'arm')
      if (arm?.kind === 'arm') waits.push((arm.at - T) / MIN)
    }
    expect(waits).toEqual([10, 20, 30, 30, 30])
  })

  test('a timer that fires after its cause is gone sends nothing: a pause outlives the stall and the hold it had', () => {
    const paused = play([{ kind: 'turn.end', why: 'interrupt', running: false }], room(), under()).state
    for (const name of ['hold', 'stall'] as const) expect(sent(play([{ kind: 'timer', name }], room(), paused).effects)).toEqual([])
  })

  test('a turn ended on an error is sent again after a back-off, and is no stall', () => {
    const { state, effects } = play([{ kind: 'turn.end', why: 'error', running: false }], room(), under())
    expect(sent(effects)).toEqual([])
    expect(effects.find(e => e.kind === 'arm')).toMatchObject({ timer: 'retry' })
    expect(state.stalls).toBe(0)
    expect(sent(play([{ kind: 'timer', name: 'retry' }], room(), state).effects).length).toBe(1)
  })

  test('an interrupt pauses the run until a resume', () => {
    const { state, effects } = play([{ kind: 'turn.end', why: 'interrupt', running: false }], room(), under())
    expect(state.phase).toBe('paused')
    expect(sent(effects)).toEqual([])
    expect(JSON.stringify(effects)).toContain('resume')
  })

  test('a turn the user typed is theirs: nothing is sent while it runs, it counts for nothing and lifts a block', () => {
    const blocked = play([{ kind: 'tool', call: { tool: 'pace_block', task: 't1', why: 'x' }, steps: STEPS }], room(), under()).state
    const afterEnd = play([END], room(), blocked)
    expect(sent(afterEnd.effects)).toEqual([])
    const typed = play([USER_TURN], room(), afterEnd.state)
    expect(typed.state.block).toBe(null)
    const done = play([END], room(), typed.state)
    expect(done.state.turns).toBe(afterEnd.state.turns + 1)
    expect(done.state.stalls).toBe(0)
    expect(sent(done.effects).length).toBe(1)
  })

  test('work still running, or a wait set, is no stall and sends nothing', () => {
    const running = play([{ ...END, running: true }], room(), play([START, PACE_TURN]).state)
    expect(sent(running.effects)).toEqual([])
    expect(running.state.stalls).toBe(0)
    const waiting = play([END], room(), play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 60 }], any: false }, steps: STEPS }]).state)
    expect(sent(waiting.effects)).toEqual([])
    expect(waiting.state.stalls).toBe(0)
  })

  test('a quota gassed out holds the run until its reset; the hold ends by its timer', () => {
    const hold = { kind: 'gassedOut' as const, until: T + 90 * MIN, why: 'Gassed out: the 5-hour window resets at 13:30' }
    const { state, effects } = play([END], room({ headroom: 'hold', hold }), under())
    expect(state.phase).toBe('held')
    expect(sent(effects)).toEqual([])
    expect(effects.find(e => e.kind === 'arm')).toEqual({ kind: 'arm', timer: 'hold', at: hold.until })
    const later = play([{ kind: 'timer', name: 'hold', min: 91 }], room(), state)
    expect(later.state.phase).toBe('running')
    expect(sent(later.effects).length).toBe(1)
  })

  test('a hold that is still there when its timer fires holds again', () => {
    const hold = { kind: 'pacing' as const, until: T + 100 * MIN, why: 'Pacing' }
    const held = play([END], room({ hold }), under()).state
    const out = play([{ kind: 'timer', name: 'hold' }], room({ hold }), held)
    expect(sent(out.effects)).toEqual([])
    expect(out.state.phase).toBe('held')
  })

  test('the turn cap pauses the run, saying how to get more', () => {
    const { state, effects } = play([END], room(), play([{ ...START, max: 1 }, PACE_TURN, DONE_STEP]).state)
    expect(state.phase).toBe('paused')
    expect(sent(effects)).toEqual([])
    expect(state.why).toContain('/pace auto resume')
  })

  test('a heavy context hands off: /clear, then a prompt that resumes from the handoff file', () => {
    const { effects } = play([END], room({ fill: 0.8, cache: { at: T, tokens: 400_000, window: 1_000_000, ttl: 300, secondsLeft: 100 } as unknown as Room['cache'] }), under())
    expect(sent(effects)[0]).toMatchObject({ clear: true })
    expect(sent(effects)[0]!.prompt).toContain(HANDOFF_FILE)
  })

  test('a cold, large context hands off too, and a cold small one does not', () => {
    const cache = (tokens: number) => ({ at: T, tokens, window: 1_000_000, ttl: 300, secondsLeft: 0 }) as unknown as Room['cache']
    expect(sent(play([END], room({ cache: cache(150_000) }), under()).effects)[0]).toMatchObject({ clear: true })
    expect(sent(play([END], room({ cache: cache(50_000) }), under()).effects)[0]!.clear).toBe(undefined)
  })

  test('a review owed is sent in place of the next step, once', () => {
    const owed = play([{ kind: 'tool', call: { tool: 'pace_replan', why: 'a step is missing' }, steps: STEPS }], room(), under()).state
    const out = play([END], room(), owed)
    expect(sent(out.effects)[0]!.prompt).toContain('Review the plan in PLAN.md')
    expect(out.state.reviews).toBe(0)
  })
})

describe('the run, a wait ending', () => {
  const waiting = (any = false) => play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'process', pid: 9, max: 600 }, { kind: 'file', path: 'a', max: 600 }], any }, steps: STEPS }, END]).state

  test('the wait clears when all its items do, and one prompt says so', () => {
    const w = waiting()
    const one = play([{ kind: 'wait.item', id: 'w1', index: 0, text: 'process 9 is gone' }], room(), w)
    expect(sent(one.effects)).toEqual([])
    const two = play([{ kind: 'wait.item', id: 'w1', index: 1, text: 'a is there' }], room(), one.state)
    expect(sent(two.effects).length).toBe(1)
    expect(sent(two.effects)[0]!.prompt).toContain('process 9 is gone')
    expect(sent(two.effects)[0]!.prompt).toContain('a is there')
    expect(two.state.wait).toBe(null)
    expect(two.effects.find(e => e.kind === 'unpoll')).toEqual({ kind: 'unpoll', id: 'w1' })
  })

  test('with any, the first item clears it; an item that timed out says so', () => {
    const out = play([{ kind: 'wait.item', id: 'w1', index: 1, text: 'a', timedOut: true }], room(), waiting(true))
    expect(sent(out.effects)[0]!.prompt).toContain('timed out')
  })

  test('a wake from a wait that was replaced or cleared is dropped, by id', () => {
    const replaced = play([{ kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 60 }], any: false }, steps: STEPS }], room(), waiting()).state
    const stale = play([{ kind: 'wait.item', id: 'w1', index: 0, text: 'late' }], room(), replaced)
    expect(stale.effects).toEqual([])
    expect(stale.state).toEqual(replaced)
  })

  test('a wake while a turn is under way is held to the turn\'s end, and sent once', () => {
    const mid = play([PACE_TURN, { kind: 'wait.item', id: 'w1', index: 0, text: 'x' }, { kind: 'wait.item', id: 'w1', index: 1, text: 'y' }], room(), waiting())
    expect(sent(mid.all)).toEqual([])
    const end = play([END], room(), mid.state)
    expect(sent(end.effects).length).toBe(1)
    expect(sent(end.effects)[0]!.prompt).toContain('x')
  })
})

describe('the run, the rest', () => {
  test('a compaction changes nothing: the run resumes from its state', () => {
    const s = under()
    const { state, effects } = play([{ kind: 'compaction' }], room(), s)
    expect(state).toEqual(s)
    expect(effects).toEqual([])
  })

  test('a Check finishing with none under way changes nothing', () => {
    const s = under()
    const { state, effects } = play([{ kind: 'check.finished', result: 'pass', revision: 1, current: 1, allTicked: true }], room(), s)
    expect(state).toEqual(s)
    expect(effects).toEqual([])
  })

  test('a state that changes is stored before the effects that follow it; one that does not is not', () => {
    expect(play([START]).effects[0]!.kind).toBe('store')
    expect(kinds(play([{ kind: 'compaction' }], room(), under()).effects)).not.toContain('store')
  })

  test('the state reads back equal through JSON, and carries a version', () => {
    const s = play([START, PACE_TURN, DONE_STEP]).state
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
    expect(s.v).toBe(1)
  })

  test('a field a transition did not change is kept: burst, ignore and what auto mode was not to answer', () => {
    const s = play([{ ...START, burst: true, ignore: ['fable'], neverAnswer: ['pricing'] }, PACE_TURN, DONE_STEP, END]).state
    expect(s.burst).toBe(true)
    expect(s.ignore).toEqual(['fable'])
    expect(s.neverAnswer).toEqual(['pricing'])
  })
})

describe('who started a turn, and why one ended', () => {
  test('the owner is read from prompt.submit\'s origin kind: the user\'s own are theirs, pace\'s own are its, the rest are neither', () => {
    expect(ownerOf({ kind: 'composer' })).toBe('user')
    expect(ownerOf({ kind: 'bridge' })).toBe('user')
    expect(ownerOf({ kind: 'plugin', name: 'pace' }, 'pace')).toBe('pace')
    for (const kind of ['task-notification', 'scheduled-trigger', 'peer', 'sdk', 'auto-continuation', 'unclassified', 'channel']) expect(ownerOf({ kind })).toBe('other')
    expect(ownerOf({ kind: 'plugin', name: 'other-plugin' }, 'pace')).toBe('other')
    expect(ownerOf(undefined)).toBe('other')
  })

  test('a turn\'s reason maps to how it ended: aborted is the interrupt, an error stays one, a refusal is an answer', () => {
    expect(turnEndOf('answer')).toBe('answer')
    expect(turnEndOf('aborted')).toBe('interrupt')
    expect(turnEndOf('error')).toBe('error')
    expect(turnEndOf('refusal')).toBe('answer')
  })

  test('a turn another source started (a task\'s answer, a schedule) is no one\'s to count: no stall, and pace sends after it', () => {
    const s = under()
    const other = play([{ kind: 'turn.start', owner: 'other' }, END], room(), s)
    expect(other.state.stalls).toBe(0)
    expect(sent(other.effects).length).toBe(1)
  })
})

describe('the run, a start that replaces one, burst and ignore', () => {
  test('a start over a run under way takes back its prompt, its wait and its Check, and says it replaced it', () => {
    const waiting = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 60 }], any: false }, steps: STEPS }, END]).state
    const out = play([{ ...START, plan: 'OTHER.md' }], room(), waiting)
    expect(kinds(out.effects)).toContain('unpoll')
    expect(kinds(out.effects)).toContain('disarm')
    expect(JSON.stringify(out.effects)).toContain('Auto mode on: works through OTHER.md')
    expect(out.state.plan).toBe('OTHER.md')
    expect(out.state.wait).toBe(null)
    const fresh = play([START]).state
    expect(play([{ ...START, plan: 'OTHER.md' }], room(), fresh).effects.some(e => e.kind === 'recall')).toBe(true)
    expect(play([{ kind: 'stop' }], room(), fresh).effects.some(e => e.kind === 'recall')).toBe(true)
  })

  test('burst on and off are events: the run keeps it, and says so', () => {
    const on = play([{ kind: 'burst', on: true }], room(), under())
    expect(on.state.burst).toBe(true)
    expect(JSON.stringify(on.effects)).toContain('Burst on')
    const off = play([{ kind: 'burst', on: false }], room(), on.state)
    expect(off.state.burst).toBe(undefined)
  })

  test('ignoring a model\'s week, and counting it again, are events; a model is listed once, in lower case', () => {
    const a = play([{ kind: 'ignore', model: 'Fable', on: true }, { kind: 'ignore', model: 'fable', on: true }], room(), under())
    expect(a.state.ignore).toEqual(['fable'])
    expect(JSON.stringify(a.effects)).toContain('fable')
    const b = play([{ kind: 'ignore', model: 'fable', on: false }], room(), a.state)
    expect(b.state.ignore).toBe(undefined)
  })

  test('burst and ignore with no run on say so and change nothing', () => {
    for (const e of [{ kind: 'burst', on: true }, { kind: 'ignore', model: 'fable', on: true }]) {
      const out = play([e], room())
      expect(out.state).toEqual(idle())
      expect(JSON.stringify(out.effects)).toContain('No run')
    }
  })
})

// Ultra pace's rules, through the same machine
const GEAR = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false } as const
const ULTRA = { goal: 'pace ships.', check: 'npm test', models: { floor: 'sonnet', ceiling: 'opus' }, gear: GEAR, phase: 'work' as const }
const U_START = { ...START, ultra: ULTRA }
const TICK = (n: number, steps: Step[] = STEPS) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: n, evidence: 'x' }, steps })
/** A turn that ticked a step, then ended */
const worked = (...extra: In[]) => [PACE_TURN, TICK(2), { ...END, steps: STEPS }, ...extra]
const ultraRun = (...events: In[]) => play([U_START, ...events])

describe('ultra pace, start and work', () => {
  test('a start with no steps yet plans first; one with steps works', () => {
    expect(sent(play([{ ...START, ultra: { ...ULTRA, phase: 'plan' } }]).effects)[0]!.prompt).toContain('check that its steps reach')
    const a = play([U_START])
    expect(sent(a.effects)[0]!.prompt).toContain('Work toward the goal in PLAN.md')
    expect(sent(a.effects)[0]!.prompt).toContain('Pace allows 2 subagents on sonnet')
    expect(a.state.mode).toBe('ultra')
    expect(a.state.ultra!.goal).toBe('pace ships.')
  })

  test('a start of one mode stops the other\'s run first, and says so', () => {
    const out = play([{ ...START, plan: 'OTHER.md' }], room(), play([U_START]).state)
    expect(JSON.stringify(out.effects)).toContain('Ultra pace stopped. Auto mode on: works through OTHER.md')
    expect(out.state.mode).toBe('auto')
    expect(out.state.ultra).toBe(undefined)
    expect(JSON.stringify(play([U_START], room(), play([START]).state).effects)).toContain('Auto mode stopped. Ultra pace on: works toward the goal in PLAN.md')
  })

  test('a turn that ticked a step goes on to the next, at the gear the room allows', () => {
    const out = ultraRun(...worked())
    expect(sent(out.effects)[0]!.prompt).toContain('Work toward the goal')
    expect(out.state.ultra!.phase).toBe('work')
    expect(out.state.ultra!.sinceReview).toBe(1)
  })

  test('a step ticked in ultra pace does not end the run: the goal does', () => {
    const last: Step[] = [{ ...STEPS[0]!, state: 'done' }, { ...STEPS[1]!, state: 'done' }, STEPS[2]!]
    const out = ultraRun(PACE_TURN, TICK(3, last))
    expect(out.state.phase).not.toBe('done')
  })
})

describe('ultra pace, reviews', () => {
  test('a review comes after every five steps, then the count starts over', () => {
    let s = play([U_START]).state
    const phases: string[] = []
    for (let i = 0; i < 6; i++) {
      const out = play([PACE_TURN, TICK(2), { ...END, steps: STEPS }], room(), s)
      s = out.state
      phases.push(s.ultra!.phase)
    }
    expect(phases).toEqual(['work', 'work', 'work', 'work', 'review', 'work'])
    expect(s.ultra!.sinceReview).toBe(0)
  })

  test('pace_replan owes a review, in the next prompt, with its why', () => {
    const out = play([PACE_TURN, { kind: 'tool', call: { tool: 'pace_replan', why: 'a step is missing' }, steps: STEPS }, END], room(), play([U_START]).state)
    expect(sent(out.effects)[0]!.prompt).toContain('Review the plan in PLAN.md against its goal')
    expect(out.state.ultra!.phase).toBe('review')
    expect(out.state.reviews).toBe(0)
  })

  test('a review owed while a hold or a wait stands is carried until pace prompts again', () => {
    const hold = { kind: 'pacing' as const, until: T + 15 * MIN, why: 'Pacing' }
    const held = play([PACE_TURN, { kind: 'tool', call: { tool: 'pace_replan', why: 'x' }, steps: STEPS }, END], room({ hold }), play([U_START]).state)
    expect(sent(held.effects)).toEqual([])
    expect(held.state.reviews).toBe(1)
    const later = play([{ kind: 'timer', name: 'hold' }], room(), held.state)
    expect(sent(later.effects)[0]!.prompt).toContain('Review the plan')
  })

  test('three reviews in a row with no new step done stop the run as stuck', () => {
    let s = play([U_START]).state
    const replan = { kind: 'tool', call: { tool: 'pace_replan', why: 'x' }, steps: STEPS }
    let last: Effect[] = []
    for (let i = 0; i < 3; i++) {
      const out = play([PACE_TURN, replan, END], room(), s)
      s = out.state
      last = out.effects
    }
    expect(s.phase).toBe('paused')
    expect(s.why).toContain('3 reviews in a row')
    expect(sent(last)).toEqual([])
  })

  test('a quiet turn past the nudge owes a review, and the stall wait carries it', () => {
    const out = ultraRun(PACE_TURN, END, PACE_TURN, END)
    expect(out.state.reviews).toBe(1)
    expect(out.state.due!.reason).toContain('no progress')
    expect(out.effects.find(e => e.kind === 'arm')).toMatchObject({ timer: 'stall' })
  })
})

describe('ultra pace, the goal and its Check', () => {
  const GOAL = (revision = 1) => ({ kind: 'tool', call: { tool: 'pace_goal', summary: 'all ticked' }, steps: STEPS, revision })
  const claimed = () => play([U_START, PACE_TURN, GOAL(), END]).state
  const finished = (over: Record<string, unknown>, s: Run = claimed()) => play([{ kind: 'check.finished', result: 'pass', revision: 1, current: 1, allTicked: true, ...over }], room(), s)

  test('pace_goal starts the Check on the plan\'s revision, and answers', () => {
    const out = play([U_START, PACE_TURN, GOAL(4)])
    expect(out.effects.find(e => e.kind === 'check')).toEqual({ kind: 'check', revision: 4 })
    expect(out.state.check).toEqual({ revision: 4 })
    expect(answered(out.effects)[0]!.text).toContain('Check')
  })

  test('a claim while the Check runs is refused', () => {
    expect(answered(play([GOAL()], room(), claimed()).effects)[0]!.ok).toBe(false)
  })

  test('a pass on the current revision with every step ticked is the goal reached: the closing report is the last prompt', () => {
    const out = finished({})
    expect(out.state.phase).toBe('done')
    expect(sent(out.effects)[0]!.prompt).toContain('closing report')
    expect(JSON.stringify(out.effects)).toContain('Goal reached')
  })

  test('a pass for a plan that changed since it started is stale: run again, never taken for done', () => {
    const out = finished({ revision: 1, current: 2 })
    expect(out.state.phase).not.toBe('done')
    expect(out.effects.find(e => e.kind === 'check')).toEqual({ kind: 'check', revision: 2 })
    expect(out.state.check).toEqual({ revision: 2 })
  })

  test('a pass on the plan as it stands is the goal reached, whatever steps are left: the plan\'s own Check says the goal holds', () => {
    const out = finished({ allTicked: false })
    expect(out.state.phase).toBe('done')
    expect(sent(out.effects)[0]!.prompt).toContain('closing report')
  })

  test('a failure, a timeout and a Check that could not start each owe a review that says which, with the output', () => {
    const fail = finished({ result: 'fail', output: 'FAIL 3 tests' })
    expect(sent(fail.effects)[0]!.prompt).toContain('the goal\'s check failed')
    expect(sent(fail.effects)[0]!.prompt).toContain('FAIL 3 tests')
    expect(sent(finished({ result: 'timeout' }).effects)[0]!.prompt).toContain('timed out')
    expect(sent(finished({ result: 'unstarted' }).effects)[0]!.prompt).toContain('could not start')
  })

  test('three failed checks in a row stop the run', () => {
    let s = claimed()
    let out = finished({ result: 'fail', output: 'a\nlast words' }, s)
    for (let i = 0; i < 2; i++) {
      s = play([PACE_TURN, GOAL(), ], room(), out.state).state
      out = finished({ result: 'fail', output: 'a\nlast words' }, s)
    }
    expect(out.state.phase).toBe('paused')
    expect(out.state.why).toContain('failed 3 times in a row: last words')
  })

  test('each finished Check is kept by id: its last run on the plan it ran on, how many runs, and how many ended the same way in a row', () => {
    const one = finished({ result: 'fail', output: 'FAIL 3' })
    expect(one.state.checks).toEqual({ goal: { last: { result: 'fail', revision: 1, ticks: 1, attempt: 1, at: T, output: 'FAIL 3' }, running: null, runs: 1, streak: 1 } })
    expect(one.state.ultra!.checkFails).toBe(1)
    const two = finished({ result: 'fail', output: 'FAIL 2' }, play([PACE_TURN, GOAL()], room(), one.state).state)
    expect(two.state.checks!.goal).toMatchObject({ runs: 2, streak: 2 })
    expect(two.state.ultra!.checkFails).toBe(2)
    const other = finished({ result: 'timeout' }, play([PACE_TURN, GOAL()], room(), two.state).state)
    expect(other.state.checks!.goal).toMatchObject({ runs: 3, streak: 1 })
    expect(JSON.parse(JSON.stringify(other.state)).checks).toEqual(other.state.checks)
  })

  test('three timeouts in a row stop the run, saying so, and two that could not start do the same', () => {
    const times = (result: string, n: number) => {
      let out = finished({ result, output: 'a\nthe end' })
      for (let i = 1; i < n; i++) out = finished({ result, output: 'a\nthe end' }, play([PACE_TURN, GOAL()], room(), out.state).state)
      return out
    }
    const slow = times('timeout', 3)
    expect(slow.state.phase).toBe('paused')
    expect(slow.state.why).toContain('timed out 3 times in a row: the end')
    expect(times('timeout', 2).state.phase).not.toBe('paused')
    const dead = times('unstarted', 2)
    expect(dead.state.phase).toBe('paused')
    expect(dead.state.why).toContain('could not start 2 times in a row: the end')
  })

  test('a failure on a plan that has changed since is no verdict on this one: the Check runs again, with no review', () => {
    const out = finished({ result: 'fail', revision: 1, current: 2, output: 'FAIL' })
    expect(out.effects.find(e => e.kind === 'check')).toEqual({ kind: 'check', revision: 2 })
    expect(out.state.check).toEqual({ revision: 2 })
    expect(out.state.reviews).toBe(claimed().reviews)
    expect(sent(out.effects)).toEqual([])
  })

  test('a claim after the run was parked on the Check starts it again: asking lifts the park', () => {
    let out = finished({ result: 'fail', output: 'a\nlast words' })
    for (let i = 0; i < 2; i++) out = finished({ result: 'fail', output: 'a\nlast words' }, play([PACE_TURN, GOAL()], room(), out.state).state)
    expect(out.state.phase).toBe('paused')
    const again = play([GOAL(5)], room(), { ...out.state, phase: 'running', turn: { owner: 'pace', calls: 0, progressed: false } })
    expect(again.effects.find(e => e.kind === 'check')).toEqual({ kind: 'check', revision: 5 })
  })

  test('the closing report names the Check and how it ended', () => {
    const out = finished({})
    expect(sent(out.effects)[0]!.prompt).toContain('The checks at the end: goal passed.')
  })

  test('with no Check, the claim is verified first, and a second claim ends the run', () => {
    const noCheck = { ...U_START, ultra: { ...ULTRA, check: null } }
    const a = play([noCheck, PACE_TURN, GOAL(), END])
    expect(sent(a.effects)[0]!.prompt).toContain('Verify the goal in PLAN.md')
    expect(a.state.ultra!.phase).toBe('verify')
    const b = play([PACE_TURN, GOAL()], room(), a.state)
    expect(b.state.phase).toBe('done')
    // The claim was made in a turn: the closing report goes once it has ended, and only once
    expect(sent(b.effects)).toEqual([])
    const c = play([END], room(), b.state)
    expect(sent(c.effects)[0]!.prompt).toContain('closing report')
    expect(sent(play([END, PACE_TURN, END], room(), c.state).effects)).toEqual([])
  })
})

describe('ultra pace, the gear and the fan-out', () => {
  test('the gear climbs one notch after two decisions that point to it, never past the room', () => {
    const push = room({ headroom: 'push' })
    const lowGear = { ...GEAR, subagents: 1, effort: 'medium' as const }
    let s = play([{ ...START, ultra: { ...ULTRA, gear: lowGear } }]).state
    const efforts: string[] = []
    for (let i = 0; i < 4; i++) {
      s = play([PACE_TURN, TICK(2), { ...END, steps: STEPS }], push, s).state
      efforts.push(s.ultra!.gear.effort)
    }
    expect(new Set(efforts).size).toBeGreaterThan(1)
    expect(s.ultra!.headroomStreak).toBeGreaterThanOrEqual(0)
  })

  test('a gear note says what subagents the gear allows, in each prompt', () => {
    expect(sent(ultraRun(...worked()).effects)[0]!.prompt).toContain('Pace allows')
  })

  const PAR: Step[] = [{ text: 'Read', state: 'done', section: 'A' }, { text: 'Left', state: 'now', section: 'A' }, { text: 'Right', state: 'next', section: 'A', parallel: true }, { text: 'Third', state: 'next', section: 'A', parallel: true }]
  const AFTER: Step[] = PAR.map(x => (x.text === 'Left' ? { ...x, state: 'done' as const } : x))
  const fan = gearOf('push', CLAUDE_LADDER, { ...ULTRA.models, model: 'opus', effort: 'high' })

  test('a step ticked with parallel steps ahead and room to fan out sends subagents out, and waits for their reports', () => {
    const s = play([{ ...START, ultra: { ...ULTRA, gear: fan } }]).state
    const out = play([PACE_TURN, TICK(2, PAR), { ...END, steps: AFTER }], room({ headroom: 'push', gear: fan, subagents: 3 }), s)
    expect(out.effects.find(e => e.kind === 'fanout')).toEqual({ kind: 'fanout', steps: ['Right', 'Third'] })
    expect(sent(out.effects)).toEqual([])
    expect(out.state.ultra!.phase).toBe('fanout')
  })

  test('a fan-out whose subagents started with no ids is still waiting: they report through the check-in', () => {
    const s0 = play([{ ...START, ultra: { ...ULTRA, gear: fan } }]).state
    const out = play([PACE_TURN, TICK(2, PAR), { ...END, steps: AFTER }, { kind: 'agents', ids: [], started: ['Right', 'Third'] }], room({ headroom: 'push', gear: fan, subagents: 3 }), s0)
    expect(sent(out.effects)).toEqual([])
    expect(out.state.ultra!.fanout!.steps).toEqual(['Right', 'Third'])
  })

  test('a fan-out that started no subagent has nothing to wait for: the main thread goes on', () => {
    const s0 = play([{ ...START, ultra: { ...ULTRA, gear: fan } }]).state
    const out = play([PACE_TURN, TICK(2, PAR), { ...END, steps: AFTER }, { kind: 'agents', ids: [] }], room({ headroom: 'push', gear: fan, subagents: 3 }), s0)
    expect(sent(out.effects)[0]!.prompt).toContain('Integrate the subagents')
  })

  test('the integrate turn comes when the last subagent has reported, not before', () => {
    const s0 = play([{ ...START, ultra: { ...ULTRA, gear: fan } }]).state
    const out = play([PACE_TURN, TICK(2, PAR), { ...END, steps: AFTER }, { kind: 'agents', ids: ['a1', 'a2'] }], room({ headroom: 'push', gear: fan, subagents: 3 }), s0)
    const one = play([{ kind: 'report', agentId: 'a1' }], room(), out.state)
    expect(sent(one.effects)).toEqual([])
    const stranger = play([{ kind: 'report', agentId: 'zz' }], room(), one.state)
    expect(stranger.effects).toEqual([])
    const two = play([{ kind: 'report', agentId: 'a2' }], room(), one.state)
    expect(sent(two.effects)[0]!.prompt).toContain('Integrate the subagents')
    expect(two.state.ultra!.fanout).toBe(undefined)
  })
})

describe('a run read back after an unload: what is armed again', () => {
  const waiting = () => play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'process', pid: 9, max: 600 }, { kind: 'file', path: 'a', max: 120 }], any: false }, steps: STEPS }, END]).state

  test('a wait is armed again with what is left of each item\'s maximum', () => {
    const { effects, events } = rearm(waiting(), T + 100_000)
    expect(events).toEqual([])
    const poll = effects.find(e => e.kind === 'poll')
    expect(poll).toMatchObject({ kind: 'poll', id: 'w1' })
    expect(JSON.stringify(poll)).toContain('"max":500')
    expect(JSON.stringify(poll)).toContain('"max":20')
  })

  test('an item past its maximum times out at once, and one that is not is polled', () => {
    const { effects, events } = rearm(waiting(), T + 200_000)
    expect(events.length).toBe(1)
    expect(events[0]).toMatchObject({ kind: 'wait.item', id: 'w1', index: 1, timedOut: true })
    expect(JSON.stringify(effects.find(e => e.kind === 'poll'))).toContain('"pid":9')
  })

  test('every item past its maximum times them all out, with nothing polled', () => {
    const { effects, events } = rearm(waiting(), T + 700_000)
    expect(events.map(e => e.kind === 'wait.item' && e.index)).toEqual([0, 1])
    expect(effects.some(e => e.kind === 'poll')).toBe(false)
  })

  test('a time that ends by the clock is over, not timed out', () => {
    const s = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 60 }], any: false }, steps: STEPS }, END]).state
    const { events } = rearm(s, T + 61_000)
    expect(events[0]).toMatchObject({ index: 0 })
    expect((events[0] as { timedOut?: boolean }).timedOut).toBe(undefined)
  })

  test('an item that had cleared is not waited on again', () => {
    const w = waiting()
    const cleared = step(w, { at: T + 1, kind: 'wait.item', id: 'w1', index: 0, text: 'gone' }, room()).state
    const { effects } = rearm(cleared, T + 10_000)
    expect(JSON.stringify(effects.find(e => e.kind === 'poll'))).not.toContain('"pid":9')
  })

  test('a Check under way is run again, and a hold is armed again for when it ends', () => {
    const claimed = play([{ ...START, ultra: ULTRA }, PACE_TURN, { kind: 'tool', call: { tool: 'pace_goal', summary: 's' }, steps: STEPS, revision: 3 }, END]).state
    expect(rearm(claimed, T + 5000).effects.some(e => e.kind === 'check' && e.revision === 3)).toBe(true)
    const held = play([END], room({ hold: { kind: 'pacing', until: T + 900_000, why: 'Pacing' } }), under()).state
    expect(rearm(held, T + 5000).effects.some(e => e.kind === 'arm' && e.timer === 'hold' && e.at === T + 900_000)).toBe(true)
  })

  test('a run with nothing under way, or no run, arms nothing', () => {
    expect(rearm(under(), T)).toEqual({ effects: [], events: [] })
    expect(rearm(idle(), T)).toEqual({ effects: [], events: [] })
  })
})

describe('the PACE: markers, as the events they stand for', () => {
  /** The events a turn's answer makes, played on a run with its turn started */
  const answer = (text: string, mode: 'auto' | 'ultra' = 'auto', over: Partial<Parameters<typeof markerEvents>[1]> = {}) => {
    const s = play([mode === 'ultra' ? U_START : START, PACE_TURN]).state
    const events = markerEvents(text, { at: T, steps: STEPS, mode, ...over })
    return { events, ...play(events as unknown as In[], room(), s) }
  }

  test('NEXT is a turn that made progress: the next prompt goes out', () => {
    const out = answer('Done with the band.\nPACE: NEXT')
    expect(sent(out.effects)[0]!.prompt).toContain('Continue with the next unfinished step')
    expect(out.state.stalls).toBe(0)
  })

  test('the last marker line is the one that counts', () => {
    const out = answer('PACE: BLOCKED early\nmore work\nPACE: NEXT')
    expect(out.state.block).toBe(null)
  })

  test('DONE ends an auto mode run: the plan is done', () => {
    const out = answer('All steps ticked.\nPACE: DONE')
    expect(out.state.phase).toBe('done')
    expect(JSON.stringify(out.all)).toContain('Plan done: PLAN.md')
  })

  test('BLOCKED ends the run, saying why, as the markers always did; no prompt goes out', () => {
    const out = answer('PACE: BLOCKED need the API key')
    expect(out.state.phase).toBe('done')
    expect(JSON.stringify(out.all)).toContain('Auto mode off. Blocked: need the API key')
    expect(sent(out.all)).toEqual([])
  })

  test('a turn that ends on a question is blocked on it, as markerOf has it', () => {
    const out = answer('I looked at both.\nWhich one do you want?')
    expect(JSON.stringify(out.all)).toContain('Blocked: Claude is waiting on you: Which one do you want?')
  })

  test('WAITING is a turn ended with work running: nothing is sent, and it is no stall', () => {
    const out = answer('Started the build.\nPACE: WAITING the build')
    expect(sent(out.all)).toEqual([])
    expect(out.state.stalls).toBe(0)
    expect(out.state.phase).toBe('waiting')
  })

  test('no marker is a turn with no pace call: nudged once to say what it did', () => {
    const out = answer('Did some work.')
    expect(sent(out.effects)[0]!.prompt).toContain('pace tool')
  })

  test('REPLAN in ultra pace owes a review with its reason; in auto mode it is read as NEXT', () => {
    const u = answer('PACE: REPLAN the plan misses the docs', 'ultra')
    expect(sent(u.effects)[0]!.prompt).toContain('the plan misses the docs')
    expect(u.state.ultra!.phase).toBe('review')
    const a = answer('PACE: REPLAN the plan misses the docs')
    expect(sent(a.effects)[0]!.prompt).toContain('Continue with the next unfinished step')
  })

  test('GOAL in ultra pace claims the goal: the Check starts; with none, the claim is verified first', () => {
    const withCheck = answer('PACE: GOAL', 'ultra', { revision: 5 })
    expect(withCheck.all.some(e => e.kind === 'check' && e.revision === 5)).toBe(true)
    const noCheck = play([{ ...START, ultra: { ...ULTRA, check: null } }, PACE_TURN]).state
    const out = play(markerEvents('PACE: DONE', { at: T, steps: STEPS, mode: 'ultra' }) as unknown as In[], room(), noCheck)
    expect(sent(out.effects)[0]!.prompt).toContain('Verify the goal')
  })

  test('GOAL in auto mode is read as NEXT', () => {
    expect(sent(answer('PACE: GOAL').effects)[0]!.prompt).toContain('Continue with the next unfinished step')
  })

  test('a turn that ended on an error or an interrupt is those, whatever the answer said', () => {
    expect(markerEvents('PACE: DONE', { at: T, steps: STEPS, mode: 'auto', why: 'error' })).toEqual([{ at: T, kind: 'turn.end', why: 'error', running: false }])
    const out = answer('PACE: NEXT', 'auto', { why: 'interrupt' })
    expect(out.state.phase).toBe('paused')
  })

  test('the done event ends a run that has not ended itself, once', () => {
    const out = play([{ kind: 'done', why: 'Plan done: PLAN.md' }], room(), under())
    expect(out.state.phase).toBe('done')
    expect(play([{ kind: 'done', why: 'again' }], room(), out.state).effects).toEqual([])
  })
})

describe('turns the run did not start, work left running, and what a hold or a resume gives up', () => {
  test('a turn that is not pace\'s own, ended with work still running, sends nothing', () => {
    const s = play([START]).state
    const out = play([{ kind: 'turn.start', owner: 'other' }, { ...END, running: true }], room(), s)
    expect(sent(out.effects)).toEqual([])
    expect(out.state.phase).toBe('waiting')
  })

  test('work still running is checked in on after fifteen minutes, in case it hung: the check-in sends the next prompt', () => {
    const waiting = play([START, PACE_TURN, { ...END, running: true, waitingOn: 'the test run' }])
    expect(waiting.effects.find(e => e.kind === 'arm')).toEqual({ kind: 'arm', timer: 'stall', at: T + 15 * MIN })
    expect(waiting.state.why).toBe('Waiting on the test run')
    expect(JSON.stringify(waiting.effects.filter(e => e.kind === 'toast'))).toContain('sends nothing until')
    const later = play([{ kind: 'timer', name: 'stall', min: 15 }], room(), waiting.state)
    expect(sent(later.effects).length).toBe(1)
  })

  test('ticked steps changed with no revision logged owe a review that names them', () => {
    const out = play([PACE_TURN, { ...END, progressed: true, lock: ['Read the feed'] }], room(), play([U_START]).state)
    expect(sent(out.effects)[0]!.prompt).toContain('Review the plan')
    expect(sent(out.effects)[0]!.prompt).toContain('Read the feed')
  })

  test('a turn the host says ticked a step (a model that edits the plan itself) counts as one: it resets the quiet reviews and can fan out', () => {
    const fan = gearOf('push', CLAUDE_LADDER, { ...ULTRA.models, model: 'opus', effort: 'high' })
    const PARALLEL: Step[] = [{ text: 'Read', state: 'done', section: 'A' }, { text: 'Right', state: 'next', section: 'A', parallel: true }, { text: 'Third', state: 'next', section: 'A', parallel: true }]
    const s0 = play([{ ...START, ultra: { ...ULTRA, gear: fan } }]).state
    const out = play([PACE_TURN, { ...END, ticked: true, progressed: true, steps: PARALLEL }], room({ headroom: 'push', gear: fan, subagents: 3 }), s0)
    expect(out.effects.some(e => e.kind === 'fanout')).toBe(true)
    const quiet = play([PACE_TURN, { ...END, progressed: true, steps: PARALLEL }], room({ headroom: 'push', gear: fan, subagents: 3 }), s0)
    expect(quiet.effects.some(e => e.kind === 'fanout')).toBe(false)
  })

  test('the plan prompt goes once: after the plan turn the run works', () => {
    const s0 = play([{ ...START, ultra: { ...ULTRA, phase: 'plan' } }])
    expect(sent(s0.effects)[0]!.prompt).toContain('check that its steps reach')
    const out = play([PACE_TURN, { ...END, progressed: true }], room(), s0.state)
    expect(sent(out.effects)[0]!.prompt).toContain('Work toward the goal')
    expect(out.state.ultra!.phase).toBe('work')
  })

  test('burst on ends a pacing hold at once, and the run goes on; a gassed-out hold stays', () => {
    const pacing = { kind: 'pacing' as const, until: T + 15 * MIN, why: 'Pacing: at this rate' }
    const held = play([END], room({ hold: pacing }), under()).state
    const out = play([{ kind: 'burst', on: true }], room(), held)
    expect(sent(out.effects).length).toBe(1)
    expect(out.effects.some(e => e.kind === 'disarm' && e.timer === 'hold')).toBe(true)
    const gassed = play([END], room({ hold: { kind: 'gassedOut', until: T + 60 * MIN, why: 'Gassed out' } }), under()).state
    expect(sent(play([{ kind: 'burst', on: true }], room(), gassed).effects)).toEqual([])
  })

  test('ignoring a week ends any hold at once, to be decided again without it', () => {
    const held = play([END], room({ hold: { kind: 'gassedOut', until: T + 60 * MIN, why: 'Gassed out: Week · Fable' } }), under()).state
    const out = play([{ kind: 'ignore', model: 'fable', on: true }], room(), held)
    expect(sent(out.effects).length).toBe(1)
  })

  test('a resume while ultra pace waits on its fan-out integrates what the subagents did', () => {
    const fan = gearOf('push', CLAUDE_LADDER, { ...ULTRA.models, model: 'opus', effort: 'high' })
    const PAR2: Step[] = [{ text: 'Read', state: 'done', section: 'A' }, { text: 'Right', state: 'next', section: 'A', parallel: true }]
    const s0 = play([{ ...START, ultra: { ...ULTRA, gear: fan } }]).state
    const waiting = play([PACE_TURN, { ...END, ticked: true, progressed: true, steps: PAR2 }, { kind: 'agents', ids: ['a1'], started: ['Right'] }], room({ headroom: 'push', gear: fan, subagents: 3 }), s0).state
    expect(waiting.ultra!.phase).toBe('fanout')
    const out = play([{ kind: 'resume', lacks: null }], room(), waiting)
    expect(sent(out.effects)[0]!.prompt).toContain('Integrate the subagents')
  })
})

describe('ultra pace, what its own decision tests held (ported from tests/ultra.test.ts)', () => {
  const GOAL2 = (revision = 1) => ({ kind: 'tool', call: { tool: 'pace_goal', summary: 's' }, steps: STEPS, revision })
  const replan = { kind: 'tool', call: { tool: 'pace_replan', why: 'x' }, steps: STEPS }

  test('the check runs even while a quota is gassed out: it costs no quota', () => {
    const hold = { kind: 'gassedOut' as const, until: T + 60 * MIN, why: 'Gassed out' }
    const out = play([U_START, PACE_TURN, GOAL2(2)], room({ hold }))
    expect(out.effects.some(e => e.kind === 'check' && e.revision === 2)).toBe(true)
  })

  test('a verification that finds a gap goes back to work', () => {
    const noCheck = play([{ ...START, ultra: { ...ULTRA, check: null } }, PACE_TURN, GOAL2(), END]).state
    expect(noCheck.ultra!.phase).toBe('verify')
    const out = play([PACE_TURN, { ...END, progressed: true }], room(), noCheck)
    expect(sent(out.effects)[0]!.prompt).toContain('Work toward the goal')
    expect(out.state.ultra!.phase).toBe('work')
  })

  test('the turn cap stops ultra pace, and says how to go on with ultra', () => {
    const out = play([PACE_TURN, { ...END, progressed: true }], room(), play([{ ...START, max: 1, ultra: ULTRA }]).state)
    expect(out.state.phase).toBe('paused')
    expect(out.state.why).toBe('Reached 1 turns: /pace ultra resume for more')
  })

  test('a tick clears the quiet reviews', () => {
    let s = play([U_START]).state
    for (let i = 0; i < 2; i++) s = play([PACE_TURN, replan, END], room(), s).state
    expect(s.ultra!.quietReviews).toBe(2)
    s = play([PACE_TURN, TICK(2), { ...END, steps: STEPS }], room(), s).state
    expect(s.ultra!.quietReviews).toBe(0)
    expect(s.phase).not.toBe('paused')
  })

  test('a hold ending is no work turn: the count since the last review stays', () => {
    const hold = { kind: 'pacing' as const, until: T + 15 * MIN, why: 'Pacing' }
    const held = play([PACE_TURN, TICK(2), { ...END, steps: STEPS }], room({ hold }), play([U_START]).state).state
    const before = held.ultra!.sinceReview
    const out = play([{ kind: 'timer', name: 'hold' }], room(), held)
    expect(out.state.ultra!.sinceReview).toBe(before)
  })

  test('a heavy context hands off, the prompt still on the phase and carrying the goal', () => {
    const out = play([PACE_TURN, TICK(2), { ...END, steps: STEPS }], room({ fill: 0.9, cache: { at: T, tokens: 500_000, window: 1_000_000, ttl: 300, secondsLeft: 100 } as unknown as Room['cache'] }), play([U_START]).state)
    expect(sent(out.effects)[0]).toMatchObject({ clear: true })
    expect(sent(out.effects)[0]!.prompt).toContain('Resume from .pace/handoff.md')
    expect(sent(out.effects)[0]!.prompt).toContain('The goal: pace ships.')
    expect(sent(out.effects)[0]!.prompt).toContain('Work toward the goal')
  })

  const PAR3: Step[] = [{ text: 'Read', state: 'done', section: 'A' }, { text: 'Right', state: 'next', section: 'A', parallel: true }]
  const fanGear = gearOf('push', CLAUDE_LADDER, { ...ULTRA.models, model: 'opus', effort: 'high' })

  test('no fan-out in a gear without it, with no parallel step, or when a review is due', () => {
    const pushRoom = room({ headroom: 'push', gear: fanGear, subagents: 3 })
    const noFan = play([{ ...START, ultra: { ...ULTRA, gear: GEAR } }]).state
    expect(play([PACE_TURN, TICK(2), { ...END, steps: PAR3 }], room(), noFan).effects.some(e => e.kind === 'fanout')).toBe(false)
    const fan = play([{ ...START, ultra: { ...ULTRA, gear: fanGear } }]).state
    const noParallel: Step[] = [{ text: 'Read', state: 'done', section: 'A' }, { text: 'Right', state: 'next', section: 'A' }]
    expect(play([PACE_TURN, TICK(2), { ...END, steps: noParallel }], pushRoom, fan).effects.some(e => e.kind === 'fanout')).toBe(false)
    expect(play([PACE_TURN, replan, TICK(2), { ...END, steps: PAR3 }], pushRoom, fan).effects.some(e => e.kind === 'fanout')).toBe(false)
  })

  test('once every subagent reported, a turn integrates their work, and then work goes on', () => {
    // This fixture ticks the one step left, as an incidental: it is about the fan-out, so the model claims the goal here (finish: model) and pace starts no Check on the tick
    const fan = play([{ ...START, ultra: { ...ULTRA, gear: fanGear, finish: 'model' as const } }]).state
    const out = play([PACE_TURN, TICK(2, PAR3), { ...END, steps: PAR3 }, { kind: 'agents', ids: ['a1'], started: ['Right'] }, { kind: 'report', agentId: 'a1' }], room({ headroom: 'push', gear: fanGear, subagents: 3 }), fan)
    expect(sent(out.effects)[0]!.prompt).toContain('Integrate the subagents')
    const next = play([PACE_TURN, { ...END, progressed: true }], room(), out.state)
    expect(sent(next.effects)[0]!.prompt).toContain('Work toward the goal')
  })
})

describe('what a turn the engine started clears, a block, and a start under a turn', () => {
  const waitOn = (items: unknown[]) => ({ kind: 'tool', call: { tool: 'pace_wait', items, any: false }, steps: STEPS })

  test('an item cleared quietly clears its wait with no prompt that says so; the turn that cleared it goes on as any turn', () => {
    const s = play([START, PACE_TURN, waitOn([{ kind: 'task', task: 't1', max: 600 }]), END]).state
    const out = play([{ kind: 'turn.start', owner: 'other' }, { kind: 'wait.item', id: 'w1', index: 0, text: 'task t1 was answered', quiet: true }], room(), s)
    expect(out.state.wait).toBe(null)
    expect(out.state.wake).toBe(null)
    expect(sent(out.all)).toEqual([])
    expect(sent(play([{ ...END, progressed: true }], room(), out.state).effects)[0]!.prompt).toContain('Continue with the next unfinished step')
  })

  test('a quiet item beside a loud one: only the loud one is said', () => {
    const s = play([START, PACE_TURN, waitOn([{ kind: 'task', task: 't1', max: 600 }, { kind: 'time', max: 30 }]), END]).state
    const a = play([{ kind: 'wait.item', id: 'w1', index: 0, text: 'task t1 was answered', quiet: true }, { kind: 'wait.item', id: 'w1', index: 1, text: '30 s is up' }], room(), s)
    expect(sent(a.effects)[0]!.prompt).toContain('30 s is up')
  })

  test('a turn that is not pace\'s own lifts a block: the answer to the task it was parked on', () => {
    const parked = play([START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_block', task: 't1', why: 'x' }, steps: STEPS }, END]).state
    expect(parked.phase).toBe('parked')
    const out = play([{ kind: 'turn.start', owner: 'other' }], room(), parked)
    expect(out.state.block).toBe(null)
    expect(out.state.phase).toBe('running')
  })

  test('a start while a turn is under way sends nothing, and the turn\'s end sends the first prompt', () => {
    const a = play([{ ...START, turnUnderway: true }])
    expect(sent(a.effects)).toEqual([])
    expect(a.state.turn).not.toBe(null)
    expect(sent(play([{ ...END, progressed: true }], room(), a.state).effects).length).toBe(1)
  })

  test('a second claim while the Check runs says it is running, and a goal in a plan with no Check can still be claimed', () => {
    const claimed = play([U_START, PACE_TURN, { kind: 'tool', call: { tool: 'pace_goal', summary: 's' }, steps: STEPS, revision: 1 }, END]).state
    const again = play([{ kind: 'tool', call: { tool: 'pace_goal', summary: 's' }, steps: STEPS }], room(), claimed)
    expect(answered(again.effects)[0]!.text).toContain('already running')
  })
})

describe('ultra pace, ending on its own pass (run.finish: pace)', () => {
  const NEARLY: Step[] = [{ text: 'Read the feed', state: 'done', section: 'A' }, { text: 'Draw the band', state: 'done', section: 'A' }, { text: 'Ship it', state: 'now', section: 'A' }]
  const ALL: Step[] = NEARLY.map(s => ({ ...s, state: 'done' as const }))
  const LAST = (revision = 2) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: 3, evidence: 'ran it' }, steps: NEARLY, revision })
  const FIRST = { kind: 'tool', call: { tool: 'pace_step_done', step: 2, evidence: 'ran it' }, steps: [{ ...NEARLY[0]!, state: 'done' as const }, { ...NEARLY[1]!, state: 'now' as const }, { ...NEARLY[2]!, state: 'next' as const }], revision: 2 }
  const checks = (fx: Effect[]) => fx.filter(e => e.kind === 'check')
  const finished = (over: Record<string, unknown> = {}) => ({ kind: 'check.finished', result: 'pass', revision: 2, current: 2, allTicked: true, ...over })

  test('ticking the last step starts the Check, with no pace_goal, and tells the model so', () => {
    const out = play([U_START, PACE_TURN, LAST()])
    expect(checks(out.effects)).toEqual([{ kind: 'check', revision: 2 }])
    expect(out.state.check).toEqual({ revision: 2 })
    expect(answered(out.effects)[0]!.text).toContain('runs the plan\'s Check by itself')
    expect(answered(out.effects)[0]!.text).toContain('Do not claim the goal')
  })

  test('a step that is not the last starts nothing', () => {
    const out = play([U_START, PACE_TURN, FIRST])
    expect(checks(out.effects)).toEqual([])
    expect(out.state.check).toBeNull()
    expect(answered(out.effects)[0]!.text).not.toContain('Check')
  })

  test('with finish: model the last tick starts nothing, as before: the model claims the goal', () => {
    const out = play([{ ...U_START, ultra: { ...ULTRA, finish: 'model' } }, PACE_TURN, LAST()])
    expect(checks(out.effects)).toEqual([])
    expect(out.state.check).toBeNull()
    expect(answered(out.effects)[0]!.text).not.toContain('by itself')
  })

  test('a plan with no Check has nothing to start: the goal is verified as before', () => {
    const out = play([{ ...U_START, ultra: { ...ULTRA, check: null } }, PACE_TURN, LAST()])
    expect(checks(out.effects)).toEqual([])
  })

  test('the pass ends the run with the closing report once the turn is over, though the model never claimed the goal', () => {
    const waiting = play([U_START, PACE_TURN, LAST(), END])
    expect(waiting.state.phase).toBe('waiting')
    expect(sent(waiting.effects)).toEqual([])
    const out = play([finished()], room(), waiting.state)
    expect(out.state.phase).toBe('done')
    expect(sent(out.effects)[0]!.prompt).toContain('closing report')
  })


  test('the Check notes the plan\'s ticks, not the count of steps done: a pass after a step was reopened and ticked again is stale though as many are done', () => {
    const waiting = play([U_START, PACE_TURN, { ...LAST(), ticks: 7 }, END])
    // Seven ticks before this one, and this one
    expect(waiting.state.checks!.goal!.running!.ticks).toBe(8)
    expect(play([finished({ ticks: 8 })], room(), waiting.state).state.phase).toBe('done')
    const moved = play([finished({ ticks: 10 })], room(), waiting.state)
    expect(moved.state.phase).not.toBe('done')
    expect(checks(moved.effects)).toEqual([{ kind: 'check', revision: 2 }])
    expect(moved.state.checks!.goal!.running!.ticks).toBe(10)
  })

  test('a model that ticked the last step in the file itself: the Check notes the plan\'s ticks all the same', () => {
    const out = play([U_START, PACE_TURN, { kind: 'turn.end', why: 'answer', running: false, steps: ALL, ticked: true, revision: 2, ticks: 9 }])
    expect(out.state.checks!.goal!.running!.ticks).toBe(9)
  })

  test('on a plan file a pass with a step reopened while it ran is not the goal reached, as the run file says a run is done only with every step: the work goes on, owing no review', () => {
    const waiting = play([{ ...U_START, plan: '.pace/plan.json' }, PACE_TURN, { ...LAST(), ticks: 7 }, END])
    const left = play([finished({ allTicked: false, ticks: 8 })], room(), waiting.state)
    expect(left.state.phase).toBe('running')
    expect(left.state.due).toBeUndefined()
    expect(checks(left.effects)).toEqual([])
    expect(sent(left.effects)[0]!.prompt).toContain('passed')
    expect(play([finished({ allTicked: true, ticks: 8 })], room(), waiting.state).state.phase).toBe('done')
    // A Markdown plan is as ADR 0028 pinned it: the plan's own Check says the goal holds
    const markdown = play([U_START, PACE_TURN, { ...LAST(), ticks: 7 }, END])
    expect(play([finished({ allTicked: false, ticks: 8 })], room(), markdown.state).state.phase).toBe('done')
  })

  test('a failure goes to the next prompt with the output, the run goes on, and the next last tick starts the Check again', () => {
    const failed = play([U_START, PACE_TURN, LAST(), END, finished({ result: 'fail', output: 'FAIL 3 tests' })])
    expect(failed.state.phase).toBe('running')
    expect(sent(failed.effects)[0]!.prompt).toContain('FAIL 3 tests')
    // The review changed nothing in the log, so the plan's revision is the same: ticking the last step again is new work all the same
    const again = play([PACE_TURN, LAST(2)], room(), failed.state)
    expect(checks(again.effects)).toEqual([{ kind: 'check', revision: 2 }])
    const out = play([END, finished()], room(), again.state)
    expect(out.state.phase).toBe('done')
  })

  test('a pass for a plan that was revised while it ran is stale: it runs again, and the run is not over', () => {
    const out = play([U_START, PACE_TURN, LAST(2), END, finished({ revision: 2, current: 3 })])
    expect(out.state.phase).not.toBe('done')
    expect(checks(out.effects)).toEqual([{ kind: 'check', revision: 3 }])
  })

  test('a model that ticks the last step in the plan file itself starts it too, when its turn ends', () => {
    const out = play([U_START, PACE_TURN, { ...END, steps: ALL, ticked: true, revision: 4 }])
    expect(checks(out.effects)).toEqual([{ kind: 'check', revision: 4 }])
    expect(out.state.check).toEqual({ revision: 4 })
    expect(out.state.phase).toBe('waiting')
    expect(sent(out.effects)).toEqual([])
  })

  test('a turn that ticked a step but not the last, or that ticked none, starts nothing', () => {
    expect(checks(play([U_START, PACE_TURN, { ...END, steps: NEARLY, ticked: true, revision: 4 }]).effects)).toEqual([])
    expect(checks(play([U_START, PACE_TURN, { ...END, steps: ALL, revision: 4 }]).effects)).toEqual([])
  })

  test('a Check already running is not started again at the turn that ticked the last step', () => {
    const out = play([U_START, PACE_TURN, LAST(2), { ...END, steps: ALL, ticked: true, revision: 2 }])
    expect(checks(out.all)).toEqual([{ kind: 'check', revision: 2 }])
  })

  test('a resume gives the Check its tries back: the streak that parked the run is cleared', () => {
    let s = play([U_START, PACE_TURN, LAST(), END]).state
    for (let i = 0; i < 3; i++) {
      s = play([finished({ result: 'fail', output: 'x' })], room(), s).state
      if (i < 2) s = play([PACE_TURN, LAST(2), END], room(), s).state
    }
    expect(s.phase).toBe('paused')
    expect(s.checks!.goal!.streak).toBe(3)
    const resumed = play([{ kind: 'resume', lacks: null }], room(), s).state
    expect(resumed.checks!.goal).toMatchObject({ streak: 0, runs: 3 })
    expect(resumed.ultra!.checkFails).toBe(0)
  })
})

describe('pace_check, a Check run on the model\'s call', () => {
  const CALL = (check?: string, revision = 2) => ({ kind: 'tool', call: { tool: 'pace_check', ...(check ? { check } : {}) }, steps: STEPS, revision })
  const finished = (over: Record<string, unknown> = {}) => ({ kind: 'check.finished', result: 'pass', revision: 2, current: 2, allTicked: false, exit: 0, ...over })
  const checks = (fx: Effect[]) => fx.filter(e => e.kind === 'check')
  const started = () => play([U_START, PACE_TURN, CALL()])

  test('starts the goal\'s Check on pace\'s timer, notes it under way and when, and answers at once with its run id', () => {
    const out = started()
    expect(checks(out.effects)).toEqual([{ kind: 'check', revision: 2 }])
    expect(out.state.check).toEqual({ revision: 2, probe: true })
    expect(out.state.checks!.goal!.running).toEqual({ startedAt: T, revision: 2, ticks: 1 })
    const r = answered(out.effects)[0]!
    expect(r.ok).toBe(true)
    expect(r.text).toContain('goal-1')
    expect(r.text).toContain('returns at once')
  })

  test('naming the check is the same: its id is goal', () => {
    expect(checks(play([U_START, PACE_TURN, CALL('goal')]).effects)).toEqual([{ kind: 'check', revision: 2 }])
  })

  test('a second call while one runs answers with the one under way, and starts nothing', () => {
    const out = play([CALL()], room(), started().state)
    expect(checks(out.effects)).toEqual([])
    expect(answered(out.effects)[0]!.ok).toBe(true)
    expect(answered(out.effects)[0]!.text).toContain('already running')
    expect(answered(out.effects)[0]!.text).toContain('goal-1')
  })

  test('a repeat with nothing changed since the last pass answers with that pass, and starts nothing', () => {
    const done = play([finished({ allTicked: false }), END], room(), started().state).state
    expect(done.checks!.goal!.last!.result).toBe('pass')
    const out = play([PACE_TURN, CALL()], room(), done)
    expect(checks(out.effects)).toEqual([])
    expect(answered(out.effects)[0]!.text).toContain('already passed')
  })

  test('after a pass on a plan that has been revised since, it runs again', () => {
    const done = play([finished(), END], room(), started().state).state
    const out = play([PACE_TURN, CALL(undefined, 3)], room(), done)
    expect(checks(out.effects)).toEqual([{ kind: 'check', revision: 3 }])
  })

  test('a check the plan does not have is refused, naming the ones it has; so is a run with none, and an auto mode run', () => {
    const r = answered(play([U_START, PACE_TURN, CALL('lint')]).effects)[0]!
    expect(r.ok).toBe(false)
    expect(r.text).toContain('goal')
    const none = answered(play([{ ...U_START, ultra: { ...ULTRA, check: null } }, PACE_TURN, CALL()]).effects)[0]!
    expect(none.ok).toBe(false)
    expect(none.text).toContain('no Check')
    const auto = answered(play([START, PACE_TURN, CALL()]).effects)[0]!
    expect(auto.ok).toBe(false)
    expect(auto.text).toContain('no Check')
  })

  test('its verdict wakes the session once the turn under way is over: the exit, how long it took and the end of the output', () => {
    const running = started().state
    const done = play([{ ...finished({ result: 'fail', exit: 1, output: 'FAIL 3 tests' }), min: 3 }], room(), running)
    expect(done.state.check).toBeNull()
    expect(sent(done.effects)).toEqual([])
    const out = play([END], room(), done.state)
    const prompt = sent(out.effects)[0]!.prompt
    expect(prompt).toContain('The Check goal failed (exit 1) in 3 min')
    expect(prompt).toContain('FAIL 3 tests')
    expect(prompt).toContain('Continue with the next unfinished step')
  })

  test('a failure it reports is no failure of the run\'s: no review, no streak, however many times, and the run is not parked', () => {
    let s = started().state
    for (let i = 0; i < 4; i++) {
      s = play([finished({ result: 'fail', exit: 1, output: 'x' }), END, PACE_TURN, CALL()], room(), s).state
    }
    expect(s.phase).not.toBe('paused')
    expect(s.checks!.goal!.streak).toBe(0)
    expect(s.ultra!.checkFails).toBe(0)
    expect(s.reviews).toBe(0)
  })

  test('a pass with steps left wakes the session and the run goes on; with every step ticked it is the goal reached', () => {
    const left = play([finished({ allTicked: false }), END], room(), started().state)
    expect(left.state.phase).toBe('running')
    expect(sent(left.effects)[0]!.prompt).toContain('The Check goal passed (exit 0)')
    const all = play([finished({ allTicked: true })], room(), started().state)
    expect(all.state.phase).toBe('done')
  })

  test('a verdict on a plan that changed while it ran says so, and is not run again', () => {
    const out = play([finished({ result: 'pass', revision: 2, current: 3 }), END], room(), started().state)
    expect(checks(out.effects)).toEqual([])
    expect(out.state.phase).not.toBe('done')
    expect(sent(out.effects)[0]!.prompt).toContain('changed while it ran')
  })

  test('a wait on the Check is cleared by its end, and the wake says how it ended', () => {
    const waiting = play([U_START, PACE_TURN, CALL(), { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'check', max: 600 }], any: false }, steps: STEPS }, END])
    expect(waiting.state.phase).toBe('waiting')
    const out = play([finished({ result: 'fail', exit: 1, output: 'FAIL' })], room(), waiting.state)
    expect(out.state.wait).toBeNull()
    expect(sent(out.effects)[0]!.prompt).toContain('the Check goal finished (failed)')
  })
})

describe('review after group A: what reading the checks again found', () => {
  const ST = (done: number): Step[] => Array.from({ length: 3 }, (_, i) => ({ text: 'Step ' + (i + 1), state: i < done ? 'done' as const : 'next' as const, section: 'A' }))
  const CHECK = (done: number, revision = 2) => ({ kind: 'tool', call: { tool: 'pace_check' }, steps: ST(done), revision })
  const GOAL_NOW = (done: number, revision = 2) => ({ kind: 'tool', call: { tool: 'pace_goal', summary: 's' }, steps: ST(done), revision })
  const TICK3 = (revision = 2) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: 3, evidence: 'x' }, steps: ST(2), revision })
  const ended = (over: Record<string, unknown> = {}) => ({ kind: 'check.finished', result: 'pass', revision: 2, current: 2, allTicked: false, exit: 0, ...over })
  const checks = (fx: Effect[]) => fx.filter(e => e.kind === 'check')

  test('a pass the model asked for before the work was done is no pass of the finished work: the last tick starts the Check, and a claim runs it', () => {
    const early = play([U_START, PACE_TURN, CHECK(1), ended(), END]).state
    expect(early.checks!.goal!.last).toMatchObject({ result: 'pass', ticks: 1 })
    const tick = play([PACE_TURN, TICK3()], room(), early)
    expect(checks(tick.effects)).toEqual([{ kind: 'check', revision: 2 }])
    expect(answered(tick.effects)[0]!.text).toContain('runs the plan\'s Check by itself')
    const claim = play([PACE_TURN, GOAL_NOW(3)], room(), early)
    expect(checks(claim.effects)).toEqual([{ kind: 'check', revision: 2 }])
    expect(claim.state.phase).not.toBe('done')
  })

  test('a Check notes how many steps were done when it started, and a pass for steps ticked since is stale', () => {
    const out = play([U_START, PACE_TURN, GOAL_NOW(3)])
    expect(out.state.checks!.goal!.running).toEqual({ startedAt: T, revision: 2, ticks: 3 })
    const stale = play([{ kind: 'turn.end', why: 'answer', running: false, steps: ST(3) }, ended({ allTicked: true })], room(), out.state)
    expect(stale.state.phase).toBe('done')
    const moved = play([{ kind: 'turn.end', why: 'answer', running: false, steps: ST(2) }, ended({ allTicked: true })], room(), out.state)
    expect(checks(moved.effects)).toEqual([{ kind: 'check', revision: 2 }])
  })


  test('a repeat is answered with the pass only while the plan\'s ticks are the same: a step reopened and ticked again makes the Check run again', () => {
    const asked = play([U_START, PACE_TURN, { ...CHECK(2), ticks: 5 }, ended({ ticks: 5 }), END]).state
    expect(asked.checks!.goal!.last).toMatchObject({ result: 'pass', ticks: 5 })
    const same = play([PACE_TURN, { ...CHECK(2), ticks: 5 }], room(), asked)
    expect(checks(same.effects)).toEqual([])
    expect(answered(same.effects)[0]!.text).toContain('already passed')
    const again = play([PACE_TURN, { ...CHECK(2), ticks: 6 }], room(), asked)
    expect(checks(again.effects)).toEqual([{ kind: 'check', revision: 2 }])
  })

  test('on a plan file a claim with steps left and a pass already on this plan does not end the run; on a Markdown plan it does', () => {
    const asked = (start: typeof U_START) => play([start, PACE_TURN, { ...CHECK(2), ticks: 5 }, ended({ ticks: 5 }), END]).state
    const json = asked({ ...U_START, plan: '.pace/plan.json' })
    expect(play([PACE_TURN, { ...GOAL_NOW(2), ticks: 5 }], room(), json).state.phase).not.toBe('done')
    expect(play([PACE_TURN, { ...GOAL_NOW(2), ticks: 5 }], room(), asked(U_START)).state.phase).toBe('done')
  })

  test('a repeat with no step ticked since still answers with the pass', () => {
    const done = play([U_START, PACE_TURN, CHECK(1), ended(), END]).state
    const out = play([PACE_TURN, CHECK(1)], room(), done)
    expect(checks(out.effects)).toEqual([])
    expect(answered(out.effects)[0]!.text).toContain('already passed')
  })

  test('a wait on a Check that is not running is refused, naming why, and sets nothing; with one running it is set', () => {
    const wait = (items: unknown[]) => ({ kind: 'tool', call: { tool: 'pace_wait', items, any: false }, steps: ST(1) })
    const none = play([U_START, PACE_TURN, wait([{ kind: 'check', max: 600 }])])
    expect(answered(none.effects)[0]!.ok).toBe(false)
    expect(answered(none.effects)[0]!.text).toContain('No Check is running')
    expect(none.state.wait).toBeNull()
    const running = play([U_START, PACE_TURN, CHECK(1)])
    expect(answered(play([wait([{ kind: 'check', check: 'lint', max: 600 }])], room(), running.state).effects)[0]!.ok).toBe(false)
    const set = play([wait([{ kind: 'check', check: 'goal', max: 600 }])], room(), running.state)
    expect(answered(set.effects)[0]!.ok).toBe(true)
    expect(set.state.wait).not.toBeNull()
  })

  test('a verdict that came while an unrelated wait was set is said when that wait clears, with what cleared it', () => {
    const wait = { kind: 'tool', call: { tool: 'pace_wait', items: [{ kind: 'time', max: 600 }], any: false }, steps: ST(1) }
    const s = play([U_START, PACE_TURN, CHECK(1), wait, END, ended({ result: 'fail', exit: 1, output: 'FAIL 3' })]).state
    expect(s.wake!.join(' ')).toContain('FAIL 3')
    const out = play([{ kind: 'wait.item', id: 'w1', index: 0, text: 'the time is up' }], room(), s)
    const prompt = sent(out.effects)[0]!.prompt
    expect(prompt).toContain('the time is up')
    expect(prompt).toContain('The Check goal failed (exit 1)')
    expect(prompt).toContain('FAIL 3')
  })

  test('a Check that ends while the run is paused by an interrupt does not wake it: the verdict waits for the resume', () => {
    const paused = play([U_START, PACE_TURN, CHECK(1), { kind: 'turn.end', why: 'interrupt', running: false }]).state
    expect(paused.phase).toBe('paused')
    const out = play([ended({ result: 'fail', exit: 1, output: 'FAIL' })], room(), paused)
    expect(out.state.phase).toBe('paused')
    expect(sent(out.effects)).toEqual([])
    expect(out.state.wake!.join(' ')).toContain('FAIL')
    const resumed = play([{ kind: 'resume', lacks: null }], room(), out.state)
    expect(sent(resumed.effects)[0]!.prompt).toContain('The Check goal failed')
  })

  test('the goal\'s Check that fails while the run is paused owes its review at the resume, and sends nothing before', () => {
    const paused = play([U_START, PACE_TURN, TICK3(), { kind: 'turn.end', why: 'interrupt', running: false }]).state
    expect(paused.phase).toBe('paused')
    const out = play([ended({ result: 'fail', exit: 1, output: 'FAIL' })], room(), paused)
    expect(out.state.phase).toBe('paused')
    expect(sent(out.effects)).toEqual([])
    expect(out.state.due!.reason).toContain('the goal\'s check failed')
    expect(sent(play([{ kind: 'resume', lacks: null }], room(), out.state).effects)[0]!.prompt).toContain('FAIL')
  })

  test('a failure on a plan that changed while it ran is not counted, so it cannot park the run: the Check runs again', () => {
    let s = play([U_START, PACE_TURN, TICK3(), END]).state
    for (let i = 0; i < 2; i++) s = play([ended({ result: 'fail', output: 'x' }), PACE_TURN, TICK3(), END], room(), s).state
    expect(s.checks!.goal!.streak).toBe(2)
    const out = play([ended({ result: 'fail', revision: 2, current: 3, output: 'x' })], room(), s)
    expect(out.state.phase).not.toBe('paused')
    expect(checks(out.effects)).toEqual([{ kind: 'check', revision: 3 }])
    expect(out.state.checks!.goal!.streak).toBe(2)
  })

  test('a resume while a Check runs keeps it under way, with its tries given back; an ended run has none under way', () => {
    const s = play([U_START, PACE_TURN, GOAL_NOW(3), END]).state
    const resumed = play([{ kind: 'resume', lacks: null }], room(), s).state
    expect(resumed.checks!.goal!.running).toEqual({ startedAt: T, revision: 2, ticks: 3 })
    expect(resumed.checks!.goal!.streak).toBe(0)
    const stopped = play([{ kind: 'done', why: 'Blocked: x' }], room(), s).state
    expect(stopped.check).toBeNull()
    expect(stopped.checks!.goal!.running).toBeNull()
  })
})

describe('where the plan stands, as the run keeps it', () => {
  const ST = (...states: ('done' | 'next')[]): Step[] => states.map((state, i) => ({ text: 'Step ' + (i + 1), state, section: 'A' }))
  const TICK = (n: number, steps: Step[]) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: n, evidence: 'x' }, steps })

  test('a step ticked says how many are done, of how many, and which is next', () => {
    const s = play([U_START, PACE_TURN, TICK(1, ST('next', 'next', 'next'))]).state
    expect([s.done, s.total, s.step]).toEqual([1, 3, 'Step 2'])
  })

  test('the last step ticked leaves no step under way', () => {
    const before = play([U_START, PACE_TURN, TICK(1, ST('next', 'next', 'done')), END]).state
    expect(before.step).toBe('Step 2')
    const s = play([PACE_TURN, TICK(2, ST('done', 'next', 'done'))], room(), before).state
    expect([s.done, s.total]).toEqual([3, 3])
    expect('step' in s).toBe(false)
  })

  test('a turn that ends with every step done leaves no step under way, and one that leaves some says the first', () => {
    const under = play([U_START, PACE_TURN, { ...END, steps: ST('done', 'next', 'next') }]).state
    expect([under.done, under.total, under.step]).toEqual([1, 3, 'Step 2'])
    const all = play([PACE_TURN, { ...END, steps: ST('done', 'done', 'done') }], room(), under).state
    expect([all.done, all.total]).toEqual([3, 3])
    expect('step' in all).toBe(false)
    const reopened = play([PACE_TURN, { ...END, steps: ST('done', 'next', 'done') }], room(), all).state
    expect([reopened.done, reopened.total, reopened.step]).toEqual([2, 3, 'Step 2'])
  })

  test('a plan with no steps has no total: there is nothing to be done of', () => {
    const s = play([U_START, PACE_TURN, { ...END, steps: [] }]).state
    expect(s.done).toBe(0)
    expect('total' in s).toBe(false)
    expect('step' in s).toBe(false)
  })

  test('a claim, and a Check the model asks for, read the plan as it is: the count and the step under way', () => {
    const stale = play([U_START, PACE_TURN, { ...END, steps: ST('next', 'next', 'next') }]).state
    expect(stale.step).toBe('Step 1')
    for (const call of [{ tool: 'pace_goal', summary: 's' }, { tool: 'pace_check' }]) {
      const s = play([PACE_TURN, { kind: 'tool', call, steps: ST('done', 'done', 'next'), revision: 2 }], room(), stale).state
      expect([s.done, s.total, s.step]).toEqual([2, 3, 'Step 3'])
    }
    const full = play([PACE_TURN, { kind: 'tool', call: { tool: 'pace_goal', summary: 's' }, steps: ST('done', 'done', 'done'), revision: 2 }], room(), stale).state
    expect([full.done, full.total]).toEqual([3, 3])
    expect('step' in full).toBe(false)
  })
})

describe('sub-steps, ticked by pace_step_done', () => {
  const bars = (state: 'done' | 'next') => ({ id: 'bars', title: 'Draw the bars', state })
  const sheen = (state: 'done' | 'next') => ({ id: 'sheen', title: 'Draw the sheen', state })
  const WITH = (a: 'done' | 'next', b: 'done' | 'next'): Step[] => [
    { text: 'Read the feed', state: 'done', section: 'A' },
    { text: 'Draw the band', state: 'now', section: 'A', substeps: [bars(a), sheen(b)] },
    { text: 'Ship it', state: 'next', section: 'A' },
  ]
  const call = (substep: string | number | undefined, steps: Step[], over: Record<string, unknown> = {}): In => ({ kind: 'tool', call: { tool: 'pace_step_done', step: 2, ...(substep !== undefined ? { substep } : {}), evidence: 'ran it' }, steps, ...over })
  const ticks = (fx: Effect[]) => fx.filter(e => e.kind === 'tick')

  test('a sub-step ticked with others left ticks that sub-step in the plan, counts as progress and not as a step: the steps done and what the counters saw stand', () => {
    const before = play([START, PACE_TURN]).state
    const { state, effects } = play([START, PACE_TURN, call('bars', WITH('next', 'next'))])
    expect(ticks(effects)).toEqual([{ kind: 'tick', index: 1, substep: 'bars', evidence: 'ran it' }])
    expect(answered(effects)[0]!.text).toContain('Ticked sub-step 1 of 2 of step 2')
    expect(state.turn).toEqual({ owner: 'pace', calls: 1, progressed: true, ticked: true })
    expect(state.done).toBe(1)
    expect(state.seen).toEqual(before.seen)
    expect(state.phase).toBe('running')
  })

  test('the last sub-step ticked ticks the step: one tick that names the sub-step, the step counted done and the counters moved', () => {
    const { state, effects } = play([START, PACE_TURN, call('sheen', WITH('done', 'next'), { revision: 0, ticks: 1 })])
    expect(ticks(effects)).toEqual([{ kind: 'tick', index: 1, substep: 'sheen', evidence: 'ran it' }])
    expect(answered(effects)[0]!.text).toContain('Ticked step 2')
    expect(state.done).toBe(2)
    expect(state.seen).toEqual({ revision: 0, ticks: 2 })
  })

  test('a sub-step is named by its number or its title as by its id', () => {
    for (const ref of [1, '1', 'Draw the bars', 'draw the b']) {
      expect(ticks(play([START, PACE_TURN, call(ref, WITH('next', 'next'))]).effects)).toEqual([{ kind: 'tick', index: 1, substep: 'bars', evidence: 'ran it' }])
    }
  })

  test('a step with sub-steps left is not ticked whole: the answer lists them, and nothing is ticked', () => {
    const before = play([START, PACE_TURN]).state
    const { state, effects } = play([START, PACE_TURN, call(undefined, WITH('done', 'next'))])
    expect(ticks(effects)).toEqual([])
    const r = answered(effects)[0]!
    expect(r.ok).toBe(false)
    expect(r.text).toContain('sub-step')
    expect(r.text).toContain('2: Draw the sheen')
    expect(r.text).not.toContain('Draw the bars')
    expect(r.text).toContain('Nothing was changed')
    expect(state).toEqual(before)
  })

  test('a step with every sub-step ticked is ticked whole as any step is, and a step with none takes no sub-step', () => {
    const none = play([START, PACE_TURN, { ...call('x', WITH('next', 'next')), call: { tool: 'pace_step_done', step: 3, substep: 'x', evidence: 'ran it' } }])
    expect(ticks(none.effects)).toEqual([])
    expect(answered(none.effects)[0]!.ok).toBe(false)
    expect(answered(none.effects)[0]!.text).toContain('has no sub-steps')
    const markdown = play([START, PACE_TURN, call('x', STEPS)])
    expect(answered(markdown.effects)[0]!.text).toContain('has no sub-steps')
  })

  test('a sub-step the step has not is refused with the ones left; one already ticked changes nothing and says so', () => {
    const no = play([START, PACE_TURN, call('lights', WITH('next', 'next'))])
    expect(ticks(no.effects)).toEqual([])
    expect(answered(no.effects)[0]!.ok).toBe(false)
    expect(answered(no.effects)[0]!.text).toContain('No sub-step')
    const was = play([START, PACE_TURN, call('bars', WITH('done', 'next'))])
    expect(ticks(was.effects)).toEqual([])
    expect(answered(was.effects)[0]!.ok).toBe(true)
    expect(answered(was.effects)[0]!.text).toContain('already ticked')
    expect(was.state.turn?.calls).toBe(1)
  })

  test('a sub-step ticked on the last step with others left does not end the run, and the last sub-step does', () => {
    const only = (a: 'done' | 'next', b: 'done' | 'next'): Step[] => [{ text: 'Read the feed', state: 'done', section: 'A' }, { text: 'Draw the band', state: 'now', section: 'A', substeps: [bars(a), sheen(b)] }]
    const partial = play([START, PACE_TURN, call('bars', only('next', 'next'))])
    expect(partial.state.phase).toBe('running')
    expect(partial.effects.some(e => e.kind === 'disarm')).toBe(false)
    const last = play([START, PACE_TURN, call('sheen', only('done', 'next'))])
    expect(last.state.phase).toBe('done')
    expect(JSON.stringify(last.effects.filter(e => e.kind === 'toast'))).toContain('Plan done')
  })
})

describe('a plan step that goes to the fleet', () => {
  const FLEET: Step[] = [
    { text: 'Read the feed', state: 'done', section: null },
    { text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' } },
    { text: 'Ship it', state: 'next', section: null },
  ]
  const assigns = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'assign' }> => e.kind === 'assign')
  const ASSIGN = { kind: 'assign', plan: 'PLAN.md', id: 'build', title: 'Build it', use: 'impl' }
  const reach = (from: Run = idle(), steps: Step[] = FLEET) => play([START, PACE_TURN, { ...END, progressed: true, steps }], room(), from)

  test('the next step being the fleet\'s, the driver asks for an assignment where it would prompt the session, and waits', () => {
    for (const ultra of [undefined, { ...ULTRA }]) {
      const out = ultra ? play([{ ...START, ultra }, PACE_TURN, { ...END, progressed: true, steps: FLEET }]) : reach()
      expect(assigns(out.effects)).toEqual([ASSIGN])
      expect(sent(out.effects)).toEqual([])
      expect(out.state.phase).toBe('waiting')
      expect(out.state.fleet).toEqual({ step: 'Build it', id: 'build', use: 'impl', asked: true })
    }
  })

  test('a plan whose first step is the fleet\'s is asked of the fleet at the start, before any prompt, as a later step is', () => {
    // The live trial: the start sent the first prompt with no fleet, so a session that did the step in its first turn left the fleet nothing to do
    const FIRST: Step[] = [{ text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' } }, { text: 'Ship it', state: 'next', section: null }]
    const out = play([{ ...START, steps: FIRST }], room())
    expect(assigns(out.effects)).toEqual([ASSIGN])
    expect(sent(out.effects)).toEqual([])
    expect(out.state.phase).toBe('waiting')
    expect(out.state.fleet).toEqual({ step: 'Build it', id: 'build', use: 'impl', asked: true })
  })

  test('a start whose first step is the session\'s prompts it, and so does an ultra start that is to plan first, the fleet\'s step or not', () => {
    const MINE: Step[] = [{ text: 'Read the feed', state: 'now', section: null }, { text: 'Build it', state: 'next', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' } }]
    const FIRST: Step[] = [{ text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' } }]
    const mine = play([{ ...START, steps: MINE }], room())
    expect(assigns(mine.effects)).toEqual([])
    expect(sent(mine.effects).length).toBe(1)
    const planning = play([{ ...START, ultra: { ...ULTRA, phase: 'plan' }, steps: FIRST }], room())
    expect(assigns(planning.effects)).toEqual([])
    expect(sent(planning.effects).length).toBe(1)
    // Ultra pace on a plan it works as it stands asks the fleet at the start as auto mode does
    const working = play([{ ...START, ultra: { ...ULTRA }, steps: FIRST }], room())
    expect(assigns(working.effects)).toEqual([ASSIGN])
    expect(sent(working.effects)).toEqual([])
  })

  describe('a tick of a step that goes to the fleet with a check', () => {
    const CHECKED: Step[] = [
      { text: 'Read the feed', state: 'done', section: null },
      { text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' }, verify: 'tests' },
      { text: 'Ship it', state: 'next', section: null },
    ]
    const UNCHECKED = CHECKED.map(({ verify: _, ...x }) => x as Step)
    const tick = (steps: Step[]) => ({ kind: 'tool' as const, call: { tool: 'pace_step_done' as const, step: 2, evidence: 'ran it' }, steps })
    const out = (steps: Step[]) => play([{ kind: 'assigned', id: 'build', task: 't7' }], room(), reach(idle(), steps).state).state

    test('is refused while the task is out and the run waits on it: the check ticks the step, and the answer says to wait on the task', () => {
      // The live trial: the session ticked it with its own evidence while a worker held the task, and the worker's task stayed open
      const waiting = out(CHECKED)
      expect(waiting.wait?.items[0]).toMatchObject({ kind: 'delegated', task: 't7' })
      const r = play([tick(CHECKED)], room(), waiting)
      const said = answered(r.effects)[0]!
      expect(said.ok).toBe(false)
      expect(said.text).toContain('tests')
      expect(said.text).toContain('t7')
      expect(r.effects.some(e => e.kind === 'tick')).toBe(false)
    })

    test('is refused while the check runs', () => {
      const waiting = out(CHECKED)
      const r = play([tick(CHECKED)], room(), { ...waiting, wait: null, fleet: { ...waiting.fleet!, verifying: true } })
      expect(answered(r.effects)[0]!.ok).toBe(false)
      expect(r.effects.some(e => e.kind === 'tick')).toBe(false)
    })

    test('is the session\'s once the check has failed, and for a step with no check, as it was', () => {
      const waiting = out(CHECKED)
      const failed = play([tick(CHECKED)], room(), { ...waiting, wait: null, phase: 'running', fleet: { ...waiting.fleet!, verified: 'fail' } })
      expect(answered(failed.effects)[0]!.ok).toBe(true)
      expect(failed.effects.some(e => e.kind === 'tick')).toBe(true)
      const plain = play([tick(UNCHECKED)], room(), out(UNCHECKED))
      expect(answered(plain.effects)[0]!.ok).toBe(true)
      expect(plain.effects.some(e => e.kind === 'tick')).toBe(true)
    })
  })

  test('the session\'s own quota on hold does not hold a step that is not its: the room is asked where the agent is started', () => {
    const held = room({ headroom: 'hold', hold: { kind: 'gassedOut', until: T + 60 * MIN, why: 'the 5 hours are used' } })
    const out = play([START, PACE_TURN, { ...END, progressed: true, steps: FLEET }], held)
    expect(assigns(out.effects)).toEqual([ASSIGN])
    expect(out.state.phase).toBe('waiting')
    expect(out.state.hold).toBeUndefined()
    // and once the task is back, the hold is the session's again
    const waiting = play([{ kind: 'assigned', id: 'build', task: 't7' }], held, out.state).state
    const back = play([{ kind: 'wait.item', id: waiting.wait!.id, index: 0, text: 'task t7 is done' }], held, waiting)
    expect(back.state.phase).toBe('held')
  })

  test('it asks once: a later turn end, a timer or a reload with the step still undone asks nothing more', () => {
    const first = reach()
    const again = play([PACE_TURN, { ...END, progressed: true, steps: FLEET }], room(), first.state)
    expect(assigns(again.effects)).toEqual([])
    expect(sent(again.effects)).toEqual([])
    const late = play([{ kind: 'timer', timer: 'stall', min: 30 }], room(), first.state)
    expect(assigns(late.effects)).toEqual([])
    expect(sent(late.effects)).toEqual([])
    // a host that has not answered is looked for again after a while, not waited on in silence for ever
    expect(late.effects.some(e => e.kind === 'arm' && e.timer === 'stall')).toBe(true)
  })

  test('once the host has answered, the same step is not asked for again, and the state says so', () => {
    const waiting = play([{ kind: 'assigned', id: 'build', task: 't7' }], room(), reach().state).state
    // it keeps the task the step went as, which is what its check is run on when it is back
    expect(waiting.fleet).toEqual({ step: 'Build it', id: 'build', use: 'impl', asked: true, answered: true, task: 't7' })
    const later = play([PACE_TURN, { ...END, progressed: true, steps: FLEET }], room(), { ...waiting, wait: null, phase: 'running' })
    expect(assigns(later.effects)).toEqual([])
    // answered, the session is prompted as usual; it is not left in the silence that waits for an answer
    expect(later.state.fleet!.answered).toBe(true)
    expect(sent(later.effects).length).toBe(1)
    // a second answer for the same step is nothing
    expect(play([{ kind: 'assigned', id: 'build', task: 't8' }], room(), { ...waiting, wait: null }).state.wait).toBeNull()
  })

  test('a step that is not the next one to do, or has no fleet agent, is the session\'s as before', () => {
    const second: Step[] = [{ text: 'Read', state: 'now', section: null }, { text: 'Build it', state: 'next', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' } }]
    const out = reach(idle(), second)
    expect(assigns(out.effects)).toEqual([])
    expect(sent(out.effects).length).toBe(1)
    expect(out.state.fleet).toBeUndefined()
    const sub: Step[] = [{ text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'subagent', use: null } }]
    expect(assigns(reach(idle(), sub).effects)).toEqual([])
    const named: Step[] = [{ text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'subagent', use: 'impl' } }]
    expect(assigns(reach(idle(), named).effects)).toEqual([])
    expect(reach(idle(), named).state.fleet).toBeUndefined()
  })

  test('the host answers with a task: the run waits on it', () => {
    const asked = reach().state
    const out = play([{ kind: 'assigned', id: 'build', task: 't7' }], room(), asked)
    expect(out.effects.find(e => e.kind === 'poll')).toMatchObject({ kind: 'poll', items: [{ kind: 'delegated', task: 't7' }] })
    expect(out.state.wait).toMatchObject({ any: false, items: [{ kind: 'delegated', task: 't7' }] })
    expect(out.state.phase).toBe('waiting')
    expect(sent(out.effects)).toEqual([])
  })

  test('with a spawn waiting for the person, the run waits on the spawn', () => {
    const out = play([{ kind: 'assigned', id: 'build', spawn: 's9' }], room(), reach().state)
    expect(out.state.wait).toMatchObject({ items: [{ kind: 'spawn', spawn: 's9' }] })
    expect(out.effects.find(e => e.kind === 'poll')).toMatchObject({ items: [{ kind: 'spawn', spawn: 's9' }] })
  })

  test('with a refusal the run is parked on the step, saying why, and nothing waits', () => {
    const out = play([{ kind: 'assigned', id: 'build', refused: 'the fleet is at its most: 4 agents' }], room(), reach().state)
    expect(out.state.block).toEqual({ task: 'Build it', why: 'the fleet is at its most: 4 agents' })
    expect(out.state.phase).toBe('parked')
    expect(out.state.wait).toBeNull()
    expect(out.effects.some(e => e.kind === 'toast' && e.text.includes('the fleet is at its most'))).toBe(true)
  })

  test('an answer for a step the run did not ask for is nothing', () => {
    const asked = reach().state
    expect(play([{ kind: 'assigned', id: 'other', task: 't7' }], room(), asked).state).toEqual(asked)
    const none = play([START]).state
    expect(play([{ kind: 'assigned', id: 'build', task: 't7' }], room(), none).state.wait).toBeNull()
  })

  test('when the wait clears the session is told the step was the fleet\'s, and the step is not asked for again', () => {
    const waiting = play([{ kind: 'assigned', id: 'build', task: 't7' }], room(), reach().state).state
    const out = play([{ kind: 'wait.item', id: waiting.wait!.id, index: 0, text: 'task t7 is in review: its result waits for you' }], room(), waiting)
    expect(assigns(out.effects)).toEqual([])
    const prompt = sent(out.effects)[0]!.prompt
    expect(prompt).toContain('task t7 is in review')
    expect(prompt).toContain('Build it')
    expect(prompt).toContain('handed to the fleet')
  })

  test('once the step is ticked the run no longer holds it, and the next step is the session\'s', () => {
    const asked = reach().state
    const done: Step[] = FLEET.map(x => (x.text === 'Build it' ? { ...x, state: 'done' as const } : x))
    const out = play([PACE_TURN, { ...END, progressed: true, steps: done }], room(), { ...asked, phase: 'running', wait: null })
    expect(out.state.fleet).toBeUndefined()
    expect(assigns(out.effects)).toEqual([])
  })
})

describe('a step for the fleet that comes back', () => {
  const FLEET: Step[] = [
    { text: 'Read the feed', state: 'done', section: null },
    { text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' }, verify: 'tests' },
    { text: 'Ship it', state: 'next', section: null },
  ]
  const LASTONE: Step[] = [{ text: 'Read the feed', state: 'done', section: null }, { text: 'Build it', state: 'now', section: null, id: 'build', agent: { where: 'fleet', use: 'impl' }, verify: 'tests' }]
  const verifies = (fx: Effect[]) => fx.filter(e => e.kind === 'verify')
  const tickOf = (fx: Effect[]) => fx.filter(e => e.kind === 'tick')
  /** The run asked for the step and the host answered with the task: the run waits on it */
  const waiting = (steps: Step[] = FLEET, begin: In = START, answer: In = { kind: 'assigned', id: 'build', task: 't7' }) => {
    const asked = play([begin, PACE_TURN, { ...END, progressed: true, steps, revision: 1 }]).state
    return play([answer], room(), asked).state
  }
  const cleared = (from: Run, text = 'task t7 is in review: its result waits for you') => play([{ kind: 'wait.item', id: from.wait!.id, index: 0, text }], room(), from)
  const verifying = (steps: Step[] = FLEET, begin: In = START) => cleared(waiting(steps, begin)).state
  const BACK = (over: Record<string, unknown> = {}): In => ({ kind: 'verified', id: 'build', result: 'pass', by: { agent: 'a-codex-2', host: 'codex' }, summary: 'wired the store', revision: 1, ticks: 1, steps: FLEET, ...over })

  test('a task answered with the spawn that waits for the person is the one waited on, and the state keeps it', () => {
    const out = play([{ kind: 'assigned', id: 'build', task: 't7', spawn: 's9' }], room(), play([START, PACE_TURN, { ...END, progressed: true, steps: FLEET }]).state)
    expect(out.state.wait).toMatchObject({ items: [{ kind: 'delegated', task: 't7' }] })
    expect(out.effects.find(e => e.kind === 'poll')).toMatchObject({ items: [{ kind: 'delegated', task: 't7' }] })
    expect(out.state.fleet).toEqual({ step: 'Build it', id: 'build', use: 'impl', verify: 'tests', asked: true, answered: true, task: 't7' })
  })

  test('the task back, the host is asked to run the step\'s check in the task\'s worktree, and the session is prompted nothing meanwhile', () => {
    const out = cleared(waiting())
    expect(verifies(out.effects)).toEqual([{ kind: 'verify', plan: 'PLAN.md', id: 'build', check: 'tests', task: 't7' }])
    expect(sent(out.effects)).toEqual([])
    expect(out.state.phase).toBe('waiting')
    expect(out.state.fleet).toMatchObject({ verifying: true })
  })

  test('a wait that is not on the step\'s task clearing does not verify the step', () => {
    const other = { ...waiting(), wait: { id: 'w9', items: [{ kind: 'file', path: 'x.txt', max: 60 }], any: false, cleared: {}, at: T } } as Run
    const out = play([{ kind: 'wait.item', id: 'w9', index: 0, text: 'x.txt is there' }], room(), other)
    expect(verifies(out.effects)).toEqual([])
    expect(sent(out.effects).length).toBe(1)
  })

  test('a step whose plan names no check is the session\'s to judge, as before: nothing is verified', () => {
    const bare = FLEET.map(x => { const { verify, ...rest } = x; return rest as Step })
    const out = cleared(waiting(bare))
    expect(verifies(out.effects)).toEqual([])
    expect(sent(out.effects)[0]!.prompt).toContain('handed to the fleet')
    expect(out.state.fleet!.verifying).toBeUndefined()
  })

  test('the check is asked for once: a turn end while it runs asks nothing and prompts nothing, and the stall timer is armed for a host that never answers', () => {
    const run = verifying()
    const out = play([PACE_TURN, { ...END, progressed: true, steps: FLEET, revision: 1 }], room(), run)
    expect(verifies(out.effects)).toEqual([])
    expect(sent(out.effects)).toEqual([])
    expect(out.state.fleet).toMatchObject({ verifying: true })
    expect(out.effects.find(e => e.kind === 'arm' && e.timer === 'stall')).toMatchObject({ at: T + 15 * MIN })
  })

  test('the stall timer is set past the check\'s own limit: a check allowed 40 minutes is not given up on at 15', () => {
    const slow = { ...verifying(), planChecks: [{ id: 'tests', timeoutMinutes: 40 }] } as Run
    const out = play([PACE_TURN, { ...END, progressed: true, steps: FLEET, revision: 1 }], room(), slow)
    expect(out.effects.find(e => e.kind === 'arm' && e.timer === 'stall')).toMatchObject({ at: T + 41 * MIN })
  })

  test('a host that never says how the check ended (a reload took it) is given up on at the stall timer: the session is told it could not be run, and nothing is ticked', () => {
    const run = verifying()
    const out = play([{ kind: 'timer', name: 'stall', min: 16 }], room(), run)
    expect(tickOf(out.effects)).toEqual([])
    expect(sent(out.effects)[0]!.prompt).toContain('could not be run: the host did not say how it ended')
    expect(out.state.fleet).toMatchObject({ verified: 'unstarted' })
    expect(out.state.fleet!.verifying).toBeUndefined()
  })

  test('a pass ticks the step as the agent that did it, with the check and what the agent said as the evidence, and the run goes on to the next step', () => {
    const out = play([BACK()], room(), verifying())
    expect(tickOf(out.effects)).toEqual([{ kind: 'tick', index: 1, evidence: 'the check tests passed in the worktree of task t7; a-codex-2 reported: wired the store', by: { agent: 'a-codex-2', host: 'codex' } }])
    expect(out.state.fleet).toBeUndefined()
    const prompt = sent(out.effects)[0]!.prompt
    expect(prompt).toContain('Build it')
    expect(prompt).toContain('a-codex-2')
    expect(prompt).toContain('tests passed')
    expect(prompt).toContain('Continue with the next unfinished step')
    expect(prompt).not.toContain('handed to the fleet')
  })

  test('a task that could not be closed on the board is said with the pass, which ticks all the same', () => {
    const out = play([BACK({ closeFailed: 'a-claude-1 was not the one' })], room(), verifying())
    expect(tickOf(out.effects).length).toBe(1)
    const prompt = sent(out.effects)[0]!.prompt
    expect(prompt).toContain('tests passed')
    expect(prompt).toContain('its task could not be closed on the board: a-claude-1 was not the one')
    expect(sent(play([BACK()], room(), verifying()).effects)[0]!.prompt).not.toContain('could not be closed')
  })

  test('a pass on the next step being the fleet\'s too asks for it at once, with no prompt in between', () => {
    const two: Step[] = [...FLEET.slice(0, 2), { text: 'Ship it', state: 'next', section: null, id: 'ship', agent: { where: 'fleet', use: 'impl' } }]
    const out = play([BACK({ steps: two })], room(), verifying(two))
    expect(out.effects.filter(e => e.kind === 'assign')).toEqual([{ kind: 'assign', plan: 'PLAN.md', id: 'ship', title: 'Ship it', use: 'impl' }])
    expect(sent(out.effects)).toEqual([])
    expect(out.state.fleet).toMatchObject({ id: 'ship', asked: true })
  })

  test('a pass on the last step ends an auto run, and starts the goal\'s Check on an ultra run that ends on its own pass', () => {
    const auto = play([BACK({ steps: LASTONE })], room(), verifying(LASTONE))
    expect(tickOf(auto.effects).length).toBe(1)
    expect(auto.state.phase).toBe('done')
    expect(sent(auto.effects)).toEqual([])
    const U: In = { ...START, ultra: { ...ULTRA, finish: 'pace' } }
    const ultra = play([BACK({ steps: LASTONE })], room(), verifying(LASTONE, U))
    expect(tickOf(ultra.effects).length).toBe(1)
    expect(ultra.effects.filter(e => e.kind === 'check')).toEqual([{ kind: 'check', revision: 1 }])
  })

  test('a check that did not pass, did not finish or did not start ticks nothing: the session is told which agent and task, what the check said and what it may do, and the step is not asked for again', () => {
    for (const result of ['fail', 'timeout', 'unstarted'] as const) {
      const out = play([BACK({ result, output: 'expected 3, got 2', exit: 1, why: 'could not start' })], room(), verifying())
      expect(tickOf(out.effects)).toEqual([])
      expect(out.effects.filter(e => e.kind === 'assign')).toEqual([])
      const prompt = sent(out.effects)[0]!.prompt
      expect(prompt).toContain('a-codex-2')
      expect(prompt).toContain('t7')
      expect(prompt).toContain('tests')
      expect(prompt).toContain(result === 'fail' ? 'failed' : result === 'timeout' ? 'timed out' : 'could not start')
      if (result !== 'unstarted') expect(prompt).toContain('expected 3, got 2')
      expect(prompt).not.toContain('handed to the fleet')
      expect(out.state.fleet).toMatchObject({ id: 'build', asked: true, answered: true, verified: result })
      expect(out.state.fleet!.verifying).toBeUndefined()
    }
  })

  test('a task that is not back to be checked (failed, cancelled) comes with the host\'s reason, and ticks nothing', () => {
    const out = play([{ kind: 'verified', id: 'build', result: 'unstarted', why: 'task t7 is failed, not back for review', revision: 1, ticks: 1, steps: FLEET }], room(), verifying())
    expect(tickOf(out.effects)).toEqual([])
    expect(sent(out.effects)[0]!.prompt).toContain('task t7 is failed, not back for review')
  })

  test('an answer for a step the run is not verifying, or when none is asked, is nothing', () => {
    const run = verifying()
    expect(play([BACK({ id: 'other' })], room(), run).state).toEqual(run)
    const idleRun = play([START]).state
    expect(play([BACK()], room(), idleRun).effects).toEqual([])
    // and a second answer for the step is nothing
    const once = play([BACK()], room(), run).state
    expect(tickOf(play([BACK()], room(), once).effects)).toEqual([])
    // nor is one for a step whose task has not come back: the check was not asked for
    const asked = waiting()
    expect(play([BACK()], room(), asked).state).toEqual(asked)
  })

  test('after a check that failed, a wait the session sets on the same task again is checked again when the agent reports again: the step is not given up on', () => {
    const failed = play([BACK({ result: 'fail', output: 'expected 3, got 2' })], room(), verifying()).state
    expect(failed.fleet).toMatchObject({ verified: 'fail' })
    const again = { ...failed, wait: { id: 'w9', items: [{ kind: 'delegated', task: 't7', max: 600 }], any: false, cleared: {}, at: T }, phase: 'waiting' } as Run
    const out = play([{ kind: 'wait.item', id: 'w9', index: 0, text: 'task t7 is in review: its result waits for you' }], room(), again)
    expect(verifies(out.effects)).toEqual([{ kind: 'verify', plan: 'PLAN.md', id: 'build', check: 'tests', task: 't7' }])
    expect(sent(out.effects)).toEqual([])
    expect(out.state.fleet).toMatchObject({ verifying: true })
    expect(out.state.fleet!.verified).toBeUndefined()
    // and it ticks on a pass as it would have the first time
    expect(tickOf(play([BACK()], room(), out.state).effects).length).toBe(1)
  })

  test('a wait the session sets on the same task while the check runs, clearing, does not ask for the check again', () => {
    const run = { ...verifying(), wait: { id: 'w9', items: [{ kind: 'delegated', task: 't7', max: 60 }], any: false, cleared: {}, at: T } } as Run
    const out = play([{ kind: 'wait.item', id: 'w9', index: 0, text: 'task t7 is done' }], room(), run)
    expect(verifies(out.effects)).toEqual([])
    expect(sent(out.effects)).toEqual([])
  })

  test('a step ticked by someone else while the check ran is not ticked again, and the run goes on', () => {
    const doneMeanwhile = FLEET.map(x => (x.id === 'build' ? { ...x, state: 'done' as const } : x))
    const out = play([BACK({ steps: doneMeanwhile })], room(), verifying())
    expect(tickOf(out.effects)).toEqual([])
    expect(out.state.fleet).toBeUndefined()
    expect(sent(out.effects).length).toBe(1)
  })
})

describe('the review owed to a plan file speaks pace_replan, not a log', () => {
  test('a plan file is asked for changes with pace_replan; a Markdown plan keeps its words', () => {
    const owe = (start: In) => play([{ kind: 'tool', call: { tool: 'pace_replan', why: 'a step is missing' }, steps: STEPS }], room(), play([start, PACE_TURN, DONE_STEP]).state).state
    const json = sent(play([END], room(), owe({ ...START, plan: '.pace/plan.json' })).effects)[0]!.prompt
    expect(json).toContain('Review the plan in .pace/plan.json against its goal')
    expect(json).toContain('pace_replan')
    expect(json).not.toContain('log each change')
    expect(sent(play([END], room(), owe(START)).effects)[0]!.prompt).toContain('add, split, drop or reorder steps, and log each change.')
  })
})
