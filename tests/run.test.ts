import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { HANDOFF_FILE, startPrompt } from '../core/auto.ts'
import { idle, ownerOf, step, turnEndOf, type Effect, type Run, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/throttle.ts'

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
    expect(effects.find(e => e.kind === 'tick')).toEqual({ kind: 'tick', index: 1 })
    expect(answered(effects)[0]!.text).toContain('Ticked step 2')
    expect(state.turn).toEqual({ owner: 'pace', calls: 1, progressed: true })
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
    expect(JSON.stringify(out.effects)).toContain('replaces')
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
