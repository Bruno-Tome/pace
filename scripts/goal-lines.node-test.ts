// The goal's own lines (scripts/goal-lines.ts, which scripts/goal-check.sh runs): each is proved to fail on a tree that breaks it, and none fails on this one. A tree is a copy of
// core, hooks, adapters, bin, scripts, testing and skills in a temporary folder, with one violation seeded. Node-only. Run by Node: `node --test scripts/goal-lines.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { goalLines } from './goal-lines.ts'

const ROOT = join(import.meta.dirname, '..')

/** A copy of what the lines read, to seed a violation in; removed when the callback ends */
function inCopy<T>(body: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'pace-goal-'))
  try {
    for (const d of ['core', 'hooks', 'adapters', 'bin', 'scripts', 'testing', 'skills']) cpSync(join(ROOT, d), join(root, d), { recursive: true })
    return body(root)
  } finally { rmSync(root, { recursive: true, force: true }) }
}
const put = (root: string, file: string, text: string) => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), text) }
const lines = (root: string) => goalLines(root).join('\n')

describe('the goal\'s lines', () => {
  test('none fails on this tree', () => {
    expect(goalLines(ROOT)).toEqual([])
  })

  test('a file of core, hooks or adapters over 600 lines fails, and so does a size baseline left behind', () => {
    inCopy(r => { put(r, 'core/big.ts', 'export const x = 1\n'.repeat(601)); expect(lines(r)).toContain('core/big.ts: 601 lines') })
    inCopy(r => { put(r, 'testing/size.baseline.json', '{}'); expect(lines(r)).toContain('testing/size.baseline.json is still there') })
  })

  test('an empty catch fails, and so does an empty-catch baseline left behind', () => {
    inCopy(r => { put(r, 'bin/quiet.ts', 'try { run() } catch {}\n'); expect(lines(r)).toContain('bin/quiet.ts: 1 empty catch') })
    inCopy(r => { put(r, 'testing/catch-audit.baseline.json', '{}'); expect(lines(r)).toContain('testing/catch-audit.baseline.json is still there') })
  })

  test('a second definition of a helper or a formatter fails', () => {
    for (const name of ['writeAtomically', 'withLock', 'readJson', 'writeFeed', 'writeWhole', 'KEY_FILE', 'ACCOUNTS_FILE', 'formatDuration', 'formatSeconds', 'formatUsd', 'formatUsdRough', 'formatTokens', 'clockAt']) {
      inCopy(r => { put(r, 'hooks/copy.ts', `export function ${name}() {}\n`); expect(lines(r)).toContain(`${name} is defined in hooks/copy.ts`) })
    }
  })

  test('a file written by a rename, moved in place, locked by an exclusive create or read as JSON by hand outside its one module fails', () => {
    const seeded: [file: string, text: string, line: string][] = [
      ['adapters/w.ts', 'renameSync(a, b)\n', 'adapters/w.ts:1 renames a file itself: a whole file is written by writeAtomically'],
      ['bin/w.ts', 'fs.renameSync(tmp, path)\n', 'bin/w.ts:1 renames a file itself: a whole file is written by writeAtomically'],
      ['hooks/mod/w.ts', "await $.process.run(['/bin/mv', a, b])\n", 'hooks/mod/w.ts:1 moves a file in place itself: a whole file is written by writeWhole'],
      ['adapters/l.ts', "const fd = openSync(lock, 'wx')\n", "adapters/l.ts:1 creates a file exclusively itself: a lock is withLock"],
      ['bin/r.ts', "const v = JSON.parse(readFileSync(path, 'utf8'))\n", 'bin/r.ts:1 reads a JSON file itself: it is readJson'],
    ]
    for (const [file, text, line] of seeded) inCopy(r => { put(r, file, text); expect(goalLines(r)).toContain(line) })
  })

  test('a line that says why it is its own, a read of stdin and a comment that names a rename are not violations', () => {
    inCopy(r => {
      put(r, 'adapters/own.ts', "// own-lock: a token only its owner releases\nconst fd = openSync(lock, 'wx')\nrenameSync(a, b) // own-write: a stale lock is moved away, nothing is written\n")
      put(r, 'bin/stdin.ts', "const given = JSON.parse(readFileSync(0, 'utf8'))\n// a tmp file and renameSync(a, b) are said in a comment\n")
      expect(goalLines(r)).toEqual([])
    })
    inCopy(r => { put(r, 'adapters/own.ts', "// a comment that says no marker\nconst fd = openSync(lock, 'wx')\n"); expect(goalLines(r)).toContain('adapters/own.ts:2 creates a file exclusively itself: a lock is withLock') })
  })

  test('money, clock and duration text made by hand outside core/format.ts fails, chart geometry and a line that says why it is its own do not', () => {
    const seeded: [file: string, text: string, line: string][] = [
      ['core/view/x.ts', 'export const usd = (n: number) => `$${n.toFixed(2)}`\n', 'core/view/x.ts:1 formats a number by hand: core/format.ts says money, time and counts'],
      ['core/run/x.ts', 'export const m = (s: number) => Math.floor((s % 3600) / 60)\n', 'core/run/x.ts:1 formats a number by hand: core/format.ts says money, time and counts'],
      ['adapters/x.ts', 'export const left = (s: number) => String(s % 60).padStart(2, "0")\n', 'adapters/x.ts:1 formats a number by hand: core/format.ts says money, time and counts'],
    ]
    for (const [file, text, line] of seeded) inCopy(r => { put(r, file, text); expect(goalLines(r)).toContain(line) })
    inCopy(r => {
      put(r, 'core/view/geo.ts', "// own-format: a plot coordinate, not text of money or time\nexport const x = (n: number) => n.toFixed(1)\n")
      put(r, 'core/pacing/hex.ts', "export const hex = (b: number) => b.toString(16).padStart(2, '0')\n")
      expect(goalLines(r)).toEqual([])
    })
  })

  test('an error swallowed by a promise handler or an empty catch, in scripts too, fails; a fallback value, a handler that tells and a line that says why it is swallowed do not', () => {
    const seeded: [file: string, text: string, line: string][] = [
      ['core/s.ts', 'void job().catch(() => {})\n', 'core/s.ts:1 swallows an error: tell it, or say why in a swallowed: comment'],
      ['hooks/s.ts', 'queue = run.catch(() => undefined)\n', 'hooks/s.ts:1 swallows an error: tell it, or say why in a swallowed: comment'],
      ['adapters/s.ts', 'await go().then(() => {}, () => {})\n', 'adapters/s.ts:1 swallows an error: tell it, or say why in a swallowed: comment'],
      ['bin/s.ts', 'void job().catch((e) => {})\n', 'bin/s.ts:1 swallows an error: tell it, or say why in a swallowed: comment'],
      ['scripts/s.ts', 'try { read() } catch {}\n', 'scripts/s.ts:1 swallows an error: tell it, or say why in a swallowed: comment'],
    ]
    for (const [file, text, line] of seeded) inCopy(r => { put(r, file, text); expect(goalLines(r)).toContain(line) })
    inCopy(r => {
      put(r, 'core/ok.ts', "const a = await read().catch(() => null)\nvoid job().catch(e => report(e))\n// swallowed: the next tick runs it again\nvoid job().catch(() => {})\nvoid job().catch(() => {}) // swallowed: nothing waits on it\ntry { read() } catch { /* a missing file reads as nothing */ }\n")
      expect(goalLines(r)).toEqual([])
    })
  })

  test('a helper no one defines fails too', () => {
    inCopy(r => { rmSync(join(r, 'adapters/fsutil.ts')); expect(lines(r)).toContain('writeAtomically is defined nowhere') })
  })

  test('an import of a core module but core/api.ts from hooks, adapters or bin fails, and a boundary baseline left behind', () => {
    inCopy(r => { put(r, 'adapters/peek.ts', "import { x } from '../core/format.ts'\n"); expect(lines(r)).toContain("adapters/peek.ts imports core/format.ts") })
    inCopy(r => { put(r, 'adapters/boundary.baseline.json', '[]'); expect(lines(r)).toContain('adapters/boundary.baseline.json is still there') })
  })

  test('an import of a core module but core/api.ts fails in every spelling, and from the scripts of the hosts', () => {
    const seeded: [file: string, text: string, line: string][] = [
      ['hooks/dq.ts', 'import { x } from "../core/format.ts"\n', 'hooks/dq.ts imports core/format.ts'],
      ['bin/dyn.ts', "const m = await import('../core/format.ts')\n", 'bin/dyn.ts imports core/format.ts'],
      ['adapters/req.ts', "const m = require('../core/format.ts')\n", 'adapters/req.ts imports core/format.ts'],
      ['adapters/side.ts', "import '../core/format.ts'\n", 'adapters/side.ts imports core/format.ts'],
      ['adapters/bare.ts', "import { x } from '../core/format'\n", 'adapters/bare.ts imports core/format'],
      ['adapters/dir.ts', "import { x } from '../core'\n", 'adapters/dir.ts imports core'],
      ['adapters/multi.ts', "import {\n  x,\n} from\n  '../core/format.ts'\n", 'adapters/multi.ts imports core/format.ts'],
      ['adapters/reexport.ts', "export { x } from '../core/format.ts'\n", 'adapters/reexport.ts imports core/format.ts'],
      ['scripts/peek.ts', "import { x } from '../core/format.ts'\n", 'scripts/peek.ts imports core/format.ts'],
    ]
    for (const [file, text, line] of seeded) inCopy(r => { put(r, file, text); expect(goalLines(r)).toContain(line) })
  })

  test('the door itself, a comment that names an import, a package and a test file are not violations, and nor are the repo\'s own two tools', () => {
    inCopy(r => {
      put(r, 'adapters/door.ts', "import { x } from '../core/api.ts'\nimport { y } from '../core/api'\nconst z = await import('../core/api.ts')\nimport { f } from 'node:fs'\nimport ts from 'typescript'\n")
      put(r, 'hooks/said.ts', "// it once imported from '../core/run.ts', and import('../core/run.ts') too\n/* require('../core/run.ts') */\nexport const a = 1\n")
      put(r, 'adapters/peek.node-test.ts', "import { x } from '../core/format.ts'\n")
      expect(goalLines(r)).toEqual([])
    })
  })

  test('a host compared to a word outside the registry fails whatever the name it is held in, and so does a list of hosts', () => {
    const seeded: [file: string, text: string, line: string][] = [
      ['adapters/q.ts', "export const ttl = (q: string) => (q === 'claude' ? '5m' : '1h')\n", 'adapters/q.ts:1 compares a host to a word'],
      ['core/app.ts', 'export const h = (app: string) => (app !== "hermes" ? 1 : 2)\n', 'core/app.ts:1 compares a host to a word'],
      ['hooks/rev.ts', "export const h = (key: string) => 'pi' === key\n", 'hooks/rev.ts:1 compares a host to a word'],
      ['adapters/sw.ts', "export const f = (k: string) => { switch (k) {\n  case 'acp': return 1\n  default: return 2 } }\n", 'adapters/sw.ts:2 compares a host to a word'],
      ['core/arr.ts', "export const A = ['claude', 'codex', 'pi']\n", 'core/arr.ts:1 lists hosts outside the registry'],
      ['core/union.ts', "export type H = 'claude' | 'codex' | 'antigravity'\n", 'core/union.ts:1 lists hosts outside the registry'],
      ['scripts/one.ts', 'const Host = oneOf("claude", "codex", "pi", "acp")\n', 'scripts/one.ts:1 lists hosts outside the registry'],
    ]
    for (const [file, text, line] of seeded) inCopy(r => { put(r, file, text); expect(goalLines(r)).toContain(line) })
  })

  test('a host named in data, a pair, and a line the code says is a host\'s own are not violations', () => {
    inCopy(r => {
      put(r, 'adapters/data.ts', "export const feed = { host: 'codex', provider: 'codex' }\nexport const QUOTA_OF = { anthropic: 'claude', 'openai-codex': 'codex' }\n")
      put(r, 'bin/bridge.ts', "// host-word: Hermes names a ChatGPT credential codex:<account>, and the bridge to Codex's own auth file is Hermes's logic\nif (q === 'codex' && acct) go()\nif (q === 'claude') go() // host-word: the same, said on the line\n")
      expect(goalLines(r)).toEqual([])
    })
    inCopy(r => { put(r, 'bin/bridge.ts', "// a comment that says no marker\nif (q === 'codex') go()\n"); expect(goalLines(r)).toContain('bin/bridge.ts:2 compares a host to a word') })
  })

  test('a host\'s kind compared to a word outside the registry fails', () => {
    inCopy(r => { put(r, 'bin/peek.ts', "export const isCodex = (host: string) => host === 'codex'\n"); expect(lines(r)).toContain('bin/peek.ts:1 compares a host to a word') })
  })

  test('a switch on an event\'s kind or a tool\'s name in the run fails, and so does a missing table', () => {
    inCopy(r => { writeFileSync(join(r, 'core/run.ts'), readFileSync(join(r, 'core/run.ts'), 'utf8') + 'export function f(e: { kind: string }) { switch (e.kind) { default: return 1 } }\n'); expect(lines(r)).toContain('core/run.ts switches on an event or a tool: a table is the run\'s way') })
    inCopy(r => { writeFileSync(join(r, 'core/run/eventrows.ts'), readFileSync(join(r, 'core/run/eventrows.ts'), 'utf8').replace('EVENT_ROWS', 'ROWS')); expect(lines(r)).toContain('core/run/eventrows.ts has no EVENT_ROWS') })
  })

  test('the Claude mod\'s run host not built on engineRunHost fails', () => {
    inCopy(r => { writeFileSync(join(r, 'hooks/mod/runhost.ts'), readFileSync(join(r, 'hooks/mod/runhost.ts'), 'utf8').replaceAll('engineRunHost(', 'ownHost(')); expect(lines(r)).toContain('hooks/mod/runhost.ts does not build its host with engineRunHost') })
  })

  test('the script runs the lines (alone, with GOAL_LINES_ONLY) and says PASS on this tree', () => {
    const out = execFileSync('sh', ['scripts/goal-check.sh'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, GOAL_LINES_ONLY: '1' } })
    expect(out.trim().split('\n').at(-1)).toBe('PASS')
  })
})

