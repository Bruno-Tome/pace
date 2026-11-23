import { describe, expect, test } from 'claude-code/testing'

import type { PaceGear, PaceQuota, PaceSnapshot } from '../types'
import * as throttle from '../core/throttle.ts'
import { clockAt, formatDuration } from '../core/quota.ts'
import { coldAt, gearFor, headroomOf, mainModelFor, requestModel, roomOf, spawnAllowed, subagentModelFor, type GearBounds } from '../core/throttle.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const H = 3600_000

const quota = (over: Partial<PaceQuota> = {}, rate: Partial<PaceQuota['rate']> = {}): PaceQuota => ({
  key: 'five_hour', name: '5-hour window', percent: 40, status: 'onPace', resetsAt: NOW + 2 * H, runOutAt: null,
  rate: { level: 'ok', promptsPerHour: 6, usdPerHour: 10, usdBudgetPerHour: 30, percentPerHour: 10, percentBudgetPerHour: 30, percentAtReset: null, costPerPrompt: 1, emptyIn: null, ...rate },
  ...over,
})

const snap = (quotas: PaceQuota[]): PaceSnapshot => ({
  at: NOW, quotas, cache: null, spend: { usdPerHour: 10, sessions: 1, usdPerPrompt: 1 },
  gassedOut: false, advice: [], modes: { onPace: false, auto: null },
})

test('a quota under pace at a steady rate leaves room to push', () => {
  expect(headroomOf(snap([quota({ status: 'under' })]), undefined)).toBe('push')
  expect(headroomOf(snap([quota({ status: 'early' }, { level: 'idle' })]), undefined)).toBe('push')
})

test('on pace or a brisk rate cruises; over pace or a burst eases; too fast or gassed out holds', () => {
  expect(headroomOf(snap([quota({ status: 'onPace' })]), undefined)).toBe('cruise')
  expect(headroomOf(snap([quota({ status: 'under' }, { level: 'brisk' })]), undefined)).toBe('cruise')
  expect(headroomOf(snap([quota({ status: 'over' })]), undefined)).toBe('ease')
  expect(headroomOf(snap([quota({ status: 'under' }, { level: 'burst' })]), undefined)).toBe('ease')
  expect(headroomOf(snap([quota({ status: 'over' }, { level: 'fast' })]), undefined)).toBe('hold')
  expect(headroomOf(snap([quota({ status: 'gassedOut', percent: 100 })]), undefined)).toBe('hold')
})

test('a quota idle of prompts but spending, as subagents do while the main thread waits, is judged by its spend', () => {
    // Under pace and no prompt in 15 minutes, but $40/h against a $30/h budget: subagents are spending
    expect(headroomOf(snap([quota({ status: 'under' }, { level: 'idle', usdPerHour: 40, usdBudgetPerHour: 30 })]), undefined)).toBe('ease')
    // Close to the budget: no room to push
    expect(headroomOf(snap([quota({ status: 'under' }, { level: 'idle', usdPerHour: 27, usdBudgetPerHour: 30 })]), undefined)).toBe('cruise')
    // Spending well under it, or with no dollar figures yet: the status decides as before
    expect(headroomOf(snap([quota({ status: 'under' }, { level: 'idle', usdPerHour: 5, usdBudgetPerHour: 30 })]), undefined)).toBe('push')
    expect(headroomOf(snap([quota({ status: 'under' }, { level: 'idle', usdPerHour: null, usdBudgetPerHour: null })]), undefined)).toBe('push')
  })

test('the tightest quota decides', () => {
  // The 5-hour window has room; the week is over pace
  const week = quota({ key: 'seven_day', name: 'Week', status: 'over' })
  expect(headroomOf(snap([quota({ status: 'under' }), week]), undefined)).toBe('ease')
})

