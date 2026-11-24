// Plan files from the command line. `node scripts/plan.ts convert <plan.md> [--dir <folder>] [--force]` turns a Markdown plan into .pace/plan.json and a seed .pace/run.json (the steps ticked in the
// Markdown are done in it), and lists every line of the Markdown that has no place in the plan file. A plan or a run that is there is not replaced without --force: both are work. `--dir` names the
// folder to work in (the current one otherwise).

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

import { saveSealed, writeAtomic } from '../adapters/filestore.ts'
import { paceFiles } from '../core/paths.ts'
import { convertMarkdown, planText, seedRun } from '../core/planconvert.ts'
import { readRunFile } from '../core/runfile.ts'

const USAGE = 'Use: node scripts/plan.ts convert <plan.md> [--dir <folder>] [--force]'
const fail = (message: string): never => {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

const args = process.argv.slice(2)
const at = args.indexOf('--dir')
const force = args.includes('--force')
const positional = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1))
const [command, file] = positional
if (command !== 'convert' || !file || (at >= 0 && !args[at + 1])) fail(USAGE)

const dir = resolve(at >= 0 ? args[at + 1]! : process.cwd())
const source = isAbsolute(file!) ? file! : join(dir, file!)
if (!existsSync(source)) fail(`${file}: no such plan file (in ${dir})`)

const files = paceFiles({ worktree: dir, home: homedir(), gitCommonDir: '.git' })
const shown = (path: string) => path.slice(dir.length + 1)
if (!force) {
  for (const path of [files.plan, files.run]) if (existsSync(path)) fail(`${shown(path)} is there: --force replaces it, and the run starts again from the steps ticked in ${file}`)
}

const { plan, done, unconverted } = convertMarkdown(readFileSync(source, 'utf8'))
writeAtomic(files.plan, planText(plan))
// A run that is there is replaced only because --force said so: the new one starts at rev 1 with nothing of the old one to fall back on
rmSync(files.run, { force: true })
rmSync(files.runPrev, { force: true })
const saved = saveSealed(files.run, text => readRunFile(text, plan), rev => seedRun(plan, done, Date.now(), rev))
if (!saved.ok) fail(`${shown(files.run)} could not be written: ${saved.problems.map(p => `${p.path} ${p.message}`).join('; ')}`)

const left = unconverted.length
process.stdout.write(`${file}: ${plan.steps.length} steps, ${done.length} ticked${left ? `, ${left} line${left === 1 ? '' : 's'} not converted` : ''}\n`)
for (const u of unconverted) process.stdout.write(`  ${u.line === null ? 'the plan' : `line ${u.line}`}: ${u.text ? `${u.text} ` : ''}(${u.why})\n`)
process.stdout.write(`Wrote ${shown(files.plan)} and ${shown(files.run)}\n`)
