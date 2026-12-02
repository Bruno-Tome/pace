import { describe, expect, test } from 'claude-code/testing'

import type { Plan as PlanFile } from '../core/plan/planfile.ts'
import { fromRunFile, readRunFile, runProblems, toRunFile, RunFile, type RunContext, type RunFile as RunFileT } from '../core/plan/runfile.ts'
import { autoOfRun, idle, step, type Run } from '../core/run.ts'
import { lineCheck } from '../core/checks.ts'
import { openObjects, validate, type Problem } from '../core/schema.ts'
import { sumOf } from '../core/plan/seal.ts'
import { SEEDS, events } from '../testing/run-sequences.ts'

// The run's memory: what must survive a restart or be read by another session. Its shape is strict, the durable part of a run maps onto it and back, and the file says
// nothing that the plan contradicts: the keys are the plan's step ids, and a run is done only when the plan's goal is.

const SHA = 'a'.repeat(64)
const ACTOR = { session: 's1', host: 'claude', model: 'opus', agent: null }
const stepOf = (_id: string, over: Partial<RunFileT['steps'][string]> = {}): RunFileT['steps'][string] => ({ state: 'todo', substeps: {}, attempts: 0, done: null, assignee: null, ...over })
const DONE = { at: 1_000, evidence: 'ran it', commit: null, by: ACTOR }

const planStep = (id: string, substeps: string[] = []): PlanFile['steps'][number] => ({
  id, title: 'Step ' + id, detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: substeps.map(s => ({ id: s, title: s })), agent: null, verify: null, tags: [],
})
const PLAN: PlanFile = {
  v: 1, title: 'Roadmap', goal: { text: 'g', doneWhen: ['x'], reviewers: [] },
  checks: [lineCheck('sh scripts/goal-check.sh', 10)],
  run: {
    mode: 'ultra', maxTurns: 300, finish: 'pace', subagents: { allowed: true, max: 3, model: 'sonnet' }, models: { floor: 'sonnet', main: 'opus', ceiling: 'opus' },
    effort: { floor: 'medium', ceiling: 'high' }, reviewEvery: 5, checkFailLimit: 3, burst: false, ignoreWeeks: [], git: { commit: 'per-step', push: 'never' }, hosts: ['claude'],
  },
  rules: [], neverAnswer: [], steps: [planStep('adr', ['write', 'index']), planStep('code'), planStep('live')], later: [],
  decisions: [], revisions: [{ at: '2026-11-24', by: 'model', text: 'written' }, { at: '2026-11-24', by: 'user', text: 'read' }],
}
const GEAR = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
const RUN: Run = { ...idle(), mode: 'ultra', plan: '.pace/plan.json', phase: 'running', turns: 4, max: 80, done: 0, total: 3, step: 'Step adr', ultra: {
  goal: 'g', check: 'sh scripts/goal-check.sh', phase: 'work', sinceReview: 1, quietReviews: 0, checkFails: 0, models: { floor: 'sonnet', ceiling: 'opus' }, gear: GEAR, headroomStreak: 0,
} }
const ctxOf = (states: Record<string, RunFileT['steps'][string]>, over: Partial<RunContext> = {}): RunContext => ({
  plan: { sha256: SHA, revision: 2 }, steps: Object.entries(states).map(([id, st]) => ({ id, ...st })), log: [], ...over,
})
const ALL_TODO = { adr: stepOf('adr', { substeps: { write: 'todo', index: 'todo' } }), code: stepOf('code'), live: stepOf('live') }
const ORDER = PLAN.steps.map(s => ({ id: s.id, title: s.title }))
const GOOD = (): RunFileT => toRunFile(RUN, ctxOf(ALL_TODO))
const problems = (file: unknown, plan: PlanFile = PLAN): Problem[] => {
  const r = validate(RunFile, file)
  if (!r.ok) return r.problems
  return runProblems(r.value, plan)
}