test('only the quotas the model draws on count: another model\'s week over pace does not ease this one', () => {
  const opusWeek = quota({ key: 'seven_day_opus', name: 'Week · Opus', status: 'over' })
  expect(headroomOf(snap([quota({ status: 'under' }), opusWeek]), 'claude-sonnet-5-5')).toBe('push')
  expect(headroomOf(snap([quota({ status: 'under' }), opusWeek]), 'claude-opus-5-5')).toBe('ease')
})

test('a quota that cannot be set against the clock, or no quota at all, cruises rather than pushes blind', () => {
  expect(headroomOf(snap([quota({ status: null })]), undefined)).toBe('cruise')
  expect(headroomOf(snap([]), undefined)).toBe('cruise')
})

describe('the gear', () => {
  // The user runs opus at high effort and lets ultra pace range from sonnet to opus
  const BOUNDS: GearBounds = { floor: 'sonnet', ceiling: 'opus', model: 'opus', effort: 'high' }
  const PUSH: PaceGear = { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true }
  const CRUISE: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
  const EASE: PaceGear = { model: 'sonnet', effort: 'medium', subagents: 1, subagentModel: 'haiku', fanout: false }

  test('room to push drives harder only after it held for two decisions', () => {
    expect(gearFor('push', BOUNDS, { gear: CRUISE, streak: 0, cold: true })).toEqual({ gear: CRUISE, streak: 1 })
    expect(gearFor('push', BOUNDS, { gear: CRUISE, streak: 1, cold: true })).toEqual({ gear: PUSH, streak: 0 })
  })

  test('it climbs one notch at a time', () => {
    expect(gearFor('push', BOUNDS, { gear: EASE, streak: 1, cold: true })).toEqual({ gear: CRUISE, streak: 0 })
  })

  test('less room drops the gear at once: the floor model, an effort lighter, one subagent on haiku', () => {
    expect(gearFor('ease', BOUNDS, { gear: PUSH, streak: 0, cold: true })).toEqual({ gear: EASE, streak: 0 })
    expect(gearFor('cruise', BOUNDS, { gear: PUSH, streak: 1, cold: true })).toEqual({ gear: CRUISE, streak: 0 })
  })

  test('room that does not hold starts the count again', () => {
    expect(gearFor('cruise', BOUNDS, { gear: CRUISE, streak: 1, cold: true })).toEqual({ gear: CRUISE, streak: 0 })
  })

  test('the main model waits for a cold cache: until then only effort and subagents move', () => {
    expect(gearFor('ease', BOUNDS, { gear: PUSH, streak: 0, cold: false }).gear).toEqual({ ...EASE, model: 'opus' })
    // Once cold, the held gear takes its own model
    expect(gearFor('ease', BOUNDS, { gear: { ...EASE, model: 'opus' }, streak: 0, cold: true }).gear).toEqual(EASE)
  })

  test('a hold leaves the gear as it is: auto mode already holds', () => {
    expect(gearFor('hold', BOUNDS, { gear: PUSH, streak: 1, cold: true })).toEqual({ gear: PUSH, streak: 0 })
  })

  test('easing from the lightest effort stays at it', () => {
    expect(gearFor('ease', { ...BOUNDS, effort: 'low' }, { gear: CRUISE, streak: 0, cold: true }).gear.effort).toBe('low')
  })
})

