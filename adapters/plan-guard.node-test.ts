// What the persistent Node hosts (pi, ACP, Hermes) use to guard the plan file (adapters/plan-guard.ts), on real files in a scratch folder: the text of the plan as a turn begins, moved when pace writes it itself,
// compared when the turn ends, and the refusal of a call that names it. The rule is core/plan/planread.ts's (`guardPlanText`); what is checked here is the baseline and the files.
// Run by Node: `node --test adapters/plan-guard.node-test.ts`.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { planEditDenied, planPutBack } from '../core/plan/planread.ts'
import { planGuard } from './plan-guard.ts'

const PLAN = '.pace/plan.json'
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'pace-guard-'))
  mkdirSync(join(dir, '.pace'))
  writeFileSync(join(dir, PLAN), '{"v":1}\n')
  return dir
}
const text = (dir: string, p = PLAN) => readFileSync(join(dir, p), 'utf8')

describe('a plan file changed in a turn', () => {
  test('is put back as the turn began, kept in plan.json.rejected, and said', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    g.begin(PLAN)
    writeFileSync(join(dir, PLAN), '{"v":2}\n')
    expect(await g.end(PLAN)).toBe(planPutBack(PLAN))
    expect(text(dir)).toBe('{"v":1}\n')
    expect(text(dir, PLAN + '.rejected')).toBe('{"v":2}\n')
  })

  test('has its baseline told to a patch: the text as the turn began, moved when pace writes, none for another file or before a turn', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    expect(g.baseline(PLAN)).toBeUndefined()
    g.begin(PLAN)
    expect(g.baseline(PLAN)).toBe('{"v":1}\n')
    expect(g.baseline('.pace/other.json')).toBeUndefined()
    g.wrote(join(dir, PLAN), '{"v":4}\n')
    expect(g.baseline(PLAN)).toBe('{"v":4}\n')
  })

  test('is left alone when it is as the turn began: nothing written, nothing said', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    g.begin(PLAN)
    expect(await g.end(PLAN)).toBeUndefined()
    expect(existsSync(join(dir, PLAN + '.rejected'))).toBe(false)
  })

  test('is no one\'s edit when pace wrote it: what the host\'s engine writes moves the baseline', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    g.begin(PLAN)
    writeFileSync(join(dir, PLAN), '{"v":3}\n')
    g.wrote(join(dir, PLAN), '{"v":3}\n')
    expect(await g.end(PLAN)).toBeUndefined()
    expect(text(dir)).toBe('{"v":3}\n')
  })

  test('is put back to what pace wrote when the model edited it after that', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    g.begin(PLAN)
    g.wrote(PLAN, '{"v":3}\n')
    writeFileSync(join(dir, PLAN), '{"v":4}\n')
    expect(await g.end(PLAN)).toBe(planPutBack(PLAN))
    expect(text(dir)).toBe('{"v":3}\n')
  })

  test('is a person\'s edit between turns when it was made before the turn began: accepted', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    writeFileSync(join(dir, PLAN), '{"v":5}\n')
    g.begin(PLAN)
    expect(await g.end(PLAN)).toBeUndefined()
    expect(text(dir)).toBe('{"v":5}\n')
  })

  test('is looked at once per turn: the turn that ended has no baseline left, and a file written by pace for another path moves nothing', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    g.begin(PLAN)
    g.wrote('.pace/run.json', 'x')
    await g.end(PLAN)
    writeFileSync(join(dir, PLAN), '{"v":6}\n')
    expect(await g.end(PLAN)).toBeUndefined()
    expect(text(dir)).toBe('{"v":6}\n')
  })

  test('a Markdown plan is no plan file: nothing is noted and nothing is put back', async () => {
    const dir = scratch()
    writeFileSync(join(dir, 'ROADMAP.md'), '- [ ] a\n')
    const g = planGuard(dir)
    g.begin('ROADMAP.md')
    writeFileSync(join(dir, 'ROADMAP.md'), '- [x] a\n')
    expect(await g.end('ROADMAP.md')).toBeUndefined()
    expect(text(dir, 'ROADMAP.md')).toBe('- [x] a\n')
  })

  test('a turn that begins on a Markdown plan keeps no baseline of an earlier plan file', async () => {
    const dir = scratch()
    const g = planGuard(dir)
    g.begin(PLAN)
    g.begin('ROADMAP.md')
    writeFileSync(join(dir, PLAN), '{"v":7}\n')
    expect(await g.end(PLAN)).toBeUndefined()
    expect(text(dir)).toBe('{"v":7}\n')
  })

  test('a plan file that is not the one the turn began on is no concern of this turn', async () => {
    const dir = scratch()
    writeFileSync(join(dir, 'other.json'), '{}')
    const g = planGuard(dir)
    g.begin(PLAN)
    writeFileSync(join(dir, 'other.json'), '{"x":1}')
    expect(await g.end('other.json')).toBeUndefined()
  })
})

describe('a call that names the plan file', () => {
  test('is refused with pace_replan to use, whether the path is relative, ./, or absolute; a call for another file is not', () => {
    const dir = scratch()
    const g = planGuard(dir)
    const said = planEditDenied(PLAN)
    expect([g.denies(PLAN, PLAN), g.denies(PLAN, './' + PLAN), g.denies(PLAN, join(dir, PLAN))]).toEqual([said, said, said])
    expect([g.denies(PLAN, '.pace/run.json'), g.denies(PLAN, 'src/a.ts'), g.denies(PLAN, undefined), g.denies(PLAN, 4)]).toEqual([undefined, undefined, undefined, undefined])
  })

  test('is never refused for a Markdown plan', () => {
    const g = planGuard(scratch())
    expect(g.denies('ROADMAP.md', 'ROADMAP.md')).toBeUndefined()
  })
})
