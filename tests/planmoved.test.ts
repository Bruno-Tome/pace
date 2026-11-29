// The two files move together (ADR 0030): a plan file a person edits between turns, valid, is followed by the run file by step id (what is done and still a step stays done, a new step starts open, a
// dropped step's record goes to the log), and one that is not valid is refused with its paths. Whoever reads or writes the run file does it on the plan as it stands, never refusing a file for the plan's
// having moved.

import { describe, expect, test } from 'claude-code/testing'

import { sha256Hex } from '../core/pacing/account.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planOf as planFixture } from '../testing/planfixture.ts'
import { readPlan } from '../core/plan/planfile.ts'
import { planMoved, planState, runFileOf, tickPlan, type PlanIO } from '../core/plan/planread.ts'
import { idle } from '../core/run.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { keepRun, recallRun } from '../core/run/runstore.ts'

const AT = Date.UTC(2026, 10, 24, 12)
const plan = planFixture({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.', 'Three.', 'Four.'] })
const done = ['one']
const TEXT = planText(plan)
const PLAN_PATH = '.pace/plan.json'
const RUN_PATH = runFileOf(PLAN_PATH)
const RUN_TEXT = JSON.stringify(seedRun(plan, done, AT, 3, sha256Hex(TEXT)), null, 2) + '\n'
const BY = { session: 's1', host: 'claude', model: 'opus', agent: null }
const TICK = { at: AT + 1000, evidence: 'ran it', by: BY }

/** The plan file as a person left it after \`change\` */
const hand = (change: (p: any) => void): string => { const p = JSON.parse(TEXT); change(p); return JSON.stringify(p, null, 2) + '\n' }
const stepOf = (id: string, title: string, over: object = {}) => ({ id, title, detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [], ...over })
const planOf = (text: string) => { const r = readPlan(text); if (!r.ok) throw new Error(JSON.stringify(r.problems)); return r.value }

/** A port over a map of files; '' is a file that is not there */
const memory = (files: Record<string, string>): { io: PlanIO; files: Record<string, string>; writes: string[] } => {
  const writes: string[] = []
  return { files, writes, io: { read: async p => files[p] ?? '', write: async (p, t) => { writes.push(p); files[p] = t }, remove: async p => { delete files[p] } } }
}
const runOn = (m: { files: Record<string, string> }, p: ReturnType<typeof planOf>) => { const r = readRunFile(m.files[RUN_PATH]!, p); if (!r.ok) throw new Error(JSON.stringify(r.problems)); return r.value }
const titles = (steps: { text: string; state: string }[]) => steps.map(s => s.text + ':' + s.state)

describe('a valid edit of the plan file by a person', () => {
  const added = hand(p => { p.steps.push(stepOf('five', 'Five')) })

  test('that adds a step is followed: the steps are the plan\'s, the new one open, the done ones done, and nothing says the run file is refused', async () => {
    const m = memory({ [PLAN_PATH]: added, [RUN_PATH]: RUN_TEXT })
    const state = await planState(m.io, PLAN_PATH)
    expect(state.refused).toBeNull()
    expect(titles(state.steps)).toEqual(['One.:done', 'Two.:next', 'Three.:next', 'Four.:next', 'Five:next'])
    expect(m.writes).toEqual([])
  })

  test('and the next tick writes a run file the new plan accepts, one rev on, with what was done still done', async () => {
    const m = memory({ [PLAN_PATH]: added, [RUN_PATH]: RUN_TEXT })
    expect(await tickPlan(m.io, PLAN_PATH, 4, TICK)).toEqual({ ok: true })
    const file = runOn(m, planOf(added))
    expect([file.rev, file.steps.one!.state, file.steps.five!.state, Object.keys(file.steps)]).toEqual([4, 'done', 'done', ['one', 'two', 'three', 'four', 'five']])
    expect(file.log.at(-1)!.event).not.toBe('step dropped')
  })

  test('that drops a step takes it out of the steps, puts its record in the log and counts the drop; a done step that goes is not a step done any more', async () => {
    const dropped = hand(p => { p.steps = p.steps.filter((s: { id: string }) => s.id !== 'one') })
    const m = memory({ [PLAN_PATH]: dropped, [RUN_PATH]: RUN_TEXT })
    expect(titles((await planState(m.io, PLAN_PATH)).steps)).toEqual(['Two.:next', 'Three.:next', 'Four.:next'])
    expect(await tickPlan(m.io, PLAN_PATH, 0, TICK)).toEqual({ ok: true })
    const file = runOn(m, planOf(dropped))
    expect(Object.keys(file.steps)).toEqual(['two', 'three', 'four'])
    expect(file.log.some(l => l.event === 'step dropped' && l.step === 'one')).toBe(true)
    // seeded at one (a step done), one for the drop and one for the tick
    expect(file.ticks).toBe(3)
  })

  test('that only logs a revision is followed too: the run file says the plan\'s new revision', async () => {
    const logged = hand(p => { p.revisions.push({ at: '2026-11-24', by: 'user', text: 'read it again' }) })
    const m = memory({ [PLAN_PATH]: logged, [RUN_PATH]: RUN_TEXT })
    const state = await planState(m.io, PLAN_PATH)
    expect([state.refused, state.revision]).toEqual([null, 1])
    expect(await tickPlan(m.io, PLAN_PATH, 1, TICK)).toEqual({ ok: true })
    expect(runOn(m, planOf(logged)).plan.revision).toBe(1)
  })

  test('that gives a step that is done a sub-step it has not done reopens it, and counts the reopening', async () => {
    const sub = hand(p => { p.steps[0].substeps = [{ id: 'extra', title: 'Extra' }] })
    const m = memory({ [PLAN_PATH]: sub, [RUN_PATH]: RUN_TEXT })
    expect(titles((await planState(m.io, PLAN_PATH)).steps)[0]).toBe('One.:next')
    expect(await tickPlan(m.io, PLAN_PATH, 1, TICK)).toEqual({ ok: true })
    const file = runOn(m, planOf(sub))
    expect([file.steps.one!.state, file.steps.one!.done, file.steps.one!.substeps]).toEqual(['todo', null, { extra: 'todo' }])
  })

  test('is followed by the run that keeps its file, and by the run read back from it', async () => {
    const m = memory({ [PLAN_PATH]: added, [RUN_PATH]: RUN_TEXT })
    const run = { ...idle(), plan: PLAN_PATH, phase: 'running' as const, turns: 2, max: 40 }
    expect(await keepRun(m.io, PLAN_PATH, run, AT + 5)).toEqual({ ok: true, wrote: true })
    expect(Object.keys(runOn(m, planOf(added)).steps)).toEqual(['one', 'two', 'three', 'four', 'five'])
    const back = await recallRun(m.io, PLAN_PATH)
    expect(back.kind === 'ok' && [back.run.done, back.run.total]).toEqual([1, 5])
  })
})

describe('a plan file that is not valid', () => {
  const broken = TEXT.replace('"v": 1', '"v": 2')

  test('is refused with the path of what is wrong, where it used to read as a plan with no steps and say nothing', async () => {
    const m = memory({ [PLAN_PATH]: broken, [RUN_PATH]: RUN_TEXT })
    const state = await planState(m.io, PLAN_PATH)
    expect(state.steps).toEqual([])
    expect(state.refused).toContain(PLAN_PATH + ' is refused')
    expect(state.refused).toContain('$.v')
    const tick = await tickPlan(m.io, PLAN_PATH, 1, TICK)
    expect(tick.ok ? '' : tick.why).toContain('$.v')
    expect(m.writes).toEqual([])
  })

  test('is no tick of the plan on either side of it, and a plan that is valid again is read as it was', async () => {
    const m = memory({ [PLAN_PATH]: TEXT, [RUN_PATH]: RUN_TEXT })
    const good = await planState(m.io, PLAN_PATH)
    m.files[PLAN_PATH] = broken
    const bad = await planState(m.io, PLAN_PATH)
    expect(planMoved(good, bad)).toEqual({ ticked: false, lock: [] })
    m.files[PLAN_PATH] = TEXT
    const again = await planState(m.io, PLAN_PATH)
    expect(planMoved(bad, again)).toEqual({ ticked: false, lock: [] })
    expect(titles(again.steps)).toEqual(titles(good.steps))
  })

  test('a run file edited by hand is still refused, plan edited or not', async () => {
    const edited = JSON.stringify({ ...JSON.parse(RUN_TEXT), turns: 99 }, null, 2) + '\n'
    for (const planText of [TEXT, hand(p => { p.steps.push(stepOf('five', 'Five')) })]) {
      const m = memory({ [PLAN_PATH]: planText, [RUN_PATH]: edited })
      expect((await planState(m.io, PLAN_PATH)).refused).toContain('edited by hand')
      const tick = await tickPlan(m.io, PLAN_PATH, 1, TICK)
      expect(tick.ok ? '' : tick.why).toContain('edited by hand')
      expect(m.writes).toEqual([])
    }
  })
})
