import { describe, expect, test } from 'claude-code/testing'

import type { PaceGear } from '../types'
import { PACE_API } from '../core/api.ts'
import type { Step } from '../core/plan.ts'
import type { Room } from '../core/pacing/throttle.ts'
import {
  BOARD_TOOLS, blockResult, callOf, checkPassedResult, checkRunningResult, checkStartedResult, checkWake, goalResult, NO_RUN, replanResult, resolveStep, resolveSubstep, roomResult, stepDoneResult, substepDoneResult, TOOLS, waitResult, type Schema,
} from '../core/run/tools.ts'
import { WAIT_KINDS, WAIT_MAX_S, WAIT_MIN_S } from '../core/run/waits.ts'

const NOW = Date.UTC(2026, 10, 23, 12)

const tool = (name: string) => TOOLS.find(t => t.name === name)!
const ok = (name: string, input: unknown) => callOf(name, input)
const refusal = (name: string, input: unknown, agentId?: string): string => {
  const r = callOf(name, input, agentId)
  if (!('result' in r)) throw new Error('not refused: ' + JSON.stringify(r))
  expect(r.result.ok).toBe(false)
  return r.result.text
}

describe('the seven tools', () => {
  test('are these, in this order, each an object input that takes no field it does not name', () => {
    expect(TOOLS.map(t => t.name)).toEqual(['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal', 'pace_check'])
    for (const t of TOOLS) {
      expect(t.input.type).toBe('object')
      expect(t.input.additionalProperties).toBe(false)
    }
  })

  test('each description fits the 4096 characters the engine reads, and carries the protocol, not a path to look up', () => {
    for (const t of TOOLS) {
      expect(t.description.length).toBeGreaterThan(80)
      expect(t.description.length).toBeLessThan(4097)
    }
    expect(tool('pace_wait').description).toContain('sleep')
    expect(tool('pace_step_done').description).toContain('first line')
    expect(tool('pace_goal').description).toContain('Check')
  })
})

/** A schema without its words: what a host's validator and a caller's input depend on */
const shape = (s: Schema): unknown => JSON.parse(JSON.stringify(s, (k, v) => (k === 'description' ? undefined : v)))

/** How `after` breaks a caller written for `before`: the ways an input once taken is not, or one once optional is required. [] when it is additive */
function breaks(before: Schema, after: Schema, at = 'input'): string[] {
  const out: string[] = []
  const types = (s: Schema) => (s.type == null ? [] : [s.type].flat())
  if (types(before).some(t => !types(after).includes(t))) out.push(at + ' takes fewer types')
  if (before.enum && before.enum.some(v => !after.enum?.includes(v))) out.push(at + ' takes fewer values')
  if (before.const !== after.const && before.const !== undefined) out.push(at + ' takes another constant')
  if (before.pattern !== after.pattern && before.pattern !== undefined) out.push(at + ' takes another pattern')
  for (const k of ['minLength', 'minimum', 'minItems'] as const) if (after[k] !== undefined && (before[k] === undefined || after[k]! > before[k]!)) out.push(at + ' ' + k + ' grew')
  for (const k of ['maxLength', 'maximum', 'maxItems'] as const) if (before[k] !== undefined && (after[k] === undefined ? false : after[k]! < before[k]!)) out.push(at + ' ' + k + ' shrank')
  for (const r of after.required ?? []) if (!before.required?.includes(r)) out.push(at + '.' + r + ' is newly required')
  if (before.additionalProperties === undefined && after.additionalProperties === false) out.push(at + ' takes no more fields')
  for (const [k, p] of Object.entries(before.properties ?? {})) {
    const q = after.properties?.[k]
    out.push(...(q ? breaks(p, q, at + '.' + k) : [at + '.' + k + ' is gone']))
  }
  if (before.items) out.push(...(after.items ? breaks(before.items, after.items, at + '[]') : [at + '[] is gone']))
  for (const b of before.oneOf ?? []) {
    const kind = b.properties?.kind?.const
    const a = after.oneOf?.find(x => x.properties?.kind?.const === kind)
    out.push(...(a ? breaks(b, a, at + '<' + String(kind) + '>') : [at + '<' + String(kind) + '> is gone']))
  }
  return out
}

