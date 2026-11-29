import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto } from '../types'
import { drive, type DriverCtx } from '../core/run/driver.ts'
import { idle } from '../core/run.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planFiles, planOf, type PlanSpec } from '../testing/planfixture.ts'

const GOAL = ['## Goal', 'pace ships.', 'Done when:', '- CI runs', 'Check: `npm test`', 'Check timeout: 20m', 'Reviewers: code-reviewer', 'Never auto-answer: pricing', '## Steps', '- [ ] one'].join('\n')
const PLAIN = '- [ ] one\n- [ ] two'
/** The same goal as a plan file (auto, and ultra with its Check) */
const GOAL_SPEC: PlanSpec = { goal: 'pace ships.', doneWhen: ['CI runs'], check: 'npm test', checkTimeout: 20, reviewers: ['code-reviewer'], neverAnswer: ['pricing'], steps: ['one'] }
const GOAL_FILES = planFiles(GOAL_SPEC)
const FILE = '.pace/plan.json'

function ctx(files: Record<string, string>, more: Partial<DriverCtx> = {}): DriverCtx {
  return { cwd: '/w', now: 1000, stored: null, model: 'opus', list: async dir => {
      const under = dir === '/w' ? '' : dir.startsWith('/w/') ? dir.slice('/w/'.length) + '/' : null
      return under === null ? [] : [...new Set(Object.keys(files).filter(k => k.startsWith(under)).map(k => k.slice(under.length).split('/')[0]!))]
    }, read: async p => files[p.replace('/w/', '')] ?? '', ...more }
}
const AUTO = (over: Partial<PaceAuto> = {}): PaceAuto => ({ plan: FILE, turns: 1, max: 40, ...over })
const ULTRA_STORED = { goal: 'pace ships.', check: 'npm test', phase: 'work' as const, sinceReview: 0, quietReviews: 0, checkFails: 2, models: { floor: 'sonnet', ceiling: 'opus' }, headroomStreak: 0, gear: { model: 'opus', effort: 'high' as const, subagents: 2, subagentModel: 'sonnet', fanout: false } }

