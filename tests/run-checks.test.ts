// Every check runs, not only the goal's (ADR 0028): the run carries the plan's checks as data from its start and asks checkOf about all of them. An each-step check starts on a tick, a review check when a
// review is sent, a manual one only when asked (pace_check); several run at once, each by its id in the run's checks; a failure goes to the next prompt with its tail and parks the run after the limit.
// The goal's Check keeps its marker and its rules (tests/run.test.ts).

import { describe, expect, test } from 'claude-code/testing'

import { lineCheck, type Check } from '../core/checks.ts'
import type { Step } from '../core/plan.ts'
import type { Plan } from '../core/plan/planfile.ts'
import { checkOfRun, idle, rearm, step, type Effect, type Run, type RunEvent } from '../core/run.ts'
import { runProblems, toRunFile } from '../core/plan/runfile.ts'
import type { Room } from '../core/pacing/throttle.ts'

const T = Date.UTC(2026, 10, 23, 12)
const MIN = 60_000
const room = (): Room => ({ headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' })
type In = Record<string, unknown> & { kind: string }
function play(events: In[], from: Run = idle()) {
  let state = from
  let effects: Effect[] = []
  const all: Effect[] = []
  for (const e of events) {
    const out = step(state, { at: T + Number(e.min ?? 0) * MIN, ...e } as RunEvent, room())
    state = out.state
    effects = out.effects
    all.push(...effects)
  }
  return { state, effects, all }
}
const sent = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send')
const answered = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'answer' }> => e.kind === 'answer').map(e => e.result)
const checks = (fx: Effect[]) => fx.filter((e): e is Extract<Effect, { kind: 'check' }> => e.kind === 'check').map(e => (e.id === undefined ? { revision: e.revision } : { revision: e.revision, id: e.id }))

const GOAL: Check = { ...lineCheck('npm test', 10), id: 'tests', cwd: 'scripts', env: ['TOKEN'], pass: { exit: 0, contains: '0 failed' } }
const mk = (id: string, over: Partial<Check>): Check => ({ ...lineCheck('true', 5), id, gate: 'step', when: 'each-step', ...over })
const LINT = mk('lint', { when: 'each-step' })
const REVIEWED = mk('lint-all', { when: 'review' })
const AUDIT = mk('audit', { when: 'manual' })
const CHECKS = [GOAL, LINT, REVIEWED, AUDIT]

const ST = (...states: ('done' | 'next')[]): Step[] => states.map((state, i) => ({ text: 'Step ' + (i + 1), state, section: 'A' }))
const GEAR = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false } as const
const ULTRA = { goal: 'pace ships.', check: 'npm test', models: { floor: 'sonnet', ceiling: 'opus' }, gear: GEAR, phase: 'work' as const }
const AUTO = { kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null, checks: CHECKS }
const ULTRA_START = { ...AUTO, ultra: ULTRA }
const PACE_TURN = { kind: 'turn.start', owner: 'pace' }
const END = { kind: 'turn.end', why: 'answer', running: false }
/** The tool call of a step done, on a plan at revision 3 whose ticks were `ticks` before it */
const TICK = (n: number, steps: Step[], ticks: number) => ({ kind: 'tool', call: { tool: 'pace_step_done', step: n, evidence: 'x' }, steps, revision: 3, ticks })
const finished = (check: string, over: Record<string, unknown> = {}) => ({ kind: 'check.finished', check, result: 'pass', revision: 3, current: 3, allTicked: false, exit: 0, ...over })