describe('applying the gear', () => {
  const EASE: PaceGear = { model: 'sonnet', effort: 'medium', subagents: 1, subagentModel: 'haiku', fanout: false }

  test('a subagent runs on the gear\'s model when the caller names none or a heavier one, its own when lighter', () => {
    expect(subagentModelFor(EASE, undefined)).toBe('haiku')
    expect(subagentModelFor(EASE, 'opus')).toBe('haiku')
    expect(subagentModelFor({ ...EASE, subagentModel: 'sonnet' }, 'claude-haiku-5-5')).toBe('claude-haiku-5-5')
    // A model pace does not rank is left as the caller named it
    expect(subagentModelFor(EASE, 'custom-model')).toBe('custom-model')
  })

  test('spawns go through up to the gear\'s count running at once', () => {
    expect(spawnAllowed(EASE, 0)).toBe(true)
    expect(spawnAllowed(EASE, 1)).toBe(false)
  })

  test('the main thread switches to the gear\'s model only on a cold cache, and keeps it after', () => {
    expect(mainModelFor(EASE, null, false)).toBeNull()
    expect(mainModelFor(EASE, null, true)).toBe('sonnet')
    expect(mainModelFor({ ...EASE, model: 'opus' }, 'sonnet', false)).toBe('sonnet')
  })

  test('a cache is cold at a moment once its time left, counted from the snapshot, has run out, or with none', () => {
    const s = snap([quota()])
    expect(coldAt(s, NOW)).toBe(true)
    const warm = { ...s, cache: { tokens: 1, window: 2, ttl: '1h' as const, secondsLeft: 600, nextWarm: 0, nextCold: 0, nextWarmUsd: null, nextColdUsd: null } }
    expect(coldAt(warm, NOW + 599_000)).toBe(false)
    expect(coldAt(warm, NOW + 600_000)).toBe(true)
  })

  test('a request keeps its own model where the gear names the same family: a version is never traded for an alias', () => {
    expect(requestModel('sonnet', 'claude-opus-5-5')).toBe('sonnet')
    expect(requestModel('opus', 'claude-opus-5-5')).toBe('claude-opus-5-5')
    expect(requestModel(null, 'claude-opus-5-5')).toBe('claude-opus-5-5')
  })
})

describe('quality gates keep their reviewers', () => {
  // At the ease gear (1 subagent on haiku) the run spawned no subagent and ran code and security reviews inline: a
  // reviewer a goal names is not a worker, so the gear neither counts nor lowers it
  const isReviewer = (throttle as unknown as { isReviewer: (type: string | undefined, reviewers: readonly string[] | undefined) => boolean }).isReviewer
  const NAMED = ['code-reviewer', 'security-review']

  test('a subagent type the goal names is a reviewer, in any case', () => {
    expect(isReviewer('code-reviewer', NAMED)).toBe(true)
    expect(isReviewer('security-review', NAMED)).toBe(true)
    expect(isReviewer('Code-Reviewer', NAMED)).toBe(true)
  })

  test('a plugin\'s agent is a reviewer by its short name', () => {
    expect(isReviewer('pr-review-toolkit:code-reviewer', NAMED)).toBe(true)
    expect(isReviewer('plugin:security-review', NAMED)).toBe(true)
    // A longer name that only ends the same way is another agent
    expect(isReviewer('my-code-reviewer', NAMED)).toBe(false)
    expect(isReviewer('x:my-code-reviewer', NAMED)).toBe(false)
  })

  test('any other type, none named and nothing asked are not', () => {
    expect(isReviewer('general-purpose', NAMED)).toBe(false)
    expect(isReviewer('Explore', NAMED)).toBe(false)
    expect(isReviewer('code-reviewer', undefined)).toBe(false)
    expect(isReviewer('code-reviewer', [])).toBe(false)
    expect(isReviewer(undefined, NAMED)).toBe(false)
    expect(isReviewer('', NAMED)).toBe(false)
  })

  test('a plugin\'s name the goal gives in full matches itself', () => {
    expect(isReviewer('pr-review-toolkit:code-reviewer', ['pr-review-toolkit:code-reviewer'])).toBe(true)
    expect(isReviewer('other:code-reviewer', ['pr-review-toolkit:code-reviewer'])).toBe(false)
  })
})

