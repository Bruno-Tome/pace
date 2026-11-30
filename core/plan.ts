// The plan auto mode works through, as steps on a timeline, and the plan file a typed name means. Pure.

import { NOT_A_PLAN_FILE, PACE_DIR, PLAN_FILE } from './paths.ts'

/** Where a step stands: ticked off, the one auto mode is working on, or still ahead */
export type StepState = 'done' | 'now' | 'next'

/**
 * One step of the plan; `section` is the heading it sits under, null above the first. `parallel`: marked
 * `(parallel)`, so it may go to a subagent; left out on a step that is not, so the state file is unchanged.
 */
export type Step = {
  text: string; state: StepState; section: string | null; parallel?: true; substeps?: readonly SubStep[]
  /** A step of a plan file that goes to the fleet (its id, and the template it is started as); left out of any other */
  id?: string
  agent?: { where: 'subagent' | 'fleet'; use: string | null }
  /** The check of the plan, by id, that says a step for the fleet is done: run in the worktree of the task it went as (a step that is not the fleet's has none) */
  verify?: string
  /** For the views: a step for the user (`owner: "user"`), the agent a step goes to in words, and the commit it was ticked at; left out where the plan says none */
  owner?: 'user'
  by?: string
  commit?: string
}

/** A sub-step of a step of a plan file, with where the run file has it: a step is done only when all of its sub-steps are; left out of a step that has none */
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
 * `PLAN.JSON` exists, and a run must name one plan one way), or why there is none, with the files it could mean. The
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
 * The plan a typed name means: only a plan file is one (anything else is refused, NOT_A_PLAN_FILE). What the walk finds, and for a bare `plan.json` the plan file of the .pace folder
 * as a suggestion, since it is not a plan in this folder. A name typed that is there, or any other that is not, is answered as the walk answers it.
 */
export async function resolvePlan(list: (dir: string) => Promise<readonly string[]>, cwd: string, typed: string): Promise<{ plan: string } | { error: string }> {
  if (!/\.json$/i.test(typed)) return { error: NOT_A_PLAN_FILE }
  const found = await walkPlan(list, cwd, typed)
  if ('plan' in found) return found
  const json = await paceJsonPlan(list, cwd)
  if (json !== null && typed.toLowerCase() === PLAN_FILE.slice(PACE_DIR.length + 1) && !found.error.includes('Did you mean')) return { error: `${found.error}. Did you mean ${json}?` }
  return found
}
