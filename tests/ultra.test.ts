import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto, PaceGear, PaceQuota, PaceSnapshot, PaceUltra } from '../types'
import * as planCore from '../core/plan.ts'
import { goalOf, type Step } from '../core/plan.ts'
import { clockAt } from '../core/quota.ts'
import { decideUltra, fanoutPrompt, statusText, ultraProtocol, type UltraInput } from '../core/ultra.ts'

const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
const H = 3600_000

const quota = (over: Partial<PaceQuota> = {}, rate: Partial<PaceQuota['rate']> = {}): PaceQuota => ({
  key: 'five_hour', name: '5-hour window', percent: 40, status: 'onPace', resetsAt: NOW + 2 * H, runOutAt: null,
  rate: { level: 'ok', promptsPerHour: 6, usdPerHour: 10, usdBudgetPerHour: 30, percentPerHour: 10, percentBudgetPerHour: 30, percentAtReset: null, costPerPrompt: 1, emptyIn: null, ...rate },
  ...over,
})

const snap = (over: Partial<PaceSnapshot> = {}): PaceSnapshot => ({
  at: NOW,
  quotas: [quota()],
  cache: { tokens: 200_000, window: 1_000_000, ttl: '1h', secondsLeft: 3000, nextWarm: 20_000, nextCold: 400_000, nextWarmUsd: null, nextColdUsd: null },
  spend: { usdPerHour: 10, sessions: 1, usdPerPrompt: 1 },
  gassedOut: false, advice: [], modes: { onPace: false, auto: null },
  ...over,
})

const CRUISE: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
const ULTRA: PaceUltra = {
  goal: 'pace ships 1.0 with CI green.', check: 'claude plugin test .', phase: 'work',
  sinceReview: 0, quietReviews: 0, checkFails: 0, models: { floor: 'sonnet', ceiling: 'opus' },
  gear: CRUISE, headroomStreak: 0,
}

const run = (ultra: Partial<PaceUltra> = {}, auto: Partial<PaceAuto> = {}): PaceAuto => ({ plan: 'PLAN.md', turns: 3, max: 80, ultra: { ...ULTRA, ...ultra }, ...auto })

const input = (over: Partial<UltraInput> = {}): UltraInput => ({
  auto: run(), snap: snap(), answer: 'Ticked a step.\nPACE: NEXT', aborted: false, model: 'claude-opus-5-5',
  effort: 'high', progressed: true, ticked: true, lock: [], ...over,
})

const prompt = (d: ReturnType<typeof decideUltra>) => ('prompt' in d ? d.prompt : '')

describe('ultra pace\'s phases', () => {
  test('the plan turn is followed by work on the first step', () => {
    const d = decideUltra(input({ auto: run({ phase: 'plan' }), ticked: false }))
    expect(d.kind).toBe('continue')
    expect(d.ultra.phase).toBe('work')
    expect(prompt(d)).toContain('PLAN.md')
  })

  test('work goes on step by step, counting the work turns since the last review', () => {
    const d = decideUltra(input({ auto: run({ sinceReview: 1 }) }))
    expect(d.ultra).toMatchObject({ phase: 'work', sinceReview: 2 })
  })

  test('every fifth work turn is followed by a review of the plan against the goal', () => {
    const d = decideUltra(input({ auto: run({ sinceReview: 4 }) }))
    expect(d.ultra).toMatchObject({ phase: 'review', sinceReview: 0 })
    expect(prompt(d)).toMatch(/review/i)
  })

  test('a turn that asks for a review gets one, its reason in the prompt', () => {
    const d = decideUltra(input({ answer: 'PACE: REPLAN the parser needs splitting first' }))
    expect(d.ultra.phase).toBe('review')
    expect(prompt(d)).toContain('the parser needs splitting first')
  })

  test('a broken lock is followed by a review naming the steps, to restore them or log why', () => {
    const d = decideUltra(input({ lock: ['Write the CI workflow'] }))
    expect(d.ultra.phase).toBe('review')
    expect(prompt(d)).toContain('Write the CI workflow')
  })

  test('a turn without progress is followed by a review rather than another try', () => {
    const d = decideUltra(input({ progressed: false, ticked: false }))
    expect(d.ultra.phase).toBe('review')
  })

  test('a review is followed by work', () => {
    expect(decideUltra(input({ auto: run({ phase: 'review' }), ticked: false })).ultra.phase).toBe('work')
  })
})