describe('burst means push', () => {
  // The per-quota room eased on an over-pace or bursting quota even with burst on, and headroomOf took no burst: a run
  // told to stop holding for pacing still slowed its gear down. Burst: push, unless a quota is already gassed out.
  const withBurst = (headroomOf as unknown as (s: PaceSnapshot, model: string | undefined, burst?: boolean) => string)
  const roomOfQuota = (throttle as unknown as { quotaRoom: (q: PaceQuota, burst?: boolean) => string }).quotaRoom

  test('with burst the headroom is push however far over pace a quota runs', () => {
    for (const q of [
      quota({ status: 'over' }),
      quota({ status: 'under' }, { level: 'burst' }),
      quota({ status: 'over' }, { level: 'fast' }),
      quota({ status: 'onPace' }, { level: 'brisk' }),
      quota({ status: 'onPace' }),
      quota({ status: 'under' }, { level: 'idle', usdPerHour: 40, usdBudgetPerHour: 30 }),
      quota({ status: null }),
    ]) expect(withBurst(snap([q]), undefined, true)).toBe('push')
  })

  test('only a quota already gassed out holds, however many others have room', () => {
    expect(withBurst(snap([quota({ status: 'gassedOut', percent: 100 })]), undefined, true)).toBe('hold')
    expect(withBurst(snap([quota({ status: 'under' }), quota({ key: 'seven_day', name: 'Week · all models', status: 'gassedOut', percent: 100 })]), undefined, true)).toBe('hold')
    expect(withBurst(snap([quota({ status: 'over' }), quota({ key: 'seven_day', name: 'Week · all models', status: 'under' })]), undefined, true)).toBe('push')
  })

  test('a quota of a model the session is not on does not hold it, in burst either', () => {
    const opusWeek = quota({ key: 'seven_day_opus', name: 'Week · Opus', status: 'gassedOut', percent: 100 })
    expect(withBurst(snap([quota({ status: 'under' }), opusWeek]), 'claude-sonnet-5-5', true)).toBe('push')
    expect(withBurst(snap([quota({ status: 'under' }), opusWeek]), 'claude-opus-5-5', true)).toBe('hold')
  })

  test('with no quota to read burst has nothing to push on, and without burst nothing changes', () => {
    expect(withBurst(snap([]), undefined, true)).toBe('cruise')
    expect(withBurst(snap([quota({ status: 'over' })]), undefined, false)).toBe('ease')
    expect(withBurst(snap([quota({ status: 'over' })]), undefined)).toBe('ease')
    expect(withBurst(snap([quota({ status: 'over' }, { level: 'fast' })]), undefined)).toBe('hold')
  })

  test('one quota\'s room, by the name the meter\'s room will not take: quotaRoom', () => {
    expect(roomOfQuota(quota({ status: 'over' }))).toBe('ease')
    expect(roomOfQuota(quota({ status: 'over' }), false)).toBe('ease')
    expect(roomOfQuota(quota({ status: 'over' }), true)).toBe('push')
    expect(roomOfQuota(quota({ status: 'gassedOut', percent: 100 }), true)).toBe('hold')
  })
})

describe('a model\'s week ignored', () => {
  const fableOut = quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'gassedOut', percent: 100 })
  const fableFast = quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'over' }, { level: 'fast', emptyIn: 1800 })

  test('the room leaves the ignored week out: a Fable week gassed out or too fast no longer holds', () => {
    for (const week of [fableOut, fableFast]) {
      expect(headroomOf(snap([quota({ status: 'under' }), week]), 'claude-fable-5-2')).toBe('hold')
      expect(headroomOf(snap([quota({ status: 'under' }), week]), 'claude-fable-5-2', false, ['fable'])).toBe('push')
      // The session's model not known yet: every quota counts, so the ignored week is the only one left out
      expect(headroomOf(snap([quota({ status: 'under' }), week]), undefined, false, ['fable'])).toBe('push')
    }
  })

  test('the other quotas still set it, in burst too', () => {
    expect(headroomOf(snap([quota({ status: 'over' }), fableOut]), 'claude-fable-5-2', false, ['fable'])).toBe('ease')
    expect(headroomOf(snap([quota({ status: 'gassedOut', percent: 100 }), fableFast]), 'claude-fable-5-2', true, ['fable'])).toBe('hold')
    expect(headroomOf(snap([quota({ status: 'over' }), fableOut]), 'claude-fable-5-2', true, ['fable'])).toBe('push')
  })

  test('with only the ignored week to read there is nothing to push on', () => {
    expect(headroomOf(snap([fableFast]), undefined, false, ['fable'])).toBe('cruise')
  })
})

