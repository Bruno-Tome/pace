// Where a host is named in code outside the registry (core/pacing/hosts.ts), for the two that hold the registry to being the one place: testing/hosts.node-test.ts and
// scripts/goal-lines.ts. A host is named in a branch when a line compares anything to its word (`q === 'codex'`, `'pi' === key`, `case 'acp':`), and in a list when a line says
// three of them (an array, a union type, `oneOf(…)`): a copy of the table, which drifts from it. A host named as data (`{ host: 'codex' }`) and a pair are not either. The words are
// the registry's own rows, so a new host is guarded the day it is a row. A line that is a host's own logic says so in a comment on it or the line above it, with its reason:
//   // host-word: <why this line is about one host and not a branch on a host's kind>
// Node-only; the hooks and the engine never load it.

import { HOSTS } from '../core/pacing/hosts.ts'

const WORD = `(?:${Object.keys(HOSTS).join('|')})`
const COMPARISON = new RegExp(`[!=]==?\\s*(['"\`])${WORD}\\1|(['"\`])${WORD}\\2\\s*[!=]==?|\\bcase\\s+(['"\`])${WORD}\\3`)
const QUOTED = new RegExp(`(['"\`])(${WORD})\\1`, 'g')
const MARKER = /\/\/\s*host-word:\s*\S/

/** The lines of a file (a path from the repo's root) that name a host in a branch or in a list, as "file:line compares a host to a word" or "file:line lists hosts outside the registry" */
export function hostWordLines(file: string, text: string): string[] {
  const lines = text.split('\n')
  const out: string[] = []
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\/\*|\*)/.test(line) || MARKER.test(line) || (/^\s*\/\//.test(lines[i - 1] ?? '') && MARKER.test(lines[i - 1]!))) return
    const code = line.replace(/\/\/.*$/, '')
    if (COMPARISON.test(code)) out.push(`${file}:${i + 1} compares a host to a word`)
    else if (new Set([...code.matchAll(QUOTED)].map(m => m[2])).size >= 3) out.push(`${file}:${i + 1} lists hosts outside the registry`)
  })
  return out
}
