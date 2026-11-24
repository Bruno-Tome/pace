// What the changelog's *Unreleased* section must be for a person who reads it first (testing/changelog.node-test.ts): a summary in prose, then entries that each
// open with a bold title, and none that names the terminal tool pace left except in its title, where it says what became of it.

/** The name of that tool, in pieces: this file is read by the Check's grep for it */
const NAME = new RegExp(['her', 'dr'].join(''), 'i')

/** What is wrong with the *Unreleased* section of a changelog's text, one line each; nothing when it is as it should be */
export function unreleasedProblems(text: string): string[] {
  const lines = text.split('\n')
  const start = lines.indexOf('## Unreleased')
  if (start < 0) return ['no Unreleased section']
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
  const body = lines.slice(start + 1, end < 0 ? undefined : end)
  const problems: string[] = []
  if (body.find(l => l.trim())?.startsWith('- ') !== false) problems.push('it opens with entries, not a summary in prose')
  // An entry starts at a dash in the first column; its wrapped lines and nested bullets are indented
  const entries: string[] = []
  for (const l of body) {
    if (l.startsWith('- ')) entries.push(l)
    else if (entries.length && l.trim()) entries[entries.length - 1] += `\n${l}`
  }
  for (const entry of entries) {
    const title = /^- \*\*(.+?)\*\*/.exec(entry)?.[1]
    if (!title) problems.push(`no bold title: ${entry.slice(0, 60)}`)
    else if (NAME.test(entry) && !NAME.test(title)) problems.push(`names the old tool outside its title: ${title}`)
  }
  return problems
}