describe('the room, the meter\'s one answer', () => {
  const MIN = 60_000
  const BOUNDS: GearBounds = { floor: 'sonnet', ceiling: 'opus', model: 'claude-opus-5-5', effort: 'high' }
  const ULTRA = { gear: { bounds: BOUNDS } }
  const FABLE = 'claude-fable-5-2'
  const fableWeek = (over: Partial<PaceQuota> = {}, rate: Partial<PaceQuota['rate']> = {}) => quota({ key: 'seven_day_fable', name: 'Week · Fable', ...over }, rate)
  const withCache = (s: PaceSnapshot, over: Partial<NonNullable<PaceSnapshot['cache']>> = {}): PaceSnapshot =>
    ({ ...s, cache: { tokens: 200_000, window: 1_000_000, ttl: '1h', secondsLeft: 3000, nextWarm: 20_000, nextCold: 400_000, nextWarmUsd: null, nextColdUsd: null, ...over } })

  test('the headroom, and with the run\'s bounds the gear it allows and the subagents that gear lets run', () => {
    const push = roomOf(snap([quota({ status: 'under' })]), undefined, ULTRA)
    expect(push).toMatchObject({ headroom: 'push', subagents: 3 })
    expect(push.gear).toMatchObject({ subagents: 3, fanout: true })
    expect(roomOf(snap([quota({ status: 'onPace' })]), undefined, ULTRA)).toMatchObject({ headroom: 'cruise', subagents: 2 })
    const ease = roomOf(snap([quota({ status: 'over' })]), undefined, ULTRA)
    expect(ease).toMatchObject({ headroom: 'ease', subagents: 1 })
    expect(ease.gear).toMatchObject({ subagentModel: 'haiku' })
    // On a hold nothing runs: no gear, no subagents
    expect(roomOf(snap([quota({ status: 'gassedOut', percent: 100 })]), undefined, ULTRA)).toMatchObject({ headroom: 'hold', gear: null, subagents: 0 })
  })

  test('with no bounds, auto mode\'s: the headroom and no gear, and nothing limiting the subagents', () => {
    const room = roomOf(snap([quota({ status: 'under' })]), undefined)
    expect(room).toMatchObject({ headroom: 'push', gear: null, subagents: null })
    expect(roomOf(snap([quota({ status: 'gassedOut', percent: 100 })]), undefined)).toMatchObject({ headroom: 'hold', gear: null, subagents: null })
  })

  test('a quota gassed out holds until its reset and a minute, saying which and when it resets', () => {
    const resetsAt = NOW + 3 * H
    expect(roomOf(snap([quota({ status: 'gassedOut', percent: 100, resetsAt })]), undefined).hold)
      .toEqual({ kind: 'gassedOut', until: resetsAt + MIN, why: `Gassed out: 5-hour window resets at ${clockAt(resetsAt, false)}` })
    // A reset a day or more away is said with its day
    const week = NOW + 3 * 24 * H
    expect(roomOf(snap([quota({ key: 'seven_day', name: 'Week · all models', status: 'gassedOut', percent: 100, resetsAt: week })]), undefined).hold)
      .toMatchObject({ kind: 'gassedOut', why: `Gassed out: Week · all models resets at ${clockAt(week, true)}` })
  })

  test('a rate that would gas a quota out holds for 15 minutes, saying in how long, or that it runs out before it resets', () => {
    const fast = (emptyIn: number | null) => snap([quota({ status: 'over' }, { level: 'fast', emptyIn })])
    expect(roomOf(fast(1800), undefined).hold).toEqual({ kind: 'pacing', until: NOW + 15 * MIN, why: `Pacing: at this rate 5-hour window gasses out in ${formatDuration(1800)}` })
    expect(roomOf(fast(null), undefined).hold).toMatchObject({ kind: 'pacing', why: 'Pacing: at this rate 5-hour window runs out before it resets' })
    // A quota gassed out is held for before one that is only going to be
    const both = snap([quota({ status: 'over' }, { level: 'fast', emptyIn: 1800 }), quota({ key: 'seven_day', name: 'Week · all models', status: 'gassedOut', percent: 100, resetsAt: NOW + 3 * H })])
    expect(roomOf(both, undefined).hold).toMatchObject({ kind: 'gassedOut' })
  })

  test('in burst the rate is the person\'s call: a fast quota no longer holds, a gassed-out one still does, and the headroom is push', () => {
    const fast = snap([quota({ status: 'over' }, { level: 'fast', emptyIn: 1800 })])
    expect(roomOf(fast, undefined).headroom).toBe('hold')
    expect(roomOf(fast, undefined, { burst: true })).toMatchObject({ headroom: 'push', hold: null })
    const out = snap([quota({ status: 'gassedOut', percent: 100, resetsAt: NOW + 3 * H })])
    expect(roomOf(out, undefined, { burst: true })).toMatchObject({ headroom: 'hold', hold: { kind: 'gassedOut' } })
  })

  test('the context\'s fill and the cache, as of the snapshot, for a handoff', () => {
    const s = snap([quota()])
    expect(roomOf(withCache(s, { tokens: 600_000 }), undefined)).toMatchObject({ fill: 0.6, cold: false, cache: { tokens: 600_000, window: 1_000_000 } })
    // A window not known reads as empty, not full; a lapsed cache, or none, is cold
    expect(roomOf(withCache(s, { window: 0 }), undefined).fill).toBe(0)
    expect(roomOf(withCache(s, { secondsLeft: 0 }), undefined).cold).toBe(true)
    expect(roomOf(s, undefined)).toMatchObject({ fill: 0, cache: null, cold: true })
  })

  test('the pacing notes: a week over pace sends work to lighter subagents, a brisk rate asks for fewer, fuller steps, a calm one says nothing', () => {
    const over = snap([quota(), quota({ key: 'seven_day', name: 'Week · all models', status: 'over' })])
    expect(roomOf(over, undefined).notes).toBe(' Pace: Week · all models is over pace: hand searches, reads and routine edits to subagents on a lighter model (haiku, sonnet).')
    expect(roomOf(snap([quota({}, { level: 'brisk' })]), undefined).notes).toBe(' Pace: Spending is brisk: do fewer, fuller steps.')
    expect(roomOf(snap([quota()]), undefined).notes).toBe('')
  })

  test('a model\'s own week the session is not on, or the run ignores, is in no field of the room', () => {
    const out = snap([quota({ status: 'under' }), fableWeek({ status: 'gassedOut', percent: 100, resetsAt: NOW + 3 * H })])
    expect(roomOf(out, FABLE)).toMatchObject({ headroom: 'hold', hold: { kind: 'gassedOut' } })
    expect(roomOf(out, 'claude-sonnet-5-5')).toMatchObject({ headroom: 'push', hold: null })
    expect(roomOf(out, FABLE, { ignore: ['fable'] })).toMatchObject({ headroom: 'push', hold: null, notes: '' })
    // The model not known yet draws on every quota: the ignored week is still the one left out
    expect(roomOf(out, undefined, { ignore: ['fable'] })).toMatchObject({ headroom: 'push', hold: null })
    const over = snap([quota({ status: 'under' }), fableWeek({ status: 'over' }, { level: 'burst', emptyIn: 1800 })])
    expect(roomOf(over, FABLE)).toMatchObject({ headroom: 'ease' })
    expect(roomOf(over, FABLE).notes).toContain('Week · Fable is over pace')
    expect(roomOf(over, FABLE, { ignore: ['fable'] })).toMatchObject({ headroom: 'push', notes: '' })
  })
})
