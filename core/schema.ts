// Strict validation of the JSON pace reads (ADR 0029): TypeBox, vendored, with every object closed and every fault given by its path. A value is read as it
// is: no coercion, no defaults, no clamping. Pure.

import { System, Type, Value } from '../vendor/typebox/typebox.mjs'

export { Type }

/** The most faults one read lists: TypeBox buffers that many, and a value with more is told so */
export const MAX_FAULTS = 10_000
// TypeBox buffers eight errors unless told otherwise: a file with more than eight faults would tell eight, and the rest only after they were mended
System.Settings.Set({ maxErrors: MAX_FAULTS })

/** A key's path under its parent's: a number as an item, a plain name after a dot, anything else in quotes */
export const childPath = (path: string, key: string): string => path + (/^\d+$/.test(key) ? '[' + key + ']' : /^[A-Za-z_][\w-]*$/.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']')

/** A schema: TypeBox's, which is JSON Schema */
export type Schema = Type.TSchema

/** What a schema's value is, as TypeScript sees it */
export type Static<T extends Schema> = Type.Static<T>

/** One of these words, given as a list: a union of constants, so a fault says which they are, and typed as the union of the words (a list the registry derives has no tuple type for TypeBox to read) */
export const oneOfList = <T extends string>(words: readonly T[], options?: Type.TSchemaOptions): Type.TUnsafe<T> => Type.Union(words.map(w => Type.Literal(w)), options) as never

/** What is wrong at a place in a value: its path from the root (`$.steps[2].needs[0]`) and what */
export type Problem = { path: string; message: string }

/** A value that passed its schema, or every problem it has */
export type Checked<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

type Json = Record<string, unknown>
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A deep copy of a schema, keeping what TypeBox hides on it (its kind marker is not enumerable) */
function copy(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(copy)
  if (!isJson(v)) return v
  const out: Json = {}
  for (const key of Object.getOwnPropertyNames(v)) {
    const d = Object.getOwnPropertyDescriptor(v, key)!
    Object.defineProperty(out, key, { ...d, value: copy(d.value) })
  }
  return out
}

/** The keys whose values are data, not schemas, and are left as they are */
const DATA = new Set(['const', 'default', 'enum', 'examples'])

function close(v: unknown): void {
  if (Array.isArray(v)) return v.forEach(close)
  if (!isJson(v)) return
  if (v.type === 'object' && (v.additionalProperties === undefined || v.additionalProperties === true)) v.additionalProperties = false
  for (const key of Object.keys(v)) if (!DATA.has(key)) close(v[key])
}

/** A copy of the schema with every object in it closed, however deep: a key it does not name is an error. What was closed already stays so */
export function strict<T extends Schema>(schema: T): T {
  const closed = copy(schema)
  close(closed)
  return closed as T
}

/** The paths of the objects a schema leaves open: `.key` a property, `[]` an item, `[*]` a record's value, `|n` a union's nth shape; none when it is strict */
export function openObjects(schema: Schema): string[] {
  const out: string[] = []
  const walk = (node: unknown, path: string): void => {
    if (!isJson(node)) return
    if (node.type === 'object' && node.additionalProperties !== false) out.push(path)
    for (const [key, sub] of Object.entries(isJson(node.properties) ? node.properties : {})) walk(sub, path + '.' + key)
    for (const sub of Object.values(isJson(node.patternProperties) ? node.patternProperties : {})) walk(sub, path + '[*]')
    walk(node.additionalProperties, path + '[*]')
    if (Array.isArray(node.items)) node.items.forEach((sub, i) => walk(sub, path + '[' + i + ']'))
    else walk(node.items, path + '[]')
    walk(node.additionalItems, path + '[]')
    for (const word of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(node[word])) (node[word] as unknown[]).forEach((sub, i) => walk(sub, path + '|' + i))
    for (const word of ['not', 'if', 'then', 'else', 'contains']) walk(node[word], path)
    for (const [key, sub] of Object.entries(isJson(node.$defs) ? node.$defs : {})) walk(sub, path + '#' + key)
  }
  walk(schema, '$')
  return out
}

type Fault = { keyword: string; schemaPath: string; instancePath: string; params: Json; message: string }

/** A path as people read it: `$.steps[2].needs[0]`, a key that is no plain name in quotes */
function pathOf(pointer: string, key?: string): string {
  const segments = pointer.split('/').slice(1).map(s => s.replace(/~1/g, '/').replace(/~0/g, '~'))
  if (key !== undefined) segments.push(key)
  return segments.reduce(childPath, '$')
}

/**
 * A union's faults reduced to what helps, for the value at the union's place and not for its neighbours' (two items of a list each have their own). A shape the value is
 * not is told by a constant of its own that differs (a `kind`) or by its not being of the type at all (a `null` where an object is); where the value is exactly one
 * shape, that shape's faults are the faults, where they sit; where it is none, one fault at the union, saying what it could be. TypeBox reports every shape's faults,
 * which is a page to read for one mistake.
 */
