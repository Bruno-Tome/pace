// The tools' inputs come from TypeBox (ADR 0029): each tool's input is a strict TypeBox schema, the JSON Schema a host is given is what it makes (tests/tools.test.ts pins its shape), TypeBox and
// the sentences a refusal is told in agree on what is taken, and pace_replan takes the patch the plan's tool step will apply.

import { describe, expect, test } from 'claude-code/testing'

import { openObjects, validate } from '../core/schema.ts'
import { idle, step, type Effect, type RunEvent } from '../core/run.ts'
import type { Room } from '../core/pacing/throttle.ts'
import { BOARD_INPUTS, BOARD_TOOLS, boardCallOf, callOf, INPUTS, jsonSchemaOf, replanResult, TOOLS } from '../core/run/tools.ts'

const refusal = (name: string, input: unknown): string => {
  const r = callOf(name, input)
  if (!('result' in r)) throw new Error('not refused: ' + JSON.stringify(r))
  return r.result.text
}

describe('each tool\'s input is a TypeBox schema', () => {
  test('one for each tool, in the tools\' order, every object closed', () => {
    expect(Object.keys(INPUTS)).toEqual(TOOLS.map(t => t.name))
    for (const [name, schema] of Object.entries(INPUTS)) expect([name, openObjects(schema)]).toEqual([name, []])
  })

  test('the JSON Schema a tool is registered with is the one its TypeBox schema makes: a union of types is a list of types, of constants an enum, of kinds a oneOf', () => {
    for (const t of TOOLS) expect(t.input).toEqual(jsonSchemaOf(INPUTS[t.name]))
    const step = TOOLS.find(t => t.name === 'pace_step_done')!.input.properties!.step!
    expect(step.type).toEqual(['string', 'integer'])
    const wait = TOOLS.find(t => t.name === 'pace_wait')!.input.properties!.items!.items!
    expect(wait.oneOf!.length).toBe(12)
    const patch = TOOLS.find(t => t.name === 'pace_replan')!.input.properties!.patch!
    expect(patch.items!.oneOf!.map(b => b.properties!.kind!.const)).toEqual(['add', 'remove', 'move', 'edit'])
  })

  test('what TypeBox takes, a call is read from, and what it refuses, a call is refused for, over inputs of every tool', () => {
    const CASES: [string, unknown][] = [
      ['pace_step_done', { step: 1, evidence: 'x' }], ['pace_step_done', { step: 'The step.', evidence: 'x' }], ['pace_step_done', { step: true, evidence: 'x' }], ['pace_step_done', { step: 1.5, evidence: 'x' }],
      ['pace_step_done', { step: 1 }], ['pace_step_done', { step: 1, evidence: '' }], ['pace_step_done', { step: 1, evidence: 'x', more: 1 }], ['pace_step_done', 'x'],
      ['pace_replan', { why: 'x' }], ['pace_replan', { why: '' }], ['pace_replan', {}], ['pace_replan', { why: 'x', extra: 1 }],
      ['pace_room', {}], ['pace_room', { why: 'x' }],
      ['pace_wait', { items: [{ kind: 'time', max: 60 }] }], ['pace_wait', { items: [{ kind: 'time', max: 5 }] }], ['pace_wait', { items: [] }], ['pace_wait', { items: [{ kind: 'nope', max: 60 }] }],
      ['pace_wait', { items: [{ kind: 'pr', pr: 3, repo: 'a b', max: 60 }] }], ['pace_wait', { items: [{ kind: 'pr', pr: 3, repo: 'a/b', max: 60 }], any: true }], ['pace_wait', { items: [{ kind: 'check', max: 60 }] }],
      ['pace_wait', { items: [{ kind: 'check', check: 'lint', max: 60 }], any: 'yes' }],
      ['pace_wait', { items: [{ kind: 'message', max: 60 }] }], ['pace_wait', { items: [{ kind: 'message', from: 'a-codex-2', max: 60 }] }], ['pace_wait', { items: [{ kind: 'message', from: 'codex', max: 60 }] }],
      ['pace_wait', { items: [{ kind: 'delegated', task: 't4', max: 60 }] }], ['pace_wait', { items: [{ kind: 'delegated', max: 60 }] }], ['pace_wait', { items: [{ kind: 'agent', agent: 'a-codex-2', max: 60 }] }], ['pace_wait', { items: [{ kind: 'agent', agent: 'zz', max: 60 }] }],
      ['pace_block', { task: 't', why: 'x' }], ['pace_block', { task: 't' }], ['pace_goal', { summary: 'x' }], ['pace_goal', {}],
      ['pace_check', {}], ['pace_check', { check: 'lint' }], ['pace_check', { check: '' }], ['pace_check', { check: 3 }],
      ['pace_replan', { why: 'x', patch: [{ kind: 'remove', id: 'a-step' }] }], ['pace_replan', { why: 'x', patch: [] }], ['pace_replan', { why: 'x', patch: [{ kind: 'nope' }] }],
      ['pace_replan', { why: 'x', patch: [{ kind: 'remove', id: 'Not An Id' }] }], ['pace_replan', { why: 'x', patch: [{ kind: 'remove', id: 'a', also: 1 }] }],
      ['pace_replan', { why: 'x', patch: [{ kind: 'add', title: 'x', agent: { where: 'cloud' } }] }], ['pace_replan', { why: 'x', patch: [{ kind: 'add', title: 'x', agent: { where: 'fleet', host: 'codex', effort: 'max' } }] }],
    ]
    for (const [name, input] of CASES) expect([name, JSON.stringify(input), validate(INPUTS[name as keyof typeof INPUTS], input).ok]).toEqual([name, JSON.stringify(input), 'call' in callOf(name, input)])
  })
})

