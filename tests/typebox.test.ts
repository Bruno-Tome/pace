import { describe, expect, test } from 'claude-code/testing'

import { Type, Value } from '../vendor/typebox/typebox.mjs'

// TypeBox is vendored as one file (ADR 0029): this test runs in Claude Code's engine and on Node, so it proves the file loads where pace runs and does what the plan files need of it.

const Item = Type.Object({ id: Type.String({ minLength: 1 }), n: Type.Integer({ minimum: 0 }), tags: Type.Array(Type.String()) }, { additionalProperties: false })

describe('the vendored TypeBox', () => {
  test('checks a value against a schema', () => {
    expect(Value.Check(Item, { id: 'a', n: 1, tags: [] })).toBe(true)
    expect(Value.Check(Item, { id: '', n: 1, tags: [] })).toBe(false)
    expect(Value.Check(Item, { id: 'a', n: 1.5, tags: [] })).toBe(false)
    expect(Value.Check(Item, { id: 'a', tags: [] })).toBe(false)
  })

  test('says where a value is wrong: the path of each error and what is wrong there', () => {
    const errors = Value.Errors(Item, { id: 'a', n: -1, tags: ['x', 3], extra: true })
    const where = errors.map(e => e.keyword + ' ' + e.instancePath).sort()
    expect(where).toContain('minimum /n')
    expect(where).toContain('type /tags/1')
    expect(where).toContain('additionalProperties ')
    for (const e of errors) expect(e.message.length).toBeGreaterThan(0)
  })

  test('a schema is JSON Schema: it reads back through JSON equal, and an object is closed when it says so', () => {
    const json = JSON.parse(JSON.stringify(Item))
    expect(json).toMatchObject({ type: 'object', additionalProperties: false, required: ['id', 'n', 'tags'] })
    expect(json.properties.n).toMatchObject({ type: 'integer', minimum: 0 })
  })

  test('a union told apart by a constant, as the tools\' wait items are', () => {
    const W = Type.Union([Type.Object({ kind: Type.Literal('time'), max: Type.Integer() }, { additionalProperties: false }), Type.Object({ kind: Type.Literal('file'), path: Type.String(), max: Type.Integer() }, { additionalProperties: false })])
    expect(Value.Check(W, { kind: 'file', path: 'a', max: 10 })).toBe(true)
    expect(Value.Check(W, { kind: 'time', path: 'a', max: 10 })).toBe(false)
  })

  test('checking and reporting change nothing: no coercion, no defaults', () => {
    const v = { id: 'a', n: '1', tags: [] }
    expect(Value.Check(Item, v)).toBe(false)
    expect(v).toEqual({ id: 'a', n: '1', tags: [] })
  })
})
