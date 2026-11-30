// The plan auto mode works through, as steps on a timeline: its checklist read from the plan file. Pure.

import { lineCheck, type Check } from './checks.ts'
import { DEFAULT_PLAN } from './command.ts'
import { isJsonPlan, NO_PLAN_FILE, NOT_A_PLAN_FILE, PACE_DIR, PLAN_FILE } from './paths.ts'

/** Where a step stands: ticked off, the one auto mode is working on, or still ahead */
export type StepState = 'done' | 'now' | 'next'

/**
 * One step of the plan; `section` is the heading it sits under, null above the first. `parallel`: marked
 * `(parallel)`, so it may go to a subagent; left out on a step that is not, so the state file is unchanged.
 */
export type Step = {
  text: string; state: StepState; section: string | null; parallel?: true; substeps?: readonly SubStep[]
  /** A step of a plan file that goes to the fleet (its id, and the template it is started as); left out of any other, so the steps of a Markdown plan are as they were */
  id?: string
  agent?: { where: 'subagent' | 'fleet'; use: string | null }
  /** The check of the plan, by id, that says a step for the fleet is done: run in the worktree of the task it went as (a step that is not the fleet's has none) */
  verify?: string
}

/** A sub-step of a step of a plan file, with where the run file has it: a step is done only when all of its sub-steps are; left out of a step that has none (a Markdown plan's steps never do) */
export type SubStep = { id: string; title: string; state: 'done' | 'next' }

/** What ultra pace works toward: the goal, its *Done when* lines, and the command that checks it */
/** `checkTimeout`: minutes the Check may run, from a `Check timeout:` line, at most an hour; absent when the plan says none */
/** `reviewers`: the subagent types the goal's `Reviewers:` line names, quality gates that keep to the model they ask for */
export type Goal = { text: string; criteria: string[]; check: string | null; checkTimeout?: number; reviewers?: string[] }

/** How long a goal's Check may run when the plan says nothing, and the longest it is given, in minutes */
export const CHECK_DEFAULT_MINUTES = 10
export const CHECK_MAX_MINUTES = 60

/** The minutes a Check runs for: what the plan asked (kept to an hour), else the default */
export const checkMinutes = (asked?: number): number => (asked == null ? CHECK_DEFAULT_MINUTES : Math.min(CHECK_MAX_MINUTES, asked))

/** A `Check timeout:` line's value, in minutes: `20m`, `1h`, `90s`, `25 minutes`, with any words after it; none when it is not a time */
function timeoutOf(text: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*(h|hours?|m|mins?|minutes?|s|secs?|seconds?)?\b/i.exec(text.trim())
  if (!m) return undefined
  const unit = (m[2] ?? 'm').toLowerCase()
  const minutes = Number(m[1]) * (unit.startsWith('h') ? 60 : unit.startsWith('s') ? 1 / 60 : 1)
  return minutes > 0 && Number.isFinite(minutes) ? Math.min(CHECK_MAX_MINUTES, minutes) : undefined
}

const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+?)\s*$/
const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.+?)\s*$/
const PARALLEL = /\s*\(parallel\)\s*$/i

/** Sections that hold no steps: the goal block and the revision log */
const NOT_STEPS = new Set(['goal', 'revisions'])

