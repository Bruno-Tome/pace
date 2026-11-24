// The kept reading of a plan (adapters/plan-steps.ts) with a reader that is held back or fails on purpose. Run by Node: `node --test adapters/plan-steps.node-test.ts`.

import { describe, expect, test } from '../testing/node.ts'
import type { Step } from '../core/plan.ts'
import { keepSteps } from './plan-steps.ts'

type Reading = { steps: Step[]; revision: number; error: string | null }
const reading = (revision: number): Reading => ({ steps: [{ id: `s${revision}` }] as unknown as Step[], revision, error: null })
const failed: Reading = { steps: [], revision: 0, error: 'refused' }
const ids = (steps: Step[]): string[] => steps.map(s => (s as unknown as { id: string }).id)
/** A reader whose first call answers late (when the test says) and every later call as soon as it is asked: a slow first read */
function slowFirst() {
  let calls = 0
  let release: () => void = () => {}
  const gate = new Promise<void>(res => { release = res })
  return { read: async (): Promise<Reading> => { const n = ++calls; if (n === 1) { await gate; return reading(1) } return reading(n) }, release, calls: () => calls }
}
const tick = () => new Promise<void>(res => setTimeout(res, 20))

describe('keepSteps', () => {
  test('a failed read of the same plan keeps the previous reading', async () => {
    const answers = [reading(3), failed]
    const kept = keepSteps(async () => answers.shift()!)
    await kept.refresh('/a.md')
    await kept.refresh('/a.md')
    expect(ids(kept.steps())).toEqual(['s3'])
    expect(kept.revision()).toBe(3)
  })

  test('a different plan path starts again, a failed read included', async () => {
    const answers = [reading(3), failed]
    const kept = keepSteps(async () => answers.shift()!)
    await kept.refresh('/a.md')
    await kept.refresh('/b.md')
    expect(kept.steps()).toEqual([])
    expect(kept.revision()).toBe(0)
  })

  test('overlapping refreshes land in call order: the later one stays, though the first read is slow', async () => {
    const slow = slowFirst()
    const kept = keepSteps(slow.read)
    const first = kept.refresh('/a.md')
    const second = kept.refresh('/a.md')
    await tick()
    slow.release()
    await Promise.all([first, second])
    expect(kept.revision()).toBe(2)
    expect(ids(kept.steps())).toEqual(['s2'])
  })

  test('stores reach the file in the order they were called, each after a fresh reading, though the first read is slow', async () => {
    const slow = slowFirst()
    const kept = keepSteps(slow.read)
    const written: string[] = []
    const one = kept.store('/a.md', () => { written.push(`one:${kept.revision()}`) })
    const two = kept.store('/a.md', () => { written.push(`two:${kept.revision()}`) })
    await tick()
    slow.release()
    await Promise.all([one, two])
    expect(written).toEqual(['one:1', 'two:2'])
  })

  test('a store whose write throws does not stop the stores after it', async () => {
    const kept = keepSteps(async () => reading(1))
    const bad = kept.store('/a.md', () => { throw new Error('disk') })
    const written: number[] = []
    await kept.store('/a.md', () => { written.push(1) })
    const err = await bad.then(() => null, (e: unknown) => e)
    expect((err as Error).message).toBe('disk')
    expect(written).toEqual([1])
  })
})