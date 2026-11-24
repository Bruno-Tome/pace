import { describe, expect, test } from 'claude-code/testing'

import { TAIL_LINES, attemptOf, checkOf, commandText, lineCheck, namedChecks, recordRun, seenChecks, streakText, type Check, type CheckRun, type CheckState, type ChecksState } from '../core/checks.ts'

const T0 = Date.UTC(2026, 10, 24, 12)
const MIN = 60_000

const check = (id: string, over: Partial<Check> = {}): Check => ({
  id, command: { shell: 'sh scripts/goal-check.sh' }, cwd: null, timeoutMinutes: 10, env: [], pass: { exit: 0, contains: null },
  gate: 'goal', when: 'last-step', retries: 0, ...over,
})
const run = (result: CheckRun['result'], over: Partial<CheckRun> = {}): CheckRun => ({ result, revision: 1, ticks: 5, attempt: 1, at: T0 - MIN, output: '', ...over })
const state = (last: CheckRun | null = null, over: Partial<CheckState> = {}): CheckState => ({ last, running: null, runs: last ? 1 : 0, streak: last ? 1 : 0, ...over })
const at = (checks: Record<string, CheckState>, over: Partial<ChecksState> = {}): ChecksState => ({
  revision: 1, ticks: 5, allDone: true, reviewing: false, asked: [], failLimit: 3, checks, ...over,
})
const verdict = (id: string, checks: Check[], s: ChecksState) => checkOf(checks, s, T0).verdicts.find(v => v.id === id)

describe('a check that is due', () => {
  test('a last-step check waits while steps are open, and starts when the last one is done', () => {
    const c = [check('goal')]
    expect(checkOf(c, at({ goal: state() }, { allDone: false }), T0)).toMatchObject({ start: [], done: false, verdicts: [{ id: 'goal', kind: 'idle' }] })
    expect(checkOf(c, at({ goal: state() }), T0)).toMatchObject({ start: ['goal'], done: false, verdicts: [{ id: 'goal', kind: 'start', why: 'due' }] })
  })

  test('a check the run has no state for yet is as one that never ran', () => {
    expect(checkOf([check('goal')], at({}), T0).start).toEqual(['goal'])
  })

  test('an each-step check starts after a tick it has not seen, and not before the first', () => {
    const c = [check('unit', { when: 'each-step', gate: 'step' })]
    expect(checkOf(c, at({ unit: state() }, { ticks: 0, allDone: false }), T0).start).toEqual([])
    expect(checkOf(c, at({ unit: state() }, { ticks: 1, allDone: false }), T0).start).toEqual(['unit'])
    expect(checkOf(c, at({ unit: state(run('pass', { ticks: 1 })) }, { ticks: 1, allDone: false }), T0).start).toEqual([])
    expect(checkOf(c, at({ unit: state(run('pass', { ticks: 1 })) }, { ticks: 2, allDone: false }), T0).start).toEqual(['unit'])
  })

  test('a review check starts when a review does, and not otherwise', () => {
    const c = [check('lint', { when: 'review', gate: 'none' })]
    expect(checkOf(c, at({ lint: state() }), T0).start).toEqual([])
    expect(checkOf(c, at({ lint: state() }, { reviewing: true }), T0).start).toEqual(['lint'])
  })

  test('a manual check starts only when asked for', () => {
    const c = [check('slow', { when: 'manual', gate: 'none' })]
    expect(checkOf(c, at({ slow: state() }), T0).start).toEqual([])
    expect(verdict('slow', c, at({ slow: state() }, { asked: ['slow'] }))).toEqual({ id: 'slow', kind: 'start', why: 'asked' })
  })

  test('asking for a check that already passed on this plan answers with that pass, and runs nothing', () => {
    const c = [check('goal')]
    const o = checkOf(c, at({ goal: state(run('pass')) }, { asked: ['goal'] }), T0)
    expect(o.start).toEqual([])
    expect(o.verdicts).toEqual([{ id: 'goal', kind: 'pass' }])
  })

  test('asking for a check that failed on this plan runs it again', () => {
    const c = [check('goal')]
    expect(verdict('goal', c, at({ goal: state(run('fail')) }, { asked: ['goal'] }))).toEqual({ id: 'goal', kind: 'start', why: 'asked' })
  })
})

