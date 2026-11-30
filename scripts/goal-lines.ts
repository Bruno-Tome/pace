// The goal's own lines (ROADMAP.md, the audit's refactor), proved on the tree and not on the tests: `node scripts/goal-lines.ts [root]` prints each line that fails and exits 1,
// or prints nothing. scripts/goal-check.sh runs it after the suites; scripts/goal-lines.node-test.ts seeds a violation of each. Plain Node: it reads the files and nothing else.
//   - no file of core, hooks or adapters is over 600 lines, and no size baseline is left
//   - no empty catch in core, hooks, adapters or bin, and no baseline of them is left; and no error dropped by a promise handler that does nothing or an empty catch, scripts included,
//     unless a swallowed: comment says why (testing/copies.ts)
//   - writeAtomically, withLock, readJson, writeFeed, writeWhole, the account files' names and the formatters are each defined once, where they belong; no file makes money, time or a count into text by hand outside core/format.ts (testing/copies.ts); and no file renames, moves,
//     locks by an exclusive create or reads a JSON file by hand outside them (testing/copies.ts)
//   - hooks, adapters, bin and the host installers of scripts/ import no core module but core/api.ts, in any spelling (testing/imports.ts), and no boundary baseline is left
//   - no host is named in a branch or in a list outside the registry (core/pacing/hosts.ts): nothing is compared to a host's word, and no line says three of them (testing/hostwords.ts)
//   - the run's advance and tool are transition tables (EVENT_ROWS, TOOL_ROWS), with no switch on an event or a tool where they are looked up
//   - the Claude mod's run host is core's engineRunHost
//   - no reader for older data comes back: a line that says it keeps one fails, unless a legacy-kept: comment says why
//   - no Markdown plan comes back: the code of one by name, a checkbox parser or a checkbox in a string, the roadmap, the Steps heading in a prompt, or a Markdown file named as a plan in the code or the skills

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { copyLines, formatLines, swallowLines } from '../testing/copies.ts'
import { hostWordLines } from '../testing/hostwords.ts'
import { coreImports, REPO_TOOLS } from '../testing/imports.ts'

const CAP = 600
const BASELINES = ['testing/size.baseline.json', 'testing/catch-audit.baseline.json', 'adapters/boundary.baseline.json']
/** Where each helper and formatter lives: its one definition */
const HOME: Record<string, string> = {
  writeAtomically: 'adapters/fsutil.ts', withLock: 'adapters/fsutil.ts', readJson: 'adapters/fsutil.ts', writeFeed: 'adapters/log.ts', writeWhole: 'hooks/mod/feed.ts',
  KEY_FILE: 'core/paths.ts', ACCOUNTS_FILE: 'core/paths.ts',
  formatDuration: 'core/format.ts', formatSeconds: 'core/format.ts', formatUsd: 'core/format.ts', formatUsdRough: 'core/format.ts', formatTokens: 'core/format.ts', clockAt: 'core/format.ts',
}
const REGISTRY = 'core/pacing/hosts.ts'
/** What only a Markdown plan needs: its parser, its checkbox tick, its lock on ticked steps, its goal and check lines, its conversion and its render, and the ROADMAP.md default */
export const MARKDOWN_CODE = ['goalOf', 'stepsOf', 'stepLinesOf', 'tickStep', 'planChanges', 'lockBroken', 'revisionsOf', 'checksOf', 'neverAutoAnswerOf', 'planLacks', 'convertMarkdown', 'renderMarkdown', 'renderRoadmap', 'roadmapIsCurrent', 'isJsonPlan', 'DEFAULT_PLAN']

/** The source files (not tests, not declarations) under the folders of a root */
function sources(root: string, ...dirs: string[]): string[] {
  const walk = (dir: string): string[] => {
    if (!existsSync(join(root, dir))) return []
    return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(join(dir, e.name)))
        : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') && !/\.(node-)?test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
  }
  return dirs.flatMap(walk)
}