describe('the goal check', () => {
  test('a turn that claims the goal asks pace to run the check captured at the start', () => {
    for (const answer of ['All criteria hold.\nPACE: GOAL', 'Finished.\nPACE: DONE']) {
      const d = decideUltra(input({ answer }))
      expect(d).toMatchObject({ kind: 'check', command: 'claude plugin test .' })
    }
  })

  test('the check runs even while a quota is gassed out: it costs no quota', () => {
    const out = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 })] })
    expect(decideUltra(input({ answer: 'PACE: GOAL', snap: out })).kind).toBe('check')
  })

  test('a check that passes stops the run: the goal is reached', () => {
    const d = decideUltra(input({ answer: 'PACE: GOAL', check: { ok: true, tail: 'ok' } }))
    expect(d.kind).toBe('stop')
    expect('why' in d && d.why).toContain('Goal reached')
  })

  test('a check that fails is followed by a review carrying the end of its output', () => {
    const d = decideUltra(input({ answer: 'PACE: GOAL', check: { ok: false, tail: '(fail) the cache key\n1 fail' } }))
    expect(d.kind).toBe('continue')
    expect(d.ultra).toMatchObject({ phase: 'review', checkFails: 1 })
    expect(prompt(d)).toContain('(fail) the cache key')
  })

  test('three failed checks in a row stop the run', () => {
    const d = decideUltra(input({ auto: run({ checkFails: 2 }), answer: 'PACE: GOAL', check: { ok: false, tail: '1 fail' } }))
    expect(d.kind).toBe('stop')
    expect('why' in d && d.why).toMatch(/check failed 3 times/)
  })

  test('with no check, a claimed goal is verified line by line, and a second claim stops the run', () => {
    const first = decideUltra(input({ auto: run({ check: null }), answer: 'PACE: GOAL' }))
    expect(first.ultra.phase).toBe('verify')
    expect(prompt(first)).toMatch(/Done when/)
    const second = decideUltra(input({ auto: run({ check: null, phase: 'verify' }), answer: 'PACE: GOAL' }))
    expect(second.kind).toBe('stop')
    expect('why' in second && second.why).toContain('Goal verified')
  })

  test('a verification that finds a gap goes back to work', () => {
    expect(decideUltra(input({ auto: run({ check: null, phase: 'verify' }), answer: 'Added two steps.\nPACE: NEXT' })).ultra.phase).toBe('work')
  })
})

describe('ultra pace\'s guards', () => {
  test('three reviews in a row with no new tick stop the run', () => {
    const d = decideUltra(input({ auto: run({ phase: 'work', quietReviews: 2 }), answer: 'PACE: REPLAN still stuck', ticked: false }))
    expect(d.kind).toBe('stop')
    expect('why' in d && d.why).toMatch(/3 reviews/)
  })

  test('a tick clears the quiet reviews', () => {
    expect(decideUltra(input({ auto: run({ quietReviews: 2 }) })).ultra.quietReviews).toBe(0)
  })

  test('the turn cap stops it, and says how to go on', () => {
    const d = decideUltra(input({ auto: run({}, { turns: 80, max: 80 }) }))
    expect(d.kind).toBe('stop')
    expect('why' in d && d.why).toContain('/pace ultra resume')
  })
})

