// A policy field is used or it is not there, and the docs say what the code does (the audit's refactor). Node-only: it reads the source and the README's data.
// Run by Node: `node --test testing/dead-fields.node-test.ts`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')

describe('the policy and the feeds', () => {
  test('git.push has two values, never and the run\'s branch, in both schemas, and the prompt reads the value instead of the plan\'s words', () => {
    expect(read('core/plan/policy.ts')).not.toContain('push as the plan says')
    expect(read('core/plan/runfile.ts')).toContain("push: oneOf('never', 'branch')")
    expect(read('core/plan/planfile.ts')).toContain("push: oneOf('never', 'branch')")
  })

  test('the README says how long a feed is kept, as the log\'s pruning keeps it', () => {
    const kept = Number(/const FEED_KEPT = (\d+) \* DAY/.exec(read('adapters/log.ts'))![1])
    const word = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][kept]!
    const strings = [...read('README.json').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]!)
    expect(strings.some(s => /feed/i.test(s) && s.includes(`not written for ${word} days`))).toBe(true)
  })

  test('the comments of the log say the days it keeps: nine of folders, eight of feeds', () => {
    expect(read('core/history/log.ts')).not.toContain('spend kept (eight days)')
    expect(read('adapters/log.ts')).toContain('feeds not written for eight days')
  })
})
