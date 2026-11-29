// Where a file is written, locked or read by hand outside the one module that does it, for scripts/goal-lines.ts: a whole file is written by writeAtomically (adapters/fsutil.ts), or
// by writeWhole where the engine has no Node fs (hooks/mod/feed.ts); a lock is withLock; a JSON file is read by readJson. A line that renames, moves with /bin/mv, creates a file
// with the exclusive flag, or parses what readFileSync read, anywhere else, is a copy of one of them under another name. A line that is its own, for a reason it says, carries a
// comment on it or the line above it:
//   // own-write: <why this rename is not a whole file written>     // own-lock: <why this is not what withLock is for>     // own-read: <why this is not readJson>
// Reading stdin (readFileSync(0)) is not a file. Node-only; the hooks and the engine never load it.

type Rule = { test: RegExp; tag: string; home: string; says: string }

const RULES: readonly Rule[] = [
  { test: /\brename(?:Sync)?\(/, tag: 'own-write', home: 'adapters/fsutil.ts', says: 'renames a file itself: a whole file is written by writeAtomically' },
  { test: /['"]\/bin\/mv['"]/, tag: 'own-write', home: 'hooks/mod/feed.ts', says: 'moves a file in place itself: a whole file is written by writeWhole' },
  { test: /['"]wx['"]/, tag: 'own-lock', home: 'adapters/fsutil.ts', says: 'creates a file exclusively itself: a lock is withLock' },
  { test: /JSON\.parse\(\s*readFileSync\((?!\s*0\b)/, tag: 'own-read', home: 'adapters/fsutil.ts', says: 'reads a JSON file itself: it is readJson' },
]

/** The lines of a file (a path from the repo's root) that write, lock or read by hand outside the module that does it, as "file:line says" */
export function copyLines(file: string, text: string): string[] {
  const lines = text.split('\n')
  const out: string[] = []
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return
    const code = line.replace(/\/\/.*$/, '')
    for (const rule of RULES) {
      if (file === rule.home || !rule.test.test(code)) continue
      const marker = new RegExp(`//\\s*${rule.tag}:\\s*\\S`)
      if (marker.test(line) || (/^\s*\/\//.test(lines[i - 1] ?? '') && marker.test(lines[i - 1]!))) continue
      out.push(`${file}:${i + 1} ${rule.says}`)
    }
  })
  return out
}

/** Where money, clock and duration text is said: core/format.ts, and chart geometry, where a number is a plot coordinate and not text */
const FORMAT_HOMES: readonly string[] = ['core/format.ts', 'core/view/chart.ts']
/** A number made into text by hand: a fixed decimal, or the minutes and seconds of a span cut out with a modulus */
const BY_HAND = /\.toFixed\(|%\s*(?:60|3600|86400)\b/

/** The lines of a file outside core/format.ts that make money, time or a count into text by hand, as "file:line formats a number by hand: …"; `// own-format: <why>` on the line or above says it is not that */
export function formatLines(file: string, text: string): string[] {
  if (FORMAT_HOMES.includes(file)) return []
  const lines = text.split('\n')
  const out: string[] = []
  const marker = /\/\/\s*own-format:\s*\S/
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\/\*|\*)/.test(line) || !BY_HAND.test(line.replace(/\/\/.*$/, ''))) return
    if (marker.test(line) || (/^\s*\/\//.test(lines[i - 1] ?? '') && marker.test(lines[i - 1]!))) return
    out.push(`${file}:${i + 1} formats a number by hand: core/format.ts says money, time and counts`)
  })
  return out
}

/** An error dropped where it is caught: a promise handler that does nothing (`.catch(() => {})`, `.catch(() => undefined)`, `.then(f, () => {})`), or a catch with nothing in it */
const SWALLOW = /\.catch\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*(?:\{\s*\}|undefined)\s*\)|,\s*\(\s*\w*\s*\)\s*=>\s*\{\s*\}\s*\)|\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/

/** The lines of a file that drop an error silently, as "file:line swallows an error: …"; `// swallowed: <why>` on the line or above says why dropping it is right, and a handler that tells it is not one */
export function swallowLines(file: string, text: string): string[] {
  const lines = text.split('\n')
  const out: string[] = []
  const marker = /\/\/\s*swallowed:\s*\S/
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\/\*|\*)/.test(line) || !SWALLOW.test(line.replace(/\/\/.*$/, ''))) return
    if (marker.test(line) || (/^\s*\/\//.test(lines[i - 1] ?? '') && marker.test(lines[i - 1]!))) return
    out.push(`${file}:${i + 1} swallows an error: tell it, or say why in a swallowed: comment`)
  })
  return out
}
