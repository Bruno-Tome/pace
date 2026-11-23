import { describe, expect, test } from 'claude-code/testing'

import type { PaceQuota, PaceSnapshot } from '../types'
import { answerQuestions, decide, effortFor, markerOf, protocol, resumed, upkeep, warmModeFor, withIgnore } from '../core/auto.ts'
import { forModel, withoutIgnored } from '../core/quota.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const H = 3600_000
const MIN = 60_000

const quota = (over: Partial<PaceQuota> = {}): PaceQuota => ({
  key: 'five_hour', name: '5-hour window', percent: 40, status: 'onPace', resetsAt: NOW + 2 * H, runOutAt: null,
  rate: { level: 'ok', promptsPerHour: 6, usdPerHour: 10, usdBudgetPerHour: 30, percentPerHour: 10, percentBudgetPerHour: 30, percentAtReset: null, costPerPrompt: 1, emptyIn: null },
  ...over,
})

const snap = (over: Partial<PaceSnapshot> = {}): PaceSnapshot => ({
  at: NOW,
  quotas: [quota()],
  cache: { tokens: 200_000, window: 1_000_000, ttl: '1h', secondsLeft: 3000, nextWarm: 20_000, nextCold: 400_000, nextWarmUsd: null, nextColdUsd: null },
  spend: { usdPerHour: 10, sessions: 1, usdPerPrompt: 1 },
  gassedOut: false,
  advice: [],
  modes: { onPace: false, auto: null },
  ...over,
})

const AUTO = { plan: 'ROADMAP.md', turns: 3, max: 40 }

