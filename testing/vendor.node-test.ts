// The vendored TypeBox is what the VERSION file says it is (ADR 0029): the version, the licence, the hashes of its files, nothing else in vendor/, no runtime dependency
// in package.json, and no Node API or code-building call in the file the engine loads. Run by Node: `node --test testing/vendor.node-test.ts`.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(ROOT, file))
const sha256 = (file: string) => createHash('sha256').update(read(file)).digest('hex')
const version = () => new Map(read('vendor/typebox/VERSION').toString().split('\n').filter(l => l.includes(': ')).map(l => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]))

describe('the vendored TypeBox', () => {
  test('is the only thing in vendor/, as the files the VERSION file names', () => {
    expect(readdirSync(join(ROOT, 'vendor'))).toEqual(['typebox'])
    expect(readdirSync(join(ROOT, 'vendor/typebox')).sort()).toEqual(['LICENSE', 'VERSION', 'typebox.d.mts', 'typebox.mjs'])
  })

  test('records its version, its licence and where it came from', () => {
    const v = version()
    expect(v.get('version')).toMatch(/^\d+\.\d+\.\d+$/)
    expect(v.get('licence')).toBe('MIT')
    expect(v.get('source')).toContain('registry.npmjs.org/typebox/-/typebox-' + v.get('version'))
    expect(read('vendor/typebox/LICENSE').toString()).toContain('MIT License')
  })

  test('has the hash it records, so a changed file is seen', () => {
    const v = version()
    expect(v.get('typebox.mjs sha256')).toBe(sha256('vendor/typebox/typebox.mjs'))
    expect(v.get('typebox.d.mts sha256')).toBe(sha256('vendor/typebox/typebox.d.mts'))
    expect(v.get('source sha256')).toMatch(/^[0-9a-f]{64}$/)
  })

  test('uses no Node API and builds no code from text: the engine loads it as it loads pace\'s own files', () => {
    const src = read('vendor/typebox/typebox.mjs').toString()
    expect(src).not.toMatch(/from ['"]node:/)
    expect(src).not.toMatch(/\brequire\(/)
    expect(src).not.toMatch(/new Function\(|\beval\(/)
    expect(src).not.toMatch(/\bprocess\./)
  })

  test('is no dependency in package.json: that lists dev tools only', () => {
    const pkg = JSON.parse(read('package.json').toString())
    expect(pkg.dependencies).toBeUndefined()
    expect(Object.keys(pkg.devDependencies ?? {}).sort()).toEqual(['@types/node', 'oxlint', 'typescript'])
  })
})