describe('the contract is versioned with PACE_API', () => {
  test("PACE_API is one version for this goal: 3, not one per group", () => {
    expect(PACE_API).toBe(3)
  })

  // The tools as PACE_API 2 shipped them. A change that is not additive fails the second test, and an additive one
  // changes the shape: so PACE_API grows, this stays as it was, and the new shape is checked against it.
  const V2: Record<string, unknown> = {
    pace_step_done: { type: 'object', properties: { step: { type: ['string', 'integer'] }, evidence: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['step', 'evidence'], additionalProperties: false },
    pace_replan: { type: 'object', properties: { why: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['why'], additionalProperties: false },
    pace_room: { type: 'object', properties: {}, additionalProperties: false },
    pace_wait: {
      type: 'object',
      properties: {
        items: {
          type: 'array', minItems: 1, maxItems: 8,
          items: {
            oneOf: [
              { type: 'object', properties: { kind: { type: 'string', const: 'process' }, pid: { type: 'integer', minimum: 1 }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'pid', 'max'], additionalProperties: false },
              { type: 'object', properties: { kind: { type: 'string', const: 'pr' }, pr: { type: 'integer', minimum: 1 }, repo: { type: 'string', pattern: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'pr', 'max'], additionalProperties: false },
              { type: 'object', properties: { kind: { type: 'string', const: 'file' }, path: { type: 'string', minLength: 1, maxLength: 4096 }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'path', 'max'], additionalProperties: false },
              { type: 'object', properties: { kind: { type: 'string', const: 'time' }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'max'], additionalProperties: false },
              { type: 'object', properties: { kind: { type: 'string', const: 'task' }, task: { type: 'string', minLength: 1, maxLength: 200 }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'task', 'max'], additionalProperties: false },
              { type: 'object', properties: { kind: { type: 'string', const: 'subagent' }, agent: { type: 'string', minLength: 1, maxLength: 200 }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'agent', 'max'], additionalProperties: false },
              { type: 'object', properties: { kind: { type: 'string', const: 'shell' }, shell: { type: 'string', minLength: 1, maxLength: 200 }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'shell', 'max'], additionalProperties: false },
            ],
          },
        },
        any: { type: 'boolean' },
      },
      required: ['items'], additionalProperties: false,
    },
    pace_block: { type: 'object', properties: { task: { type: 'string', minLength: 1, maxLength: 200 }, why: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['task', 'why'], additionalProperties: false },
    pace_goal: { type: 'object', properties: { summary: { type: 'string', minLength: 1, maxLength: 4000 } }, required: ['summary'], additionalProperties: false },
  }
  const now = Object.fromEntries(TOOLS.map(t => [t.name, shape(t.input)]))

  test('the tools are the ones pinned for PACE_API 2 while it is 2, and additive over them once it grows', () => {
    expect(PACE_API >= 2).toBe(true)
    if (PACE_API === 2) expect(now).toEqual(V2)
    else for (const [name, before] of Object.entries(V2)) expect(breaks(before as Schema, now[name] as Schema)).toEqual([])
  })

  test('the check that holds that finds what is not additive, and lets what is through', () => {
    const base: Schema = { type: 'object', properties: { a: { type: 'string', maxLength: 10 }, n: { type: 'integer', minimum: 10, maximum: 100 }, list: { type: 'array', items: { type: 'string' } } }, required: ['a'], additionalProperties: false }
    expect(breaks(base, { ...base, properties: { ...base.properties, extra: { type: 'string' } } })).toEqual([])
    expect(breaks(base, { ...base, properties: { ...base.properties, n: { type: 'integer', minimum: 1, maximum: 200 } } })).toEqual([])
    expect(breaks(base, { ...base, properties: { ...base.properties, a: { type: ['string', 'integer'], maxLength: 10 } } })).toEqual([])
    expect(breaks(base, { ...base, properties: { a: base.properties!.a!, n: base.properties!.n! } })).toEqual(['input.list is gone'])
    expect(breaks(base, { ...base, required: ['a', 'n'] })).toEqual(['input.n is newly required'])
    expect(breaks(base, { ...base, properties: { ...base.properties, a: { type: 'integer' } } })).toEqual(['input.a takes fewer types'])
    expect(breaks(base, { ...base, properties: { ...base.properties, n: { type: 'integer', minimum: 10, maximum: 50 } } })).toEqual(['input.n maximum shrank'])
    expect(breaks(base, { ...base, properties: { ...base.properties, n: { type: 'integer', minimum: 20, maximum: 100 } } })).toEqual(['input.n minimum grew'])
    const union: Schema = { oneOf: [{ properties: { kind: { const: 'x' } } }, { properties: { kind: { const: 'y' } } }] }
    expect(breaks(union, { oneOf: [...union.oneOf!, { properties: { kind: { const: 'z' } } }] })).toEqual([])
    expect(breaks(union, { oneOf: [union.oneOf![0]!] })).toEqual(['input<y> is gone'])
  })
})

describe('a call, read from its name and input', () => {
  test('a valid call of each tool comes back typed, with its defaults', () => {
    expect(ok('pace_step_done', { step: 3, evidence: 'ran the suite' })).toEqual({ call: { tool: 'pace_step_done', step: 3, evidence: 'ran the suite' } })
    expect(ok('pace_step_done', { step: 'The tools contract.', evidence: 'x' })).toEqual({ call: { tool: 'pace_step_done', step: 'The tools contract.', evidence: 'x' } })
    expect(ok('pace_replan', { why: 'a step is missing' })).toEqual({ call: { tool: 'pace_replan', why: 'a step is missing' } })
    expect(ok('pace_room', {})).toEqual({ call: { tool: 'pace_room' } })
    expect(ok('pace_block', { task: 't1', why: 'needs the user' })).toEqual({ call: { tool: 'pace_block', task: 't1', why: 'needs the user' } })
    expect(ok('pace_goal', { summary: 'every step ticked' })).toEqual({ call: { tool: 'pace_goal', summary: 'every step ticked' } })
    expect(ok('pace_wait', { items: [{ kind: 'process', pid: 42, max: 600 }] })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'process', pid: 42, max: 600 }], any: false } })
    expect(ok('pace_wait', { items: [{ kind: 'pr', pr: 7, repo: 'a/b', max: 600 }, { kind: 'time', max: 30 }], any: true }))
      .toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'pr', pr: 7, repo: 'a/b', max: 600 }, { kind: 'time', max: 30 }], any: true } })
  })

  test('a call of a tool pace does not have is refused, naming the ones it has', () => {
    const text = refusal('pace_sleep', {})
    for (const t of TOOLS) expect(text).toContain(t.name)
  })

  test('a subagent\'s call is refused with "report to the main conversation", for every tool and whatever its input', () => {
    const inputs: Record<string, unknown> = {
      pace_step_done: { step: 1, evidence: 'x' }, pace_replan: { why: 'x' }, pace_room: {}, pace_wait: { items: [{ kind: 'time', max: 60 }] },
      pace_block: { task: 't', why: 'x' }, pace_goal: { summary: 'x' },
    }
    for (const t of TOOLS) {
      expect(refusal(t.name, inputs[t.name], 'agent-1')).toContain('report to the main conversation')
      expect(refusal(t.name, {}, 'agent-1')).toContain('report to the main conversation')
    }
  })

  test('input that is no object, lacks a field, has a wrong one or an extra one is refused, saying which', () => {
    expect(refusal('pace_replan', 'because')).toContain('must be an object')
    expect(refusal('pace_replan', {})).toContain('why is required')
    expect(refusal('pace_replan', { why: '' })).toContain('why must be at least 1 character')
    expect(refusal('pace_replan', { why: 7 })).toContain('why must be a string')
    expect(refusal('pace_replan', { why: 'x', because: 'y' })).toContain('because is not a field of pace_replan')
    expect(refusal('pace_step_done', { step: true, evidence: 'x' })).toContain('step must be a string or an integer')
    expect(refusal('pace_step_done', { step: 1.5, evidence: 'x' })).toContain('step must be a string or an integer')
    expect(refusal('pace_room', { why: 'x' })).toContain('why is not a field of pace_room')
    expect(refusal('pace_wait', { items: [{ kind: 'time', max: 60 }], any: 'yes' })).toContain('any must be a boolean')
  })

  test('a refusal says nothing was changed, so a model need not wonder', () => {
    expect(refusal('pace_replan', {})).toContain('Nothing was changed')
  })

  test('a wait item\'s maximum is required and kept between ' + WAIT_MIN_S + ' seconds and 24 hours', () => {
    expect(refusal('pace_wait', { items: [{ kind: 'process', pid: 1 }] })).toContain('items[0].max is required')
    expect(refusal('pace_wait', { items: [{ kind: 'process', pid: 1, max: WAIT_MIN_S - 1 }] })).toContain('items[0].max must be at least ' + WAIT_MIN_S)
    expect(refusal('pace_wait', { items: [{ kind: 'process', pid: 1, max: WAIT_MAX_S + 1 }] })).toContain('items[0].max must be at most ' + WAIT_MAX_S)
    expect('call' in ok('pace_wait', { items: [{ kind: 'process', pid: 1, max: WAIT_MIN_S }, { kind: 'time', max: WAIT_MAX_S }] })).toBe(true)
  })

  test('a wait item is one of the kinds, each with its own typed fields and no command of the model\'s', () => {
    expect(refusal('pace_wait', { items: [] })).toContain('items must have at least 1 item')
    expect(refusal('pace_wait', { items: [{ kind: 'command', command: 'sleep 9', max: 60 }] })).toContain('items[0].kind must be one of ' + WAIT_KINDS.join(', '))
    expect(refusal('pace_wait', { items: [{ kind: 'process', max: 60 }] })).toContain('items[0].pid is required')
    expect(refusal('pace_wait', { items: [{ kind: 'process', pid: '12; rm -rf', max: 60 }] })).toContain('items[0].pid must be an integer')
    expect(refusal('pace_wait', { items: [{ kind: 'process', pid: 1, max: 60, command: 'x' }] })).toContain('items[0].command is not a field of a process item')
    expect(refusal('pace_wait', { items: [{ kind: 'pr', pr: 3, repo: 'a b; c', max: 60 }] })).toContain('items[0].repo must match')
    expect(refusal('pace_wait', { items: [{ kind: 'time', max: 60 }, 'later'] })).toContain('items[1] must be an object')
    expect(refusal('pace_wait', { items: Array.from({ length: 9 }, () => ({ kind: 'time', max: 60 })) })).toContain('items must have at most 8 items')
  })
})