describe('a pass', () => {
  test('at the current revision and ticks, with every step done, is the goal done', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('pass')) }), T0)
    expect(o).toMatchObject({ done: true, start: [], parked: null, verdicts: [{ id: 'goal', kind: 'pass' }] })
  })

  test('at an older plan revision is not a pass: it is stale and runs again', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('pass', { revision: 1 })) }, { revision: 2 }), T0)
    expect(o).toMatchObject({ done: false, start: ['goal'], verdicts: [{ id: 'goal', kind: 'start', why: 'stale' }] })
  })

  test('with a step ticked since is stale and runs again', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('pass', { ticks: 5 })) }, { ticks: 6 }), T0)
    expect(o).toMatchObject({ done: false, start: ['goal'], verdicts: [{ id: 'goal', kind: 'start', why: 'stale' }] })
  })

  test('gone stale while a step is open is only stale: it waits for the last step', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('pass', { ticks: 5 })) }, { ticks: 6, allDone: false }), T0)
    expect(o).toMatchObject({ done: false, start: [], verdicts: [{ id: 'goal', kind: 'stale' }] })
  })

  test('with a step open is not the goal done, whatever the pass', () => {
    expect(checkOf([check('goal')], at({ goal: state(run('pass')) }, { allDone: false }), T0).done).toBe(false)
  })
})

describe('what ends a goal', () => {
  test('only goal checks count: a failed check that gates nothing does not hold the goal back', () => {
    const c = [check('goal'), check('lint', { gate: 'none', when: 'review' })]
    expect(checkOf(c, at({ goal: state(run('pass')), lint: state(run('fail')) }), T0).done).toBe(true)
  })

  test('a plan with no goal check is never done by checks', () => {
    expect(checkOf([check('unit', { gate: 'step' })], at({ unit: state(run('pass')) }), T0).done).toBe(false)
    expect(checkOf([], at({}), T0)).toEqual({ verdicts: [], start: [], stop: [], done: false, parked: null })
  })

  test('every goal check must pass', () => {
    const c = [check('a'), check('b')]
    expect(checkOf(c, at({ a: state(run('pass')), b: state(run('fail')) }), T0).done).toBe(false)
    expect(checkOf(c, at({ a: state(run('pass')), b: state(run('pass')) }), T0).done).toBe(true)
  })
})

describe('a fail', () => {
  const out = Array.from({ length: TAIL_LINES + 20 }, (_, i) => 'line ' + (i + 1)).join('\n')

  test('carries the tail of its output and starts nothing until the work changes', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('fail', { output: out })) }), T0)
    const v = o.verdicts[0]
    expect(o.start).toEqual([])
    expect(o.done).toBe(false)
    expect(v).toMatchObject({ id: 'goal', kind: 'fail' })
    const tail = (v as { tail: string }).tail.split('\n')
    expect(tail.length).toBe(TAIL_LINES)
    expect(tail[tail.length - 1]).toBe('line ' + (TAIL_LINES + 20))
  })

  test('on an older plan is no verdict on this one: the check is due again', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('fail', { ticks: 4 })) }), T0)
    expect(o.verdicts[0]).toEqual({ id: 'goal', kind: 'start', why: 'due' })
  })

  test('is run again at once while retries remain, and judged when they are spent', () => {
    const c = [check('goal', { retries: 2 })]
    expect(verdict('goal', c, at({ goal: state(run('fail', { attempt: 1 })) }))).toEqual({ id: 'goal', kind: 'start', why: 'retry' })
    expect(verdict('goal', c, at({ goal: state(run('fail', { attempt: 2 })) }))).toEqual({ id: 'goal', kind: 'start', why: 'retry' })
    expect(verdict('goal', c, at({ goal: state(run('fail', { attempt: 3 })) }))).toMatchObject({ kind: 'fail' })
  })

  test('parks the run after failLimit in a row, and not before', () => {
    const c = [check('goal')]
    const two = checkOf(c, at({ goal: state(run('fail'), { streak: 2 }) }), T0)
    expect(two.parked).toBeNull()
    const three = checkOf(c, at({ goal: state(run('fail'), { streak: 3 }) }), T0)
    expect(three.parked).toMatch('failed 3 times in a row')
    expect(three.verdicts[0]).toMatchObject({ kind: 'parked' })
    expect(three.start).toEqual([])
  })
})