describe('a run command for a host with no commands of its own', () => {
  test('a plan that is not there is refused with the files it could mean, and starts nothing', async () => {
    const r = (await drive({ kind: 'auto', plan: '.pace/missing.json', max: 40 }, ctx(planFiles({ steps: ['one', 'two'] }))))!
    expect(r.events).toEqual([])
    expect(r.say).toContain('.pace/missing.json')
  })
  test('a plan is started by its name on disk, whatever case it was typed in', async () => {
    const r = (await drive({ kind: 'auto', plan: '.PACE/Plan.JSON', max: 40 }, ctx(planFiles({ steps: ['one', 'two'] }))))!
    expect(r.events).toMatchObject([{ kind: 'start', plan: FILE, max: 40, lacks: null }])
    expect(r.say).toBe('Auto mode on: .pace/plan.json')
  })
  test('a plan with no step left, or an ultra plan with no goal, is refused with what it needs', async () => {
    expect((await drive({ kind: 'auto', plan: FILE, max: 40 }, ctx(planFiles({ steps: ['done'] }, ['done']))))!.events).toEqual([])
    const r = (await drive({ kind: 'ultra', plan: 'PLAN.md', max: 80 }, ctx({ 'PLAN.md': PLAIN })))!
    expect(r.events).toEqual([])
    expect(r.say).toContain('## Goal')
  })
  test("the plan's Never auto-answer topics are captured with the start, like the Check", async () => {
    const r = (await drive({ kind: 'auto', plan: FILE, max: 40 }, ctx(GOAL_FILES)))!
    expect((r.events[0] as any).neverAnswer).toEqual(['pricing'])
  })
  test("an ultra run carries the goal, the Check and its timeout, the reviewers and the models' bounds", async () => {
    const r = (await drive({ kind: 'ultra', plan: FILE, max: 80, floor: 'sonnet' }, ctx(GOAL_FILES)))!
    const u = (r.events[0] as any).ultra
    expect(u).toMatchObject({ check: 'npm test', checkTimeout: 20, reviewers: ['code-reviewer'], phase: 'plan', models: { floor: 'sonnet', ceiling: 'opus' } })
    expect(u.goal).toContain('pace ships.')
    expect(u.gear.model).toBe('opus')
    // The Check runs through sh when the goal is claimed: the answer names it
    expect(r.say).toBe('Ultra pace on: .pace/plan.json (Check: npm test)')
  })
  test("an auto mode run runs no Check, so its answer names none; an ultra run's names each it will run", async () => {
    expect((await drive({ kind: 'auto', plan: FILE, max: 40 }, ctx(GOAL_FILES)))!.say).toBe('Auto mode on: .pace/plan.json')
    expect((await drive({ kind: 'ultra', plan: FILE, max: 80 }, ctx(planFiles({ ...GOAL_SPEC, check: null }))))!.say).toBe('Ultra pace on: .pace/plan.json')
  })

  test('status says the last result of each check the run has run', async () => {
    const checks = { goal: { last: { result: 'fail' as const, revision: 2, ticks: 0, attempt: 1, at: 900, output: 'x' }, running: null, runs: 2, streak: 2 } }
    const run = { ...idle(), mode: 'ultra' as const, plan: FILE, phase: 'running' as const, checks }
    const s = (await drive({ kind: 'status' }, ctx(GOAL_FILES, { stored: AUTO({ ultra: ULTRA_STORED, run }) })))!
    expect(s.say).toContain('check goal failed 2× in a row')
  })

  test('a start while a run is stored says which it stopped', async () => {
    const r = (await drive({ kind: 'ultra', plan: FILE, max: 80 }, ctx(GOAL_FILES, { stored: AUTO() })))!
    expect(r.say).toBe('Auto mode stopped. Ultra pace on: .pace/plan.json (Check: npm test)')
  })
  test('resume on a plan that has gone says so, and on a plan that lost its steps says what it needs; neither resumes', async () => {
    const gone = (await drive({ kind: 'resume' }, ctx({}, { stored: AUTO() })))!
    expect(gone.events).toEqual([])
    expect(gone.say).toContain('/pace auto off')
    const lacks = (await drive({ kind: 'resume' }, ctx(planFiles({ steps: ['done'] }, ['done']), { stored: AUTO() })))!
    expect(lacks.events).toEqual([])
  })
  test('resume with no run stored says how to start one; with one, resumes it on the name on disk', async () => {
    expect((await drive({ kind: 'resume' }, ctx(planFiles({ steps: ['one', 'two'] }))))!.say).toContain('/pace auto <plan file>')
    const r = (await drive({ kind: 'resume' }, ctx(planFiles({ steps: ['one', 'two'] }), { stored: AUTO({ plan: '.PACE/Plan.JSON' }) })))!
    expect(r.events).toMatchObject([{ kind: 'resume', lacks: null }])
    expect(r.plan).toBe(FILE)
    expect(r.say).toBe('Auto mode resumed: .pace/plan.json')
  })
  test('stop, burst and ignore are events, the last two refused while no run is on; status changes nothing', async () => {
    expect((await drive({ kind: 'stop', ultra: true, text: '' } as any, ctx({})))!.events).toMatchObject([{ kind: 'stop' }])
    expect((await drive({ kind: 'burst', on: true }, ctx({})))!.events).toEqual([])
    expect((await drive({ kind: 'ignore', model: 'fable', on: true }, ctx({})))!.events).toEqual([])
    expect((await drive({ kind: 'burst', on: true }, ctx({}, { stored: AUTO() })))!.events).toMatchObject([{ kind: 'burst', on: true }])
    expect((await drive({ kind: 'ignore', model: 'fable', on: false }, ctx({}, { stored: AUTO() })))!.events).toMatchObject([{ kind: 'ignore', model: 'fable', on: false }])
    const s = (await drive({ kind: 'status' }, ctx(planFiles({ steps: ['one', 'two'] }), { stored: AUTO() })))!
    expect(s.events).toEqual([])
    expect(s.say).toContain('.pace/plan.json')
  })
  test('any other command is not a run command', async () => {
    expect(await drive({ kind: 'say', text: 'x' }, ctx({}))).toBeNull()
  })
})

