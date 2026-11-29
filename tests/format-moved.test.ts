import { describe, expect, test } from 'claude-code/testing'

import { formatAxisTime, formatCacheLeft, formatCompact, formatCostPerPrompt, formatPct, formatRatio, formatUsdCents, spanText } from '../core/format.ts'

// The formatters that stood in the views and the run under other names, moved into core/format.ts with the strings they printed: moving them is the step, not changing them.
describe('the formatters that moved into core/format.ts print what they printed', () => {
  test('dollars with cents, and a measure short', () => {
    expect([0.5, 1234.5, 0].map(formatUsdCents)).toEqual(['$0.50', '$1234.50', '$0.00'])
    expect([999, 1234, 1000, 450000, 4.2e6, 3.4e9, 12.4].map(formatCompact)).toEqual(['999', '1.2k', '1k', '450k', '4.2M', '3.4B', '12'])
  })

  test('a time on a chart axis: the hour for a short window, the weekday, day and hour for a week', () => {
    const at = new Date(2026, 10, 29, 14, 5).getTime()
    expect([formatAxisTime(at, 3600), formatAxisTime(at, 7200), formatAxisTime(at, 86400), formatAxisTime(at, 86401), formatAxisTime(at, 7 * 86400)]).toEqual(['14:05', '14:05', '14:05', 'Sun 29 14:05', 'Sun 29 14:05'])
  })

  test('the time left on a cache: minutes alone from five, minutes and seconds under', () => {
    expect([300, 3600, 299, 65].map(formatCacheLeft)).toEqual(['5m', '60m', '4m59s', '1m05s'])
  })

  test('seconds as a person says them', () => {
    expect([45, 300, 5400, 3605, 90].map(spanText)).toEqual(['45 s', '5 min', '1 h 30 min', '1 h', '1 min 30 s'])
  })

  test('a percent, a ratio and a cost per prompt', () => {
    expect([12.3, 5.5, 0.5, 100].map(formatPct)).toEqual(['12%', '5.5%', '0.50%', '100%'])
    expect(formatRatio(1.234)).toBe('1.23')
    expect([0.456, 1.26].map(formatCostPerPrompt)).toEqual(['0.46', '1.3'])
  })
})