describe('a timeout is not a fail', () => {
  test('says only that it ran too long, with no output taken for a failure', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('timeout', { output: 'FAIL: something' })) }), T0)
    expect(o.verdicts[0]).toEqual({ id: 'goal', kind: 'timeout' })
    expect(o.parked).toBeNull()
    expect(o.start).toEqual([])
  })

  test('is not run again at once whatever the retries, since the same time would be spent', () => {
    expect(verdict('goal', [check('goal', { retries: 2 })], at({ goal: state(run('timeout')) }))).toEqual({ id: 'goal', kind: 'timeout' })
  })

  test('parks the run after as many in a row as a fail would, so it cannot go on for ever', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('timeout'), { streak: 3 }) }), T0)
    expect(o.parked).toMatch('timed out 3 times in a row')
  })
})

describe('a check that could not start', () => {
  test('is told apart, with why, and is not a fail', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('unstarted', { output: 'spawn sh ENOENT' })) }), T0)
    expect(o.verdicts[0]).toEqual({ id: 'goal', kind: 'unstarted', why: 'spawn sh ENOENT' })
    expect(o.parked).toBeNull()
  })

  test('twice in a row parks the run, as nothing was learned', () => {
    const o = checkOf([check('goal')], at({ goal: state(run('unstarted', { output: 'no such folder' }), { streak: 2 }) }), T0)
    expect(o.parked).toMatch('could not start 2 times in a row')
    expect(o.verdicts[0]).toMatchObject({ kind: 'parked' })
  })
})

describe('a check under way', () => {
  const running = (startedAt: number, over: Partial<NonNullable<CheckState['running']>> = {}) => state(null, { running: { startedAt, revision: 1, ticks: 5, ...over } })

  test('is left to run, and started by no one else', () => {
    const o = checkOf([check('goal')], at({ goal: running(T0 - MIN) }), T0)
    expect(o).toMatchObject({ start: [], stop: [], done: false, verdicts: [{ id: 'goal', kind: 'running', overdue: false, outdated: false }] })
  })

  test('is overdue only after its timeout, to the millisecond', () => {
    const c = [check('goal', { timeoutMinutes: 10 })]
    expect(checkOf(c, at({ goal: running(T0 - 10 * MIN) }), T0).stop).toEqual([])
    const late = checkOf(c, at({ goal: running(T0 - 10 * MIN - 1) }), T0)
    expect(late.stop).toEqual(['goal'])
    expect(late.verdicts[0]).toMatchObject({ kind: 'running', overdue: true })
  })

  test('on an older plan is outdated: its pass will be stale, and it is not stopped for that', () => {
    const o = checkOf([check('goal')], at({ goal: running(T0 - MIN) }, { ticks: 6 }), T0)
    expect(o.verdicts[0]).toMatchObject({ kind: 'running', outdated: true })
    expect(o.stop).toEqual([])
  })

  test('a second start is never owed while one runs, even when asked for', () => {
    expect(checkOf([check('goal')], at({ goal: running(T0 - MIN) }, { asked: ['goal'] }), T0).start).toEqual([])
  })
})