export function goalLines(root: string): string[] {
  const out: string[] = []
  const text = (f: string) => readFileSync(join(root, f), 'utf8')
  for (const b of BASELINES) if (existsSync(join(root, b))) out.push(`${b} is still there`)

  for (const f of sources(root, 'core', 'hooks', 'adapters')) {
    const n = text(f).split('\n').length - 1
    if (n > CAP) out.push(`${f}: ${n} lines`)
  }

  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin')) {
    const n = [...text(f).matchAll(/\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g)].length
    if (n) out.push(`${f}: ${n} empty catch${n === 1 ? '' : 'es'}`)
  }

  const defined: Record<string, string[]> = Object.fromEntries(Object.keys(HOME).map(k => [k, []]))
  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin')) {
    const t = text(f)
    for (const name of Object.keys(HOME)) if (new RegExp(`(?:function|const)\\s+${name}\\b`).test(t)) defined[name]!.push(f)
  }
  for (const [name, files] of Object.entries(defined)) {
    if (files.length === 0) out.push(`${name} is defined nowhere`)
    for (const f of files) if (f !== HOME[name]) out.push(`${name} is defined in ${f}`)
  }

  for (const f of sources(root, 'hooks', 'adapters', 'bin', 'scripts').filter(x => !REPO_TOOLS.includes(x))) {
    for (const target of coreImports(f, text(f))) out.push(`${f} imports ${target}`)
  }

  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin', 'scripts')) {
    if (f !== REGISTRY) out.push(...hostWordLines(f, text(f)))
  }

  for (const f of sources(root, 'hooks', 'adapters', 'bin')) out.push(...copyLines(f, text(f)))
  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin')) out.push(...formatLines(f, text(f)))
  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin', 'scripts')) out.push(...swallowLines(f, text(f)))

  for (const f of ['core/run.ts', 'core/run/eventrows.ts', 'core/run/toolrows.ts'].filter(x => existsSync(join(root, x)))) {
    if (/switch \((?:e\.kind|call\.tool)\)/.test(text(f))) out.push(`${f} switches on an event or a tool: a table is the run's way`)
  }
  for (const [file, table] of [['core/run/eventrows.ts', 'EVENT_ROWS'], ['core/run/toolrows.ts', 'TOOL_ROWS']] as const) {
    if (!existsSync(join(root, file)) || !text(file).includes(`export const ${table}`)) out.push(`${file} has no ${table}`)
  }

  // A Markdown plan does not come back: its code by name, a checkbox parser, the Steps heading in a prompt, a Markdown file named as a plan (the heading in pieces, so this file does not say it)
  const heading = ['##', 'Steps'].join(' ')
  const box = ['- [', ' ]'].join('')
  const skills = existsSync(join(root, 'skills')) ? readdirSync(join(root, 'skills'), { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.md')).map(f => join('skills', f)) : []
  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin')) {
    const t = text(f)
    for (const name of MARKDOWN_CODE) if (new RegExp(`\\b${name}\\b`).test(t)) out.push(`${f} names ${name}`)
    if (/\\\[\(?\[?[ xX]/.test(t)) out.push(`${f} parses a checkbox`)
    if (t.includes(heading)) out.push(`${f} says ${heading}`)
    if (t.includes(box)) out.push(`${f} writes a checkbox`)
    if (/\broadmap\b/i.test(t)) out.push(`${f} names the roadmap`)
  }
  for (const f of [...sources(root, 'core', 'hooks', 'adapters', 'bin'), ...skills]) if (/\b(ROADMAP|PLAN)\.md\b/.test(text(f))) out.push(`${f} names a Markdown plan`)

  // No reader for older data comes back: a line that says it keeps one fails, unless a legacy-kept: comment on it or the line above says why (the words in pieces, so this file does not say them)
  const older = new RegExp([['\\bleg', 'acy\\b'], ['\\bdepre', 'cated\\b'], ['\\bstored ', 'before\\b'], ['\\ban older ', 'pace\\b'], ['\\bolder ', "pace's\\b"], ['\\bfall', 'back\\b.*\\bolder\\b']].map(p => p.join('')).join('|'), 'i')
  const kept = ['leg', 'acy-kept:'].join('')
  for (const f of sources(root, 'core', 'hooks', 'adapters', 'bin', 'scripts')) {
    const ls = text(f).split('\n')
    ls.forEach((l, i) => { if (older.test(l) && !l.includes(kept) && !(ls[i - 1] ?? '').includes(kept)) out.push(f + ':' + (i + 1) + ' keeps a reader for older data') })
  }

  if (!existsSync(join(root, 'hooks/mod/runhost.ts')) || !text('hooks/mod/runhost.ts').includes('engineRunHost(')) out.push('hooks/mod/runhost.ts does not build its host with engineRunHost')

  return out
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.argv[2] ?? join(import.meta.dirname, '..')
  const failed = goalLines(root)
  for (const line of failed) console.log(`FAIL: ${line}`)
  process.exit(failed.length ? 1 : 0)
}
