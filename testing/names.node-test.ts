// Nothing of the author's is in what ships, a stranger's install being the point: no home path, name, company, work repository or machine name of the
// author's (their email carries the name or the company's, so it is found by those) in any tracked or new file, but the authorship lines (the plugin manifest's author and repository, the marketplace's owner, the LICENSE, and the
// README's install line). The patterns are built in pieces so this file names none of them. Run by Node: `node --test testing/names.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const lines = (s: string) => s.split('\n').filter(Boolean)
/** What git lists that the tree holds: a file deleted but not yet committed is gone */
const git = (...args: string[]) => lines(execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })).filter(f => existsSync(join(ROOT, f)))

/** The kinds of thing that identify the author, each as a pattern; a kind is named by what it is */
const KINDS: Record<string, RegExp> = {
  'the author\'s first name': new RegExp(['bru', 'no'].join(''), 'i'),
  'the company\'s name': new RegExp(['bri', 'ko'].join(''), 'i'),
  'the work repository': new RegExp(['ai', 'quoting'].join('-'), 'i'),
  'a home path that is not a placeholder': /\/Users\/(?!me\/|u\/)[^\s/'"`]+/,
  'the author\'s project folder': new RegExp(['personal', 'projects'].join('-')),
  'the plan\'s worktree': new RegExp(['pace', 'harden'].join('-')),
  'a machine\'s default host name (a possessive, then MBP or MacBook)': /\b\w+s-(?:MBP|MacBook)\b/,
}

/** Whole files that carry the authorship, and the one README line that names the install's owner */
const AUTHORSHIP_FILES = ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'LICENSE']
const INSTALL_LINE = /\/plugin install pace --marketplace/

describe('the tree', () => {
  test('names nothing of the author\'s, but in the authorship lines', () => {
    const files = [...git('ls-files'), ...git('ls-files', '-o', '--exclude-standard')].filter(f => !AUTHORSHIP_FILES.includes(f) && f !== 'package-lock.json')
    const found: string[] = []
    for (const file of files) {
      let text: string
      try { text = readFileSync(join(ROOT, file), 'utf8') } catch { continue }
      if (text.includes('\0')) continue
      text.split('\n').forEach((line, i) => {
        if (INSTALL_LINE.test(line)) return
        for (const [kind, pattern] of Object.entries(KINDS)) if (pattern.test(line)) found.push(`${file}:${i + 1} ${kind}`)
      })
    }
    expect(found).toEqual([])
  })
})