describe('the board\'s tools\' inputs are TypeBox schemas too', () => {
  test('one for each tool, in the tools\' order, every object closed, and the JSON Schema a host is given is what it makes', () => {
    expect(Object.keys(BOARD_INPUTS)).toEqual(BOARD_TOOLS.map(t => t.name))
    for (const [name, schema] of Object.entries(BOARD_INPUTS)) expect([name, openObjects(schema)]).toEqual([name, []])
    for (const t of BOARD_TOOLS) expect(t.input).toEqual(jsonSchemaOf(BOARD_INPUTS[t.name]))
  })

  test('what TypeBox takes, a board call is read from, and what it refuses, a call is refused for, over inputs of every board tool', () => {
    const CASES: [string, unknown][] = [
      ['pace_say', { to: 'all', body: 'x' }], ['pace_say', { to: 'role:implementer', body: 'x', kind: 'alert' }], ['pace_say', { to: 'a-codex-2', body: 'x', replyTo: 'm3', task: 't4' }], ['pace_say', { to: 'a-codex-2', body: 'x', task: 'four' }],
      ['pace_say', { to: 'nobody', body: 'x' }], ['pace_say', { to: 'all', body: '' }], ['pace_say', { to: 'all', body: 'x'.repeat(8001) }], ['pace_say', { to: 'all', body: 'x', kind: 'shout' }], ['pace_say', { to: 'all', body: 'x', more: 1 }], ['pace_say', { body: 'x' }],
      ['pace_inbox', {}], ['pace_inbox', { all: true }], ['pace_board', {}], ['pace_board', { x: 1 }],
      ['pace_delegate', { title: 't', brief: 'b', to: 'a-codex-2' }], ['pace_delegate', { title: 't', brief: 'b', role: 'implementer', needs: ['t1'], files: ['core/'], budget: { turns: 3, minutes: 10 } }], ['pace_delegate', { title: 't', brief: 'b', role: 'Implementer' }],
      ['pace_delegate', { title: 't', brief: 'b', to: 'codex' }], ['pace_delegate', { title: '', brief: 'b', to: 'a-codex-2' }], ['pace_delegate', { title: 't', brief: 'b', to: 'a-codex-2', needs: ['one'] }], ['pace_delegate', { title: 't', brief: 'b', to: 'a-codex-2', budget: { turns: -1, minutes: 1 } }],
      ['pace_delegate', { title: 't', brief: 'b', to: 'a-codex-2', budget: { turns: 1 } }], ['pace_delegate', { title: 't', brief: 'b', to: 'a-codex-2', files: [''] }],
      ['pace_claim', { task: 't3' }], ['pace_claim', { task: 'x' }], ['pace_claim', {}],
      ['pace_report', { task: 't3', state: 'running' }], ['pace_report', { task: 't3', state: 'done', summary: 's', evidence: 'e', commit: 'abc', artifacts: ['a.md'] }], ['pace_report', { task: 't3', state: 'finished' }], ['pace_report', { task: 't3' }],
      ['pace_report', { task: 't3', state: 'done', artifacts: [1] }], ['pace_report', { task: 't3', state: 'done', summary: '' }],
    ]
    for (const [name, input] of CASES) expect([name, JSON.stringify(input), validate(BOARD_INPUTS[name as keyof typeof BOARD_INPUTS], input).ok]).toEqual([name, JSON.stringify(input), 'call' in boardCallOf(name, input)])
  })
})