describe('auto mode', () => {
  test('reads how a turn ended from its last PACE line', () => {
    expect(markerOf('Did step 2.\nPACE: NEXT')).toEqual({ kind: 'next' })
    expect(markerOf('All done.\nPACE: DONE')).toEqual({ kind: 'done' })
    expect(markerOf('PACE: BLOCKED needs an API key')).toEqual({ kind: 'blocked', reason: 'needs an API key' })
    expect(markerOf('no marker at all')).toEqual({ kind: 'next' })
  })

  test('reads ultra pace\'s markers: a turn that claims the goal, and one that asks for a review with its reason', () => {
    expect(markerOf('Every criterion holds.\nPACE: GOAL')).toEqual({ kind: 'goal' })
    expect(markerOf('PACE: REPLAN the parser needs splitting first')).toEqual({ kind: 'replan', reason: 'the parser needs splitting first' })
    expect(markerOf('PACE: REPLAN')).toEqual({ kind: 'replan' })
  })

  test('reads a turn that waits on background work', () => {
    expect(markerOf('Started the suite.\nPACE: WAITING the test run')).toEqual({ kind: 'waiting', reason: 'the test run' })
  })

  test('sends nothing while Claude waits on background work, checking in after 15 minutes in case it hangs', () => {
    expect(decide({ auto: AUTO, snap: snap(), answer: 'PACE: WAITING the test run', aborted: false, progressed: true }))
      .toMatchObject({ kind: 'wait', until: NOW + 15 * MIN, why: 'Waiting on the test run' })
    // Never a handoff under work still running: /clear would lose track of it
    const heavy = snap({ cache: { ...snap().cache!, tokens: 700_000 } })
    expect(decide({ auto: AUTO, snap: heavy, answer: 'PACE: WAITING the test run', aborted: false, progressed: true }).kind).toBe('wait')
  })

  test('backs off when turns stop making progress: the plan and the handoff file unchanged', () => {
    const after = (stalls: number, progressed?: boolean) => decide({ auto: { ...AUTO, stalls }, snap: snap(), answer: 'Still waiting.', aborted: false, progressed })
    // One quiet turn is fine: it may have been checking on something
    expect(after(0, false)).toMatchObject({ kind: 'continue', stalls: 1 })
    // Two in a row: stop prompting, and wait longer each time, up to half an hour
    expect(after(1, false)).toMatchObject({ kind: 'wait', until: NOW + 5 * MIN, stalls: 2 })
    expect(after(2, false)).toMatchObject({ kind: 'wait', until: NOW + 10 * MIN, stalls: 3 })
    expect(after(3, false)).toMatchObject({ kind: 'wait', until: NOW + 20 * MIN, stalls: 4 })
    expect(after(6, false)).toMatchObject({ kind: 'wait', until: NOW + 30 * MIN, stalls: 7 })
    // A turn that moves the plan starts over
    expect(after(4, true)).toMatchObject({ kind: 'continue', stalls: 0 })
    // A check-in after a wait, with no turn to judge, keeps the count so the next quiet turn waits longer
    expect(after(4)).toMatchObject({ kind: 'continue', stalls: 4 })
  })

  test('continues with the next step, the pacing it should know about in the prompt', () => {
    const d = decide({ auto: AUTO, snap: snap(), answer: 'PACE: NEXT', aborted: false })
    expect(d.kind).toBe('continue')
    expect(d.kind === 'continue' && d.prompt).toContain('ROADMAP.md')
    const over = decide({ auto: AUTO, snap: snap({ quotas: [quota(), quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'over' })] }), answer: '', aborted: false })
    expect(over.kind === 'continue' && over.prompt).toMatch(/Week · Fable is over pace.*subagents/)
  })

  test('stops when the plan is done or blocked, at the turn cap, and pauses when you interrupt', () => {
    expect(decide({ auto: AUTO, snap: snap(), answer: 'PACE: DONE', aborted: false })).toMatchObject({ kind: 'stop', why: 'Plan done: ROADMAP.md' })
    expect(decide({ auto: AUTO, snap: snap(), answer: 'PACE: BLOCKED no key', aborted: false })).toMatchObject({ kind: 'stop', why: 'Blocked: no key' })
    expect(decide({ auto: { ...AUTO, turns: 40 }, snap: snap(), answer: '', aborted: false }).kind).toBe('stop')
    expect(decide({ auto: AUTO, snap: snap(), answer: '', aborted: true }).kind).toBe('pause')
  })

  test("paces only by the quotas the session's model draws on: another model's week neither holds it nor steers it", () => {
    const fable = quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'over', rate: { ...quota().rate, level: 'fast', emptyIn: null } })
    const withFable = snap({ quotas: [quota(), fable] })
    const opus = decide({ auto: AUTO, snap: withFable, answer: '', aborted: false, model: 'claude-opus-5-5' })
    expect(opus.kind).toBe('continue')
    expect(opus.kind === 'continue' && opus.prompt).not.toContain('Pace:')
    expect(decide({ auto: AUTO, snap: withFable, answer: '', aborted: false, model: 'claude-fable-5-1' }).kind).toBe('hold')
    // Before the session's model is known, every quota counts
    expect(decide({ auto: AUTO, snap: withFable, answer: '', aborted: false }).kind).toBe('hold')
    const gassed = snap({ quotas: [quota(), { ...fable, status: 'gassedOut', resetsAt: NOW + 2 * H }] })
    expect(decide({ auto: AUTO, snap: gassed, answer: '', aborted: false, model: 'claude-opus-5-5[1m]' }).kind).toBe('continue')
  })

  test('holds until a gassed-out quota resets, and while the rate would gas one out before its reset', () => {
    const out = decide({ auto: AUTO, snap: snap({ gassedOut: true, quotas: [quota({ percent: 100, status: 'gassedOut' })] }), answer: '', aborted: false })
    expect(out).toMatchObject({ kind: 'hold', until: NOW + 2 * H + 60_000 })
    expect(out.kind === 'hold' && out.why).toContain('Gassed out')
    const fast = decide({ auto: AUTO, snap: snap({ quotas: [quota({ rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] }), answer: '', aborted: false })
    expect(fast).toMatchObject({ kind: 'hold', until: NOW + 15 * 60_000 })
    expect(fast.kind === 'hold' && fast.why).toContain('gasses out in 30m')
  })

  test('hands off to a fresh context when this one is heavy, or cold and large', () => {
    const heavy = snap({ cache: { ...snap().cache!, tokens: 650_000 } })
    const d = decide({ auto: AUTO, snap: heavy, answer: '', aborted: false })
    expect(d.kind).toBe('handoff')
    expect(d.kind === 'handoff' && d.prompt).toContain('.pace/handoff.md')
    const cold = snap({ cache: { ...snap().cache!, tokens: 150_000, secondsLeft: 0 } })
    expect(decide({ auto: AUTO, snap: cold, answer: '', aborted: false }).kind).toBe('handoff')
  })

  test('a context with no known window is not heavy: no handoff on every turn, no compaction', () => {
    // A warm context of 20k tokens whose window came through as 0, or not at all
    for (const window of [0, undefined as unknown as number]) {
      const s = snap({ cache: { ...snap().cache!, tokens: 20_000, window } })
      expect(decide({ auto: AUTO, snap: s, answer: '', aborted: false }).kind).toBe('continue')
      expect(upkeep(s)).toBeNull()
    }
  })

  test('its instructions are fixed text, so the system prompt stays cached', () => {
    expect(protocol()).toBe(protocol())
    expect(protocol()).toMatch(/PACE: NEXT/)
    expect(protocol()).toMatch(/subagent/i)
    expect(protocol()).toMatch(/\.pace\/handoff\.md/)
  })

  test('its instructions ask for a closing report before DONE or BLOCKED', () => {
    const p = protocol()
    expect(p).toMatch(/before .*PACE: DONE.*PACE: BLOCKED|before .*PACE: BLOCKED.*PACE: DONE/i)
    for (const part of ['What got done', 'Why it stopped', 'What needs you', 'urgency', 'How to do it', 'The plan now']) expect(p).toContain(part)
  })

  test('its instructions say to wait for background work, never poll it', () => {
    expect(protocol()).toContain('PACE: WAITING')
  })

  test('its instructions say which questions pace does not answer, so a declined one is no surprise', () => {
    // "take the recommended option" is not the whole rule: merging, secrets, credentials and protected files are the user's
    const p = protocol()
    for (const word of ['merging', 'secrets', 'credentials', 'protected files', 'Never auto-answer:']) expect(p).toContain(word)
  })

  test('answers a question for you with the recommended option, else the first', () => {
    expect(answerQuestions([
      { question: 'Which?', header: 'h', multiSelect: false, options: [{ label: 'A' }, { label: 'B (Recommended)' }] },
      { question: 'Name?', header: 'h', multiSelect: false, options: [{ label: 'X' }, { label: 'Y' }] },
      { question: 'How many?', header: 'h', kind: 'number', multiSelect: false, options: [], min: 1, max: 9, defaultValue: 3 },
    ])).toEqual({ 'Which?': 'B (Recommended)', 'Name?': 'X', 'How many?': '3' })
  })
})