function collapse(faults: Fault[]): Fault[] {
  const gone = new Set<Fault>()
  const said = new Map<Fault, Fault>()
  const unions = faults.filter(f => f.keyword === 'anyOf' || f.keyword === 'oneOf').sort((a, b) => a.schemaPath.length - b.schemaPath.length)
  for (const union of unions) {
    if (gone.has(union)) continue
    const prefix = union.schemaPath + '/' + union.keyword + '/'
    const here = (f: Fault) => f.instancePath === union.instancePath || f.instancePath.startsWith(union.instancePath + '/')
    const branches = new Map<number, Fault[]>()
    for (const f of faults) {
      if (f === union || gone.has(f) || !f.schemaPath.startsWith(prefix) || !here(f)) continue
      const n = Number(f.schemaPath.slice(prefix.length).split('/')[0])
      branches.set(n, [...(branches.get(n) ?? []), f])
    }
    const other = ([n, fs]: [number, Fault[]]) => fs.some(f => {
      const rest = f.schemaPath.slice(prefix.length + String(n).length + 1)
      return (f.keyword === 'type' && f.instancePath === union.instancePath) || (f.keyword === 'const' && (f.instancePath === union.instancePath || /^properties\/[^/]+$/.test(rest)))
    })
    const meant = [...branches.entries()].filter(b => !other(b))
    if (meant.length === 1) {
      for (const [n, fs] of branches) if (n !== meant[0]![0]) fs.forEach(f => gone.add(f))
      gone.add(union)
    } else {
      const words = unionSaid([...branches.values()])
      if (words) said.set(union, { ...union, params: { ...union.params, said: words } })
      branches.forEach(fs => fs.forEach(f => gone.add(f)))
    }
  }
  return faults.filter(f => !gone.has(f)).map(f => said.get(f) ?? f)
}

/** What a union none of whose shapes the value is can be told: the constants it could be, or the types, when each shape is only that */
function unionSaid(branches: Fault[][]): string | null {
  if (!branches.length) return null
  if (branches.every(fs => fs.length === 1 && fs[0]!.keyword === 'const')) return 'must be one of: ' + branches.map(fs => String(fs[0]!.params.allowedValue)).join(', ')
  if (branches.every(fs => fs.length === 1 && fs[0]!.keyword === 'type')) return 'must be ' + branches.map(fs => String(fs[0]!.params.type)).join(' or ')
  return null
}

/** What a fault of TypeBox's says, as problems: an unknown key and a missing one each by their own path */
function problemsOf(f: Fault): Problem[] {
  if (f.keyword === 'additionalProperties') return (f.params.additionalProperties as string[]).map(key => ({ path: pathOf(f.instancePath, key), message: 'unknown key' }))
  if (f.keyword === 'required') return (f.params.requiredProperties as string[]).map(key => ({ path: pathOf(f.instancePath, key), message: 'missing' }))
  const path = pathOf(f.instancePath)
  if (f.keyword === 'boolean') return [{ path, message: 'is not allowed here' }]
  if (f.keyword === 'anyOf' || f.keyword === 'oneOf') return [{ path, message: typeof f.params.said === 'string' ? f.params.said : 'matches none of the allowed shapes' }]
  return [{ path, message: f.message }]
}

/** A value checked against a schema: the very value when it holds, else every problem it has, by path, in the order of the paths. Nothing is changed in it */
export function validate<T extends Schema>(schema: T, value: unknown): Checked<Static<T>> {
  // The check says whether it holds, far quicker than listing faults: a value that holds, which nearly every read is, is not listed
  if (Value.Check(schema, value)) return { ok: true, value: value as Static<T> }
  const found = Value.Errors(schema, value) as Fault[]
  if (!found.length) return { ok: true, value: value as Static<T> }
  // A closed object says an unknown key twice: as its own fault, and as the key failing the schema `false` that stands for any other
  const faults = found.filter(f => !(f.keyword === 'boolean' && f.schemaPath.endsWith('/additionalProperties')))
  const problems = collapse(faults).flatMap(problemsOf)
  // TypeBox stopped buffering: what is listed is not all, and what the listing dropped (it counts the noise too) may be all there was
  if (found.length >= MAX_FAULTS) problems.push({ path: '$', message: 'has more faults than ' + MAX_FAULTS + ' (these are the first): mend them and read it again' })
  const seen = new Set<string>()
  const unique = problems.filter(p => { const k = p.path + '\n' + p.message; return seen.has(k) ? false : (seen.add(k), true) })
  return { ok: false, problems: sortProblems(unique) }
}

/** Where a path falls: its text with each number padded, so item 2 comes before item 10 */
const placeOf = (path: string): string => path.replace(/\d+/g, n => n.padStart(8, '0'))

/** Problems in the order of their paths, numbers as numbers, then by what is said: the same for the same faults, whatever order they were found in */
export function sortProblems(problems: readonly Problem[]): Problem[] {
  return [...problems].sort((a, b) => {
    const [pa, pb] = [placeOf(a.path), placeOf(b.path)]
    return pa < pb ? -1 : pa > pb ? 1 : a.message < b.message ? -1 : a.message > b.message ? 1 : 0
  })
}

/** Text parsed as JSON and checked: text that is no JSON is one problem at the root */
export function readStrict<T extends Schema>(schema: T, text: string): Checked<Static<T>> {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (e) {
    return { ok: false, problems: [{ path: '$', message: 'is not JSON: ' + (e instanceof Error ? e.message : String(e)) }] }
  }
  return validate(schema, value)
}

/** Problems in a sentence: each by its path and what is wrong, `$.sub.a missing; $.extra unknown key` */
export const problemsText = (problems: readonly Problem[]): string => problems.map(p => p.path + ' ' + p.message).join('; ')