describe('the run file, its shape', () => {
  test('is strict: every object closed, and what the run keeps reads as it is', () => {
    expect(openObjects(RunFile)).toEqual([])
    const file = GOOD()
    const r = validate(RunFile, file)
    expect(r.ok && r.value === file).toBe(true)
    expect(problems(JSON.parse(JSON.stringify(file)))).toEqual([])
  })

  test('says where the plan it follows is, its hash and its revision', () => {
    expect(GOOD().plan).toEqual({ path: '.pace/plan.json', sha256: SHA, revision: 2 })
  })

  test('carries no lease and no sessions: nothing sets them, and a run file from before that carries them still reads', () => {
    const file = GOOD()
    expect('lease' in file).toBe(false)
    expect('sessions' in file).toBe(false)
    const old = { ...file, lease: null, sessions: [] as unknown[] }
    const { sum: _sum, ...body } = old
    const text = JSON.stringify({ ...body, sum: sumOf(body) })
    expect(readRunFile(text, PLAN).ok).toBe(true)
  })

  test('an unknown key, a missing key and a wrong value are each named by their path', () => {
    const file = GOOD()
    expect(problems({ ...file, extra: 1 })).toEqual([{ path: '$.extra', message: 'unknown key' }])
    const { turns: _t, ...noTurns } = file
    expect(problems(noTurns)).toEqual([{ path: '$.turns', message: 'missing' }])
    expect(problems({ ...file, phase: 'dream' })).toEqual([{ path: '$.phase', message: 'must be one of: idle, running, waiting, held, parked, paused, done' }])
    expect(problems({ ...file, plan: { ...file.plan, sha256: 'abc' } }).map(p => p.path)).toEqual(['$.plan.sha256'])
    expect(problems({ ...file, steps: { ...file.steps, Adr: stepOf('x') } }).map(p => p.path)).toEqual(['$.steps.Adr'])
  })

  test('reads the gear of a host whose ladder has no lighter model for a subagent: that model is none', () => {
    const run: Run = { ...RUN, ultra: { ...RUN.ultra!, gear: { ...GEAR, subagentModel: '', subagents: 0 } } }
    const file = JSON.parse(JSON.stringify(toRunFile(run, ctxOf(ALL_TODO))))
    expect(problems(file)).toEqual([])
    expect(fromRunFile(file, ORDER).ultra!.gear.subagentModel).toBe('')
  })

  test('keeps a log of 500 lines at most, and one wait', () => {
    const line = { at: 1, event: 'tick', step: null, detail: '' }
    const file = GOOD()
    expect(problems({ ...file, log: Array.from({ length: 500 }, () => line) })).toEqual([])
    expect(problems({ ...file, log: Array.from({ length: 501 }, () => line) })).toEqual([{ path: '$.log', message: 'must not have more than 500 items' }])
    const wait = { id: 'w1', items: [{ kind: 'time', max: 60 }], any: false, cleared: {}, at: 1 }
    expect(problems({ ...file, waits: [wait] })).toEqual([])
    expect(problems({ ...file, waits: [wait, { ...wait, id: 'w2' }] })).toEqual([{ path: '$.waits', message: 'must not have more than 1 items' }])
  })
})