describe('the run carries the plan\'s checks', () => {
  test('as data, from its start: the goal\'s is the plan\'s own under its own name, the others are found by id', () => {
    const { state } = play([ULTRA_START])
    expect(state.planChecks).toEqual(CHECKS)
    expect(checkOfRun(state)).toEqual(GOAL)
    expect(checkOfRun(state, 'tests')).toEqual(GOAL)
    expect(checkOfRun(state, 'lint')).toEqual(LINT)
    expect(checkOfRun(state, 'nope')).toBeNull()
    // A run that holds no plan checks: the goal's Check is the one captured at the start
    const line = play([{ kind: 'start', plan: 'PLAN.md', max: 40, lacks: null, ultra: ULTRA }]).state
    expect(line.planChecks).toBeUndefined()
    expect(checkOfRun(line)).toEqual(lineCheck('npm test', 10))
    expect(checkOfRun(line, 'lint')).toBeNull()
  })

  test('the goal\'s Check is the plan\'s data when the last step is ticked: its marker, its state by its own name, and the effect with no id', () => {
    const out = play([ULTRA_START, PACE_TURN, TICK(3, ST('done', 'done', 'next'), 2)])
    expect(out.state.check).toEqual({ revision: 3 })
    expect(out.state.checks!.tests!.running).toMatchObject({ revision: 3, ticks: 3 })
    expect(checks(out.effects).filter(c => !('id' in c))).toEqual([{ revision: 3 }])
  })
})

describe('an each-step check', () => {
  test('starts on each tick, by its id, and is none of the goal\'s: the goal\'s marker stays unset, and a manual or review check does not start', () => {
    const out = play([AUTO, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4)])
    expect(checks(out.effects)).toEqual([{ revision: 3, id: 'lint' }])
    expect(out.state.checks!.lint!.running).toEqual({ startedAt: T, revision: 3, ticks: 5 })
    expect(out.state.check).toBeNull()
    expect(out.state.checks!.audit).toBeUndefined()
    expect(out.state.checks!['lint-all']).toBeUndefined()
    expect(out.state.seen).toEqual({ revision: 3, ticks: 5 })
  })

  test('while it runs a second tick starts nothing more for it; once it passed on these ticks it is not run again, and a tick after the pass runs it again', () => {
    const running = play([AUTO, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4)]).state
    expect(checks(play([TICK(2, ST('done', 'next', 'next'), 5)], running).effects)).toEqual([])
    const passed = play([finished('lint', { ticks: 5 })], running).state
    expect(passed.checks!.lint).toMatchObject({ running: null, runs: 1, streak: 1, last: { result: 'pass', ticks: 5 } })
    expect(sent(play([finished('lint', { ticks: 5 })], running).effects)).toEqual([])
    expect(checks(play([TICK(2, ST('done', 'next', 'next'), 5)], passed).effects)).toEqual([{ revision: 3, id: 'lint' }])
  })

  test('runs with the goal\'s at once: the last tick starts both, each in its own state', () => {
    const out = play([ULTRA_START, PACE_TURN, TICK(3, ST('done', 'done', 'next'), 2)])
    const idOf = (c: { id?: string }) => c.id ?? ''
    expect(checks(out.effects).sort((a, b) => idOf(a).localeCompare(idOf(b)))).toEqual([{ revision: 3 }, { revision: 3, id: 'lint' }])
    expect(out.state.check).not.toBeNull()
    expect(out.state.checks!.tests!.running).not.toBeNull()
    expect(out.state.checks!.lint!.running).not.toBeNull()
  })

  test('a model that ticked in the file itself starts it as its turn ends', () => {
    const out = play([AUTO, PACE_TURN, { ...END, ticked: true, steps: ST('done', 'next', 'next'), revision: 3, ticks: 6 }])
    expect(checks(out.effects)).toEqual([{ revision: 3, id: 'lint' }])
    expect(out.state.checks!.lint!.running).toMatchObject({ revision: 3, ticks: 6 })
  })

  test('a failure goes to the next prompt with its tail, like the goal\'s: a review is owed with the reason and the tail, and one failure does not park the run', () => {
    const running = play([AUTO, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), END]).state
    const failed = play([finished('lint', { result: 'fail', exit: 1, output: 'FAIL: 3 tests', ticks: 5 })], running)
    expect(failed.state.phase).not.toBe('paused')
    expect(failed.state.reviews).toBe(1)
    expect(failed.state.due).toEqual({ reason: 'the check lint failed', tail: 'FAIL: 3 tests' })
    expect(failed.state.checks!.lint).toMatchObject({ running: null, streak: 1, last: { result: 'fail' } })
    // The review goes out with the next prompt, once a turn ends having made progress
    const next = play([PACE_TURN, { ...END, progressed: true }], failed.state)
    expect(sent(next.effects)[0]!.prompt).toContain('the check lint failed')
    expect(sent(next.effects)[0]!.prompt).toContain('FAIL: 3 tests')
  })

  test('a failure in a row as often as the limit parks the run, naming the check', () => {
    let state = play([AUTO, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 0), END]).state
    for (let i = 1; i <= 3; i++) {
      state = play([finished('lint', { result: 'fail', exit: 1, output: 'FAIL ' + i, ticks: i })], state).state
      if (i < 3) state = play([PACE_TURN, TICK(1, ST('next', 'next', 'next'), i), END], state).state
    }
    expect(state.phase).toBe('paused')
    expect(state.why).toContain('lint')
  })

  test('a verdict for a Check the run no longer waits on, or after the run is over, says nothing', () => {
    const none = play([AUTO, PACE_TURN, END]).state
    expect(play([finished('lint')], none).effects).toEqual([])
    expect(play([finished('nope')], none).state).toEqual(none)
  })
})