describe('naming a step', () => {
  const steps: Step[] = [
    { text: 'Read the feed', state: 'done', section: 'A' },
    { text: "The tools' contract. core/run/tools.ts: the six tools", state: 'now', section: 'A' },
    { text: 'The run as a state machine: auto mode', state: 'next', section: 'B' },
    { text: 'The run as a state machine: ultra pace', state: 'next', section: 'B' },
    { text: 'Docs', state: 'next', section: 'B' },
    { text: 'docs', state: 'next', section: 'B' },
  ]

  test('by its number, counting from 1 and the ticked ones too, as an integer or as text', () => {
    expect(resolveStep(steps, 1)).toEqual({ index: 0 })
    expect(resolveStep(steps, 2)).toEqual({ index: 1 })
    expect(resolveStep(steps, '3')).toEqual({ index: 2 })
  })

  test('a number the plan does not have is refused, saying how many it has', () => {
    for (const n of [0, 7, -1]) expect(resolveStep(steps, n)).toEqual({ refusal: 'The plan has 6 steps: there is no step ' + n })
  })

  test('by its first line: whole, or the start of it, without regard to case or markdown', () => {
    expect(resolveStep(steps, 'Read the feed')).toEqual({ index: 0 })
    expect(resolveStep(steps, "**The tools' contract.**")).toEqual({ index: 1 })
    expect(resolveStep(steps, "the tools' contract.")).toEqual({ index: 1 })
    expect(resolveStep(steps, 'the run as a state machine: ultra')).toEqual({ index: 3 })
  })

  test('a first line that two steps share is refused as ambiguous, naming them by number', () => {
    const r = resolveStep(steps, 'The run as a state machine')
    expect('refusal' in r).toBe(true)
    const text = (r as { refusal: string }).refusal
    expect(text).toContain('ambiguous')
    expect(text).toContain('3:')
    expect(text).toContain('4:')
    expect('refusal' in resolveStep(steps, 'Docs')).toBe(true)
  })

  test('a line that is no step\'s is refused, with the steps not yet ticked to choose from', () => {
    const r = resolveStep(steps, 'Ship it') as { refusal: string }
    expect(r.refusal).toContain('No step of the plan')
    expect(r.refusal).toContain("The tools' contract")
  })

  test('a plan with no steps has none to name', () => {
    expect(resolveStep([], 1)).toEqual({ refusal: 'The plan has no steps' })
  })
})