// A plan file, JSON, is read by its kind: the goal, the checks, what it lacks and the steps come from plan.json and the run file beside it

const JSON_PLAN = planOf({ ...GOAL_SPEC, title: 'Plan', mode: 'ultra', run: { maxTurns: 80 }, steps: ['one', 'two'] })
const JSON_TEXT = planText(JSON_PLAN)
const runWith = (ids: string[]) => JSON.stringify(seedRun(JSON_PLAN, ids, 1, 1, sha256Hex(JSON_TEXT)), null, 2) + '\n'
const jsonFiles = (ids: string[] = []): Record<string, string> => ({ '.pace/plan.json': JSON_TEXT, '.pace/run.json': runWith(ids) })
/** A host's listing of folders and files by name, nested as a disk is */
function nested(files: Record<string, string>, more: Partial<DriverCtx> = {}): DriverCtx {
  return {
    cwd: '/w', now: 1000, stored: null, model: 'opus', read: async p => files[p.replace('/w/', '')] ?? '', ...more,
    list: async dir => {
      const base = dir === '/w' ? '' : dir.replace('/w/', '') + '/'
      return [...new Set(Object.keys(files).filter(f => f.startsWith(base)).map(f => f.slice(base.length).split('/')[0]!))]
    },
  }
}

describe('a run command on a plan file whose models are the host\'s own ids', () => {
  const own = structuredClone(JSON_PLAN)
  own.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
  const ownText = planText(own)
  const files = { '.pace/plan.json': ownText, '.pace/run.json': JSON.stringify(seedRun(own, [], 1, 1, sha256Hex(ownText)), null, 2) + '\n' }

  test('is refused at the start under Claude\'s ladder, by the path of the model', async () => {
    const r = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 40 }, nested(files)))!
    expect(r.events).toEqual([])
    expect(r.say).toContain('$.run.models.main')
  })

  test('starts where the host ranks no model (ladder: null), auto mode and ultra pace, and resumes', async () => {
    const auto = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 40 }, nested(files, { ladder: null })))!
    expect(auto.events).toMatchObject([{ kind: 'start', plan: '.pace/plan.json' }])
    const ultra = (await drive({ kind: 'ultra', plan: '.pace/plan.json', max: 80 }, nested(files, { ladder: null })))!
    expect(ultra.events).toMatchObject([{ kind: 'start', plan: '.pace/plan.json' }])
    const resumed = (await drive({ kind: 'resume' }, nested(files, { ladder: null, stored: AUTO({ plan: '.pace/plan.json' }) })))!
    expect(resumed.events).toMatchObject([{ kind: 'resume', lacks: null }])
    const refused = (await drive({ kind: 'resume' }, nested(files, { stored: AUTO({ plan: '.pace/plan.json' }) })))!
    expect(refused.events).toEqual([])
    expect(refused.say).toContain('$.run.models.main')
  })
})