describe('a review check', () => {
  const REPLAN = { kind: 'tool', call: { tool: 'pace_replan', why: 'the plan is wrong' }, steps: ST('done', 'next', 'next'), revision: 3, ticks: 5 }

  test('starts when a review is sent, on the revision and ticks the run last saw, in auto mode and under ultra pace', () => {
    for (const start of [AUTO, ULTRA_START]) {
      // A tick, then a replan that owes a review; the turn ends and the review goes out
      const owing = play([start, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), REPLAN])
      const out = play([END], owing.state)
      expect(sent(out.effects)[0]!.prompt).toContain('Review the plan')
      expect(checks(out.effects).filter(c => 'id' in c && c.id === 'lint-all')).toEqual([{ revision: 3, id: 'lint-all' }])
      expect(out.state.checks!['lint-all']!.running).toMatchObject({ revision: 3, ticks: 5 })
    }
  })

  test('is not started by a tick, nor when no review is sent', () => {
    const out = play([AUTO, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), END])
    expect(out.state.checks!['lint-all']).toBeUndefined()
  })
})

describe('a manual check', () => {
  const ready = () => play([AUTO, PACE_TURN, END]).state
  const ASK = (check: string) => ({ kind: 'tool', call: { tool: 'pace_check', check }, steps: ST('done', 'next', 'next'), revision: 3, ticks: 5 })

  test('never starts alone, through ticks and reviews; pace_check runs it, answers with a run id, and a second call says it is running', () => {
    const out = play([PACE_TURN, ASK('audit')], ready())
    expect(checks(out.effects)).toEqual([{ revision: 3, id: 'audit' }])
    expect(answered(out.effects)[0]!.text).toContain('audit-1')
    expect(out.state.checks!.audit!.running).toMatchObject({ revision: 3, ticks: 5, probe: true })
    const again = play([PACE_TURN, ASK('audit')], out.state)
    expect(checks(again.effects)).toEqual([])
    expect(answered(again.effects)[0]!.text).toContain('audit-1')
  })

  test('its end wakes the session with how it ended, and is no failure of the run\'s: no review is owed, nothing is parked', () => {
    const asked = play([PACE_TURN, ASK('audit')], ready()).state
    const out = play([finished('audit', { result: 'fail', exit: 1, output: 'FAIL audit', ticks: 5 }), END], asked)
    expect(out.state.checks!.audit).toMatchObject({ running: null, last: { result: 'fail' }, streak: 0 })
    expect(out.state.reviews).toBe(0)
    expect(out.state.due).toBeUndefined()
    expect(out.state.phase).not.toBe('paused')
  })

  test('a repeat with nothing changed since a pass answers with that pass', () => {
    const asked = play([PACE_TURN, ASK('audit')], ready()).state
    const passed = play([finished('audit', { ticks: 5 }), END], asked).state
    const again = play([PACE_TURN, ASK('audit')], passed)
    expect(checks(again.effects)).toEqual([])
    expect(answered(again.effects)[0]!.text).toContain('already passed')
  })
})