describe('the run file, and the run that maps onto it', () => {
  test('a run reads back as it was, but for what is volatile: a turn under way, a prompt sent and the last one', () => {
    const run: Run = { ...RUN, turn: { owner: 'pace', calls: 2, progressed: true }, sent: true, last: { prompt: 'go', clear: true } }
    const back = fromRunFile(toRunFile(run, ctxOf(ALL_TODO)), ORDER)
    expect(back).toEqual({ ...RUN, turn: null, sent: false })
    expect('last' in back).toBe(false)
  })

  test('the progress of the plan is the file\'s steps: how many are done or skipped, of how many, and the first that is not', () => {
    const states = { adr: stepOf('adr', { state: 'done', done: DONE, substeps: { write: 'done', index: 'done' } }), code: stepOf('code', { state: 'skipped' }), live: stepOf('live', { state: 'now' }) }
    const back = fromRunFile(toRunFile(RUN, ctxOf(states)), ORDER)
    expect([back.done, back.total, back.step]).toEqual([2, 3, 'Step live'])
    const all = { ...states, live: stepOf('live', { state: 'done', done: DONE }) }
    const finished = fromRunFile(toRunFile(RUN, ctxOf(all)), ORDER)
    expect([finished.done, finished.total]).toEqual([3, 3])
    expect('step' in finished).toBe(false)
  })


  test('keeps a count of the plan\'s ticks when it has one, reads a file with none, and refuses a count that is not a whole number', () => {
    const file = JSON.parse(JSON.stringify(toRunFile(RUN, { ...ctxOf(ALL_TODO), ticks: 4 })))
    expect(file.ticks).toBe(4)
    expect(validate(RunFile, file).ok).toBe(true)
    expect(validate(RunFile, { ...file, ticks: -1 }).ok).toBe(false)
    expect(validate(RunFile, { ...file, ticks: 1.5 }).ok).toBe(false)
    expect('ticks' in toRunFile(RUN, ctxOf(ALL_TODO))).toBe(false)
  })

  test('every part of a run that is kept: a wait, a block, a hold, the checks, the reviews owed, the flags and the gear', () => {
    const run: Run = {
      ...RUN, phase: 'waiting', waitSeq: 3, stalls: 2, ticked: true, parallel: ['Step code'], model: 'opus', effort: 'high', closing: true, verify: true, burst: true, ignore: ['fable'], neverAnswer: ['pricing'],
      wait: { id: 'w3', items: [{ kind: 'pr', pr: 7, repo: 'a/b', max: 600 }, { kind: 'check', max: 60 }, { kind: 'message', from: 'a-codex-2', max: 60 }, { kind: 'message', max: 60 }, { kind: 'delegated', task: 't4', max: 60 }, { kind: 'agent', agent: 'a-codex-2', max: 60 }], any: true, cleared: { 1: 'the Check goal finished (passed)' }, at: 9 }, wake: ['x', 'y'],
      block: { task: 't1', why: 'needs you' }, hold: { until: 99, why: 'Pacing' }, until: 77, why: 'Waiting on x', check: { revision: 2, probe: true },
      checks: { goal: { last: { result: 'fail', revision: 2, ticks: 1, attempt: 1, at: 5, output: 'FAIL' }, running: { startedAt: 6, revision: 2, ticks: 1 }, runs: 3, streak: 2 } },
      reviews: 2, due: { reason: 'the check failed', tail: 'FAIL' },
      ultra: { ...RUN.ultra!, reviewers: ['code-reviewer'], finish: 'model', checkTimeout: 20, fanout: { agentIds: ['a1'], steps: ['Step code'], reported: [] } },
    }
    const file = toRunFile(run, ctxOf(ALL_TODO))
    expect(validate(RunFile, JSON.parse(JSON.stringify(file))).ok).toBe(true)
    expect(fromRunFile(JSON.parse(JSON.stringify(file)), ORDER)).toEqual({ ...run, turn: null, sent: false })
  })

  test('the step a run holds for the fleet goes into the file and comes back, and a run with none leaves no trace of it', () => {
    const run: Run = { ...RUN, fleet: { step: 'Step code', id: 'code', use: 'impl', asked: true, answered: true } }
    const file = toRunFile(run, ctxOf(ALL_TODO))
    expect(validate(RunFile, JSON.parse(JSON.stringify(file))).ok).toBe(true)
    expect(fromRunFile(JSON.parse(JSON.stringify(file)), ORDER)).toEqual({ ...run, turn: null, sent: false })
    expect('fleet' in toRunFile(RUN, ctxOf(ALL_TODO))).toBe(false)
  })

  test('the step for the fleet keeps its check, the task it went as and where its check stands, in the file and back', () => {
    for (const fleet of [
      { step: 'Step code', id: 'code', use: 'impl', verify: 'tests', asked: true as const, answered: true as const, task: 't7', verifying: true as const },
      { step: 'Step code', id: 'code', use: 'impl', verify: 'tests', asked: true as const, answered: true as const, task: 't7', verified: 'timeout' as const },
    ]) {
      const run: Run = { ...RUN, fleet }
      const file = toRunFile(run, ctxOf(ALL_TODO))
      expect(validate(RunFile, JSON.parse(JSON.stringify(file))).ok).toBe(true)
      expect(fromRunFile(JSON.parse(JSON.stringify(file)), ORDER)).toEqual({ ...run, turn: null, sent: false })
    }
    const bad = { ...toRunFile({ ...RUN, fleet: { step: 'Step code', id: 'code', use: 'impl' } }, ctxOf(ALL_TODO)), fleet: { step: 'Step code', id: 'code', use: 'impl', verified: 'maybe' } }
    expect(validate(RunFile, JSON.parse(JSON.stringify(bad))).ok).toBe(false)
  })

  test('the plan\'s policy goes into the file and comes back, and a run with none leaves no trace of it', () => {
    const policy = { reviewEvery: 3, checkFailLimit: 2, subagents: { allowed: true, max: 4, model: null }, effort: { floor: 'low', ceiling: 'high' }, git: { commit: 'per-step' as const, push: 'never' as const }, overrides: ['max turns: the plan says 300, the command 50'] }
    const run: Run = { ...RUN, policy }
    const json = JSON.parse(JSON.stringify(toRunFile(run, ctxOf(ALL_TODO))))
    expect(json.policy).toEqual(policy)
    expect(validate(RunFile, json).ok).toBe(true)
    expect(fromRunFile(json, ORDER)).toEqual({ ...run, turn: null, sent: false })
    const { overrides: _o, ...bare } = policy
    const none: Run = { ...RUN, policy: bare }
    const bareJson = JSON.parse(JSON.stringify(toRunFile(none, ctxOf(ALL_TODO))))
    expect('overrides' in bareJson.policy).toBe(false)
    expect(fromRunFile(bareJson, ORDER)).toEqual({ ...none, turn: null, sent: false })
    const plain = toRunFile(RUN, ctxOf(ALL_TODO))
    expect('policy' in plain).toBe(false)
    expect(fromRunFile(plain, ORDER)).toEqual({ ...RUN, turn: null, sent: false })
  })

  test('the plan\'s checks, what the run last saw of the plan and a probing check go into the file and come back, and a run with none leaves no trace of them', () => {
    const goal = PLAN.checks[0]!
    const run: Run = {
      ...RUN, planChecks: [goal, { ...goal, id: 'lint', command: { argv: ['npm', 'run', 'lint'] }, gate: 'step', when: 'each-step' }], seen: { revision: 2, ticks: 3 },
      checks: { lint: { last: null, running: { startedAt: 6, revision: 2, ticks: 3, probe: true }, runs: 0, streak: 0 } },
    }
    const file = toRunFile(run, ctxOf(ALL_TODO))
    const json = JSON.parse(JSON.stringify(file))
    expect(json.planChecks.length).toBe(2)
    expect(json.seen).toEqual({ revision: 2, ticks: 3 })
    expect(validate(RunFile, json).ok).toBe(true)
    expect(fromRunFile(json, ORDER)).toEqual({ ...run, turn: null, sent: false })
    const plain = toRunFile(RUN, ctxOf(ALL_TODO))
    expect('planChecks' in plain || 'seen' in plain).toBe(false)
    expect(fromRunFile(plain, ORDER)).toEqual({ ...RUN, turn: null, sent: false })
  })

  // In four parts, each well inside the engine's 5 s limit for a test on a loaded machine
  for (const part of [0, 1, 2, 3]) test('on the seeded sequences of the run\'s own invariants, every state the run reaches maps onto a valid file and back, equal (part ' + (part + 1) + ' of 4)', () => {
    const first = Math.floor(SEEDS * part / 4) + 1
    const last = Math.floor(SEEDS * (part + 1) / 4)
    let states = 0
    for (let seed = first; seed <= last; seed++) {
      let state: Run = idle()
      for (const { e, room } of events(seed)) {
        state = step(state, e, room).state
        if (state.phase === 'idle') continue
        states++
        const total = state.total ?? 0
        const steps = Array.from({ length: total }, (_, i): { id: string; title: string } => ({ id: 's' + (i + 1), title: i === state.done ? (state.step ?? 'Step') : 'Step ' + (i + 1) }))
        const ctx = ctxOf(Object.fromEntries(steps.map((s, i) => [s.id, stepOf(s.id, i < state.done ? { state: 'done', done: DONE } : {})])))
        const file = JSON.parse(JSON.stringify(toRunFile(state, ctx)))
        const r = validate(RunFile, file)
        if (!r.ok) throw new Error('seed ' + seed + ': the file is not valid: ' + JSON.stringify(r.problems.slice(0, 3)))
        const back = fromRunFile(r.value, steps)
        const want = JSON.parse(JSON.stringify({ ...state, turn: null, sent: false, last: undefined }))
        if (JSON.stringify(sortKeys(back)) !== JSON.stringify(sortKeys(want))) throw new Error('seed ' + seed + ': ' + JSON.stringify(back) + ' is not ' + JSON.stringify(want))
        // The views read the same run from either
        expect(autoOfRun(back).plan).toBe(state.plan)
      }
    }
    expect(states).toBeGreaterThan((last - first + 1) * 20)
  })
})