describe('ultra pace defers to auto mode', () => {
  test('an interrupt pauses, a block stops, a gassed-out quota holds, background work waits', () => {
    expect(decideUltra(input({ aborted: true })).kind).toBe('pause')
    expect(decideUltra(input({ answer: 'PACE: BLOCKED needs a key' })).kind).toBe('stop')
    const out = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 })] })
    expect(decideUltra(input({ snap: out })).kind).toBe('hold')
    expect(decideUltra(input({ answer: 'PACE: WAITING the suite' })).kind).toBe('wait')
  })

  test('a review owed when auto mode holds is carried through the hold, and comes once it ends', () => {
    const out = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 })] })
    const held = decideUltra(input({ snap: out, answer: 'PACE: GOAL', check: { ok: false, tail: '(fail) the cache key' } }))
    expect(held.kind).toBe('hold')
    expect(held.ultra.due).toEqual({ reason: 'the goal\'s check failed', tail: '(fail) the cache key' })
    // The hold ends: pace decides again with no turn to judge
    const after = decideUltra(input({ auto: run(held.ultra), answer: '', progressed: undefined, ticked: false }))
    expect(after.ultra.phase).toBe('review')
    expect(after.ultra.due).toBeUndefined()
    expect(prompt(after)).toContain('(fail) the cache key')
  })

  test('a hold ending is no work turn: the count since the last review stays', () => {
    const out = snap({ quotas: [quota({ status: 'gassedOut', percent: 100 })] })
    const held = decideUltra(input({ snap: out, auto: run({ sinceReview: 1 }) }))
    expect(held.ultra.sinceReview).toBe(2)
    expect(decideUltra(input({ auto: run(held.ultra), answer: '', progressed: undefined, ticked: false })).ultra.sinceReview).toBe(2)
  })

  test('a heavy context hands off, the prompt still on the phase', () => {
    const heavy = snap({ cache: { ...snap().cache!, tokens: 700_000 } })
    const d = decideUltra(input({ snap: heavy, auto: run({ sinceReview: 4 }) }))
    expect(d.kind).toBe('handoff')
    expect(d.ultra.phase).toBe('review')
    expect(prompt(d)).toContain('.pace/handoff.md')
    expect(prompt(d)).toContain('The goal: pace ships 1.0 with CI green.')
  })
})

describe('the gear carried forward', () => {
  test('room to push counts toward a higher gear, which comes on the second decision', () => {
    const under = snap({ quotas: [quota({ status: 'under' })] })
    const first = decideUltra(input({ snap: under }))
    expect(first.ultra).toMatchObject({ gear: CRUISE, headroomStreak: 1 })
    const second = decideUltra(input({ snap: under, auto: run({ headroomStreak: 1 }) }))
    expect(second.ultra.gear).toMatchObject({ effort: 'xhigh', subagents: 3, fanout: true })
  })

  test('a handoff starts a cold context, so the gear\'s model can change there', () => {
    const heavyOver = snap({ quotas: [quota({ status: 'over' })], cache: { ...snap().cache!, tokens: 700_000 } })
    expect(decideUltra(input({ snap: heavyOver })).ultra.gear.model).toBe('sonnet')
    // The same gear down on a warm cache keeps the model
    expect(decideUltra(input({ snap: snap({ quotas: [quota({ status: 'over' })] }) })).ultra.gear.model).toBe('opus')
  })
})

describe('the gear in burst', () => {
  const over = snap({ quotas: [quota({ status: 'over' }, { level: 'burst' })] })

  test('without burst a quota over pace takes the gear down at once', () => {
    expect(decideUltra(input({ snap: over })).ultra.gear.subagents).toBeLessThan(CRUISE.subagents)
  })

  test('in burst the same quota does not: the gear keeps what it has, then climbs to push on the second decision', () => {
    const first = decideUltra(input({ snap: over, auto: run({}, { burst: true }) }))
    expect(first.ultra).toMatchObject({ gear: CRUISE, headroomStreak: 1 })
    const second = decideUltra(input({ snap: over, auto: run({ headroomStreak: 1 }, { burst: true }) }))
    expect(second.ultra.gear).toMatchObject({ effort: 'xhigh', subagents: 3, fanout: true })
  })
})

