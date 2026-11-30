// The plan files, checked from the command line (ADR 0030).
//   node scripts/plan.ts --check [--dir <folder>]   fails on a plan file that is not valid, or a run file edited by hand: one of the checks every change passes, as
//                                                 `scripts/readme.ts --check` is for the README
// `--dir` names the folder to work in (the current one otherwise). A plan is the plan file alone: there is nothing to convert from or to render.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { loadSealed } from '../adapters/filestore.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { paceFiles, PLAN_FILE, RUN_FILE } from '../core/paths.ts'
import { planProblems, readPlan } from '../core/plan/planfile.ts'
import { readRunFileOn } from '../core/plan/runfile.ts'

const USAGE = 'Use: node scripts/plan.ts --check [--dir <folder>]'
const fail = (message: string): never => {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

const args = process.argv.slice(2)
const at = args.indexOf('--dir')
if (!args.includes('--check') || (at >= 0 && args[at + 1] === undefined)) fail(USAGE)
const dir = resolve(at >= 0 ? args[at + 1]! : process.cwd())
const files = paceFiles({ worktree: dir, home: homedir(), gitCommonDir: '.git' })
const said = (problems: readonly { path: string; message: string }[]) => problems.map(p => `${p.path} ${p.message}`).join('; ')

const problems: string[] = []
if (!existsSync(files.plan)) problems.push(`${PLAN_FILE} is not there`)
else {
  const text = readFileSync(files.plan, 'utf8')
  const read = readPlan(text)
  if (!read.ok) problems.push(...read.problems.map(p => `${PLAN_FILE}: ${p.path} ${p.message}`))
  else {
    problems.push(...planProblems(read.value).map(p => `${PLAN_FILE}: ${p.path} ${p.message}`))
    // The run file for the plan: none, the file as the plan stands (one that is pace's own is followed to a plan a person moved, as every reader does), or why it is refused
    const loaded = loadSealed(files.run, t => readRunFileOn(t, read.value, { sha256: sha256Hex(text), at: Date.now() }))
    if (loaded.state !== 'none' && loaded.state !== 'ok') problems.push(`${RUN_FILE} is refused: ${said(loaded.state === 'prev' ? loaded.refused : loaded.problems)}`)
  }
}
if (problems.length) fail(problems.join('\n'))
process.stdout.write(`${PLAN_FILE} and ${RUN_FILE} are as they should be\n`)
