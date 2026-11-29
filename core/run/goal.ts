// The Checks of a run: which gate a step or the goal, when they start, what they owe, and the progress a plan shows. Split from core/run.ts (the audit's refactor); core/run.ts re-exports it.

import { checkMinutes, type Step } from '../plan.ts'
import { checkOf, lineCheck, seenChecks, type Check, type CheckRun, type ChecksState, type Owed } from '../checks.ts'
import { CHECK_FAILS, toast, drop } from './base.ts'
import type { Run, Effect } from '../run.ts'

/** The goal's Check as the run captured it: the plan's `Check:` line and its limit; null when there is none */
export const isGoalCheck = (c: Check): boolean => c.gate === 'goal' && c.when === 'last-step'

export const goalCheck = (s: Run): Check | null => (s.planChecks ?? []).find(isGoalCheck) ?? (s.ultra?.check ? lineCheck(s.ultra.check, checkMinutes(s.ultra.checkTimeout)) : null)

/**
 * Where the plan stands for `checkOf`: its revision and its ticks (a step ticked, reopened or dropped makes a pass stale: a host that counts them says so, and the count of steps done stands in for
 * a Markdown plan, which does not); a claim or a Check that ended says the steps are done on a Markdown plan, since the plan's own Check is what says the goal holds, whatever steps are left (ADR 0028),
 * and on a plan file a run is done only with every step, as its run file says (the caller says whether they are)
 */
export const checksAt = (s: Run, revision: number, asked: string[], ticks = s.done, allDone = true): ChecksState => ({ revision, ticks, allDone, reviewing: false, asked, failLimit: s.policy?.checkFailLimit ?? CHECK_FAILS, checks: s.checks ?? {} })

/** The Check to run for `id` (the goal's when none is named): the goal's as the run captured it, or one of the plan's other checks as data; null when the run has no such check */
export function checkOfRun(s: Run, id?: string): Check | null {
  const goal = goalCheck(s)
  if (id === undefined || id === goal?.id) return goal
  return (s.planChecks ?? []).find(c => c.id === id) ?? null
}

/** The goal's Check, when pace is the one that starts it on the last tick (`finish` is pace's unless the run asks the model to claim the goal) */
export const finishCheck = (s: Run): Check | null => (s.ultra && s.ultra.finish !== 'model' ? goalCheck(s) : null)

/**
 * Whether pace starts the goal's Check now: the last step is ticked, which asks for it, so not while one runs or once it passed on this very plan.
 * A failure of the plan as it stands does not stop it: the step was ticked again, and that is new work
 */
export const startsAtLastTick = (s: Run, revision: number, ticks: number, at: number): boolean => {
  const check = finishCheck(s)
  return !!check && !s.check && checkOf([check], checksAt(s, revision, [check.id], ticks), at).start.length > 0
}

/** How many of the plan's steps are done */
export const doneOf = (steps: readonly Step[]): number => steps.filter(x => x.state === 'done').length

/** Where the plan stands: how many steps are done, of how many, and the first that is not (none when all are) */
export const progressOf = (steps: readonly Step[]): Pick<Run, 'done' | 'total' | 'step'> => {
  const next = steps.find(x => x.state !== 'done')
  return { done: doneOf(steps), ...(steps.length ? { total: steps.length } : {}), ...(next ? { step: next.text } : {}) }
}

/** The run with the plan's progress as it is now: a step under way that is no longer one is dropped, not left, and a plan with no steps has no total */
export const withProgress = (s: Run, p: Pick<Run, 'done' | 'total' | 'step'>): Run => ({ ...drop(s, 'step', 'total'), ...p })

/** Starts a Check: its effect, and the run noting it under way and since when; `probe`: the model asked for it (`pace_check`), so its end only wakes the session */
export function startCheck(s: Run, fx: Effect[], check: Check, revision: number, ticks: number, at: number, probe = false): Run {
  fx.push({ kind: 'check', revision })
  const prev = s.checks?.[check.id] ?? { last: null, running: null, runs: 0, streak: 0 }
  return { ...s, check: { revision, ...(probe ? { probe: true as const } : {}) }, checks: { ...s.checks, [check.id]: { ...prev, running: { startedAt: at, revision, ticks } } } }
}