/** An object with its keys in order, all the way down, so two of them compare as text */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sortKeys(x)]))
  return v
}

describe('the run file, and the plan it follows', () => {
  test('its steps are exactly the plan\'s, by id: one the plan has and the file lacks, and one the file has and the plan lacks', () => {
    const file = GOOD()
    const { code: _c, ...noCode } = file.steps
    expect(problems({ ...file, steps: noCode })).toEqual([{ path: '$.steps.code', message: 'missing: the plan has this step' }])
    expect(problems({ ...file, steps: { ...file.steps, ghost: stepOf('ghost') } })).toEqual([{ path: '$.steps.ghost', message: 'is no step of the plan' }])
  })

  test('and so are the sub-steps of each step', () => {
    const file = GOOD()
    const adr = file.steps.adr!
    expect(problems({ ...file, steps: { ...file.steps, adr: { ...adr, substeps: { write: 'todo' } } } })).toEqual([{ path: '$.steps.adr.substeps.index', message: 'missing: the plan has this sub-step' }])
    expect(problems({ ...file, steps: { ...file.steps, adr: { ...adr, substeps: { ...adr.substeps, zzz: 'todo' } } } })).toEqual([{ path: '$.steps.adr.substeps.zzz', message: 'is no sub-step of the plan' }])
  })

  test('a step is done when it says who finished it and how, and not otherwise; and a step done has every sub-step done', () => {
    const file = GOOD()
    const at = (adr: RunFileT['steps'][string]) => problems({ ...file, steps: { ...file.steps, adr } })
    expect(at(stepOf('adr', { state: 'done', substeps: { write: 'done', index: 'done' } }))).toEqual([{ path: '$.steps.adr.done', message: 'a step that is done says who finished it and how' }])
    expect(at(stepOf('adr', { done: DONE, substeps: { write: 'todo', index: 'todo' } }))).toEqual([{ path: '$.steps.adr.done', message: 'a step that is not done has no record of being finished' }])
    expect(at(stepOf('adr', { state: 'done', done: DONE, substeps: { write: 'done', index: 'todo' } }))).toEqual([{ path: '$.steps.adr.state', message: 'is done with sub-steps that are not (index)' }])
    expect(at(stepOf('adr', { state: 'skipped', substeps: { write: 'todo', index: 'todo' } }))).toEqual([])
  })

  test('a run is done only when every step is done or skipped', () => {
    const file = GOOD()
    const finished = { ...file, phase: 'done' as const }
    expect(problems(finished).map(p => p.message)).toContain('is done while a step is not (adr, code, live)')
    const steps = { adr: stepOf('adr', { state: 'skipped', substeps: { write: 'todo', index: 'todo' } }), code: stepOf('code', { state: 'done', done: DONE }), live: stepOf('live', { state: 'skipped' }) }
    const goalPass = { goal: { last: { result: 'pass' as const, revision: 2, ticks: 0, attempt: 1, at: 5, output: '' }, running: null, runs: 1, streak: 1 } }
    expect(problems({ ...finished, steps, checks: goalPass })).toEqual([])
  })

  test('and only on a pass of each check that gates the goal, on the plan\'s revision as it is now', () => {
    const steps = { adr: stepOf('adr', { state: 'skipped', substeps: { write: 'todo', index: 'todo' } }), code: stepOf('code', { state: 'skipped' }), live: stepOf('live', { state: 'skipped' }) }
    const done = { ...GOOD(), phase: 'done' as const, steps }
    const last = (result: 'pass' | 'fail', revision: number) => ({ goal: { last: { result, revision, ticks: 0, attempt: 1, at: 5, output: '' }, running: null, runs: 1, streak: 1 } })
    const none = problems(done)
    expect(none).toEqual([{ path: '$.phase', message: 'is done but the check goal has no pass at the plan\'s revision (2)' }])
    expect(problems({ ...done, checks: last('fail', 2) })).toEqual(none)
    expect(problems({ ...done, checks: last('pass', 1) })).toEqual(none)
    expect(problems({ ...done, checks: last('pass', 2) })).toEqual([])
    expect(problems({ ...done, phase: 'running' })).toEqual([])
  })

  test('an auto run is done when its steps are, with no pass of a goal check (auto mode runs none); an ultra run still needs its pass', () => {
    const steps = Object.fromEntries(PLAN.steps.map(s => [s.id, stepOf(s.id, { state: 'done', done: DONE, substeps: Object.fromEntries(s.substeps.map(x => [x.id, 'done' as const])) })]))
    const auto = { ...GOOD(), mode: 'auto' as const, phase: 'done' as const, steps }
    expect(problems(auto)).toEqual([])
    expect(problems({ ...auto, mode: 'ultra' as const }).map(p => p.message)).toEqual(['is done but the check goal has no pass at the plan\'s revision (2)'])
    expect(problems({ ...auto, steps: { ...steps, live: stepOf('live') } }).map(p => p.message)).toEqual(['is done while a step is not (live)'])
  })

  test('the plan\'s revision is the plan\'s: the lines it has under its revisions', () => {
    const file = GOOD()
    expect(problems({ ...file, plan: { ...file.plan, revision: 5 } })).toEqual([{ path: '$.plan.revision', message: 'is not the plan\'s revision (2)' }])
  })

  test('a step or sub-step named like something every object has is still missing when the file lacks it', () => {
    const odd: PlanFile = { ...PLAN, steps: [planStep('constructor', ['toString']), planStep('code')] }
    const file = toRunFile(RUN, ctxOf({ code: stepOf('code') }))
    expect(runProblems(file, odd)).toEqual([{ path: '$.steps.constructor', message: 'missing: the plan has this step' }])
    const half = toRunFile(RUN, ctxOf({ constructor: stepOf('constructor'), code: stepOf('code') }))
    expect(runProblems(half, odd)).toEqual([{ path: '$.steps.constructor.substeps.toString', message: 'missing: the plan has this sub-step' }])
    expect(fromRunFile(file, odd.steps).done).toBe(0)
  })

  test('a step whose id is a number is named as every path names a key', () => {
    const num: PlanFile = { ...PLAN, steps: [planStep('7'), planStep('code')] }
    const file = toRunFile(RUN, ctxOf({ '7': stepOf('7'), code: stepOf('code'), ghost: stepOf('ghost') }))
    expect(runProblems(file, num)).toEqual([{ path: '$.steps.ghost', message: 'is no step of the plan' }])
    const lacking = toRunFile(RUN, ctxOf({ code: stepOf('code') }))
    expect(runProblems(lacking, num)).toEqual([{ path: '$.steps[7]', message: 'missing: the plan has this step' }])
  })

  test('a check the file keeps is one of the plan\'s', () => {
    const file = GOOD()
    const state = { last: null, running: null, runs: 0, streak: 0 }
    expect(problems({ ...file, checks: { goal: state, lint: state } })).toEqual([{ path: '$.checks.lint', message: 'is no check of the plan' }])
  })
})