describe('pace_check and pace_wait name any check', () => {
  const base = () => play([AUTO, PACE_TURN, END]).state
  const call = (c: object) => ({ kind: 'tool', call: c, steps: ST('done', 'next', 'next'), revision: 3, ticks: 5 })

  test('a check the plan lacks is refused, listing the plan\'s', () => {
    const out = play([PACE_TURN, call({ tool: 'pace_check', check: 'nope' })], base())
    expect(answered(out.effects)[0]!.text).toContain('The plan has no check "nope": its checks are tests, lint, lint-all, audit.')
    expect(checks(out.effects)).toEqual([])
  })

  test('a wait on a check that is running is set and cleared by its end, saying how it ended; one that is not running is refused naming it', () => {
    const asked = play([PACE_TURN, call({ tool: 'pace_check', check: 'audit' })], base()).state
    const waiting = play([call({ tool: 'pace_wait', items: [{ kind: 'check', check: 'audit', max: 600 }], any: false }), END], asked)
    expect(waiting.state.phase).toBe('waiting')
    const out = play([finished('audit', { result: 'fail', exit: 1, output: 'FAIL', ticks: 5 })], waiting.state)
    expect(out.state.wait).toBeNull()
    expect(sent(out.effects)[0]!.prompt).toContain('the Check audit finished (failed)')
    const refused = play([PACE_TURN, call({ tool: 'pace_wait', items: [{ kind: 'check', check: 'lint', max: 600 }], any: false })], base())
    expect(answered(refused.effects)[0]!.text).toContain('No Check is running with the id lint')
  })
})

describe('a check with retries (a Check must pass once in retries + 1 runs, ADR 0028)', () => {
  const FLAKY_GOAL: Check = { ...GOAL, retries: 2 }
  const FLAKY_LINT = mk('lint', { retries: 2 })
  const failed = (id: string, n: number, ticks: number) => finished(id, { result: 'fail', exit: 1, output: 'FAIL ' + n, ticks, allTicked: id === 'tests' })

  test('the goal\'s Check that fails with retries left starts again at once and says nothing; after the last attempt it is the failure, with its tail, and one in a row', () => {
    let state = play([{ ...ULTRA_START, checks: [FLAKY_GOAL] }, PACE_TURN, TICK(3, ST('done', 'done', 'next'), 2)]).state
    for (const n of [1, 2]) {
      const out = play([failed('tests', n, 3)], state)
      expect(checks(out.effects)).toEqual([{ revision: 3 }])
      expect(sent(out.effects)).toEqual([])
      expect(out.state.reviews).toBe(0)
      expect(out.state.checks!.tests).toMatchObject({ last: { attempt: n }, streak: 0, running: { revision: 3, ticks: 3 } })
      state = out.state
    }
    const last = play([failed('tests', 3, 3)], state)
    expect(checks(last.effects)).toEqual([])
    expect(last.state.phase).not.toBe('paused')
    expect(last.state.reviews).toBe(1)
    expect(last.state.due).toEqual({ reason: 'the goal\'s check failed', tail: 'FAIL 3' })
    expect(last.state.checks!.tests).toMatchObject({ last: { attempt: 3 }, streak: 1, running: null })
  })

  test('another check does the same: it starts again at once, and speaks only after its last attempt', () => {
    let state = play([{ ...AUTO, checks: [FLAKY_LINT] }, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), END]).state
    for (const n of [1, 2]) {
      const out = play([failed('lint', n, 5)], state)
      expect(checks(out.effects)).toEqual([{ revision: 3, id: 'lint' }])
      expect(out.state.reviews).toBe(0)
      expect(out.state.due).toBeUndefined()
      expect(out.state.checks!.lint).toMatchObject({ last: { attempt: n }, streak: 0, running: { revision: 3, ticks: 5 } })
      state = out.state
    }
    const last = play([failed('lint', 3, 5)], state)
    expect(checks(last.effects)).toEqual([])
    expect(last.state.reviews).toBe(1)
    expect(last.state.due).toEqual({ reason: 'the check lint failed', tail: 'FAIL 3' })
    expect(last.state.checks!.lint).toMatchObject({ last: { attempt: 3 }, streak: 1, running: null })
  })

  test('a pass on a retry says nothing, owes no review, and is the check\'s result on its second attempt', () => {
    const first = play([{ ...AUTO, checks: [FLAKY_LINT] }, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), END, failed('lint', 1, 5)]).state
    const out = play([finished('lint', { ticks: 5 })], first)
    expect(sent(out.effects)).toEqual([])
    expect(out.state.reviews).toBe(0)
    expect(out.state.checks!.lint).toMatchObject({ running: null, last: { result: 'pass', attempt: 2 }, streak: 1 })
  })

  test('attempts that retries leave do not park the run: as many failed attempts as the limit, with retries to go, keep it running', () => {
    let state = play([{ ...AUTO, checks: [mk('lint', { retries: 3 })] }, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), END]).state
    for (let n = 1; n <= 3; n++) state = play([failed('lint', n, 5)], state).state
    expect(state.phase).not.toBe('paused')
    expect(state.checks!.lint).toMatchObject({ last: { attempt: 3 }, running: { ticks: 5 } })
  })
})