describe('what a tool answers', () => {
  const steps: Step[] = [
    { text: 'Read the feed', state: 'done', section: 'A' },
    { text: 'Draw the band', state: 'now', section: 'A' },
    { text: 'Ship it', state: 'next', section: 'B' },
  ]

  test('a step ticked says which, how far the plan is and what is next', () => {
    const r = stepDoneResult(steps, 1, false)
    expect(r.ok).toBe(true)
    expect(r.text).toContain('Ticked step 2: Draw the band')
    expect(r.text).toContain('2 of 3 steps done')
    expect(r.text).toContain('Next: Ship it')
  })

  test('the last step ticked says every step is, and has no next', () => {
    const r = stepDoneResult([{ ...steps[0]!, state: 'done' }, { ...steps[1]!, state: 'done' }, steps[2]!], 2, false)
    expect(r.text).toContain('3 of 3 steps done')
    expect(r.text).toContain('Every step is ticked')
    expect(r.text).not.toContain('Next:')
  })

  test('a step already ticked says so and that nothing changed, and is no refusal', () => {
    const r = stepDoneResult(steps, 0, true)
    expect(r.ok).toBe(true)
    expect(r.text).toContain('Step 1 is already ticked')
    expect(r.text).toContain('nothing was changed')
    expect(r.text).toContain('1 of 3 steps done')
  })

  test('a replan says a review is owed and when', () => {
    const r = replanResult()
    expect(r.ok).toBe(true)
    expect(r.text).toContain('review')
    expect(r.text).toContain('when this turn is over')
  })

  test('a wait says its id, each item with its maximum, and to end the turn rather than poll', () => {
    const r = waitResult('w3', [{ kind: 'process', pid: 42, max: 600 }, { kind: 'pr', pr: 7, max: 5400 }], false)
    expect(r.ok).toBe(true)
    expect(r.text).toContain('w3')
    expect(r.text).toContain('process 42 (up to 10 min)')
    expect(r.text).toContain("PR #7's checks (up to 1 h 30 min)")
    expect(r.text).toContain('all of them')
    expect(r.text).toContain('End your turn')
    expect(waitResult('w4', [{ kind: 'time', max: 90 }, { kind: 'file', path: 'a.txt', max: 20 }], true).text).toContain('any of them')
  })

  test('a block says the run is parked on the task and sends nothing until the user acts', () => {
    const r = blockResult('t9', 'needs a decision')
    expect(r.ok).toBe(true)
    expect(r.text).toContain('task t9')
    expect(r.text).toContain('needs a decision')
    expect(r.text).toContain('no prompt')
  })

  test('a goal claimed says the Check runs by itself and what wakes the session', () => {
    const r = goalResult()
    expect(r.ok).toBe(true)
    expect(r.text).toContain('Check')
    expect(r.text).toContain('End your turn')
  })

  test('with no run on, a tool is refused with how to start one', () => {
    expect(NO_RUN.ok).toBe(false)
    expect(NO_RUN.text).toContain('/pace auto')
    expect(NO_RUN.text).toContain('/pace ultra')
    expect(NO_RUN.text).toContain('Nothing was changed')
  })

  const GEAR: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
  const room = (r: Partial<Room> = {}): Room => ({ headroom: 'cruise', gear: GEAR, subagents: 2, hold: null, fill: 0.42, cache: null, cold: false, notes: '', ...r })

  test('the room says the headroom, the gear, the subagents allowed and how full the context is', () => {
    const r = roomResult(room(), NOW)
    expect(r.ok).toBe(true)
    expect(r.text).toContain('Headroom: cruise')
    expect(r.text).toContain('opus at high effort')
    expect(r.text).toContain('2 subagents on sonnet')
    expect(r.text).toContain('Context: 42% full')
    expect(r.text).not.toContain('Hold')
  })

  test('a hold is said with why and in how long it is looked at again', () => {
    const r = roomResult(room({ headroom: 'hold', gear: null, subagents: 0, hold: { kind: 'pacing', until: NOW + 15 * 60_000, why: 'Pacing: at this rate the 5-hour window gasses out in 40 min' } }), NOW)
    expect(r.text).toContain('Headroom: hold')
    expect(r.text).toContain('Hold: Pacing: at this rate the 5-hour window gasses out in 40 min')
    expect(r.text).toContain('Held for 15 min')
    expect(r.text).not.toContain('at high effort')
  })

  test('with no gear and no limit on subagents (auto mode) it says neither, and a cold cache and the notes are said', () => {
    const r = roomResult(room({ gear: null, subagents: null, cold: true, notes: ' The week is 12% over pace.' }), NOW)
    expect(r.text).toContain('no limit')
    expect(r.text).not.toContain('at high effort')
    expect(r.text).toContain('Cache: cold')
    expect(r.text).toContain('The week is 12% over pace.')
    expect(roomResult(room(), NOW).text).toContain('Cache: warm')
  })
})