describe('a run command on a plan file', () => {
  test('starts by the plan file\'s name, capturing what the plan never answers, and says so', async () => {
    // The turns are the plan file's (a converted plan says 80), as the command named none
    const r = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 40 }, nested(jsonFiles())))!
    expect(r.events).toMatchObject([{ kind: 'start', plan: '.pace/plan.json', max: 80, lacks: null, neverAnswer: ['pricing'] }])
    expect(r.say).toBe('Auto mode on: .pace/plan.json')
    // The run carries the plan's checks as data, captured at the start; a Markdown plan carries none
    expect(r.events[0]).toMatchObject({ checks: JSON_PLAN.checks })
  })

  test('a Markdown plan\'s start carries no checks: the Check: line is the goal\'s, as captured', async () => {
    const r = (await drive({ kind: 'ultra', plan: 'PLAN.md', max: 80, floor: 'sonnet' }, nested({ 'PLAN.md': GOAL + '\n- [ ] one\n' })))!
    expect(r.events[0]).toMatchObject({ kind: 'start', plan: 'PLAN.md' })
    expect('checks' in r.events[0]!).toBe(false)
  })

  test('the default plan is the plan file when there is no ROADMAP.md', async () => {
    const r = (await drive({ kind: 'auto', plan: 'ROADMAP.md', max: 40 }, nested(jsonFiles())))!
    expect(r.events).toMatchObject([{ kind: 'start', plan: '.pace/plan.json' }])
  })

  test('an ultra run carries the goal, the Check and its timeout, and the reviewers from the plan file, and the answer names the Check', async () => {
    const r = (await drive({ kind: 'ultra', plan: '.pace/plan.json', max: 80, floor: 'sonnet' }, nested(jsonFiles())))!
    const u = (r.events[0] as any).ultra
    expect(u).toMatchObject({ check: 'npm test', checkTimeout: 20, reviewers: ['code-reviewer'], phase: 'plan', models: { floor: 'sonnet', ceiling: 'opus' } })
    expect(u.goal).toContain('pace ships.')
    expect(r.say).toBe('Ultra pace on: .pace/plan.json (Check: npm test)')
  })

  test('is refused, starting nothing, for a plan with no step left, a plan that is not valid, and a run file edited by hand: each says what is wrong', async () => {
    const all = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 40 }, nested(jsonFiles(JSON_PLAN.steps.map(s => s.id)))))!
    expect([all.events, all.say.includes('has no step left to do')]).toEqual([[], true])
    const bad = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 40 }, nested({ '.pace/plan.json': JSON_TEXT.replace('"v": 1', '"v": 2') })))!
    expect([bad.events, bad.say.includes('$.v')]).toEqual([[], true])
    const hand = jsonFiles()
    hand['.pace/run.json'] = JSON.stringify({ ...JSON.parse(hand['.pace/run.json']!), turns: 99 }, null, 2)
    const edited = (await drive({ kind: 'ultra', plan: '.pace/plan.json', max: 80 }, nested(hand)))!
    expect(edited.events).toEqual([])
    expect(edited.say).toContain('.pace/run.json')
    expect(edited.say).toContain('edited by hand')
  })

  test('status counts the steps from the plan file and the run file', async () => {
    const s = (await drive({ kind: 'status' }, nested(jsonFiles(['one']), { stored: AUTO({ plan: '.pace/plan.json' }) })))!
    expect(s.say).toContain('step: two (1 of 2 done)')
  })

  test('resume reads the plan file again: it resumes when a step is left, and says what the plan lacks when not', async () => {
    const ok = (await drive({ kind: 'resume' }, nested(jsonFiles(['one']), { stored: AUTO({ plan: '.pace/plan.json' }) })))!
    expect(ok.events).toMatchObject([{ kind: 'resume', lacks: null }])
    expect(ok.plan).toBe('.pace/plan.json')
    const none = (await drive({ kind: 'resume' }, nested(jsonFiles(['one', 'two']), { stored: AUTO({ plan: '.pace/plan.json' }) })))!
    expect(none.events).toEqual([])
    expect(none.say).toContain('has no step left to do')
  })
})

// The plan file's policy drives the run: its turns, models, who ends the run, burst and ignored weeks at the start, and what the run reads as it goes is kept; a flag overrides it, and the answer says so
const POLICY_PLAN = { ...JSON_PLAN, run: { ...JSON_PLAN.run, maxTurns: 300, finish: 'model' as const, burst: true, ignoreWeeks: ['fable'], models: { floor: 'haiku', main: 'sonnet', ceiling: 'opus' }, subagents: { allowed: false, max: 2, model: 'haiku' }, effort: { floor: 'low' as const, ceiling: 'medium' as const }, reviewEvery: 2, checkFailLimit: 2 } }
const POLICY_TEXT = planText(POLICY_PLAN)
const policyFiles = (): Record<string, string> => ({ '.pace/plan.json': POLICY_TEXT, '.pace/run.json': JSON.stringify(seedRun(POLICY_PLAN, [], 1, 1, sha256Hex(POLICY_TEXT)), null, 2) + '\n' })

