// Plan files from the command line (ADR 0030).
//   node scripts/plan.ts convert <plan.md> [--dir <folder>] [--force]   a Markdown plan into .pace/plan.json and a seed .pace/run.json (the steps ticked in the Markdown are done in it), listing
//                                                                       every line of the Markdown that has no place in the plan file; a plan or a run that is there is not replaced without --force
//   node scripts/plan.ts render [--out <file>] [--dir <folder>]          the Markdown roadmap for people, from .pace/plan.json and .pace/run.json (the steps the run says are done ticked), to .pace/roadmap.md
//   node scripts/plan.ts --check [--out <file>] [--dir <folder>]         fails on a plan file that is not valid, a run file edited by hand, a roadmap gone stale, or a Markdown plan of the folder that no
//                                                                       longer converts: one of the checks every change passes, as `scripts/readme.ts --check` is
// `--dir` names the folder to work in (the current one otherwise).

import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

import { loadSealed, saveSealed } from '../adapters/filestore.ts'
import { writeAtomically } from '../adapters/fsutil.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { paceFiles, PLAN_FILE, ROADMAP_FILE, RUN_FILE } from '../core/paths.ts'
import { convertMarkdown, convertProblems, doneSteps, planText, renderRoadmap, roadmapIsCurrent, seedRun } from '../core/plan/planconvert.ts'
import { planProblems, readPlan, type Plan } from '../core/plan/planfile.ts'
import { readRunFile, readRunFileOn, type RunFile } from '../core/plan/runfile.ts'

const USAGE = 'Use: node scripts/plan.ts convert <plan.md> [--dir <folder>] [--force], node scripts/plan.ts render [--out <file>] [--dir <folder>] or node scripts/plan.ts --check [--out <file>] [--dir <folder>]'
const fail = (message: string): never => {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

const args = process.argv.slice(2)
const VALUED = ['--dir', '--out']
const valueOf = (flag: string): string | undefined => {
  const at = args.indexOf(flag)
  if (at < 0) return undefined
  return args[at + 1] ?? fail(USAGE)
}
const force = args.includes('--force')
const check = args.includes('--check')
const positional = args.filter((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1] ?? ''))
const [command, file] = positional

const dir = resolve(valueOf('--dir') ?? process.cwd())
const files = paceFiles({ worktree: dir, home: homedir(), gitCommonDir: '.git' })
const out = valueOf('--out') ?? ROADMAP_FILE
const outPath = isAbsolute(out) ? out : join(dir, out)
const shown = (path: string) => relative(dir, path)
const said = (problems: readonly { path: string; message: string }[]) => problems.map(p => `${p.path} ${p.message}`).join('; ')

/** The plan file, read strictly and held to the rules a schema cannot say, or what is wrong with it */
function planAt(): { plan: Plan } | { problems: string[] } {
  if (!existsSync(files.plan)) return { problems: [`${PLAN_FILE} is not there: node scripts/plan.ts convert makes it from a Markdown plan`] }
  const read = readPlan(readFileSync(files.plan, 'utf8'))
  if (!read.ok) return { problems: read.problems.map(p => `${PLAN_FILE}: ${p.path} ${p.message}`) }
  const broken = planProblems(read.value)
  return broken.length ? { problems: broken.map(p => `${PLAN_FILE}: ${p.path} ${p.message}`) } : { plan: read.value }
}

/** The run file for the plan: none, the file as the plan stands (a file that is pace's own is followed to a plan a person moved, as every reader does), or why it is refused (a run file edited by hand is never read from) */
function runAt(plan: Plan): { run: RunFile | null } | { problems: string[] } {
  const sha256 = sha256Hex(readFileSync(files.plan, 'utf8'))
  const loaded = loadSealed(files.run, text => readRunFileOn(text, plan, { sha256, at: Date.now() }))
  if (loaded.state === 'none') return { run: null }
  if (loaded.state === 'ok') return { run: loaded.value }
  return { problems: [`${RUN_FILE} is refused: ${said(loaded.state === 'prev' ? loaded.refused : loaded.problems)}`] }
}

if (check) {
  const problems: string[] = []
  // The plan file, if the folder has one: valid, with a run file that is pace's, and a roadmap, if it has one, that is what the two render
  if (existsSync(files.plan)) {
    const p = planAt()
    if ('problems' in p) problems.push(...p.problems)
    else {
      const r = runAt(p.plan)
      if ('problems' in r) problems.push(...r.problems)
      else if (existsSync(outPath) && !roadmapIsCurrent(readFileSync(outPath, 'utf8'), p.plan, r.run)) {
        problems.push(`${shown(outPath)} is not what ${PLAN_FILE} and ${RUN_FILE} render: run node scripts/plan.ts render`)
      }
    }
  }
  // The Markdown plans of the folder still convert
  for (const name of readdirSync(dir).filter(n => /^(ROADMAP|PLAN[-\w.]*)\.md$/i.test(n)).sort()) {
    for (const problem of convertProblems(readFileSync(join(dir, name), 'utf8'))) problems.push(`${name}: ${problem}`)
  }
  if (problems.length) fail(problems.join('\n'))
} else if (command === 'render') {
  const p = planAt()
  if ('problems' in p) fail(p.problems.join('\n'))
  const plan = (p as { plan: Plan }).plan
  const r = runAt(plan)
  if ('problems' in r) fail(r.problems.join('\n'))
  const done = (r as { run: RunFile | null }).run ? doneSteps(plan, (r as { run: RunFile }).run) : []
  writeAtomically(outPath, renderRoadmap(plan, done))
  process.stdout.write(`Wrote ${shown(outPath)}: ${plan.steps.length} steps, ${done.length} done\n`)
} else if (command === 'convert' && file) {
  const source = isAbsolute(file) ? file : join(dir, file)
  if (!existsSync(source)) fail(`${file}: no such plan file (in ${dir})`)
  if (!force) {
    for (const path of [files.plan, files.run]) if (existsSync(path)) fail(`${shown(path)} is there: --force replaces it, and the run starts again from the steps ticked in ${file}`)
  }
  const markdown = readFileSync(source, 'utf8')
  // What would not come to a valid plan file is said before anything is written, or the run that is there removed
  const broken = convertProblems(markdown)
  if (broken.length) fail(`${file} does not convert to a valid plan file: ${broken.slice(0, 5).join('; ')}`)
  const { plan, done, unconverted } = convertMarkdown(markdown)
  writeAtomically(files.plan, planText(plan))
  // A run that is there is replaced only because --force said so: the new one starts at rev 1 with nothing of the old one to fall back on
  rmSync(files.run, { force: true })
  rmSync(files.runPrev, { force: true })
  const saved = saveSealed(files.run, text => readRunFile(text, plan), rev => seedRun(plan, done, Date.now(), rev))
  if (!saved.ok) fail(`${shown(files.run)} could not be written: ${said(saved.problems)}`)
  const left = unconverted.length
  process.stdout.write(`${file}: ${plan.steps.length} steps, ${done.length} ticked${left ? `, ${left} line${left === 1 ? '' : 's'} not converted` : ''}\n`)
  for (const u of unconverted) process.stdout.write(`  ${u.line === null ? 'the plan' : `line ${u.line}`}: ${u.text ? `${u.text} ` : ''}(${u.why})\n`)
  process.stdout.write(`Wrote ${shown(files.plan)} and ${shown(files.run)}\n`)
} else fail(USAGE)