describe('a Markdown plan does not come back', () => {
  // The seeds are written in pieces: testing/markdown-fixtures.node-test.ts reads this file for a Markdown plan
  const heading = ['##', 'Steps'].join(' ')
  test('a checkbox parser fails', () => {
    inCopy(r => { put(r, 'core/box.ts', 'export const box = /^- \\[([ xX])\\] /\n'); expect(lines(r)).toContain('core/box.ts parses a checkbox') })
  })
  test('the code of a Markdown plan fails, by its name', () => {
    inCopy(r => { put(r, 'hooks/kind.ts', 'export const isJsonPlan = (p: string) => p.endsWith(".json")\n'); expect(lines(r)).toContain('hooks/kind.ts names isJsonPlan') })
  })
  test('ROADMAP.md as a plan fails in the code and in the skills', () => {
    inCopy(r => { put(r, 'adapters/dflt.ts', "export const PLAN = 'ROADMAP.md'\n"); expect(lines(r)).toContain('adapters/dflt.ts names a Markdown plan') })
    inCopy(r => { put(r, 'skills/pace-plans/SKILL.md', 'Write the steps in PLAN.md.\n'); expect(lines(r)).toContain('skills/pace-plans/SKILL.md names a Markdown plan') })
  })
  test('a prompt that says the Markdown heading fails', () => {
    inCopy(r => { put(r, 'core/ask.ts', "export const ask = 'Tick it under " + heading + "'\n"); expect(lines(r)).toContain('core/ask.ts says ' + heading) })
  })
})

