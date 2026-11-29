// What every host's port must do (ADR 0032), written once: a host's test calls `hostPortContract` with a way to build its own `HostPort` in a
// world it can observe. A member a host does not supply is a feature that is off (core/run/hostport.ts says which), so the suite holds only
// what is there, and each member it lacks says why (a stub that says so). The test kit is given, so it runs under the engine's (tests/claude/hostport.test.ts) and under Node's
// (adapters/host-ports.node-test.ts); a host's test passes its arguments through.

import { FEATURES, featuresOf, type HostPort } from '../core/run/hostport.ts'
import { lineCheck } from '../core/checks.ts'

/** What a host's test gives the suite: the port, and the ways to look at the world behind it */
export type PortFixture = {
  port: HostPort
  /** The prompts the session has been given, in order */
  prompts(): string[]
  /** The toasts the user has been shown, in order; none where the host has no way to look */
  toasts?(): string[]
  /** Moves the host's clock on, firing the timers it reaches */
  advance(ms: number): Promise<void>
  /** A file that is there and one that is not, for a file probe */
  files: { present: string; absent: string }
}

const ENDED = ['pass', 'fail', 'timeout', 'unstarted']

/** What the contract needs of a test kit: describe, test and expect, as claude-code/testing and testing/node.ts both have them */
export type Kit = { describe(name: string, body: () => void): void; test(name: string, body: (...args: any[]) => unknown): void; expect(value: unknown): any }

export function hostPortContract(kit: Kit, label: string, make: (...args: any[]) => Promise<PortFixture> | PortFixture): void {
  const { describe, test, expect } = kit
  describe(`the Host port of ${label}`, () => {
    test('says which features are on and which are off: a member it lacks is the feature off, and nothing else is', async (...a: any[]) => {
      const { port } = await make(...a)
      const { on, off } = featuresOf(port)
      expect([...on, ...off.map(o => o.port)].sort()).toEqual(Object.keys(FEATURES).sort())
      for (const k of on) expect(typeof port[k]).toBe('function')
      for (const o of off) expect(port[o.port]).toBeUndefined()
      for (const o of off) expect(o.feature.length > 0).toBe(true)
      // A host that lacks a member says why, in words of its own
      for (const o of off) expect(o.why.length > 0).toBe(true)
    })

    test('a prompt reaches the session, in order', async (...a: any[]) => {
      const { port, prompts, advance } = await make(...a)
      if (!port.prompt) return
      await port.prompt('first')
      await port.prompt('second')
      await advance(0)
      expect(prompts().slice(-2)).toEqual(['first', 'second'])
    })

    test('a tick fires once after its time, and never after it is cancelled', async (...a: any[]) => {
      const { port, advance } = await make(...a)
      if (!port.tick) return
      let fired = 0
      let cancelled = 0
      port.tick(1000, () => { fired++ })
      const t = port.tick(1000, () => { cancelled++ })
      t.cancel()
      await advance(999)
      expect(fired).toBe(0)
      await advance(1)
      await advance(5000)
      expect([fired, cancelled]).toEqual([1, 0])
    })

    test('a probe reads a file, a command and the board in the shape the wait reads', async (...a: any[]) => {
      const { port, files } = await make(...a)
      if (!port.probe) return
      expect(await port.probe({ kind: 'file', path: files.present, every: 1000 })).toEqual({ exists: true })
      expect(await port.probe({ kind: 'file', path: files.absent, every: 1000 })).toEqual({ exists: false })
      const c = await port.probe({ kind: 'command', command: 'sh', args: ['-c', 'true'], every: 1000 })
      expect(typeof (c as { code: number }).code).toBe('number')
      expect(typeof (c as { stdout: string }).stdout).toBe('string')
      expect('board' in (await port.probe({ kind: 'board', every: 1000 }))).toBe(true)
    })

    test('a check ends as pass, fail, timeout or unstarted, with the end of its output', async (...a: any[]) => {
      const { port } = await make(...a)
      if (!port.runCheck) return
      const r = await port.runCheck(lineCheck('sh scripts/check.sh', 1), 'plan.json')
      expect(ENDED).toContain(r.ended)
      expect(typeof r.tail).toBe('string')
    })

    test('a toast is shown and never throws', async (...a: any[]) => {
      const { port, toasts } = await make(...a)
      if (!port.toast) return
      port.toast('pace: hello')
      if (toasts) expect(toasts().at(-1)).toContain('hello')
    })

    test('usage is the host\'s limits or none', async (...a: any[]) => {
      const { port } = await make(...a)
      if (!port.readUsage) return
      const u = await port.readUsage()
      if (u !== null) expect(Array.isArray(u.rateLimits)).toBe(true)
    })

    test('the plan guard answers a baseline or nothing, and never throws', async (...a: any[]) => {
      const { port } = await make(...a)
      if (!port.guardPlan) return
      const b = port.guardPlan('.pace/plan.json')
      expect(b === undefined || typeof b === 'string').toBe(true)
    })
  })
}