describe('a check asked for while the run is parked on it', () => {
  test('is started: asking lifts the park, and the next failure parks it again', () => {
    const c = [check('goal')]
    expect(verdict('goal', c, at({ goal: state(run('fail'), { streak: 3 }) }, { asked: ['goal'] }))).toEqual({ id: 'goal', kind: 'start', why: 'asked' })
    expect(checkOf(c, at({ goal: state(run('fail'), { streak: 3 }) }, { asked: ['goal'] }), T0).parked).toBeNull()
  })
})

describe('the Check: line as a check', () => {
  test('is one shell check that gates the goal, runs when the last step is done, and does not retry', () => {
    expect(lineCheck('sh scripts/goal-check.sh', 20)).toEqual({
      id: 'goal', command: { shell: 'sh scripts/goal-check.sh' }, cwd: null, timeoutMinutes: 20, env: [], pass: { exit: 0, contains: null },
      gate: 'goal', when: 'last-step', retries: 0,
    })
  })
})

describe('what a run of a check leaves in its state', () => {
  test('the first run is one run, a streak of one', () => {
    expect(recordRun(undefined, run('fail'))).toEqual({ last: run('fail'), running: null, runs: 1, streak: 1 })
  })

  test('the same result again lengthens the streak, and another result starts it over', () => {
    const one = recordRun(undefined, run('fail'))
    const two = recordRun(one, run('fail', { at: T0 }))
    expect(two).toMatchObject({ runs: 2, streak: 2 })
    expect(recordRun(two, run('timeout'))).toMatchObject({ runs: 3, streak: 1 })
    expect(recordRun(two, run('pass'))).toMatchObject({ runs: 3, streak: 1 })
  })

  test('a run in hand is over: nothing is left running', () => {
    const st = state(null, { running: { startedAt: T0, revision: 1, ticks: 5 } })
    expect(recordRun(st, run('pass')).running).toBeNull()
  })
})

describe('a check\'s retries are counted (a Check must pass once in retries + 1 runs, ADR 0028)', () => {
  const flaky = check('goal', { retries: 2 })

  test('a run is the first of its round, and the one after a failed run of the same plan while retries are left, up to retries + 1', () => {
    expect(attemptOf(flaky, null, 1, 5)).toBe(1)
    expect(attemptOf(flaky, run('fail', { attempt: 1 }), 1, 5)).toBe(2)
    expect(attemptOf(flaky, run('fail', { attempt: 2 }), 1, 5)).toBe(3)
    // The third attempt was the last: a run after it is a new round
    expect(attemptOf(flaky, run('fail', { attempt: 3 }), 1, 5)).toBe(1)
  })

  test('a run after a pass, a timeout, another revision or another count of ticks starts a round, and a Check with no retries is always the first', () => {
    expect(attemptOf(flaky, run('pass'), 1, 5)).toBe(1)
    expect(attemptOf(flaky, run('timeout'), 1, 5)).toBe(1)
    expect(attemptOf(flaky, run('fail'), 2, 5)).toBe(1)
    expect(attemptOf(flaky, run('fail'), 1, 6)).toBe(1)
    expect(attemptOf(check('goal'), run('fail'), 1, 5)).toBe(1)
  })

  test('a round of failures is one failure in a row, counted when it ends: the attempts that leave retries to go do not lengthen the streak', () => {
    const first = recordRun(undefined, run('fail', { attempt: 1 }), 2)
    expect(first).toMatchObject({ runs: 1, streak: 0, last: { attempt: 1 } })
    const second = recordRun(first, run('fail', { attempt: 2 }), 2)
    expect(second).toMatchObject({ runs: 2, streak: 0 })
    const third = recordRun(second, run('fail', { attempt: 3 }), 2)
    expect(third).toMatchObject({ runs: 3, streak: 1, last: { attempt: 3 } })
    // A second round that fails to the end is the second failure in a row
    const again = recordRun(recordRun(recordRun(third, run('fail', { attempt: 1 }), 2), run('fail', { attempt: 2 }), 2), run('fail', { attempt: 3 }), 2)
    expect(again.streak).toBe(2)
  })

  test('a pass on a retry ends the failures: the streak is the pass\'s, and a failed first attempt after a pass starts from none', () => {
    const failed = recordRun(recordRun(undefined, run('pass'), 2), run('fail', { attempt: 1 }), 2)
    expect(failed.streak).toBe(0)
    expect(recordRun(failed, run('pass', { attempt: 2 }), 2)).toMatchObject({ streak: 1, last: { result: 'pass' } })
  })

  test('a Check with no retries counts every failure at once, as it did', () => {
    expect(recordRun(undefined, run('fail'), 0).streak).toBe(1)
    expect(recordRun(recordRun(undefined, run('fail'), 0), run('fail'), 0).streak).toBe(2)
  })

  test('a failed run is retried at once while retries are left, and is the fail verdict, with the tail, after the last', () => {
    const c = [flaky]
    expect(verdict('goal', c, at({ goal: state(run('fail', { attempt: 2 }), { streak: 0 }) }))).toEqual({ id: 'goal', kind: 'start', why: 'retry' })
    expect(verdict('goal', c, at({ goal: state(run('fail', { attempt: 3, output: 'a\nFAIL 3' }), { streak: 1 }) }))).toMatchObject({ kind: 'fail', tail: 'a\nFAIL 3' })
  })
})

