// The contributor docs say what the code is: they name no terminal tool pace left, and the architecture list in .agents/README.md names every module the
// code has. Run by Node: `node --test testing/docs.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
/** What git tracks and the tree holds: a file deleted but not yet committed is gone, not unreadable */
const tracked = (...patterns: string[]) => execFileSync('git', ['ls-files', ...patterns], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(f => f && existsSync(join(ROOT, f)))
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

describe('the whole tree', () => {
  test('names no terminal tool pace left outside the history (the changelog, the decisions, the reviews, the plans, the Check\'s own script)', () => {
    // The name in pieces: this file is read by the Check's grep for it
    const name = ['her', 'dr'].join('')
    const files = [...tracked(), ...execFileSync('git', ['ls-files', '-o', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)]
    const history = /^(CHANGELOG\.md|ROADMAP\.md|scripts\/goal-check\.sh|\.agents\/(decisions\/|review-|roadmap-))/
    const named = files.filter(f => !history.test(f) && read(f).toLowerCase().includes(name))
    expect(named).toEqual([])
  })
})

describe('the contributor docs', () => {
  test('name no terminal tool pace left, nor the variable it set: only the decisions, the reviews and the old plans do', () => {
    // The names in pieces: this file is read by the Check's grep for them
    const left = [['her', 'dr'].join(''), ['HC_TERMINAL', 'ID'].join('_')]
    const docs = tracked('.agents', '.claude', 'AGENTS.md').filter(f => /\.(md|json)$/.test(f) && !/^\.agents\/(decisions\/|review-|roadmap-)/.test(f))
    const named = docs.filter(f => left.some(w => read(f).toLowerCase().includes(w.toLowerCase())))
    expect(named).toEqual([])
  })

  test('the architecture list in .agents/README.md names every module of core/, hooks/, bin/ and adapters/', () => {
    const list = read('.agents/README.md')
    const modules = tracked('core/*.ts', 'hooks/*.ts', 'hooks/*.tsx', 'bin/*.ts', 'adapters/*.ts', 'adapters/*/*.ts')
      .filter(f => !/\.(node-)?test\.ts$/.test(f) && !f.endsWith('fixtures.ts'))
    // A file is named by its path, or by its name under the folder's own line (`adapters/codex/`: `hook.ts`)
    const missing = modules.filter(f => !list.includes(f) && !(list.includes(`${dirname(f)}/`) && dirname(f).split('/').length > 1 && list.includes(basename(f))))
    expect(missing).toEqual([])
  })
})