describe('the run file, its plan checks', () => {
  const goal = PLAN.checks[0]!
  const withChecks = () => ({ ...GOOD(), planChecks: [goal], seen: { revision: 2, ticks: 0 } })

  test('are the plan\'s: one the plan does not have is named by its place in the list', () => {
    expect(problems(withChecks())).toEqual([])
    expect(problems({ ...withChecks(), planChecks: [goal, { ...goal, id: 'ghost' }] })).toEqual([{ path: '$.planChecks[1]', message: 'is no check of the plan' }])
  })

  test('have the shape of the plan\'s, and what the run last saw is two counts: a wrong one is refused with its path', () => {
    expect(problems({ ...withChecks(), planChecks: [{ ...goal, gate: 'all' }] }).map(p => p.path)).toEqual(['$.planChecks[0].gate'])
    expect(problems({ ...withChecks(), planChecks: [{ ...goal, extra: 1 }] }).map(p => p.path)).toEqual(['$.planChecks[0].extra'])
    expect(problems({ ...withChecks(), planChecks: 'goal' }).map(p => p.path)).toEqual(['$.planChecks'])
    expect(problems({ ...withChecks(), seen: { revision: -1, ticks: 0 } }).map(p => p.path)).toEqual(['$.seen.revision'])
    expect(problems({ ...withChecks(), seen: { revision: 1 } }).map(p => p.path)).toEqual(['$.seen.ticks'])
    const running = (probe: unknown) => ({ ...withChecks(), checks: { goal: { last: null, running: { startedAt: 1, revision: 2, ticks: 0, probe }, runs: 0, streak: 0 } } })
    expect(problems(running(true))).toEqual([])
    expect(problems(running(false)).map(p => p.path)).toEqual(['$.checks.goal.running'])
  })

  test('a file with none of them is as it was: the same file, the same sum', () => {
    const file = GOOD()
    expect('planChecks' in file || 'seen' in file).toBe(false)
    expect(problems(JSON.parse(JSON.stringify(file)))).toEqual([])
    expect(readRunFile(JSON.stringify(file), PLAN).ok).toBe(true)
    const kept = toRunFile({ ...RUN, planChecks: [goal] }, ctxOf(ALL_TODO))
    expect(kept.sum).not.toBe(file.sum)
    expect(kept.sum).toBe(sumOf(kept))
  })
})

