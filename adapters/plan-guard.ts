// A plan file that a model changes behind pace's back, on the persistent Node hosts (pi, ACP, Hermes): the plan's text as a turn begins, moved when pace itself writes the plan (a `pace_replan`'s patch, which the run
// host carries out through `nodeEngine`'s `writeFile`), compared as the turn ends (`guardPlanText`), and the refusal of a call that names the plan file (`planEditDenied`). A person's edit between turns is the
// baseline the next turn begins with, and a Markdown plan is no plan file: nothing is kept or put back for it. Codex lives one hook call at a time and keeps its baseline in a file of its own.

import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { isJsonPlan } from '../core/paths.ts'
import { guardPlanText, planEditDenied } from '../core/api.ts'

export type PlanGuard = {
  /** A turn begins: the plan file as it stands is what a person left it (nothing for a plan that is not a plan file) */
  begin(plan: string): void
  /** pace wrote a file: the text of the plan it wrote is pace's own, no one's edit */
  wrote(path: string, text: string): void
  /** The plan file as the turn began, or as pace last wrote it: what a patch must find on disk; undefined for another file or outside a turn */
  baseline(plan: string): string | undefined
  /** The turn ends: a plan file changed by anything but pace is put back as the turn began, the edit kept in `<plan>.rejected`; what is said, or undefined; the turn's baseline is spent */
  end(plan: string): Promise<string | undefined>
  /** What a call is answered with when its target is the plan file (the plan changes only through pace_replan), or undefined */
  denies(plan: string, target: unknown): string | undefined
}

/** The guard of the plan files under `cwd`, for one session */
export function planGuard(cwd: string): PlanGuard {
  const at = (p: string) => resolve(cwd, p)
  let base: { path: string; text: string } | null = null
  return {
    begin(plan) {
      base = null
      if (!isJsonPlan(plan)) return
      let text = ''
      try { text = readFileSync(at(plan), 'utf8') } catch { /* a plan that is not there reads as empty, as everywhere */ }
      base = { path: at(plan), text }
    },
    wrote(path, text) {
      if (base && at(path) === base.path) base = { ...base, text }
    },
    baseline(plan) {
      return base && base.path === at(plan) ? base.text : undefined
    },
    async end(plan) {
      const b = base
      if (!b || b.path !== at(plan)) return undefined
      base = null
      return guardPlanText({ read: p => readFile(at(p), 'utf8'), write: (p, text) => writeFile(at(p), text) }, plan, b.text)
    },
    denies(plan, target) {
      return isJsonPlan(plan) && typeof target === 'string' && at(target) === at(plan) ? planEditDenied(plan) : undefined
    },
  }
}