describe('a run restarted or stopped with checks running', () => {
  test('starts each again, by its id, as it does the goal\'s, and a stop takes them back', () => {
    const running = play([AUTO, PACE_TURN, TICK(1, ST('next', 'next', 'next'), 4), END]).state
    expect(checks(rearm(running, T).effects)).toEqual([{ revision: 3, id: 'lint' }])
    expect(play([{ kind: 'stop' }], running).effects.some(e => e.kind === 'killCheck')).toBe(true)
  })
})
describe('the goal is reached when every check gated on the goal has passed on the plan as it stands (the run file says so)', () => {
  const G1 = { ...GOAL, id: 'g1' }
  const G2 = mk('g2', { gate: 'goal', when: 'last-step' })
  const MANUAL = mk('audit-goal', { gate: 'goal', when: 'manual' })
  const NEARLY: Step[] = [...ST('done', 'done'), { text: 'Step 3', state: 'now', section: 'A' }]
  const setup = (planChecks: Check[] = [G1, G2]) => play([{ ...ULTRA_START, checks: planChecks }, PACE_TURN, TICK(3, NEARLY, 2)])
  /** The goal's own check ends (no id), or another by its id, with every step ticked at revision 3 */
  const end = (state: Run, id: string | undefined, result = 'pass') => play([{ ...finished(id as string, { allTicked: true, ticks: 3, result }), ...(id === undefined ? { check: undefined } : {}) }], state)
  const goalReached = (fx: Effect[]) => JSON.stringify(fx).includes('Goal reached')
  /** The run file this state writes, and what the plan says of it */
  const fileProblems = (s: Run, planChecks: Check[]) => {
    const file = toRunFile(s, { plan: { sha256: 'a'.repeat(64), revision: 3 }, steps: [{ id: 's1', state: 'done', substeps: {}, attempts: 0, done: { at: 1, evidence: 'x', commit: null, by: { session: 's', host: 'claude', model: 'opus', agent: null } }, assignee: null }], log: [] })
    const plan = { checks: planChecks, steps: [{ id: 's1', substeps: [] }], revisions: [{}, {}, {}] } as unknown as Plan
    return { file, problems: runProblems(file, plan).map(p => p.message) }
  }

  test('ticking the last step starts every goal check: the goal\'s own by its marker, the other by its id', () => {
    expect(checks(setup().all)).toEqual([{ revision: 3 }, { revision: 3, id: 'g2' }])
  })

  test('the goal check passing first does not end the run while the other has not passed; the other passing then does, and the run file of each state is the plan\'s', () => {
    const first = end(setup().state, undefined)
    expect(first.state.phase).not.toBe('done')
    expect(goalReached(first.effects)).toBe(false)
    expect(fileProblems(first.state, [G1, G2]).file.phase).not.toBe('done')
    const last = end(first.state, 'g2')
    expect(last.state.phase).toBe('done')
    expect(goalReached(last.effects)).toBe(true)
    expect(fileProblems({ ...last.state, mode: 'ultra' }, [G1, G2]).problems).toEqual([])
  })

  test('the other passing first, then the goal check, ends it the same', () => {
    const first = end(setup().state, 'g2')
    expect(first.state.phase).not.toBe('done')
    expect(goalReached(first.effects)).toBe(false)
    const last = end(first.state, undefined)
    expect(last.state.phase).toBe('done')
    expect(goalReached(last.effects)).toBe(true)
    expect(fileProblems({ ...last.state, mode: 'ultra' }, [G1, G2]).problems).toEqual([])
  })

  test('while another goal check is still out the run waits for it: the pass of one wakes nobody and sends nothing, in either order, and the run goes on waiting for the last', () => {
    const idle = play([{ ...ULTRA_START, checks: [G1, G2] }, PACE_TURN, TICK(3, NEARLY, 2), END]).state
    for (const id of [undefined, 'g2']) {
      const first = end(idle, id)
      expect(first.state.phase).toBe('waiting')
      expect(sent(first.effects)).toEqual([])
      expect(first.state.wake ?? []).toEqual([])
      const last = end(first.state, id === undefined ? 'g2' : undefined)
      expect(last.state.phase).toBe('done')
    }
  })

  test('a goal check that failed keeps the run from ending, in either order', () => {
    const failedFirst = end(end(setup().state, 'g2', 'fail').state, undefined)
    expect(failedFirst.state.phase).not.toBe('done')
    expect(goalReached(failedFirst.effects)).toBe(false)
    const failedLast = end(end(setup().state, undefined).state, 'g2', 'fail')
    expect(failedLast.state.phase).not.toBe('done')
    expect(goalReached(failedLast.effects)).toBe(false)
  })

  test('a goal check that runs only when asked is owed a pass too', () => {
    const out = end(setup([G1, MANUAL]).state, undefined)
    expect(out.state.phase).not.toBe('done')
    expect(goalReached(out.effects)).toBe(false)
  })

  test('the last of three to pass ends it, whichever it is, and not before', () => {
    const G3 = mk('g3', { gate: 'goal', when: 'last-step' })
    const s0 = setup([G1, G2, G3]).state
    const a = end(end(s0, 'g2').state, 'g3')
    expect(a.state.phase).not.toBe('done')
    const b = end(end(s0, undefined).state, 'g3')
    expect(b.state.phase).not.toBe('done')
    expect(goalReached(b.effects)).toBe(false)
    expect(end(b.state, 'g2').state.phase).toBe('done')
    expect(end(a.state, undefined).state.phase).toBe('done')
  })

  test('a goal check the model asked for (pace_check), passing with every step ticked, does not end it while the other has not passed', () => {
    const probed = (planChecks: Check[]) => play([{ ...ULTRA_START, checks: planChecks }, PACE_TURN, { kind: 'tool', call: { tool: 'pace_check' }, steps: NEARLY, revision: 3, ticks: 2 }]).state
    expect(probed([G1, G2]).check).toEqual({ revision: 3, probe: true })
    const out = end(probed([G1, G2]), undefined)
    expect(out.state.phase).not.toBe('done')
    expect(goalReached(out.effects)).toBe(false)
    expect(end(probed([G1]), undefined).state.phase).toBe('done')
  })

  test('pace_goal runs every goal check now: with the goal\'s own already passed it starts the other, and the run ends when that passes', () => {
    const ALL: Step[] = ST('done', 'done', 'done')
    const probed = play([{ ...ULTRA_START, checks: [G1, G2] }, PACE_TURN, { kind: 'tool', call: { tool: 'pace_check' }, steps: ALL, revision: 3, ticks: 3 }]).state
    const passed = end(probed, undefined).state
    const asked = play([{ kind: 'tool', call: { tool: 'pace_goal' }, steps: ALL, revision: 3, ticks: 3 }], passed)
    expect(goalReached(asked.effects)).toBe(false)
    expect(asked.state.phase).not.toBe('done')
    expect(checks(asked.effects)).toEqual([{ revision: 3, id: 'g2' }])
    expect(end(asked.state, 'g2').state.phase).toBe('done')
  })

  test('pace_goal with nothing passed yet starts the goal check and every other goal check', () => {
    const out = play([{ ...ULTRA_START, checks: [G1, G2] }, PACE_TURN, { kind: 'tool', call: { tool: 'pace_goal' }, steps: ST('done', 'done', 'done'), revision: 3, ticks: 3 }])
    expect(checks(out.all)).toEqual([{ revision: 3 }, { revision: 3, id: 'g2' }])
  })

  test('with one goal check the pass ends the run, as it did', () => {
    const out = end(setup([G1]).state, undefined)
    expect(out.state.phase).toBe('done')
    expect(goalReached(out.effects)).toBe(true)
  })
})
