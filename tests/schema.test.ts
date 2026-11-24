import { describe, expect, test } from 'claude-code/testing'

import { MAX_FAULTS, Type, childPath, openObjects, problemsText, readStrict, sortProblems, strict, validate, type Problem } from '../core/schema.ts'

// What a plan, a run, a fleet, a board or a tool's input must be to be read at all: every object closed, and every fault named by where it is (ADR 0029).

const Sub = Type.Object({ a: Type.String() })
const Item = Type.Object({
  id: Type.String({ minLength: 1 }),
  n: Type.Integer({ minimum: 0, maximum: 5 }),
  tags: Type.Array(Type.String(), { maxItems: 2 }),
  sub: Sub,
  note: Type.Optional(Type.String()),
  kind: Type.Union([Type.Literal('x'), Type.Literal('y')]),
  pair: Type.Tuple([Type.String(), Type.Number()]),
  by: Type.Record(Type.String(), Type.Object({ v: Type.Integer() })),
  list: Type.Array(Type.Object({ k: Type.String() })),
})
const Strict = strict(Item)
const GOOD = { id: 'a', n: 1, tags: ['t'], sub: { a: 'x' }, kind: 'x', pair: ['p', 2], by: { one: { v: 1 } }, list: [{ k: 'k' }] }
const problemsOf = (value: unknown): Problem[] => {
  const r = validate(Strict, value)
  if (r.ok) throw new Error('passed: ' + JSON.stringify(value))
  return r.problems
}

describe('strict', () => {
  test('closes every object, whatever it sits in: a property, an array, a union, a record', () => {
    expect(openObjects(Item).sort()).toEqual(['$', '$.by', '$.by[*]', '$.list[]', '$.sub'].sort())
    expect(openObjects(Strict)).toEqual([])
    const nested = Type.Union([Type.Object({ kind: Type.Literal('a'), inner: Type.Array(Type.Object({ z: Type.String() })) })])
    expect(openObjects(nested)).toEqual(['$|0', '$|0.inner[]'])
    expect(openObjects(strict(nested))).toEqual([])
  })

  test('is a copy: the schema it was given stays as it was, and doing it twice changes nothing', () => {
    expect(openObjects(Item).length).toBeGreaterThan(0)
    expect(JSON.stringify(strict(Strict))).toBe(JSON.stringify(Strict))
  })

  test('still reads as a schema, and checks what the schema did', () => {
    expect(Type.IsSchema(Strict)).toBe(true)
    expect(validate(Strict, GOOD).ok).toBe(true)
  })
})

