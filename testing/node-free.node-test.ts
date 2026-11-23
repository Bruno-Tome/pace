// Engine code runs where Node does not exist: the engine gives a plugin `$` for files, processes and time, and its tests run
// in the engine too. `tsc -p .` used to refuse `process` and `setTimeout` there, until @types/node was installed for the
// programs that run on Node (bin/, the hosts' hooks); this keeps the refusal. Run by Node:
// `node --test testing/node-free.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')

/** The .ts and .tsx files under a folder of the repo, the Node-only tests left out */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !e.name.endsWith('.node-test.ts') && !e.name.endsWith('.d.ts') ? [join(dir, e.name)] : [])
}

/** A line's code: its comment and the text of its strings gone, so a word in prose is not a call */
const codeOf = (line: string) => line.replace(/^\s*(\/\/|\/?\*).*$/, '').replace(/\/\/.*$/, '').replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''")

/** What only Node has: a node: module, process, Buffer and its timers, as a name and never as a property of something else */
const NODE_ONLY = /(?<![.\w$])(?:process|Buffer)\b|(?<![.\w$])(?:setTimeout|setInterval|clearTimeout|clearInterval)\(|\brequire\(/

describe('the engine\'s code uses nothing only Node has', () => {
  const files = ['hooks', 'core', 'tests'].flatMap(sources).concat('testing/expect.ts')

  test('hooks/, core/ and the engine tests have no node: import, process, Buffer or timer', () => {
    expect(files.length).toBeGreaterThan(50)
    const found = files.flatMap(f =>
      readFileSync(join(ROOT, f), 'utf8').split('\n').flatMap((line, i) => {
        const code = codeOf(line)
        const raw = /from\s+'node:/.test(line) ? 'node: import' : ''
        return raw || NODE_ONLY.test(code) ? [`${f}:${i + 1}: ${line.trim().slice(0, 90)}`] : []
      }))
    expect(found).toEqual([])
  })
})