describe('pace_check', () => {
  test('takes the id of a check, or none, and no other field: it is no way to run a command', () => {
    expect(ok('pace_check', {})).toEqual({ call: { tool: 'pace_check' } })
    expect(ok('pace_check', { check: 'goal' })).toEqual({ call: { tool: 'pace_check', check: 'goal' } })
    expect(refusal('pace_check', { check: '' })).toContain('at least 1 character')
    expect(refusal('pace_check', { command: 'rm -rf /' })).toContain('is not a field of pace_check')
  })

  test('its description says it returns at once, what wakes the session and that it runs the plan\'s own Check', () => {
    const d = tool('pace_check').description
    expect(d).toContain('returns at once')
    expect(d).toContain('wakes you')
    expect(d).toContain('Do not run the Check yourself')
  })

  test('a subagent\'s call is refused, as for every tool', () => {
    expect(refusal('pace_check', {}, 'a1')).toContain('report to the main conversation')
  })

  test('started: names the run, says the call returned at once and what wakes the session', () => {
    const r = checkStartedResult('goal-1')
    expect(r.ok).toBe(true)
    expect(r.text).toContain('goal-1')
    expect(r.text).toContain('returns at once')
    expect(r.text).toContain('wakes you')
  })

  test('under way: names the run that is, and says nothing was started', () => {
    const r = checkRunningResult('goal-2')
    expect(r.ok).toBe(true)
    expect(r.text).toContain('goal-2')
    expect(r.text).toContain('already running')
  })

  test('passed: says it passed on the plan as it stands, and was not run again', () => {
    const r = checkPassedResult('goal')
    expect(r.ok).toBe(true)
    expect(r.text).toContain('already passed')
    expect(r.text).toContain('not run again')
  })

  test('what wakes the session says the verdict, the exit, how long it took and the end of the output', () => {
    expect(checkWake('goal', { result: 'pass', exit: 0, seconds: 180, current: true, output: '' })).toBe('The Check goal passed (exit 0) in 3 min.')
    expect(checkWake('goal', { result: 'fail', exit: 1, seconds: 45, current: true, output: 'FAIL 3' })).toBe('The Check goal failed (exit 1) in 45 s:\nFAIL 3')
    expect(checkWake('goal', { result: 'timeout', exit: null, seconds: 600, current: true, output: 'took long' })).toBe('The Check goal timed out in 10 min:\ntook long')
    expect(checkWake('goal', { result: 'unstarted', exit: null, seconds: 0, current: true, output: 'spawn sh ENOENT' })).toBe('The Check goal could not start:\nspawn sh ENOENT')
  })

  test('on a plan that changed while it ran, the verdict says it is no verdict on the plan as it stands', () => {
    expect(checkWake('goal', { result: 'pass', exit: 0, seconds: 180, current: false, output: '' }))
      .toBe('The Check goal passed (exit 0) in 3 min, on a plan that changed while it ran: that says nothing of the plan as it stands.')
  })
})

