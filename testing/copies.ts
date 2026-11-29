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
