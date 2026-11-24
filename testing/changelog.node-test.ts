// The changelog's *Unreleased* section is something a person reads before they install: it opens with a summary in prose, every entry opens with a bold
// title, and none names the terminal tool pace left except the entries about its going. Run by Node: `node --test testing/changelog.node-test.ts`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'
import { unreleasedProblems } from './changelog.ts'

/** The name of the tool pace left, in pieces: this file is read by the Check's grep for it */
const NAME = ['Her', 'dr'].join('')

const GOOD = ['# Changelog', '', '## Unreleased', '', 'A summary in prose.', '', '- **A change.** What it does.', '  More of it, wrapped.', '- **Another one.** Its text.', '', '## 0.8.0', '', '- no title here, but a release is not read by this test', ''].join('\n')

describe('the changelog\'s Unreleased section', () => {
  test('a section with a summary and titled entries has no problem, and an older release is not read', () => {
    expect(unreleasedProblems(GOOD)).toEqual([])
  })

  test('an entry with no bold title is named', () => {
    expect(unreleasedProblems(GOOD.replace('- **Another one.** Its text.', '- Another one, with no title.'))).toEqual(['no bold title: - Another one, with no title.'])
  })

  test('a section that opens with entries has no summary', () => {
    expect(unreleasedProblems(GOOD.replace('A summary in prose.\n\n', ''))).toEqual(['it opens with entries, not a summary in prose'])
  })

  test('an entry names the old tool only in its title, where it says what became of it', () => {
    const said = GOOD.replace('**A change.** What it does.', `**The ${NAME} mods are deleted.** They are gone.`)
    const named = GOOD.replace('What it does.', `It opens in ${NAME} first.`)
    expect(unreleasedProblems(said)).toEqual([])
    expect(unreleasedProblems(named)).toEqual(['names the old tool outside its title: A change.'])
  })

  test('a changelog with no Unreleased section is a problem', () => {
    expect(unreleasedProblems('# Changelog\n\n## 0.8.0\n')).toEqual(['no Unreleased section'])
  })

  test('the repo\'s own CHANGELOG.md has none', () => {
    expect(unreleasedProblems(readFileSync(join(import.meta.dirname, '..', 'CHANGELOG.md'), 'utf8'))).toEqual([])
  })
})
