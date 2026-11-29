import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto, PaceQuota, PaceSnapshot } from '../types'
import { answerQuestions, handoffWith, markerOf, needsHandoff, protocol, roomRunOf, withIgnore } from '../core/run/auto.ts'
import { roomOf } from '../core/pacing/throttle.ts'
import { upkeep } from '../core/pacing/onpace.ts'
import { forModel, withoutIgnored } from '../core/pacing/quota.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const H = 3600_000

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
/** What the quotas leave a run, the meter's one answer (core/pacing/throttle.ts): its hold and its notes */
const roomFor = (auto: PaceAuto, s: PaceSnapshot, model?: string) => roomOf(s, model, roomRunOf(auto))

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





  test("paces only by the quotas the session's model draws on: another model's week neither holds it nor steers it", () => {
    const fable = quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'over', rate: { ...quota().rate, level: 'fast', emptyIn: null } })
    const withFable = snap({ quotas: [quota(), fable] })
    const opus = roomFor(AUTO, withFable, 'claude-opus-5-5')
    expect(opus.hold).toBeNull()
    expect(opus.notes).not.toContain('Pace:')
    expect(roomFor(AUTO, withFable, 'claude-fable-5-1').hold).not.toBeNull()
    // Before the session's model is known, every quota counts
    expect(roomFor(AUTO, withFable).hold).not.toBeNull()
    const gassed = snap({ quotas: [quota(), { ...fable, status: 'gassedOut', resetsAt: NOW + 2 * H }] })
    expect(roomFor(AUTO, gassed, 'claude-opus-5-5[1m]').hold).toBeNull()
  })

  test('holds until a gassed-out quota resets, and while the rate would gas one out before its reset', () => {
    const out = roomFor(AUTO, snap({ gassedOut: true, quotas: [quota({ percent: 100, status: 'gassedOut' })] })).hold!
    expect(out).toMatchObject({ until: NOW + 2 * H + 60_000 })
    expect(out.why).toContain('Gassed out')
    const fast = roomFor(AUTO, snap({ quotas: [quota({ rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] })).hold!
    expect(fast).toMatchObject({ until: NOW + 15 * 60_000 })
    expect(fast.why).toContain('gasses out in 30m')
  })

  test('hands off to a fresh context when this one is heavy, or cold and large', () => {
    const heavy = snap({ cache: { ...snap().cache!, tokens: 650_000 } })
    expect(needsHandoff(roomFor(AUTO, heavy))).toBe(true)
    expect(handoffWith('ROADMAP.md', '')).toContain('.pace/handoff.md')
    const cold = snap({ cache: { ...snap().cache!, tokens: 150_000, secondsLeft: 0 } })
    expect(needsHandoff(roomFor(AUTO, cold))).toBe(true)
  })

  test('a context with no known window is not heavy: no handoff on every turn, no compaction', () => {
    // A warm context of 20k tokens whose window came through as 0, or not at all
    for (const window of [0, undefined as unknown as number]) {
      const s = snap({ cache: { ...snap().cache!, tokens: 20_000, window } })
      expect(needsHandoff(roomFor(AUTO, s))).toBe(false)
      expect(upkeep(s)).toBeNull()
    }
  })

  test('its instructions are fixed text, so the system prompt stays cached', () => {
    expect(protocol()).toBe(protocol())
    expect(protocol()).toMatch(/pace_step_done/)
    expect(protocol()).toMatch(/subagent/i)
    expect(protocol()).toMatch(/\.pace\/handoff\.md/)
  })

  test('its instructions ask for a closing report before DONE or BLOCKED', () => {
    const p = protocol()
    expect(p).toMatch(/closing report/i)
    for (const part of ['What got done', 'Why it stopped', 'What needs you', 'urgency', 'How to do it', 'The plan now']) expect(p).toContain(part)
  })

  test('its instructions say to wait for background work, never poll it', () => {
    expect(protocol()).toContain('pace_wait')
    expect(protocol()).toMatch(/never .*sleep/i)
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

describe('a turn left waiting on the user', () => {
  test('a turn that ends on a question with no PACE line is blocked on you, with the question as its reason', () => {
    expect(markerOf('I found two options.\nShould I use Postgres or SQLite?')).toEqual({ kind: 'blocked', reason: 'Claude is waiting on you: Should I use Postgres or SQLite?' })
    // A statement with no marker still goes on, and a marker after a question wins
    expect(markerOf('Did step 2.')).toEqual({ kind: 'next' })
    expect(markerOf('Should I add docs? I added them.\nPACE: NEXT')).toEqual({ kind: 'next' })
  })


  test('its instructions say to call pace_block when it hands you a task or needs your feedback', () => {
    expect(protocol()).toMatch(/hand the user a task or need their feedback[^\n]*pace_block/)
  })
})

describe('burst', () => {
  test('a run in burst never holds for pacing, but still waits out a quota that is gassed out', () => {
    const fast = snap({ quotas: [quota({ rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] })
    expect(roomFor({ ...AUTO, burst: true }, fast).hold).toBeNull()
    const out = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 })] })
    expect(roomFor({ ...AUTO, burst: true }, out).hold).not.toBeNull()
  })
})

describe('a model\'s week ignored', () => {
  const FABLE = 'claude-fable-5-2'
  const week = (over: Partial<PaceQuota> = {}) => quota({ key: 'seven_day_fable', name: 'Week · Fable', ...over })
  const ignoring = { ...AUTO, ignore: ['fable'] }
  const decided = (auto: typeof AUTO & { ignore?: string[] }, s: PaceSnapshot, model: string | undefined = FABLE) => roomFor(auto, s, model)

  test('a run holds for the Fable week gassed out, until it ignores it', () => {
    const out = snap({ quotas: [quota(), week({ status: 'gassedOut', percent: 100 })] })
    expect(decided(AUTO, out).hold).not.toBeNull()
    expect(decided(ignoring, out).hold).toBeNull()
  })

  test('nor does it hold for the Fable week running too fast', () => {
    const fast = snap({ quotas: [quota(), week({ status: 'over', rate: { ...quota().rate, level: 'fast', emptyIn: 1800 } })] })
    expect(decided(AUTO, fast).hold).not.toBeNull()
    expect(decided(ignoring, fast).hold).toBeNull()
  })

  test('the pacing notes leave the week out', () => {
    const over = snap({ quotas: [quota(), week({ status: 'over' })] })
    expect(decided(AUTO, over).hold).toBeNull()
    expect(decided(AUTO, over).notes).toContain('Week · Fable is over pace')
    expect(decided(ignoring, over).hold).toBeNull()
    expect(decided(ignoring, over).notes).not.toContain('Fable')
  })

  test('the other quotas still hold the run: only that week is out of its decisions', () => {
    const windowOut = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 }), week()] })
    expect(decided(ignoring, windowOut).hold).not.toBeNull()
    const allOut = snap({ quotas: [quota(), quota({ key: 'seven_day', name: 'Week · all models', status: 'gassedOut', percent: 100 })] })
    expect(decided(ignoring, allOut).hold).not.toBeNull()
  })

  test('a model that has no week in the plan, or is not this session\'s, changes nothing', () => {
    const out = snap({ quotas: [quota(), week({ status: 'gassedOut', percent: 100 })] })
    expect(decided({ ...AUTO, ignore: ['opus'] }, out).hold).not.toBeNull()
    expect(decided({ ...AUTO, ignore: [] }, out).hold).not.toBeNull()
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