describe('the policy of a plan file at a start', () => {
  test('auto mode takes the plan\'s turns, burst and ignored weeks, and the run keeps what it reads as it goes', async () => {
    const r = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 40 }, nested(policyFiles())))!
    expect(r.events[0]).toMatchObject({ kind: 'start', max: 300, burst: true, ignore: ['fable'], policy: { reviewEvery: 2, checkFailLimit: 2, subagents: { allowed: false, max: 2, model: 'haiku' }, git: { commit: 'per-step', push: 'never' } } })
    expect('overrides' in (r.events[0] as { policy: object }).policy).toBe(false)
    expect(r.say).toBe('Auto mode on: .pace/plan.json')
  })

  test('turns given by the command override the plan\'s, and the answer says so; the same turns as the plan\'s are no override', async () => {
    const r = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 50, turnsGiven: true }, nested(policyFiles())))!
    expect(r.events[0]).toMatchObject({ max: 50, policy: { overrides: ['max turns: the plan says 300, the command 50'] } })
    expect(r.say).toContain('max turns: the plan says 300, the command 50')
    const same = (await drive({ kind: 'auto', plan: '.pace/plan.json', max: 300, turnsGiven: true }, nested(policyFiles())))!
    expect(same.say).toBe('Auto mode on: .pace/plan.json')
  })

  test('ultra pace takes the plan\'s models and who ends the run, and starts on its main model with the gear held within the policy; floor..ceiling override', async () => {
    const r = (await drive({ kind: 'ultra', plan: '.pace/plan.json', max: 80 }, nested(policyFiles())))!
    expect(r.events[0]).toMatchObject({ max: 300, ultra: { models: { floor: 'haiku', ceiling: 'opus' }, finish: 'model', gear: { model: 'sonnet', subagents: 0, fanout: false, effort: 'medium' } } })
    const flag = (await drive({ kind: 'ultra', plan: '.pace/plan.json', max: 80, floor: 'sonnet', ceiling: 'sonnet' }, nested(policyFiles())))!
    expect(flag.events[0]).toMatchObject({ ultra: { models: { floor: 'sonnet', ceiling: 'sonnet' } }, policy: { overrides: ['floor: the plan says haiku, the command sonnet', 'ceiling: the plan says opus, the command sonnet'] } })
    expect(flag.say).toContain('ceiling: the plan says opus, the command sonnet')
  })

  test('a Markdown plan has no policy: its start is as it was, with the command\'s turns and the session\'s model', async () => {
    const r = (await drive({ kind: 'ultra', plan: 'PLAN.md', max: 80, floor: 'sonnet' }, nested({ 'PLAN.md': GOAL + '\n- [ ] one\n' })))!
    const start = r.events[0] as Record<string, unknown>
    expect([start.max, 'policy' in start, 'burst' in start, 'ignore' in start]).toEqual([80, false, false, false])
    expect(start.ultra).toMatchObject({ models: { floor: 'sonnet', ceiling: 'opus' } })
    expect('finish' in (start.ultra as object)).toBe(false)
  })
})

describe('a run command on a plan file whose first step is the fleet\'s', () => {
  const first = structuredClone(JSON_PLAN)
  first.steps[0]!.agent = { where: 'fleet', use: 'worker', type: null, model: null, effort: null, host: null }
  const text = planText(first)
  const files = { '.pace/plan.json': text, '.pace/run.json': JSON.stringify(seedRun(first, [], 1, 1, sha256Hex(text)), null, 2) + '\n' }

  test('hands the start the plan\'s steps, so that the run asks the fleet before any prompt', async () => {
    for (const kind of ['auto', 'ultra'] as const) {
      const r = (await drive({ kind, plan: '.pace/plan.json', max: 40 }, nested(files)))!
      const start = r.events[0] as { kind: string; steps?: { id?: string; agent?: unknown }[] }
      expect(start.kind).toBe('start')
      expect(start.steps?.[0]).toMatchObject({ id: first.steps[0]!.id, agent: { where: 'fleet', use: 'worker' } })
    }
  })
})
