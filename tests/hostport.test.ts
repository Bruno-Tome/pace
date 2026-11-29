import { describe, expect, test } from 'claude-code/testing'

import { FEATURES, featuresOf, type HostPort } from '../core/run/hostport.ts'

describe('the Host port', () => {
  test('a port with nothing has every feature off, each with what stops', () => {
    const { on, off } = featuresOf({})
    expect(on).toEqual([])
    expect(off.map(o => o.port).sort()).toEqual(Object.keys(FEATURES).sort())
    for (const o of off) expect(o.feature.length > 0).toBe(true)
  })

  test('a member supplied turns its feature on and only its own', () => {
    const port: HostPort = { toast: () => {}, runCheck: async () => ({ tail: '', ended: 'pass' }) }
    const { on, off } = featuresOf(port)
    expect(on.sort()).toEqual(['runCheck', 'toast'])
    expect(off.map(o => o.port)).not.toContain('toast')
    expect(off.map(o => o.port)).toContain('prompt')
  })

  test('the features say what is lost: no prompt means no turns sent, no tick means no timers', () => {
    expect(FEATURES.prompt).toContain('prompt')
    expect(FEATURES.tick).toContain('timer')
  })
})