describe('the run file, its policy', () => {
  const policy = { reviewEvery: 3, checkFailLimit: 2, subagents: { allowed: true, max: 4, model: null }, effort: { floor: 'low', ceiling: 'high' }, git: { commit: 'per-step', push: 'never' }, overrides: ['a'] }

  test('holds in its shape, and a file with none is as it was', () => {
    expect(problems({ ...GOOD(), policy })).toEqual([])
    expect('policy' in GOOD()).toBe(false)
  })

  test('a wrong shape is rejected with its path', () => {
    expect(problems({ ...GOOD(), policy: { ...policy, reviewEvery: 0 } }).map(p => p.path)).toEqual(['$.policy.reviewEvery'])
    expect(problems({ ...GOOD(), policy: { ...policy, subagents: { ...policy.subagents, max: 9 } } }).map(p => p.path)).toEqual(['$.policy.subagents.max'])
    expect(problems({ ...GOOD(), policy: { ...policy, effort: { floor: '', ceiling: 'high' } } }).map(p => p.path)).toEqual(['$.policy.effort.floor'])
    expect(problems({ ...GOOD(), policy: { ...policy, git: { commit: 'always', push: 'never' } } }).map(p => p.path)).toEqual(['$.policy.git.commit'])
    expect(problems({ ...GOOD(), policy: { ...policy, git: { commit: 'none', push: 'always' } } }).map(p => p.path)).toEqual(['$.policy.git.push'])
    expect(problems({ ...GOOD(), policy: { ...policy, git: { commit: 'none', push: 'branch', merge: { into: '' } } } }).map(p => p.path)).toEqual(['$.policy.git.merge.into'])
    expect(problems({ ...GOOD(), policy: { ...policy, git: { commit: 'none', push: 'branch', merge: { into: 'main' } } } })).toEqual([])
    expect(problems({ ...GOOD(), policy: { ...policy, overrides: [1] } }).map(p => p.path)).toEqual(['$.policy.overrides[0]'])
    expect(problems({ ...GOOD(), policy: { ...policy, extra: 1 } }).map(p => p.path)).toEqual(['$.policy.extra'])
  })
})