describe('the contract at PACE_API 3', () => {
  // What PACE_API 3 added: the seventh tool, and a kind of wait item. PACE_API 2's shapes stay pinned above and must hold in what is now.
  const CHECK = { type: 'object', properties: { check: { type: 'string', minLength: 1, maxLength: 200 } }, additionalProperties: false }
  const CHECK_ITEM = { type: 'object', properties: { kind: { type: 'string', const: 'check' }, check: { type: 'string', minLength: 1, maxLength: 200 }, max: { type: 'integer', minimum: 10, maximum: 86400 } }, required: ['kind', 'max'], additionalProperties: false }

  test('the surface is at 3 or later', () => {
    expect(PACE_API >= 3).toBe(true)
  })

  test('pace_check is as PACE_API 3 shipped it, while it is 3', () => {
    const now = shape(tool('pace_check').input)
    if (PACE_API === 3) expect(now).toEqual(CHECK)
    else expect(breaks(CHECK as Schema, now as Schema)).toEqual([])
  })

  test('pace_wait has the kind of item check, as PACE_API 3 shipped it', () => {
    const items = shape(tool('pace_wait').input) as { properties: { items: { items: { oneOf: unknown[] } } } }
    const found = items.properties.items.items.oneOf.find(b => (b as { properties: { kind: { const: string } } }).properties.kind.const === 'check')
    if (PACE_API === 3) expect(found).toEqual(CHECK_ITEM)
    else expect(breaks(CHECK_ITEM as Schema, found as Schema)).toEqual([])
  })

  test('a wait item of kind check takes an optional check id and a maximum, as every item does', () => {
    expect(ok('pace_wait', { items: [{ kind: 'check', max: 600 }] })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'check', max: 600 }], any: false } })
    expect(ok('pace_wait', { items: [{ kind: 'check', check: 'goal', max: 600 }] })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'check', check: 'goal', max: 600 }], any: false } })
    expect(refusal('pace_wait', { items: [{ kind: 'check', check: 'goal' }] })).toContain('max is required')
  })
})

describe('sub-steps, ticked by pace_step_done', () => {
  const SUBS = [{ id: 'bars', title: 'Draw the bars', state: 'next' as const }, { id: 'sheen', title: 'Draw the sheen', state: 'done' as const }, { id: 'sparks', title: 'Draw the sparks', state: 'next' as const }]
  const STEPS: Step[] = [{ text: 'Read the feed', state: 'done', section: null }, { text: 'Draw the band', state: 'next', section: null, substeps: SUBS }, { text: 'Ship it', state: 'next', section: null }]

  test('the tool takes an optional substep, a string or an integer, beside the step and its evidence, and a call without one is as it was', () => {
    const props = (shape(tool('pace_step_done').input) as { properties: Record<string, unknown>; required: string[] })
    expect(Object.keys(props.properties)).toEqual(['step', 'substep', 'evidence'])
    expect(props.required).toEqual(['step', 'evidence'])
    expect(ok('pace_step_done', { step: 2, substep: 'bars', evidence: 'ran it' })).toEqual({ call: { tool: 'pace_step_done', step: 2, substep: 'bars', evidence: 'ran it' } })
    expect(ok('pace_step_done', { step: 'Draw the band', substep: 1, evidence: 'x' })).toEqual({ call: { tool: 'pace_step_done', step: 'Draw the band', substep: 1, evidence: 'x' } })
    expect('substep' in (ok('pace_step_done', { step: 2, evidence: 'x' }) as { call: object }).call).toBe(false)
    expect(refusal('pace_step_done', { step: 2, substep: true, evidence: 'x' })).toContain('substep must be a string or an integer')
  })

  test('the description says a sub-step is ticked with it and that the last one ticks the step', () => {
    expect(tool('pace_step_done').description).toContain('substep')
    expect(tool('pace_step_done').description).toContain('last')
  })

  test('a sub-step is named by its number in the step, its id, or its title, whole or by its start', () => {
    expect(resolveSubstep(SUBS, 3)).toEqual({ index: 2 })
    expect(resolveSubstep(SUBS, '1')).toEqual({ index: 0 })
    expect(resolveSubstep(SUBS, 'bars')).toEqual({ index: 0 })
    expect(resolveSubstep(SUBS, 'Draw the Sparks')).toEqual({ index: 2 })
    expect(resolveSubstep(SUBS, 'draw the sp')).toEqual({ index: 2 })
  })

  test('a sub-step that is not there or is named by what two share is refused with the ones not yet ticked', () => {
    const none = resolveSubstep(SUBS, 'lights')
    expect('refusal' in none && none.refusal).toContain('No sub-step')
    expect('refusal' in none && none.refusal).toContain('1: Draw the bars')
    expect('refusal' in none && none.refusal).toContain('3: Draw the sparks')
    expect('refusal' in none && none.refusal).not.toContain('Draw the sheen')
    const many = resolveSubstep(SUBS, 'Draw the')
    expect('refusal' in many && many.refusal).toContain('ambiguous')
    const far = resolveSubstep(SUBS, 4)
    expect('refusal' in far && far.refusal).toContain('has 3 sub-steps')
  })

  test('a title that ends in a full stop is not given a second, in the answer to a step or a sub-step', () => {
    const steps: Step[] = [{ text: 'Write a.txt containing alpha.', state: 'next', section: null, substeps: [{ id: 'a', title: 'Read it back.', state: 'next' }, { id: 'b', title: 'Say so', state: 'next' }] }, { text: 'Ship it', state: 'next', section: null }]
    expect(stepDoneResult(steps, 0, false).text).toContain('Ticked step 1: Write a.txt containing alpha. 1 of 2 steps done.')
    expect(stepDoneResult(steps, 0, false).text).not.toContain('..')
    expect(stepDoneResult([{ text: 'Ship it?', state: 'next', section: null }], 0, false).text).toContain('Ticked step 1: Ship it? 1 of 1 step done.')
    expect(substepDoneResult(steps, 0, 0, false).text).toContain('Ticked sub-step 1 of 2 of step 1: Read it back. One sub-step is left: Say so.')
    expect(substepDoneResult(steps, 0, 0, false).text).not.toContain('..')
  })

  test('a step ticked says what is next, with the sub-steps it has left', () => {
    const next = stepDoneResult([STEPS[0]!, { text: 'Read the rest', state: 'next', section: null }, STEPS[1]!], 1, false)
    expect(next.text).toContain('Next: Draw the band (2 of 3 sub-steps left: Draw the bars; Draw the sparks)')
    expect(stepDoneResult([STEPS[0]!, STEPS[2]!, { text: 'Read the rest', state: 'next', section: null }], 1, false).text).toContain('Next: Read the rest')
    expect(stepDoneResult([STEPS[0]!, STEPS[2]!, { text: 'Read the rest', state: 'next', section: null }], 1, false).text).not.toContain('sub-step')
  })

  test('what a sub-step tick answers: which one, of how many, and what is left; an old tick changes nothing and says so', () => {
    const now = substepDoneResult(STEPS, 1, 0, false)
    expect(now.ok).toBe(true)
    expect(now.text).toContain('Ticked sub-step 1 of 3 of step 2')
    expect(now.text).toContain('Draw the bars')
    expect(now.text).toContain('Draw the sparks')
    const was = substepDoneResult(STEPS, 1, 1, true)
    expect(was.text).toContain('Sub-step 2 of 3 of step 2 is already ticked: nothing was changed')
  })
})

