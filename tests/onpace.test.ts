import { describe, expect, test } from 'claude-code/testing'

import type { PaceQuota, PaceSnapshot } from '../types'
import { effortFor, upkeep, warmModeFor } from '../core/pacing/onpace.ts'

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