describe('no legacy reader comes back', () => {
  // The seeds are written in pieces, so this file does not say the words the guard reads
  const word = (...p: string[]) => p.join('')
  for (const [file, line] of [
    ['core/old.ts', '// the ' + word('leg', 'acy') + ' path for a run with no state\nexport const x = 1\n'],
    ['hooks/old.ts', '/** ' + word('Depre', 'cated') + ': read the line form too */\nexport const x = 1\n'],
    ['adapters/old.ts', '// a feed ' + word('stored ', 'before') + ' the checks has none\nexport const x = 1\n'],
    ['bin/old.ts', '// what ' + word('an older ', 'pace') + ' wrote is read as well\nexport const x = 1\n'],
    ['scripts/old.ts', '// the ' + word('fall', 'back') + ' for an older file\nexport const x = 1\n'],
  ] as const) {
    test('a line that keeps a reader for older data fails: ' + file, () => {
      inCopy(r => { put(r, file, line); expect(lines(r)).toContain(file + ':1 keeps a reader for older data') })
    })
  }
  test('a line with a legacy-kept: reason, on it or above it, passes', () => {
    inCopy(r => {
      put(r, 'core/kept.ts', '// legacy-kept: the board of another worktree may be one write behind\n// what ' + word('an older ', 'pace') + ' wrote is read as well\nexport const x = 1\n')
      expect(lines(r)).not.toContain('core/kept.ts')
    })
  })
})

describe('no Markdown plan is taught or named', () => {
  // The seeds in pieces: testing/markdown-fixtures.node-test.ts reads this file for a Markdown plan
  const box = ['- [', ' ]'].join('')
  test('a checkbox in a string fails, as in a message that says to write one', () => {
    inCopy(r => { put(r, 'core/view/empty.ts', "export const EMPTY = 'Write its steps as " + box + " items'\n"); expect(lines(r)).toContain('core/view/empty.ts writes a checkbox') })
  })
  test('the roadmap named in the code fails', () => {
    inCopy(r => { put(r, 'hooks/shown.ts', '/** the ' + ['road', 'map'].join('') + ' beside the run */\nexport const x = 1\n'); expect(lines(r)).toContain('hooks/shown.ts names the roadmap') })
  })
})