/** A step's text without the markdown that would show as marks: emphasis, code and strikethrough */
const plain = (t: string) => t.replace(/(\*\*|__|~~|`)/g, '')

/** The plan's checks: today's `Check:` and `Check timeout:` lines are one check, and a plan with no goal or no `Check:` line has none */
export function checksOf(markdown: string): Check[] {
  const goal = goalOf(markdown)
  return goal?.check ? [lineCheck(goal.check, checkMinutes(goal.checkTimeout))] : []
}

/** The plan's goal from its `## Goal` section; null when it has none */
export function goalOf(markdown: string): Goal | null {
  let inGoal = false
  let found = false
  let inCriteria = false
  const text: string[] = []
  const criteria: string[] = []
  let check: string | null = null
  let checkTimeout: number | undefined
  const reviewers: string[] = []
  for (const line of markdown.split('\n')) {
    const h = HEADING.exec(line)
    if (h) {
      inGoal = plain(h[1]!).toLowerCase() === 'goal'
      found ||= inGoal
      continue
    }
    if (!inGoal || !line.trim()) continue
    const t = /^\s*check timeout:\s*(.*)$/i.exec(line)
    const rv = /^\s*reviewers:\s*(.*)$/i.exec(line)
    const c = /^\s*check:\s*(.+?)\s*$/i.exec(line)
    const b = BULLET.exec(line)
    if (t) checkTimeout = timeoutOf(t[1]!)
    else if (rv) {
      for (const part of rv[1]!.replace(/\([^)]*\)/g, '').split(/[;,]|\s+and\s+/i)) {
        const name = part.replace(/`/g, '').trim()
        if (/^[\w:.-]+$/.test(name) && !reviewers.includes(name)) reviewers.push(name)
      }
    } else if (c) check = c[1]!.replace(/^`+|`+$/g, '').trim() || null
    else if (/^\s*done when:?\s*$/i.test(line)) inCriteria = true
    else if (inCriteria && b) criteria.push(plain(b[1]!))
    else text.push(line.trim())
  }
  return found ? { text: text.join(' '), criteria, check, ...(checkTimeout ? { checkTimeout } : {}), ...(reviewers.length ? { reviewers } : {}) } : null
}

/**
 * The plan's steps: its outermost checklist items, ticked ones done, none from the goal block or the revision log.
 * `active`: whether auto mode is working on the plan, which puts the first unticked step under way.
 */
export function stepsOf(markdown: string, active: boolean): Step[] {
  const items: { indent: number; done: boolean; text: string; section: string | null; parallel: boolean }[] = []
  let section: string | null = null
  for (const line of markdown.split('\n')) {
    const h = HEADING.exec(line)
    if (h) section = plain(h[1]!)
    if (section && NOT_STEPS.has(section.toLowerCase())) continue
    const m = ITEM.exec(line)
    if (!m) continue
    const text = plain(m[3]!)
    const parallel = PARALLEL.test(text)
    items.push({ indent: m[1]!.replace(/\t/g, '  ').length, done: m[2] !== ' ', text: text.replace(PARALLEL, ''), section, parallel })
  }
  const top = Math.min(...items.map(i => i.indent))
  let first = active
  return items
    .filter(i => i.indent === top)
    .map(i => {
      const state: StepState = i.done ? 'done' : first ? 'now' : 'next'
      if (state === 'now') first = false
      return { text: i.text, state, section: i.section, ...(i.parallel ? { parallel: true as const } : {}) }
    })
}

/** The lines of the plan's steps, in order: the same outermost checklist items `stepsOf` returns */
export function stepLinesOf(markdown: string): number[] {
  const items: { line: number; indent: number }[] = []
  let section: string | null = null
  markdown.split('\n').forEach((line, i) => {
    const h = HEADING.exec(line)
    if (h) section = plain(h[1]!)
    if (section && NOT_STEPS.has(section.toLowerCase())) return
    const m = ITEM.exec(line)
    if (m) items.push({ line: i, indent: m[1]!.replace(/\t/g, '  ').length })
  })
  const top = Math.min(...items.map(i => i.indent))
  return items.filter(i => i.indent === top).map(i => i.line)
}

/** The plan with its nth step (as `stepsOf` counts them) ticked, the rest of the file as it was; null for a step already ticked or one the plan has not */
export function tickStep(markdown: string, index: number): string | null {
  const at = stepLinesOf(markdown)[index]
  if (at === undefined) return null
  const lines = markdown.split('\n')
  const ticked = lines[at]!.replace(/\[ \]/, '[x]')
  if (ticked === lines[at]) return null
  lines[at] = ticked
  return lines.join('\n')
}

/**
 * How the plan's steps moved over a turn, matched by their text. `dropped`: steps not yet done that are gone;
 * `reopened`: done steps now unticked; `rewrittenDone`: done steps whose text is gone, reworded or removed alike.
 */
export type PlanChanges = { added: string[]; dropped: string[]; reopened: string[]; rewrittenDone: string[] }

/** The steps' changes between the plan before a turn and after it */
export function planChanges(before: string, after: string): PlanChanges {
  const was = stepsOf(before, false)
  const now = new Map(stepsOf(after, false).map(s => [s.text, s.state === 'done']))
  const known = new Set(was.map(s => s.text))
  return {
    added: [...now.keys()].filter(t => !known.has(t)),
    dropped: was.filter(s => s.state !== 'done' && !now.has(s.text)).map(s => s.text),
    reopened: was.filter(s => s.state === 'done' && now.get(s.text) === false).map(s => s.text),
    rewrittenDone: was.filter(s => s.state === 'done' && !now.has(s.text)).map(s => s.text),
  }
}

/**
 * The ticked steps a turn unlocked: unticked, rewritten or removed with no new line under `## Revisions` to say why.
 * Empty while the lock holds.
 */
export function lockBroken(changes: PlanChanges, revisionsGrew: boolean): string[] {
  return revisionsGrew ? [] : [...changes.reopened, ...changes.rewrittenDone]
}

/** How many lines the plan's `## Revisions` log holds */
export function revisionsOf(markdown: string): number {
  let inLog = false
  let n = 0
  for (const line of markdown.split('\n')) {
    const h = HEADING.exec(line)
    if (h) inLog = plain(h[1]!).toLowerCase() === 'revisions'
    else if (inLog && BULLET.test(line)) n++
  }
  return n
}

/**
 * The entry of a folder that a typed plan name means: the name itself, else the one entry that differs from it only in
 * case (a case-insensitive disk says every spelling exists, and a run must keep the name on disk). None when there is
 * not exactly one: two files that differ only in case are never guessed between.
 */
export function nameOnDisk(entries: readonly string[], typed: string): string | undefined {
  if (entries.includes(typed)) return typed
  const same = entries.filter(n => n.toLowerCase() === typed.toLowerCase())
  return same.length === 1 ? same[0] : undefined
}

/** The entries a typed name could mean when none is it: the same name with an extension after it, in any case */
export function similarNames(entries: readonly string[], typed: string): string[] {
  const t = typed.toLowerCase()
  return entries.filter(n => n.toLowerCase().startsWith(`${t}.`))
}

/**
 * A plan file as a run keeps it: the name it has on disk, in every folder of the path (a case-insensitive disk says
 * `ROADMAP.MD` exists, and a run must name one plan one way), or why there is none, with the files it could mean. The
 * path stays as it was typed, relative to `cwd` or absolute. The folder listing is the host's: `list(dir)` answers the
 * names in a folder, and a listing that fails is a folder with nothing in it.
 */
async function walkPlan(list: (dir: string) => Promise<readonly string[]>, cwd: string, typed: string): Promise<{ plan: string } | { error: string }> {
  const parts = typed.split('/')
  let dir = typed.startsWith('/') ? '' : cwd
  const real: string[] = []
  for (const [i, part] of parts.entries()) {
    if (part === '' || part === '.' || part === '..') {
      real.push(part)
      if (part === '..') dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/')))
      continue
    }
    const entries = await Promise.resolve(list(dir || '/')).catch((): readonly string[] => [])
    const name = nameOnDisk(entries, part)
    if (name === undefined) {
      const maybe = i === parts.length - 1 ? similarNames(entries, part) : []
      return { error: `No such plan file: ${typed} (in ${dir || '/'})${maybe.length ? `. Did you mean ${maybe.join(' or ')}?` : ''}` }
    }
    real.push(name)
    dir = `${dir}/${name}`
  }
  return { plan: real.join('/') }
}

/** The `.pace/plan.json` of `cwd` as it is on disk (the folder and the file each in the case they have), or null when there is none */
async function paceJsonPlan(list: (dir: string) => Promise<readonly string[]>, cwd: string): Promise<string | null> {
  const base = cwd === '/' ? '' : cwd
  const folder = nameOnDisk(await Promise.resolve(list(cwd || '/')).catch((): readonly string[] => []), PACE_DIR)
  if (folder === undefined) return null
  const file = nameOnDisk(await Promise.resolve(list(`${base}/${folder}`)).catch((): readonly string[] => []), PLAN_FILE.slice(PACE_DIR.length + 1))
  return file === undefined ? null : `${folder}/${file}`
}

/**
 * The plan a typed name means: what the walk finds, and the JSON plan of the .pace folder (ADR 0030) where the walk finds none and it is the one meant: the default plan,
 * when ROADMAP.md is not there but .pace/plan.json is, and a bare `plan.json` (named, as a suggestion, since it is not a plan in this folder). A name typed that is there, or any
 * other that is not, is answered as the walk answers it.
 */
export async function resolvePlan(list: (dir: string) => Promise<readonly string[]>, cwd: string, typed: string): Promise<{ plan: string } | { error: string }> {
  if (typed === DEFAULT_PLAN) {
    const json = await paceJsonPlan(list, cwd)
    return json === null ? { error: NO_PLAN_FILE } : { plan: json }
  }
  if (!isJsonPlan(typed)) return { error: NOT_A_PLAN_FILE }
  const found = await walkPlan(list, cwd, typed)
  if ('plan' in found) return found
  const json = await paceJsonPlan(list, cwd)
  if (json !== null && typed.toLowerCase() === PLAN_FILE.slice(PACE_DIR.length + 1) && !found.error.includes('Did you mean')) return { error: `${found.error}. Did you mean ${json}?` }
  return found
}

/**
 * The topics a plan says pace never answers a question on: the words after `Never auto-answer:` (anywhere in the plan),
 * split on commas, semicolons and "and", lower-cased, with what is in parentheses left out
 */
export function neverAutoAnswerOf(markdown: string): string[] {
  const out: string[] = []
  for (const line of markdown.split('\n')) {
    const m = /^\s*never auto-answer:\s*(.*)$/i.exec(line)
    if (!m) continue
    for (const part of m[1]!.replace(/\([^)]*\)/g, '').split(/[;,]|\s+and\s+/i)) {
      const topic = part.trim().toLowerCase()
      if (topic && !out.includes(topic)) out.push(topic)
    }
  }
  return out
}

/**
 * What a plan lacks for a run of this kind, as the refusal says it, or null when it has it: auto mode works through a
 * checklist and needs a step not yet ticked; ultra pace works toward a goal and needs the `## Goal` block (its steps
 * it writes itself, and a plan whose steps are all ticked is still a goal to check).
 */
export function planLacks(kind: 'auto' | 'ultra', markdown: string, plan: string): string | null {
  if (kind === 'ultra') {
    return goalOf(markdown) ? null : `${plan} has no ## Goal: ultra pace works toward one. Add the goal, its Done when lines and a Check: command`
  }
  return stepsOf(markdown, false).some(s => s.state !== 'done') ? null : `${plan} has no unticked step: auto mode works through a checklist of - [ ] steps`
}