describe('fan-out', () => {
  const PUSH: PaceGear = { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true }
  const under = snap({ quotas: [quota({ status: 'under' })] })
  const step = (text: string, state: Step['state'], parallel = false): Step => ({ text, state, section: 'Steps', ...(parallel ? { parallel: true as const } : {}) })
  const STEPS = [step('Write CI', 'done'), step('Bump plugin.json', 'next', true), step('Move Unreleased', 'next', true), step('Tag it', 'next', true), step('Write docs', 'next', true), step('Push', 'next')]
  const pushing = (over: Partial<UltraInput> = {}) => input({ snap: under, auto: run({ gear: PUSH }), steps: STEPS, ...over })

  test('in push, after a step is done, the parallel steps go to subagents, as many as the gear allows', () => {
    const d = decideUltra(pushing())
    // Four parallel steps ahead, three subagents in push
    const out = ['Bump plugin.json', 'Move Unreleased', 'Tag it']
    expect(d).toMatchObject({ kind: 'fanout', steps: out })
    expect(d.ultra).toMatchObject({ phase: 'fanout', fanout: { agentIds: [], steps: out } })
  })

  test('no fan-out in a gear without it, with no parallel step, or when a review is due', () => {
    expect(decideUltra(pushing({ auto: run({ gear: CRUISE }) })).kind).toBe('continue')
    expect(decideUltra(pushing({ steps: STEPS.map(s => ({ ...s, parallel: undefined })) })).kind).toBe('continue')
    expect(decideUltra(pushing({ auto: run({ gear: PUSH, sinceReview: 4 }) })).ultra.phase).toBe('review')
  })

  test('while subagents are out, pace waits for all of them to report', () => {
    const out = run({ gear: PUSH, phase: 'fanout', fanout: { agentIds: ['a1', 'a2'], steps: ['Bump plugin.json', 'Move Unreleased'] } })
    const d = decideUltra(pushing({ auto: out, agentsDone: false, ticked: false }))
    expect(d.kind).toBe('wait')
    expect(d.ultra.phase).toBe('fanout')
  })

  test('once every subagent reported, a turn integrates their work, then work goes on', () => {
    const out = run({ gear: PUSH, phase: 'fanout', fanout: { agentIds: ['a1', 'a2'], steps: ['Bump plugin.json', 'Move Unreleased'] } })
    const d = decideUltra(pushing({ auto: out, agentsDone: true, ticked: false }))
    expect(d.kind).toBe('continue')
    expect(d.ultra.phase).toBe('integrate')
    expect(d.ultra.fanout).toBeUndefined()
    expect(prompt(d)).toContain('Bump plugin.json')
    expect(prompt(d)).toContain('.pace/fanout/')
    expect(decideUltra(input({ auto: run({ phase: 'integrate' }) })).ultra.phase).toBe('work')
  })
})

describe('ultra pace\'s prompts', () => {
  test('every prompt says what the gear allows in subagents, next to the pacing note', () => {
    // On pace: the gear stays at cruise, two subagents on sonnet
    expect(prompt(decideUltra(input()))).toContain('Pace allows 2 subagents on sonnet')
    const ease: PaceGear = { model: 'sonnet', effort: 'medium', subagents: 1, subagentModel: 'haiku', fanout: false }
    const over = snap({ quotas: [quota({ status: 'over' })] })
    const d = decideUltra(input({ snap: over, auto: run({ gear: ease, sinceReview: 4 }) }))
    expect(d.ultra.phase).toBe('review')
    expect(prompt(d)).toContain('Pace allows 1 subagent on haiku')
  })

  test('a subagent on a fan-out gets the goal, its one step, the rules, and where to write its report', () => {
    const text = fanoutPrompt('pace ships 1.0 with CI green.', 'Bump plugin.json', 2)
    expect(text).toContain('pace ships 1.0 with CI green.')
    expect(text).toContain('Bump plugin.json')
    expect(text).toContain('.pace/fanout/2.md')
    expect(text).toMatch(/red first/i)
    expect(text).toMatch(/do not tick/i)
  })

  test('its instructions are fixed text, so the system prompt stays cached, and name every marker', () => {
    expect(ultraProtocol()).toBe(ultraProtocol())
    for (const m of ['PACE: NEXT', 'PACE: WAITING', 'PACE: GOAL', 'PACE: REPLAN', 'PACE: BLOCKED', '## Revisions', '(parallel)', '.pace/handoff.md']) {
      expect(ultraProtocol()).toContain(m)
    }
  })
})

