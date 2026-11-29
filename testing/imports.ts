// What a source file imports of the core, for the two that hold the core's one door: adapters/boundary.node-test.ts and scripts/goal-lines.ts. One reader, every spelling an import
// takes: `from '…'` in either quote, `import '…'`, `import('…')` and `require('…')`, with or without the extension, a folder with no file named. What a comment says is not read.
// Node-only (path); the hooks and the engine never load it.

import { dirname, join } from 'node:path'

/** The repo's own tools, which render and check the README and the plan from the core's modules: they run from the repo, never in a host, so they stand outside the door (a door
 *  widened for a tool of the repo is not a narrow one). The host installers in scripts/ are not here: they reach the core through core/api.ts like an adapter does. */
export const REPO_TOOLS: readonly string[] = ['scripts/plan.ts', 'scripts/readme.ts']

/** A comment, or a string (kept: a specifier is one) */
const COMMENT_OR_STRING = /\/\*[\s\S]*?\*\/|(['"`])(?:\\.|(?!\1)[^\\\n])*\1|\/\/[^\n]*/g
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`\n$]+)\1/g

/** The specifiers a text imports, as written */
export const importsOf = (text: string): string[] =>
  [...text.replace(COMMENT_OR_STRING, m => /^['"`]/.test(m) ? m : ' ').matchAll(SPECIFIER)].map(m => m[2]!)

/** The core modules a file (a path from the repo's root) reaches other than the door, as paths from the root: a package or a node: module is not the core */
export const coreImports = (file: string, text: string): string[] =>
  importsOf(text)
    .filter(s => s.startsWith('.'))
    .map(s => join(dirname(file), s))
    .filter(t => (t === 'core' || t.startsWith('core/')) && t.replace(/\.tsx?$/, '') !== 'core/api')