describe('a streak in words', () => {
  test('each result says it in the run\'s vocabulary', () => {
    expect(streakText('fail', 3)).toBe('failed 3 times in a row')
    expect(streakText('timeout', 3)).toBe('timed out 3 times in a row')
    expect(streakText('unstarted', 2)).toBe('could not start 2 times in a row')
    expect(streakText('pass', 2)).toBe('passed 2 times in a row')
  })
})

describe('the checks a run will run, named', () => {
  const lint = check('lint', { command: { argv: ['npm', 'run', 'lint'] }, gate: 'none', when: 'each-step' })

  test('a check\'s command is its shell line as it is, or its argv with a word that has a space or a quote in double quotes, for reading', () => {
    expect(commandText(check('goal'))).toBe('sh scripts/goal-check.sh')
    expect(commandText(check('x', { command: { argv: ['node', 'a b.ts', "it's", 'plain'] } }))).toBe('node "a b.ts" "it\'s" plain')
  })

  test('the one goal check of a Check: line is named as it always was', () => {
    expect(namedChecks([check('goal', { command: { shell: 'npm test' } })])).toBe('Check: npm test')
  })

  test('no checks are none, and several are each named with when it runs', () => {
    expect(namedChecks([])).toBe('')
    expect(namedChecks([check('goal', { command: { shell: 'npm test' } }), lint])).toBe('Checks: goal: npm test; lint: npm run lint (each step)')
    expect(namedChecks([lint])).toBe('Checks: lint: npm run lint (each step)')
  })
})

describe('what each check left, in words', () => {
  const NOW = T0 + 3 * MIN

  test('a check that never ran is not said', () => {
    expect(seenChecks(undefined, NOW)).toEqual([])
    expect(seenChecks({ goal: state() }, NOW)).toEqual([])
  })

  test('the last result of each, by id, and which are no pass', () => {
    const seen = seenChecks({ lint: state(run('pass')), goal: state(run('fail'), { streak: 2 }), slow: state(run('timeout')), dead: state(run('unstarted')) }, NOW)
    expect(seen).toEqual([
      { id: 'dead', text: 'could not start', bad: true },
      { id: 'goal', text: 'failed 2× in a row', bad: true },
      { id: 'lint', text: 'passed', bad: false },
      { id: 'slow', text: 'timed out', bad: true },
    ])
  })

  test('a check under way is said with how long, and what it last did', () => {
    const under = { startedAt: T0, revision: 1, ticks: 0 }
    expect(seenChecks({ goal: state(null, { running: under }) }, NOW)).toEqual([{ id: 'goal', text: 'running 3m', bad: false }])
    expect(seenChecks({ goal: state(run('fail'), { running: under }) }, NOW)).toEqual([{ id: 'goal', text: 'running 3m (last: failed)', bad: false }])
  })
})