/** Whether the one Check asked about failed an attempt with retries left, so it starts again at once */
export const retries = (owed: Owed): boolean => owed.verdicts.some(v => v.kind === 'start' && v.why === 'retry')

/** What the run says when a failed Check starts again: which attempt of how many */
export const retryToast = (c: Check, last: CheckRun): Effect => toast('The check ' + c.id + ' failed: running it again (attempt ' + (last.attempt + 1) + ' of ' + (c.retries + 1) + ')')

/** The plan's checks other than the goal's, which run by id as their moment comes (core/checks.ts says when) */
export const extrasOf = (s: Run): Check[] => { const goal = goalCheck(s)?.id; return (s.planChecks ?? []).filter(c => c.id !== goal) }

/**
 * Whether every plan check other than the goal's that gates the goal has passed on the plan as it stands: the run ends only then, as its run file says (one that has not run, is running, failed or
 * ran on a plan that has changed since has not passed)
 */
export const otherGoalsPass = (s: Run, revision: number, ticks: number, allDone: boolean, at: number): boolean =>
  checkOf(extrasOf(s).filter(c => c.gate === 'goal'), checksAt(s, revision, [], ticks, allDone), at).verdicts.every(v => v.kind === 'pass')

/** The ids of the checks other than the goal's that are running now */
export const extrasRunning = (s: Run): string[] => { const goal = goalCheck(s)?.id; return Object.entries(s.checks ?? {}).filter(([id, st]) => st.running && id !== goal).map(([id]) => id) }

/** Whether any Check is out: the goal's, with its marker, or another's, in its state */
/** Whether a check other than the goal's that gates the goal is running: the run waits for it as it does for the goal's own, and the pass of the one that ended first wakes nobody */
export const goalExtraOut = (s: Run): boolean => extrasRunning(s).some(id => (s.planChecks ?? []).find(c => c.id === id)?.gate === 'goal')

export const checkOut = (s: Run): boolean => !!s.check || extrasRunning(s).length > 0

/** The plan's revision and ticks as the run last saw them, for a check that starts where no event carries them */
export const seenOf = (s: Run): { revision: number; ticks: number } => s.seen ?? { revision: 0, ticks: s.done }

/** Starts a Check other than the goal's: its effect, named by its id, and the run noting it under way in its own state; \`probe\`: the model asked for it, so its end only wakes the session */
export function startExtra(s: Run, fx: Effect[], check: Check, revision: number, ticks: number, at: number, probe = false): Run {
  fx.push({ kind: 'check', revision, id: check.id })
  const prev = s.checks?.[check.id] ?? { last: null, running: null, runs: 0, streak: 0 }
  return { ...s, checks: { ...s.checks, [check.id]: { ...prev, running: { startedAt: at, revision, ticks, ...(probe ? { probe: true as const } : {}) } } } }
}

/**
 * Starts the plan's other checks whose moment has come on the plan as it stands: an each-step check after a tick it has not seen, one that runs at the last step when every step is done, a review check
 * when a review is sent; a manual one never (it runs when asked). They run at once, each in its own state, and none holds the run: its end is what speaks.
 */
export function startExtras(s: Run, fx: Effect[], at: number, o: { revision: number; ticks: number; allDone: boolean; reviewing?: boolean }): Run {
  const extra = extrasOf(s)
  if (!extra.length) return s
  const owed = checkOf(extra, { ...checksAt(s, o.revision, [], o.ticks, o.allDone), reviewing: o.reviewing === true }, at)
  let n = s
  for (const id of owed.start) n = startExtra(n, fx, extra.find(c => c.id === id)!, o.revision, o.ticks, at)
  return n
}

/** How each Check ended, for the closing report: what it last did, none of it still under way */
export const endedChecks = (s: Run): string[] => seenChecks(Object.fromEntries(Object.entries(s.checks ?? {}).map(([id, st]) => [id, { ...st, running: null }])), 0).map(c => c.id + ' ' + c.text)

/** The id of the Check's next run: its runs so far, and one */
export const runIdOf = (s: Run, check: Check): string => check.id + '-' + ((s.checks?.[check.id]?.runs ?? 0) + 1)