describe('ultra pace left waiting on the user', () => {
  test('a turn that ends on a question stops the run, and the instructions say to block instead', () => {
    const d = decideUltra(input({ answer: 'Which region should CI deploy to?' }))
    expect(d.kind).toBe('stop')
    expect('why' in d && d.why).toContain('waiting on you')
    expect(ultraProtocol()).toMatch(/hand the user a task or need their feedback[^\n]*PACE: BLOCKED/)
  })
})

describe("a goal's Check timeout", () => {
  // A Check of 11m40s failed twice with no defect: the engine's 10 minutes was the only limit, and the plan could not say
  const goal = (...lines: string[]) => goalOf(['## Goal', 'Ship it.', 'Done when:', '- CI is green', 'Check: `claude plugin test .`', ...lines, '## Steps', '- [ ] a'].join('\n'))

  test('reads the line as plans write it, and keeps it out of the goal\'s text', () => {
    expect((goal('Check timeout: 20m') as any)?.checkTimeout).toBe(20)
    expect(goal('Check timeout: 20m')?.text).toBe('Ship it.')
    expect(goal('Check timeout: 20m')?.check).toBe('claude plugin test .')
  })

  test('reads trailing words, other units and other spellings', () => {
    expect((goal('Check timeout: 10m (the Check runs in about 2 minutes on this machine)') as any)?.checkTimeout).toBe(10)
    expect((goal('check TIMEOUT: 15M') as any)?.checkTimeout).toBe(15)
    expect((goal('Check timeout: 25 minutes') as any)?.checkTimeout).toBe(25)
    expect((goal('Check timeout: 30min') as any)?.checkTimeout).toBe(30)
    expect((goal('Check timeout: 1h') as any)?.checkTimeout).toBe(60)
    expect((goal('Check timeout: 90s') as any)?.checkTimeout).toBe(1.5)
    expect((goal('Check timeout: 12.5m') as any)?.checkTimeout).toBe(12.5)
    expect(goal('Check timeout: 20m')?.text).not.toContain('timeout')
    expect(goal('Check timeout: 10m (about 2 minutes)')?.text).toBe('Ship it.')
  })

  test('is at most 60 minutes', () => {
    expect((planCore as any).CHECK_MAX_MINUTES).toBe(60)
    for (const line of ['Check timeout: 61m', 'Check timeout: 3h', 'Check timeout: 90m', 'Check timeout: 100000m']) expect((goal(line) as any)?.checkTimeout).toBe(60)
  })

  test('is the default when the plan says none, or says nothing a person could mean', () => {
    expect((goal() as any)?.checkTimeout).toBeUndefined()
    for (const line of ['Check timeout: soon', 'Check timeout:', 'Check timeout: 0m', 'Check timeout: -5m', 'Check timeout: m20']) expect((goal(line) as any)?.checkTimeout).toBeUndefined()
    const checkMinutes = (planCore as any).checkMinutes as (m?: number) => number
    expect((planCore as any).CHECK_DEFAULT_MINUTES).toBe(10)
    expect(checkMinutes(undefined)).toBe(10)
    expect(checkMinutes(20)).toBe(20)
    expect(checkMinutes(500)).toBe(60)
  })

  test('a goal with no Check: line can still carry a timeout, and a Check: line is not a timeout', () => {
    const g = goalOf('## Goal\nShip it.\nCheck timeout: 20m\n## Steps')
    expect(g).toMatchObject({ text: 'Ship it.', check: null, checkTimeout: 20 })
    expect(goalOf('## Goal\nShip it.\nCheck: `sh run.sh --timeout 20m`\n## Steps')).toMatchObject({ check: 'sh run.sh --timeout 20m' })
    expect(goalOf('## Goal\nShip it.\nCheck: `sh run.sh --timeout 20m`\n## Steps')?.checkTimeout).toBeUndefined()
  })
})

