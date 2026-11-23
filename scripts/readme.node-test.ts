// README.json is the README's source (core/readme.ts): it is a document, and it renders to README.md byte for byte. Run by Node: `node --test scripts/readme.node-test.ts`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { render, validate } from '../core/readme.ts'

const root = join(import.meta.dirname, '..')
const doc = () => JSON.parse(readFileSync(join(root, 'README.json'), 'utf8')) as unknown

describe('README.json', () => {
  test('is a valid document', () => {
    expect(validate(doc())).toEqual([])
  })

  test('renders to README.md byte for byte', () => {
    const rendered = render(doc() as Parameters<typeof render>[0])
    const written = readFileSync(join(root, 'README.md'), 'utf8')
    if (rendered !== written) {
      // Name the first line that differs, for whoever edits one and not the other
      const a = rendered.split('\n')
      const b = written.split('\n')
      const at = a.findIndex((l, i) => l !== b[i])
      throw new Error(`README.json renders differently from README.md at line ${at + 1}:\n  rendered: ${a[at]}\n  written:  ${b[at]}`)
    }
    expect(rendered).toBe(written)
  })
})
