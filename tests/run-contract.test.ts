import { describe, expect, test } from 'claude-code/testing'
import { idle } from '../core/api.ts'
import { runner } from '../core/api.ts'
import type { Room } from '../core/pacing/throttle.ts'
import { recorder, runContract } from '../testing/run-contract.ts'

const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }

// The contract on a fake port: the machine and the runner themselves. Each host's own test calls runContract with its port.
runContract('the runner on a fake port', port => runner(port, () => ROOM, idle()))

describe('the runner', () => {
  test('events dispatched together are applied one at a time, in order, each after the last one\'s effects are done', async () => {
    const log: string[] = []
    const slow = { ...recorder().host, send: async () => { await Promise.resolve(); await Promise.resolve(); log.push('sent') }, toast: () => { log.push('toast') } }
    const r = runner(slow, () => ROOM, idle())
    await Promise.all([r.dispatch({ at: 0, kind: 'start', plan: 'P.md', max: 5, lacks: null }), r.dispatch({ at: 0, kind: 'stop' })])
    expect(log).toEqual(['toast', 'sent', 'toast'])
    expect(r.state().phase).toBe('idle')
  })

  test('an effect that throws fails its dispatch, and the next event still runs', async () => {
    const bad = { ...recorder().host, toast: () => { throw new Error('no toast') } }
    const r = runner(bad, () => ROOM, idle())
    let failed = false
    await r.dispatch({ at: 0, kind: 'stop' }).catch(() => { failed = true })
    expect(failed).toBe(true)
    await r.dispatch({ at: 0, kind: 'compaction' })
  })
})
