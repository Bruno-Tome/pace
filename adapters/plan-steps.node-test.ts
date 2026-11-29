// The kept reading of a plan (adapters/plan-steps.ts) with a reader that is held back or fails on purpose. Run by Node: `node --test adapters/plan-steps.node-test.ts`.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import type { Step } from '../core/plan.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planOf } from '../testing/planfixture.ts'
import { sealed } from '../core/plan/seal.ts'
import { keepSteps, readSteps, type Reading } from './plan-steps.ts'

const reading = (revision: number, ticks?: number): Reading => ({ steps: [{ id: `s${revision}` }] as unknown as Step[], revision, ...(ticks !== undefined ? { ticks } : {}), error: null })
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

describe('what a reading says besides the steps', () => {
  test('the ticks are the reading\'s, none when it says none, and a failed read of the same plan keeps the last ones', async () => {
    const answers = [reading(1, 5), failed, reading(2)]
    const kept = keepSteps(async () => answers.shift()!)
    expect(kept.ticks()).toBe(0)
    await kept.refresh('/a.md')
    expect(kept.ticks()).toBe(5)
    await kept.refresh('/a.md')
    expect(kept.ticks()).toBe(5)
    await kept.refresh('/a.md')
    expect(kept.ticks()).toBe(0)
  })

  test('the refusal is why a read failed while it lasts, none once a read succeeds, and another plan that fails starts with no steps and is refused', async () => {
    const answers = [reading(1), failed, reading(2), failed]
    const kept = keepSteps(async () => answers.shift()!)
    await kept.refresh('/a.md')
    expect(kept.refused()).toBeNull()
    await kept.refresh('/a.md')
    expect(kept.refused()).toBe('refused')
    expect(ids(kept.steps())).toEqual(['s1'])
    await kept.refresh('/a.md')
    expect(kept.refused()).toBeNull()
    await kept.refresh('/b.md')
    expect([kept.refused(), kept.steps()]).toEqual(['refused', []])
  })

  test('a refresh says whether the reading changed: a new revision, new ticks or a new refusal do, the same reading does not', async () => {
    const answers = [reading(1, 1), reading(1, 1), reading(1, 2), failed, failed, reading(1, 2)]
    const kept = keepSteps(async () => answers.shift()!)
    expect(await kept.refresh('/a.md')).toBe(true)
    expect(await kept.refresh('/a.md')).toBe(false)
    expect(await kept.refresh('/a.md')).toBe(true)
    expect(await kept.refresh('/a.md')).toBe(true)
    expect(await kept.refresh('/a.md')).toBe(false)
    expect(await kept.refresh('/a.md')).toBe(true)
  })
})

describe('readSteps, on files', () => {
  /** A folder with a plan file (two steps) and a run file whose own count of ticks is `ticks` */
  function folder(ticks: number): { dir: string; plan: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pace-readsteps-'))
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.'] })
    const done: string[] = []
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    const { sum: _sum, ...run } = seedRun(plan, done, 1, 1, sha256Hex(text))
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(sealed({ ...run, ticks }), null, 2) + '\n')
    return { dir, plan: join(dir, '.pace/plan.json') }
  }

  test('say the plan state\'s ticks: the run file\'s own count, which is not the steps done once a step was reopened or dropped', async () => {
    const { plan } = folder(5)
    const read = await readSteps(plan)
    expect([read.error, read.steps.length, read.ticks]).toEqual([null, 2, 5])
  })

  test('say why a plan file that is not valid is refused, with its paths and no steps, and a Markdown plan that is not there', async () => {
    const { plan } = folder(0)
    writeFileSync(plan, planTextBroken(plan))
    const read = await readSteps(plan)
    expect(read.steps).toEqual([])
    expect(read.error).toContain('is refused')
    expect(read.error).toContain('$.v')
    expect((await readSteps(join(tmpdir(), 'pace-no-such-plan.md'))).error).not.toBeNull()
  })
})
/** The plan file's text with its version spoiled */
function planTextBroken(path: string): string { return readFileSync(path, 'utf8').replace('"v": 1', '"v": 2') }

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