describe('on pace mode', () => {
  test('compacts a heavy context while its cache is still warm, the cheapest moment to', () => {
    expect(upkeep(snap({ cache: { ...snap().cache!, tokens: 650_000 } }))).toBe('compact')
    expect(upkeep(snap())).toBeNull()
    expect(upkeep(snap({ cache: { ...snap().cache!, tokens: 650_000, secondsLeft: 0 } }))).toBeNull()
  })

  test('keeps an idle cache warm: compacting a large context, pinging a small one, your own warm mode first', () => {
    expect(warmModeFor({ onPace: true, warm: 'off' }, snap({ cache: { ...snap().cache!, tokens: 400_000 } }))).toBe('compact')
    expect(warmModeFor({ onPace: true, warm: 'off' }, snap())).toBe('ping')
    expect(warmModeFor({ onPace: true, warm: 'ping' }, snap({ cache: { ...snap().cache!, tokens: 400_000 } }))).toBe('ping')
    expect(warmModeFor({ onPace: false, warm: 'off' }, snap())).toBe('off')
  })
})

describe('effort in a burst', () => {
  const burst = snap({ quotas: [quota({ rate: { ...quota().rate, level: 'burst', emptyIn: 1800 } })] })

  test('thinks one level lighter while the rate would run a quota out before its reset', () => {
    expect(effortFor(burst, 'high')).toBe('medium')
    expect(effortFor(burst, 'max')).toBe('xhigh')
    // Too fast with a known run-out is lighter too
    expect(effortFor(snap({ quotas: [quota({ rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] }), 'high')).toBe('medium')
  })

  test('keeps the effort asked once the rate is steady, and never goes below low', () => {
    expect(effortFor(snap(), 'high')).toBe('high')
    expect(effortFor(burst, 'low')).toBe('low')
    expect(effortFor(burst, undefined)).toBeUndefined()
    expect(effortFor(burst, 4000)).toBe(4000)
  })

  test('leaves the effort alone when too fast has no run-out behind it yet', () => {
    expect(effortFor(snap({ quotas: [quota({ status: 'over', rate: { ...quota().rate, level: 'fast', emptyIn: null } })] }), 'high')).toBe('high')
  })
})

describe('a turn left waiting on the user', () => {
  test('a turn that ends on a question with no PACE line is blocked on you, with the question as its reason', () => {
    expect(markerOf('I found two options.\nShould I use Postgres or SQLite?')).toEqual({ kind: 'blocked', reason: 'Claude is waiting on you: Should I use Postgres or SQLite?' })
    // A statement with no marker still goes on, and a marker after a question wins
    expect(markerOf('Did step 2.')).toEqual({ kind: 'next' })
    expect(markerOf('Should I add docs? I added them.\nPACE: NEXT')).toEqual({ kind: 'next' })
  })

  test('auto mode stops there rather than prompting on', () => {
    const d = decide({ auto: AUTO, snap: snap(), answer: 'Can you add the API key to .env?', aborted: false })
    expect(d.kind).toBe('stop')
    expect('why' in d && d.why).toContain('waiting on you')
  })

  test('its instructions say to end with PACE: BLOCKED when it hands you a task or needs your feedback', () => {
    expect(protocol()).toMatch(/hand the user a task or need their feedback[^\n]*PACE: BLOCKED/)
  })
})

describe('burst', () => {
  test('a run in burst never holds for pacing, but still waits out a quota that is gassed out', () => {
    const fast = snap({ quotas: [quota({ rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] })
    expect(decide({ auto: { ...AUTO, burst: true }, snap: fast, answer: '', aborted: false }).kind).toBe('continue')
    const out = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 })] })
    expect(decide({ auto: { ...AUTO, burst: true }, snap: out, answer: '', aborted: false }).kind).toBe('hold')
  })
})