describe('validate', () => {
  test('hands back the very value it was given when it holds', () => {
    const r = validate(Strict, GOOD)
    expect(r.ok && r.value === GOOD).toBe(true)
  })

  test('an unknown key is named by its path, in the root and in what is nested', () => {
    expect(problemsOf({ ...GOOD, extra: 1 })).toEqual([{ path: '$.extra', message: 'unknown key' }])
    expect(problemsOf({ ...GOOD, sub: { a: 'x', b: 1 } })).toEqual([{ path: '$.sub.b', message: 'unknown key' }])
    expect(problemsOf({ ...GOOD, list: [{ k: 'k' }, { k: 'k', q: 1 }] })).toEqual([{ path: '$.list[1].q', message: 'unknown key' }])
    expect(problemsOf({ ...GOOD, by: { one: { v: 1, w: 2 } } })).toEqual([{ path: '$.by.one.w', message: 'unknown key' }])
  })

  test('a wrong type is named by its path, with what it must be', () => {
    expect(problemsOf({ ...GOOD, n: '1' })).toEqual([{ path: '$.n', message: 'must be integer' }])
    expect(problemsOf({ ...GOOD, sub: [] })).toEqual([{ path: '$.sub', message: 'must be object' }])
    expect(problemsOf({ ...GOOD, tags: ['a', 3] })).toEqual([{ path: '$.tags[1]', message: 'must be string' }])
    expect(problemsOf('text')).toEqual([{ path: '$', message: 'must be object' }])
  })

  test('a missing key is named by its path, each one', () => {
    const { id: _id, ...noId } = GOOD
    expect(problemsOf(noId)).toEqual([{ path: '$.id', message: 'missing' }])
    expect(problemsOf({ ...GOOD, sub: {} })).toEqual([{ path: '$.sub.a', message: 'missing' }])
    expect(problemsOf({}).map(p => p.path)).toEqual(['$.by', '$.id', '$.kind', '$.list', '$.n', '$.pair', '$.sub', '$.tags'])
  })

  test('an optional key may be missing, and when it is there it is checked', () => {
    expect(validate(Strict, GOOD).ok).toBe(true)
    expect(validate(Strict, { ...GOOD, note: 'n' }).ok).toBe(true)
    expect(problemsOf({ ...GOOD, note: 3 })).toEqual([{ path: '$.note', message: 'must be string' }])
  })

  test('an extra item of an array is named by where it is: past a limit, or past a tuple', () => {
    expect(problemsOf({ ...GOOD, tags: ['a', 'b', 'c'] })).toEqual([{ path: '$.tags', message: 'must not have more than 2 items' }])
    expect(problemsOf({ ...GOOD, pair: ['p', 2, 3] })).toEqual([{ path: '$.pair[2]', message: 'is not allowed here' }])
  })

  test('a number out of range is named by its path, with the bound', () => {
    expect(problemsOf({ ...GOOD, n: 9 })).toEqual([{ path: '$.n', message: 'must be <= 5' }])
    expect(problemsOf({ ...GOOD, n: -1 })).toEqual([{ path: '$.n', message: 'must be >= 0' }])
    expect(problemsOf({ ...GOOD, id: '' })).toEqual([{ path: '$.id', message: 'must not have fewer than 1 characters' }])
  })

  test('every problem is told, in the order of their paths', () => {
    const p = problemsOf({ ...GOOD, n: 9, extra: 1, sub: {}, id: 4 })
    expect(p.map(x => x.path)).toEqual(['$.extra', '$.id', '$.n', '$.sub.a'])
  })

  test('a key that is no key of a record\'s value is named inside the record, and a path with an odd key is quoted', () => {
    const R = strict(Type.Record(Type.String(), Type.Object({ v: Type.Integer() })))
    const r = validate(R, { 'a.b': { v: 'x' } })
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$["a.b"].v', message: 'must be integer' }])
  })

  test('a union is one problem where it sits, unless the value says which of its shapes it means by a constant: then that shape\'s problems', () => {
    expect(problemsOf({ ...GOOD, kind: 'z' })).toEqual([{ path: '$.kind', message: 'must be one of: x, y' }])
    const Wait = strict(Type.Union([
      Type.Object({ kind: Type.Literal('time'), max: Type.Integer() }),
      Type.Object({ kind: Type.Literal('file'), path: Type.String(), max: Type.Integer() }),
    ]))
    const r = validate(Wait, { kind: 'file', path: 3, max: 10, extra: true })
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.extra', message: 'unknown key' }, { path: '$.path', message: 'must be string' }])
    const none = validate(Wait, { kind: 'dream', max: 1 })
    expect(none.ok ? [] : none.problems).toEqual([{ path: '$', message: 'matches none of the allowed shapes' }])
  })

  test('a union of constants says which, and a union of types says which: a value that is none is told what it could be', () => {
    const U = strict(Type.Object({
      mode: Type.Union([Type.Literal('auto'), Type.Literal('ultra')]),
      by: Type.Union([Type.String(), Type.Null()]),
      n: Type.Union([Type.Integer(), Type.String(), Type.Null()]),
    }))
    const r = validate(U, { mode: 'turbo', by: 3, n: true })
    expect(r.ok ? [] : r.problems).toEqual([
      { path: '$.by', message: 'must be string or null' },
      { path: '$.mode', message: 'must be one of: auto, ultra' },
      { path: '$.n', message: 'must be integer or string or null' },
    ])
  })

  test('tells every problem, however many: TypeBox stops at eight unless it is told not to', () => {
    const Many = strict(Type.Object(Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['k' + i, Type.Integer()]))))
    const r = validate(Many, Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['k' + i, 'x'])))
    expect(r.ok ? [] : r.problems.length).toBe(30)
    const u = validate(Many, { ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['k' + i, 1])), extra: 1, more: 2 })
    expect(u.ok ? [] : u.problems.map(p => p.path)).toEqual(['$.extra', '$.more'])
  })

  test('changes nothing: no coercion, no defaults, no clamping', () => {
    const D = strict(Type.Object({ n: Type.Integer({ minimum: 0, maximum: 5 }), s: Type.Optional(Type.String({ default: 'x' })) }))
    const value = { n: '3' }
    expect(validate(D, value).ok).toBe(false)
    expect(value).toEqual({ n: '3' })
    const present = { n: 3 }
    expect(validate(D, present).ok).toBe(true)
    expect(present).toEqual({ n: 3 })
    const big = { n: 99 }
    expect(validate(D, big).ok).toBe(false)
    expect(big).toEqual({ n: 99 })
  })
})