describe("a goal's Reviewers", () => {
  const goal = (...lines: string[]) => goalOf(['## Goal', 'Ship it.', 'Done when:', '- CI is green', 'Check: `claude plugin test .`', ...lines, '## Steps', '- [ ] a'].join('\n')) as any

  test('reads the subagent types on the line, and keeps it out of the goal\'s text', () => {
    expect(goal('Reviewers: code-reviewer, security-review').reviewers).toEqual(['code-reviewer', 'security-review'])
    expect(goal('Reviewers: code-reviewer, security-review').text).toBe('Ship it.')
  })

  test('reads them as plans write them: in code marks, with "and", a plugin\'s name, words in parentheses', () => {
    expect(goal('Reviewers: `code-reviewer` and `security-review`').reviewers).toEqual(['code-reviewer', 'security-review'])
    expect(goal('reviewers: pr-review-toolkit:code-reviewer; security-review (inline at ease)').reviewers).toEqual(['pr-review-toolkit:code-reviewer', 'security-review'])
    expect(goal('Reviewers: code-reviewer, code-reviewer').reviewers).toEqual(['code-reviewer'])
  })

  test('is none when the plan names none, or names nothing', () => {
    expect(goal().reviewers).toBeUndefined()
    expect(goal('Reviewers:').reviewers).toBeUndefined()
    expect(goal('Reviewers: ,').reviewers).toBeUndefined()
  })
})

describe('a model\'s week ignored', () => {
  const fableOver = snap({ quotas: [quota({ status: 'under' }), quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'over' }, { level: 'burst', emptyIn: 1800 })] })
  const FABLE = 'claude-fable-5-2'

  test('a Fable week over pace takes the gear down, until the run ignores it', () => {
    expect(decideUltra(input({ snap: fableOver, model: FABLE })).ultra.gear.subagents).toBeLessThan(CRUISE.subagents)
    // The 5-hour window under pace has room to push: the gear climbs one notch once that has held for two decisions, as in burst
    expect(decideUltra(input({ snap: fableOver, model: FABLE, auto: run({}, { ignore: ['fable'] }) })).ultra).toMatchObject({ gear: CRUISE, headroomStreak: 1 })
  })

  test('the next prompt says nothing of pacing for the ignored week', () => {
    expect(prompt(decideUltra(input({ snap: fableOver, model: FABLE })))).toContain('Week · Fable is over pace')
    const d = decideUltra(input({ snap: fableOver, model: FABLE, auto: run({}, { ignore: ['fable'] }) }))
    expect(prompt(d)).not.toContain('Fable')
  })

  test('a Fable week gassed out holds an ultra run, unless it is ignored', () => {
    const out = snap({ quotas: [quota({ status: 'under' }), quota({ key: 'seven_day_fable', name: 'Week · Fable', status: 'gassedOut', percent: 100 })] })
    expect(decideUltra(input({ snap: out, model: FABLE })).kind).toBe('hold')
    expect(decideUltra(input({ snap: out, model: FABLE, auto: run({}, { ignore: ['fable'] }) })).kind).toBe('continue')
  })
})