describe('pace_replan takes a patch', () => {
  const add = { kind: 'add', title: 'Write the migration', detail: 'with a rollback', after: 'the-schema', needs: ['the-schema'], agent: { where: 'subagent', model: 'sonnet' } }
  const patch = [add, { kind: 'remove', id: 'old-step' }, { kind: 'move', id: 'docs', first: true }, { kind: 'edit', id: 'tests', title: 'Test it all', needs: ['the-schema'], agent: { where: 'fleet', use: 'reviewer', host: 'codex', effort: 'high' } }]

  test('of ops that add, remove, move and edit a step, each by its id, optional: a call without one is as it was', () => {
    expect(callOf('pace_replan', { why: 'a step is missing', patch })).toEqual({ call: { tool: 'pace_replan', why: 'a step is missing', patch } })
    expect(callOf('pace_replan', { why: 'a step is missing' })).toEqual({ call: { tool: 'pace_replan', why: 'a step is missing' } })
  })

  test('and refuses one that is not a patch, saying where: no ops, too many, an op of no kind, a field an op does not have, an id that is not one, a value off the list', () => {
    expect(refusal('pace_replan', { why: 'x', patch: [] })).toContain('patch must have at least 1 item')
    expect(refusal('pace_replan', { why: 'x', patch: Array.from({ length: 41 }, () => ({ kind: 'remove', id: 'a' })) })).toContain('patch must have at most 40 items')
    expect(refusal('pace_replan', { why: 'x', patch: [{ kind: 'drop', id: 'a' }] })).toContain('patch[0].kind must be one of add, remove, move, edit')
    expect(refusal('pace_replan', { why: 'x', patch: [{ kind: 'remove', id: 'a', title: 'x' }] })).toContain('patch[0].title is not a field of a remove item')
    expect(refusal('pace_replan', { why: 'x', patch: [{ kind: 'remove', id: 'Not An Id' }] })).toContain('patch[0].id must match')
    expect(refusal('pace_replan', { why: 'x', patch: [{ kind: 'remove' }] })).toContain('patch[0].id is required')
    expect(refusal('pace_replan', { why: 'x', patch: [{ kind: 'add', title: 'x', agent: { where: 'cloud' } }] })).toContain('patch[0].agent.where must be one of subagent, fleet')
    expect(refusal('pace_replan', { why: 'x', patch: [{ kind: 'add', title: '' }] })).toContain('patch[0].title must be at least 1 character')
  })
})

describe('a patch is applied, and the review follows', () => {
  const T = Date.UTC(2026, 10, 23, 12)
  const room: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
  const STEPS = [{ text: 'One', state: 'next' as const, section: 'A' }, { text: 'Two', state: 'next' as const, section: 'A' }]
  const run = (call: object) => {
    let state = idle()
    const effects: Effect[][] = []
    for (const e of [{ kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }, { kind: 'turn.start', owner: 'pace' }, { kind: 'tool', call, steps: STEPS }, { kind: 'turn.end', why: 'answer', running: false, progressed: true, steps: STEPS }]) {
      const out = step(state, { at: T, ...e } as RunEvent, room)
      state = out.state
      effects.push(out.effects)
    }
    const answer = effects[2]!.find((e): e is Extract<Effect, { kind: 'answer' }> => e.kind === 'answer')!.result.text
    const prompt = effects[3]!.find((e): e is Extract<Effect, { kind: 'send' }> => e.kind === 'send')!.prompt
    return { answer, prompt }
  }

  // Until the step "A patch is applied" a patch was "not applied yet" and its ops went into the review's text. Pace now applies it (the host's replan effect, tests/run-replan.test.ts), so the
  // answer says it is applied at once and the ops are in the plan's revision: the review carries the model's why, and what came of the patch once the host says it.
  test('the answer says it is applied at once, and the review prompt carries the model\'s why and not the ops it proposed', () => {
    const r = run({ tool: 'pace_replan', why: 'a step is missing', patch: [{ kind: 'remove', id: 'old-step' }] })
    expect(r.answer).toContain('applied at once')
    expect(r.answer).not.toContain('not applied yet')
    expect(r.prompt).toContain('a step is missing')
    expect(r.prompt).not.toContain('old-step')
  })

  test('a replan with no patch answers and prompts as it did', () => {
    const r = run({ tool: 'pace_replan', why: 'a step is missing' })
    expect(r.answer).toBe(replanResult().text)
    expect(r.answer).not.toContain('not applied yet')
    expect(r.prompt).not.toContain('patch')
  })
})
describe('a key named like a member of Object.prototype is an unknown key, as TypeBox says', () => {
  const VALID: Record<string, unknown> = {
    pace_step_done: { step: 1, evidence: 'x' }, pace_replan: { why: 'x' }, pace_room: {}, pace_wait: { items: [{ kind: 'time', max: 60 }] }, pace_block: { task: 't', why: 'x' }, pace_goal: { summary: 'x' }, pace_check: {},
    pace_say: { to: 'all', body: 'x' }, pace_inbox: {}, pace_delegate: { title: 't', brief: 'b', to: 'a-codex-2' }, pace_claim: { task: 't3' }, pace_report: { task: 't3', state: 'running' }, pace_board: {}, pace_spawn: { use: 'worker', why: 'x' },
  }
  const KEYS = ['constructor', 'toString', 'hasOwnProperty', '__proto__']
  test('every tool of INPUTS and BOARD_INPUTS names the key it refuses, and the valid inputs are valid', () => {
    expect(Object.keys(VALID).sort()).toEqual([...Object.keys(INPUTS), ...Object.keys(BOARD_INPUTS)].sort())
    for (const [name, input] of Object.entries(VALID)) {
      expect([name, 'call' in (name in INPUTS ? callOf(name, input) : boardCallOf(name, input))]).toEqual([name, true])
      for (const key of KEYS) {
        const bad = { ...(input as object), ...JSON.parse('{"' + key + '":1}') }
        const r = name in INPUTS ? callOf(name, bad) : boardCallOf(name, bad)
        expect([name, key, 'result' in r && r.result.text.includes(key + ' is not a field of ' + name)]).toEqual([name, key, true])
      }
    }
  })
})