describe('readStrict', () => {
  test('parses text and checks it', () => {
    const r = readStrict(Strict, JSON.stringify(GOOD))
    expect(r.ok && r.value).toEqual(GOOD)
    const bad = readStrict(Strict, JSON.stringify({ ...GOOD, extra: 1 }))
    expect(bad.ok ? [] : bad.problems).toEqual([{ path: '$.extra', message: 'unknown key' }])
  })

  test('text that is no JSON is one problem at the root, saying so', () => {
    for (const text of ['', '{', '{"a": }', 'undefined']) {
      const r = readStrict(Strict, text)
      expect(r.ok).toBe(false)
      const p = r.ok ? [] : r.problems
      expect(p.length).toBe(1)
      expect(p[0]!.path).toBe('$')
      expect(p[0]!.message).toContain('is not JSON')
    }
  })
})

describe('problems, in order', () => {
  test('by path, with the numbers in it as numbers: item 2 before item 10', () => {
    const p = (path: string, message = 'x'): Problem => ({ path, message })
    expect(sortProblems([p('$.a[10]'), p('$.b'), p('$.a[2]'), p('$.a[2].z', 'b'), p('$.a[2].z', 'a')]))
      .toEqual([p('$.a[2]'), p('$.a[2].z', 'a'), p('$.a[2].z', 'b'), p('$.a[10]'), p('$.b')])
  })
})

describe('problems, in a sentence', () => {
  test('each by its path, with what is wrong, and none when there are none', () => {
    expect(problemsText([{ path: '$.sub.a', message: 'missing' }, { path: '$.extra', message: 'unknown key' }])).toBe('$.sub.a missing; $.extra unknown key')
    expect(problemsText([])).toBe('')
  })
})

describe('a union with null, and the faults inside what is not null', () => {
  const Block = Type.Union([Type.Object({ task: Type.String(), why: Type.String() }), Type.Null()])
  const N = strict(Type.Object({ block: Block, hold: Type.Union([Type.Object({ until: Type.Number(), mode: Type.Union([Type.Literal('a'), Type.Literal('b')]) }), Type.Null()]) }))
  const told = (v: unknown) => { const r = validate(N, v); return r.ok ? [] : r.problems }

  test('the fault is where it is, not on the union that holds it', () => {
    expect(told({ block: { task: 5, why: 'w' }, hold: null })).toEqual([{ path: '$.block.task', message: 'must be string' }])
    expect(told({ block: { task: 't' }, hold: null })).toEqual([{ path: '$.block.why', message: 'missing' }])
    expect(told({ block: null, hold: { until: 'x', mode: 'a' } })).toEqual([{ path: '$.hold.until', message: 'must be number' }])
    expect(told({ block: null, hold: { until: 1, mode: 'z' } })).toEqual([{ path: '$.hold.mode', message: 'must be one of: a, b' }])
    expect(told({ block: { task: 't', why: 'w', extra: 1 }, hold: null })).toEqual([{ path: '$.block.extra', message: 'unknown key' }])
  })

  test('a value that is neither the object nor null says what it could be', () => {
    expect(told({ block: 'x', hold: null })).toEqual([{ path: '$.block', message: 'must be object or null' }])
    expect(told({ block: null, hold: [] })).toEqual([{ path: '$.hold', message: 'must be object or null' }])
  })

  test('each place says its own, whatever is bad in the others: two bad items of a list are two of the same problem', () => {
    const L = strict(Type.Object({ list: Type.Array(Type.Object({ k: Type.Union([Type.Literal('x'), Type.Literal('y')]) })) }))
    const r = validate(L, { list: [{ k: 'q' }, { k: 'r' }, { k: 'x' }] })
    expect(r.ok ? [] : r.problems).toEqual([{ path: '$.list[0].k', message: 'must be one of: x, y' }, { path: '$.list[1].k', message: 'must be one of: x, y' }])
  })
})

describe('more faults than can be listed', () => {
  test('a value with more faults than TypeBox buffers is told so, and never as none', () => {
    const Many = strict(Type.Object({ by: Type.Record(Type.String(), Type.Object({})) }))
    const by = Object.fromEntries(Array.from({ length: MAX_FAULTS }, (_, i) => ['k' + i, { extra: 1 }]))
    const r = validate(Many, { by })
    expect(r.ok).toBe(false)
    const problems = r.ok ? [] : r.problems
    expect(problems.length).toBeGreaterThan(1)
    expect(problems.some(p => p.path === '$' && p.message.includes('more faults than ' + MAX_FAULTS))).toBe(true)
  })

  test('a key that looks like a number is a key, in every path that names it', () => {
    expect(childPath('$.steps', '7')).toBe('$.steps[7]')
    expect(childPath('$.steps', 'adr')).toBe('$.steps.adr')
    expect(childPath('$.steps', 'a b')).toBe('$.steps["a b"]')
  })
})