describe('pace_wait on the board', () => {
  test('takes a message (from anyone or from one agent), a task delegated and an agent, each with its maximum', () => {
    expect(ok('pace_wait', { items: [{ kind: 'message', max: 600 }] })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'message', max: 600 }], any: false } })
    expect(ok('pace_wait', { items: [{ kind: 'message', from: 'a-codex-2', max: 600 }] })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'message', from: 'a-codex-2', max: 600 }], any: false } })
    expect(ok('pace_wait', { items: [{ kind: 'delegated', task: 't4', max: 3600 }, { kind: 'agent', agent: 'a-codex-2', max: 3600 }], any: true })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'delegated', task: 't4', max: 3600 }, { kind: 'agent', agent: 'a-codex-2', max: 3600 }], any: true } })
  })

  test('takes a spawn, by its id, with its maximum, and refuses what is no spawn id', () => {
    expect(ok('pace_wait', { items: [{ kind: 'spawn', spawn: 's7', max: 600 }] })).toEqual({ call: { tool: 'pace_wait', items: [{ kind: 'spawn', spawn: 's7', max: 600 }], any: false } })
    expect(refusal('pace_wait', { items: [{ kind: 'spawn', spawn: 'seven', max: 600 }] })).toContain('spawn must match')
  })

  test('refuses what is no id of the board, by its field, and an item with no maximum', () => {
    expect(refusal('pace_wait', { items: [{ kind: 'message', from: 'codex', max: 600 }] })).toContain('from must match')
    expect(refusal('pace_wait', { items: [{ kind: 'delegated', task: 'four', max: 600 }] })).toContain('task must match')
    expect(refusal('pace_wait', { items: [{ kind: 'agent', agent: 'a-codex', max: 600 }] })).toContain('agent must match')
    expect(refusal('pace_wait', { items: [{ kind: 'agent', agent: 'a-codex-2' }] })).toContain('max is required')
  })

  test('says in its description what it can wait on of the board, and that a message wakes the session by itself', () => {
    const d = tool('pace_wait').description
    expect(d).toContain('a message')
    expect(d).toContain('a task you delegated')
    expect(d).toContain('a board agent')
  })
})