describe('a model\'s week ignored', () => {
  const FABLE = 'claude-fable-5-2'
  const week = (over: Partial<PaceQuota> = {}) => quota({ key: 'seven_day_fable', name: 'Week · Fable', ...over })
  const ignoring = { ...AUTO, ignore: ['fable'] }
  const decided = (auto: typeof AUTO & { ignore?: string[] }, s: PaceSnapshot, model: string | undefined = FABLE) => decide({ auto, snap: s, answer: '', aborted: false, model })

  test('a run holds for the Fable week gassed out, until it ignores it', () => {
    const out = snap({ quotas: [quota(), week({ status: 'gassedOut', percent: 100 })] })
    expect(decided(AUTO, out).kind).toBe('hold')
    expect(decided(ignoring, out).kind).toBe('continue')
  })

  test('nor does it hold for the Fable week running too fast', () => {
    const fast = snap({ quotas: [quota(), week({ status: 'over', rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] })
    expect(decided(AUTO, fast).kind).toBe('hold')
    expect(decided(ignoring, fast).kind).toBe('continue')
  })

  test('the next prompt leaves the week out of what it says about pacing', () => {
    const over = snap({ quotas: [quota(), week({ status: 'over' })] })
    const said = (d: ReturnType<typeof decide>) => ('prompt' in d ? d.prompt : '')
    expect(decided(AUTO, over).kind).toBe('continue')
    expect(said(decided(AUTO, over))).toContain('Week · Fable is over pace')
    expect(decided(ignoring, over).kind).toBe('continue')
    expect(said(decided(ignoring, over))).not.toContain('Fable')
  })

  test('the other quotas still hold the run: only that week is out of its decisions', () => {
    const windowOut = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 }), week()] })
    expect(decided(ignoring, windowOut).kind).toBe('hold')
    const allOut = snap({ quotas: [quota(), quota({ key: 'seven_day', name: 'Week · all models', status: 'gassedOut', percent: 100 })] })
    expect(decided(ignoring, allOut).kind).toBe('hold')
  })

  test('a model that has no week in the plan, or is not this session\'s, changes nothing', () => {
    const out = snap({ quotas: [quota(), week({ status: 'gassedOut', percent: 100 })] })
    expect(decided({ ...AUTO, ignore: ['opus'] }, out).kind).toBe('hold')
    expect(decided({ ...AUTO, ignore: [] }, out).kind).toBe('hold')
  })

  test('forModel drops only the model\'s own week, by the family or the id the person typed, and the session\'s model still filters', () => {
    const all = snap({ quotas: [quota(), quota({ key: 'seven_day', name: 'Week · all models' }), week(), quota({ key: 'seven_day_opus', name: 'Week · Opus' })] })
    const keys = (s: PaceSnapshot) => s.quotas.map(q => q.key)
    expect(keys(forModel(all, undefined, ['fable']))).toEqual(['five_hour', 'seven_day', 'seven_day_opus'])
    expect(keys(forModel(all, undefined, ['claude-fable-5-2']))).toEqual(['five_hour', 'seven_day', 'seven_day_opus'])
    expect(keys(forModel(all, 'claude-opus-5-5', ['fable']))).toEqual(['five_hour', 'seven_day', 'seven_day_opus'])
    expect(keys(forModel(all, 'claude-opus-5-5', ['opus']))).toEqual(['five_hour', 'seven_day'])
    expect(keys(forModel(all, undefined, undefined))).toEqual(keys(all))
    expect(keys(withoutIgnored(all, ['fable', 'opus']))).toEqual(['five_hour', 'seven_day'])
    expect(withoutIgnored(all, [])).toBe(all)
  })

  test('ignoring adds the model once, in lower case; off takes it out; an empty list is left out, not stored', () => {
    expect(withIgnore(AUTO, 'Fable', true)).toEqual({ ...AUTO, ignore: ['fable'] })
    expect(withIgnore(withIgnore(AUTO, 'fable', true), 'FABLE', true)).toEqual({ ...AUTO, ignore: ['fable'] })
    expect(withIgnore({ ...AUTO, ignore: ['fable'] }, 'opus', true)).toEqual({ ...AUTO, ignore: ['fable', 'opus'] })
    expect(withIgnore({ ...AUTO, ignore: ['fable', 'opus'] }, 'fable', false)).toEqual({ ...AUTO, ignore: ['opus'] })
    expect('ignore' in withIgnore({ ...AUTO, ignore: ['fable'] }, 'fable', false)).toBe(false)
    expect(withIgnore(AUTO, 'fable', false)).toEqual(AUTO)
  })
})

describe('a run picked back up', () => {
  const NOW = Date.UTC(2026, 10, 5, 12, 0, 0)
  test('resuming picks the run back up, with more turns when it ran out', () => {
    expect(resumed({ plan: 'PLAN.md', turns: 40, max: 40, paused: true, heldUntil: NOW, why: 'x' })).toEqual({ plan: 'PLAN.md', turns: 41, max: 80 })
    expect(resumed({ plan: 'PLAN.md', turns: 3, max: 40, paused: true })).toEqual({ plan: 'PLAN.md', turns: 4, max: 40 })
  })
})