describe('/pace status', () => {
  const steps: Step[] = [
    { text: 'Read the feed', state: 'done', section: 'A' },
    { text: 'Draw the band. Then its sheen', state: 'next', section: 'A' },
    { text: 'Ship it', state: 'next', section: 'B' },
  ]
  const auto = (a: Partial<PaceAuto> = {}): PaceAuto => ({ plan: 'PLAN.md', turns: 3, max: 40, ...a })

  test('an ultra run under way: the mode, plan, step, turn, phase, gear and how to stop it', () => {
    expect(statusText(run(), { steps, now: NOW }))
      .toBe('Ultra pace ▶ PLAN.md · step: Draw the band (1 of 3 done) · turn 3/80 · phase work · cruise · opus high · 2 agents · /pace ultra off stops it')
  })

  test('an auto mode run says the same, less the gear, with burst and the weeks it ignores', () => {
    expect(statusText(auto(), { steps, now: NOW })).toBe('Auto mode ▶ PLAN.md · step: Draw the band (1 of 3 done) · turn 3/40 · /pace auto off stops it')
    expect(statusText(auto({ burst: true, ignore: ['fable', 'opus'] }), { steps, now: NOW }))
      .toBe('Auto mode ▶ PLAN.md · step: Draw the band (1 of 3 done) · turn 3/40 · burst · ignoring fable, opus wk · /pace auto off stops it')
  })

  test('a paused run says how to resume it or end it, by its own mode', () => {
    expect(statusText(auto({ paused: true, why: 'You interrupted' }), { steps, now: NOW }))
      .toBe('Auto mode ⏸ paused · PLAN.md · step: Draw the band (1 of 3 done) · turn 3/40 · /pace auto resume continues it, /pace auto off ends it')
    expect(statusText(run({}, { paused: true }), { now: NOW })).toContain('/pace ultra resume continues it, /pace ultra off ends it')
  })

  test('a hold or a wait says until when and why, and that resume goes on now', () => {
    const at = clockAt(NOW + 15 * 60_000, false)
    const held = statusText(auto({ heldUntil: NOW + 15 * 60_000, why: 'Pacing: at this rate 5-hour window gasses out in 1h' }), { steps, now: NOW })
    expect(held).toContain(`⏸ held until ${at} (Pacing: at this rate 5-hour window gasses out in 1h)`)
    expect(held).toContain('/pace auto resume goes on now, /pace auto off stops it')
    const waiting = statusText(auto({ waitingUntil: NOW + 15 * 60_000, why: 'Waiting on the test run' }), { steps, now: NOW })
    expect(waiting).toContain(`⏸ waiting until ${at} (Waiting on the test run)`)
    expect(waiting).toContain('/pace auto resume goes on now')
  })

  test('the step is the first one not done; every step done, or no plan read, says so or leaves it out', () => {
    expect(statusText(auto(), { steps: steps.map(s => ({ ...s, state: 'done' as const })), now: NOW })).toContain('all 3 steps done')
    const bare = statusText(auto(), { now: NOW })
    expect(bare).toBe('Auto mode ▶ PLAN.md · turn 3/40 · /pace auto off stops it')
    expect(statusText(auto(), { steps: [], now: NOW })).toBe(bare)
  })

  test('a long step is cut to its first sentence, or to a short line with an ellipsis', () => {
    const long = (text: string): Step[] => [{ text, state: 'next', section: null }]
    expect(statusText(auto(), { steps: long('x'.repeat(200)), now: NOW })).toContain(`step: ${'x'.repeat(69)}… (0 of 1 done)`)
    expect(statusText(auto(), { steps: long('The band. ' + 'y'.repeat(200)), now: NOW })).toContain('step: The band (0 of 1 done)')
  })

  test('a run on a host with gears of its own (pi, ACP) is ultra pace, with the gear it holds', () => {
    const gears = { floor: 'mini', ceiling: 'sol', model: 'sol', effort: 'medium', streak: 0, gear: { model: 'gpt-5.6-sol', effort: 'medium', subagents: 0, subagentModel: '', fanout: false } }
    const t = statusText(auto({ gears }), { now: NOW })
    expect(t).toContain('Ultra pace ▶ PLAN.md')
    expect(t).toContain('gpt-5.6-sol medium')
    expect(t).toContain('/pace ultra off stops it')
  })

  test('with no run it says how to start one', () => {
    expect(statusText(null, { now: NOW }))
      .toBe('No run under way. /pace auto [plan file] [turns] starts auto mode; /pace ultra [plan file] [turns] [floor..ceiling] starts ultra pace')
  })
})