describe('the contract at PACE_API 3: the board\'s six tools and three kinds of wait item', () => {
  // What PACE_API 3 also carries (ADR 0031), as the board's first six tools shipped. PACE_API 2's shapes, and the seventh tool's and the item of pace_check above, stay pinned and must hold in what is now.
  const BOARD = {
    pace_say: {"type":"object","required":["to","body"],"properties":{"to":{"type":"string","pattern":"^(all|user|a-[a-z0-9]+-\\d+|role:[a-z0-9-]+)$"},"body":{"type":"string","minLength":1,"maxLength":8000},"kind":{"type":"string","enum":["note","question","answer","handoff","alert"]},"replyTo":{"type":"string","minLength":1,"maxLength":200},"task":{"type":"string","pattern":"^t\\d+$"}},"additionalProperties":false},
    pace_inbox: {"type":"object","properties":{},"additionalProperties":false},
    pace_delegate: {"type":"object","required":["title","brief"],"properties":{"title":{"type":"string","minLength":1,"maxLength":300},"brief":{"type":"string","minLength":1,"maxLength":16000},"to":{"type":"string","pattern":"^a-[a-z0-9]+-\\d+$"},"role":{"type":"string","pattern":"^[a-z0-9-]+$"},"needs":{"type":"array","items":{"type":"string","pattern":"^t\\d+$"},"maxItems":20},"files":{"type":"array","items":{"type":"string","minLength":1,"maxLength":300},"maxItems":50},"budget":{"type":"object","required":["turns","minutes"],"properties":{"turns":{"type":"integer","minimum":0},"minutes":{"type":"integer","minimum":0}},"additionalProperties":false}},"additionalProperties":false},
    pace_claim: {"type":"object","required":["task"],"properties":{"task":{"type":"string","pattern":"^t\\d+$"}},"additionalProperties":false},
    pace_report: {"type":"object","required":["task","state"],"properties":{"task":{"type":"string","pattern":"^t\\d+$"},"state":{"type":"string","enum":["running","review","done","failed"]},"summary":{"type":"string","minLength":1,"maxLength":4000},"evidence":{"type":"string","minLength":1,"maxLength":4000},"commit":{"type":"string","minLength":1,"maxLength":200},"artifacts":{"type":"array","items":{"type":"string","minLength":1,"maxLength":500},"maxItems":50}},"additionalProperties":false},
    pace_board: {"type":"object","properties":{},"additionalProperties":false},
  }
  const BOARD_ITEMS = {
    message: {"type":"object","required":["kind","max"],"properties":{"kind":{"type":"string","const":"message"},"from":{"type":"string","pattern":"^a-[a-z0-9]+-\\d+$"},"max":{"type":"integer","minimum":10,"maximum":86400}},"additionalProperties":false},
    delegated: {"type":"object","required":["kind","task","max"],"properties":{"kind":{"type":"string","const":"delegated"},"task":{"type":"string","pattern":"^t\\d+$"},"max":{"type":"integer","minimum":10,"maximum":86400}},"additionalProperties":false},
    agent: {"type":"object","required":["kind","agent","max"],"properties":{"kind":{"type":"string","const":"agent"},"agent":{"type":"string","pattern":"^a-[a-z0-9]+-\\d+$"},"max":{"type":"integer","minimum":10,"maximum":86400}},"additionalProperties":false},
  }

  test('the surface is at 4 or later', () => {
    expect(PACE_API >= 3).toBe(true)
  })

  test('the board has its six tools, each as PACE_API 3 shipped it, while it is 3', () => {
    expect(BOARD_TOOLS.map(t => t.name).slice(0, 6)).toEqual(Object.keys(BOARD))
    for (const t of BOARD_TOOLS.slice(0, 6)) {
      const now = shape(t.input)
      const was = BOARD[t.name as keyof typeof BOARD]
      if (PACE_API === 3) expect(now).toEqual(was)
      else expect(breaks(was as Schema, now as Schema)).toEqual([])
    }
  })

  test('pace_wait has the kinds of item message, delegated and agent, as PACE_API 3 shipped them', () => {
    const items = shape(tool('pace_wait').input) as { properties: { items: { items: { oneOf: unknown[] } } } }
    for (const [kind, was] of Object.entries(BOARD_ITEMS)) {
      const found = items.properties.items.items.oneOf.find(b => (b as { properties: { kind: { const: string } } }).properties.kind.const === kind)
      if (PACE_API === 3) expect(found).toEqual(was)
      else expect(breaks(was as Schema, found as Schema)).toEqual([])
    }
  })
})

describe('the contract at PACE_API 3: pace_spawn and the wait item spawn', () => {
  // What PACE_API 3 also carries: the board's seventh tool, `pace_spawn`, and the wait item kind `spawn`. PACE_API 2's shapes and the board's other tools stay pinned above and must hold in what is now.
  const SPAWN = {"type":"object","required":["use","why"],"properties":{"use":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}$"},"why":{"type":"string","minLength":1,"maxLength":500},"task":{"type":"string","pattern":"^t\\d+$"},"model":{"type":"string","minLength":1,"maxLength":60},"effort":{"type":"string","minLength":1,"maxLength":60}},"additionalProperties":false}
  const SPAWN_ITEM = {"type":"object","required":["kind","spawn","max"],"properties":{"kind":{"type":"string","const":"spawn"},"spawn":{"type":"string","pattern":"^s\\d+$"},"max":{"type":"integer","minimum":10,"maximum":86400}},"additionalProperties":false}

  test('the surface is at 5 or later', () => {
    expect(PACE_API >= 3).toBe(true)
  })

  test('pace_spawn is as PACE_API 3 shipped it, while it is 3', () => {
    const now = shape(BOARD_TOOLS.find(t => t.name === 'pace_spawn')!.input)
    if (PACE_API === 3) expect(now).toEqual(SPAWN)
    else expect(breaks(SPAWN as Schema, now as Schema)).toEqual([])
  })

  test('pace_wait has the kind of item spawn, as PACE_API 3 shipped it', () => {
    const items = shape(tool('pace_wait').input) as { properties: { items: { items: { oneOf: unknown[] } } } }
    const found = items.properties.items.items.oneOf.find(b => (b as { properties: { kind: { const: string } } }).properties.kind.const === 'spawn')
    if (PACE_API === 3) expect(found).toEqual(SPAWN_ITEM)
    else expect(breaks(SPAWN_ITEM as Schema, found as Schema)).toEqual([])
  })
})