describe('reading a run file from text', () => {
  test('text that holds is read; one that does not parse, or has the wrong shape, says so before the plan is asked', () => {
    const file = GOOD()
    const ok = readRunFile(JSON.stringify(file), PLAN)
    expect(ok.ok && ok.value).toEqual(file)
    expect(readRunFile('{', PLAN).ok).toBe(false)
    const shape = readRunFile(JSON.stringify({ ...file, steps: { ghost: 1 } }), PLAN)
    expect(shape.ok ? [] : shape.problems.every(p => !p.message.includes('no step of the plan'))).toBe(true)
  })

  test('a file of the right shape that the plan contradicts says where', () => {
    const file = GOOD()
    const r = readRunFile(JSON.stringify({ ...file, steps: { ...file.steps, ghost: stepOf('ghost') } }), PLAN)
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.steps.ghost', message: 'is no step of the plan' }])
  })
})


describe('the run file, its seal', () => {
  test('carries a rev, 1 at the first write, and the sum of the rest', () => {
    const file = GOOD()
    expect(file.rev).toBe(1)
    expect(file.sum).toBe(sumOf(file))
    const ninth = toRunFile(RUN, ctxOf(ALL_TODO, { rev: 9 }))
    expect(ninth.rev).toBe(9)
    expect(ninth.sum).toBe(sumOf(ninth))
    expect(ninth.sum).not.toBe(file.sum)
  })

  test('has the wrong shape with no rev, a rev below 1, no sum, or a sum that is not a hash', () => {
    const without = (key: string) => { const f = JSON.parse(JSON.stringify(GOOD())); delete f[key]; return f }
    expect(problems(without('rev')).map(p => p.path)).toEqual(['$.rev'])
    expect(problems(without('sum')).map(p => p.path)).toEqual(['$.sum'])
    expect(problems({ ...GOOD(), rev: 0 }).map(p => p.path)).toEqual(['$.rev'])
    expect(problems({ ...GOOD(), sum: 'abc' }).map(p => p.path)).toEqual(['$.sum'])
  })

  test('is refused when it is valid but edited by hand: its sum no longer matches', () => {
    const edited = { ...GOOD(), turns: 99 }
    // Shape and plan hold: only the seal can tell
    expect(problems(edited)).toEqual([])
    const r = readRunFile(JSON.stringify(edited), PLAN)
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.sum', message: 'does not match the file: it was edited by hand' }])
  })

  test('is the same file when only its indent or the order of its keys changed', () => {
    const shuffled = JSON.stringify(Object.fromEntries(Object.entries(GOOD()).reverse()), null, 4)
    expect(readRunFile(shuffled, PLAN).ok).toBe(true)
  })
})
