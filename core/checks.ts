// What a run owes its checks: a Check is data that pace runs, and `checkOf` says, from what each check last did and where the plan
// stands, which to start, which to stop, which result stands, and whether the goal's checks are all passed. Pure; times in ms.

import type { PaceCheckResult, PaceCheckRun, PaceCheckState } from '../types'
import { formatDuration } from './format.ts'

/** The most minutes a Check may run */
export const MAX_TIMEOUT_MINUTES = 60
/** The most times a Check is run again at once after a fail */
export const MAX_RETRIES = 3
/** Lines of a Check's output the next prompt carries */
export const TAIL_LINES = 40
/** Unstarted results in a row after which nothing more is learned by trying */
export const UNSTARTED_LIMIT = 2

/** What a Check runs: an argv, or a shell line */
export type CheckCommand = { argv: string[] } | { shell: string }

/** A Check: data in the plan, run by pace and judged by pace */
export type Check = {
  id: string
  command: CheckCommand
  /** a folder in the worktree; null: the worktree */
  cwd: string | null
  timeoutMinutes: number
  /** names of the environment the Check may see, never values */
  env: string[]
  /** a pass is this exit and, when given, output holding this word */
  pass: { exit: number; contains: string | null }
  gate: 'goal' | 'step' | 'none'
  when: 'last-step' | 'each-step' | 'review' | 'manual'
  retries: number
}

/** How a run of a Check ended: it passed, failed, outlasted its limit, or could not start */
export type CheckResult = PaceCheckResult

/** The last run of a Check, with the plan as it stood when the run started */
export type CheckRun = PaceCheckRun

/** A Check's state in the run: its last run, the one under way, and how many runs ended as the last did in a row */
export type CheckState = PaceCheckState

/** Where the plan and the run stand, for every check */
export type ChecksState = {
  revision: number
  /** steps ticked, reopened or dropped so far: any change to the work bumps it */
  ticks: number
  allDone: boolean
  /** a review is starting */
  reviewing: boolean
  /** ids asked for now, by `pace_check` or `pace_goal` */
  asked: string[]
  /** fails in a row (and timeouts in a row) that park the run */
  failLimit: number
  checks: Record<string, CheckState>
}

/** What stands for one check */
export type CheckVerdict =
  | { id: string; kind: 'idle' }
  | { id: string; kind: 'start'; why: 'due' | 'stale' | 'retry' | 'asked' }
  | { id: string; kind: 'running'; overdue: boolean; outdated: boolean }
  | { id: string; kind: 'pass' }
  | { id: string; kind: 'stale' }
  | { id: string; kind: 'fail'; tail: string }
  | { id: string; kind: 'timeout' }
  | { id: string; kind: 'unstarted'; why: string }
  | { id: string; kind: 'parked'; why: string }

/** What the run owes: a verdict for each check, the ids to start and to stop, whether the goal holds, and why the run is parked */
export type Owed = { verdicts: CheckVerdict[]; start: string[]; stop: string[]; done: boolean; parked: string | null }

/** A Check from the plan's `Check:` line: a shell line that gates the goal, run when the last step is done, with the limit the plan gave */
export const lineCheck = (shell: string, timeoutMinutes: number): Check => ({
  id: 'goal', command: { shell }, cwd: null, timeoutMinutes, env: [], pass: { exit: 0, contains: null }, gate: 'goal', when: 'last-step', retries: 0,
})

/** The attempt a run of a Check that has just ended was: the one after a failed run of the same plan while retries are left, else the first of a round */
export function attemptOf(c: Check, last: CheckRun | null | undefined, revision: number, ticks: number): number {
  return last && last.result === 'fail' && last.attempt <= c.retries && last.revision === revision && last.ticks === ticks ? last.attempt + 1 : 1
}

/**
 * A Check's state once a run of it has ended: the run is its last, and the streak is how many in a row ended as it did. A failed attempt with retries to go leaves its round
 * open, so the failure is counted when the round ends: the streak counts rounds, not attempts.
 */
export function recordRun(st: CheckState | undefined, run: CheckRun, retries = 0): CheckState {
  const runs = (st?.runs ?? 0) + 1
  if (run.result === 'fail' && run.attempt <= retries) return { last: run, running: null, runs, streak: st?.last?.result === 'fail' ? st.streak : 0 }
  const same = st?.last?.result === run.result
  return { last: run, running: null, runs, streak: same ? st!.streak + 1 : 1 }
}

/** What a streak of one result says, in the run's words: `failed 3 times in a row` */
export function streakText(result: CheckResult, n: number): string {
  const what = result === 'fail' ? 'failed' : result === 'timeout' ? 'timed out' : result === 'unstarted' ? 'could not start' : 'passed'
  return what + ' ' + n + ' times in a row'
}

/** A Check's command as a person reads it: its shell line as it is, or its argv with a word that has a space or a quote in it in double quotes (for reading: nothing runs this text) */
export const commandText = (c: Check): string => ('shell' in c.command ? c.command.shell : c.command.argv.map(w => (/^[\w@%+=:,./-]+$/.test(w) ? w : JSON.stringify(w))).join(' '))

const WHEN: Record<Check['when'], string> = { 'last-step': 'last step', 'each-step': 'each step', review: 'review', manual: 'when asked' }

/** The checks a run will run, named for the answer to `/pace auto` and `/pace ultra`: the `Check:` line as it always was, else each check with when it runs; empty when there are none */
export function namedChecks(checks: readonly Check[]): string {
  const only = checks[0]
  if (!only) return ''
  if (checks.length === 1 && only.id === 'goal' && only.gate === 'goal' && only.when === 'last-step') return 'Check: ' + commandText(only)
  return 'Checks: ' + checks.map(c => c.id + ': ' + commandText(c) + (c.when === 'last-step' ? '' : ' (' + WHEN[c.when] + ')')).join('; ')
}

const ENDED: Record<CheckResult, string> = { pass: 'passed', fail: 'failed', timeout: 'timed out', unstarted: 'could not start' }

/**
 * What each Check's last run left, by id, in words for `/pace status`, the timeline and the closing report: how it ended (a streak of failures
 * with how many), or that it is running and for how long, with what it last did. A check that never ran is not said; `bad` is a last result that is no pass
 */
export function seenChecks(checks: Record<string, PaceCheckState> | undefined, now: number): { id: string; text: string; bad: boolean }[] {
  return Object.entries(checks ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([id, st]) => {
    if (st.running) {
      const howLong = formatDuration(Math.max(0, (now - st.running.startedAt) / 1000))
      return [{ id, text: 'running ' + howLong + (st.last ? ' (last: ' + ENDED[st.last.result] + ')' : ''), bad: false }]
    }
    if (!st.last) return []
    const text = st.last.result !== 'pass' && st.streak > 1 ? ENDED[st.last.result] + ' ' + st.streak + '× in a row' : ENDED[st.last.result]
    return [{ id, text, bad: st.last.result !== 'pass' }]
  })
}

/** The last lines of a Check's output: what the next prompt carries */
export function tailOf(output: string): string {
  return output.trim().split('\n').slice(-TAIL_LINES).join('\n')
}

const NEVER: CheckState = { last: null, running: null, runs: 0, streak: 0 }

/** Whether a run started on the plan as it stands now */
const isCurrent = (r: { revision: number; ticks: number }, s: ChecksState): boolean => r.revision === s.revision && r.ticks === s.ticks

/** Whether a check's own trigger has come: the last step, a tick it has not seen, a review */
function isDue(c: Check, s: ChecksState, last: CheckRun | null): boolean {
  if (c.when === 'last-step') return s.allDone
  if (c.when === 'each-step') return s.ticks > 0 && !(last && isCurrent(last, s))
  if (c.when === 'review') return s.reviewing
  return false
}

/** Why the run is parked on this check, or null: it failed or timed out failLimit times in a row, or could not start twice */
function parkedWhy(c: Check, st: CheckState, s: ChecksState): string | null {
  const last = st.last
  if (!last) return null
  if ((last.result === 'fail' || last.result === 'timeout') && st.streak >= s.failLimit) return 'the check ' + c.id + ' ' + streakText(last.result, st.streak)
  if (last.result === 'unstarted' && st.streak >= UNSTARTED_LIMIT) return 'the check ' + c.id + ' ' + streakText(last.result, st.streak) + ': ' + last.output
  return null
}

/** What stands for one check, from its state and the plan's */
function verdictOf(c: Check, st: CheckState, s: ChecksState, now: number): CheckVerdict {
  const id = c.id
  const asked = s.asked.includes(id)
  if (st.running) {
    return { id, kind: 'running', overdue: now - st.running.startedAt > c.timeoutMinutes * 60_000, outdated: !isCurrent(st.running, s) }
  }
  const last = st.last
  const why = parkedWhy(c, st, s)
  // Asking for a check lifts the park: the next fail in a row parks it again
  if (why && !asked) return { id, kind: 'parked', why }
  if (last && isCurrent(last, s)) {
    if (last.result === 'pass') return { id, kind: 'pass' }
    if (asked) return { id, kind: 'start', why: 'asked' }
    if (last.result === 'fail') return last.attempt <= c.retries ? { id, kind: 'start', why: 'retry' } : { id, kind: 'fail', tail: tailOf(last.output) }
    if (last.result === 'timeout') return { id, kind: 'timeout' }
    return { id, kind: 'unstarted', why: last.output }
  }
  const stale = last?.result === 'pass'
  if (isDue(c, s, last)) return { id, kind: 'start', why: stale ? 'stale' : 'due' }
  if (asked) return { id, kind: 'start', why: 'asked' }
  return stale ? { id, kind: 'stale' } : { id, kind: 'idle' }
}

/** What a run owes its checks: a verdict for each, the ids to start and to stop, whether the goal holds and why the run is parked */
export function checkOf(checks: Check[], state: ChecksState, now: number): Owed {
  const verdicts = checks.map(c => verdictOf(c, state.checks[c.id] ?? NEVER, state, now))
  const goals = checks.filter(c => c.gate === 'goal').map(c => c.id)
  const parked = verdicts.find((v): v is Extract<CheckVerdict, { kind: 'parked' }> => v.kind === 'parked')
  return {
    verdicts,
    start: verdicts.filter(v => v.kind === 'start').map(v => v.id),
    stop: verdicts.filter(v => v.kind === 'running' && v.overdue).map(v => v.id),
    done: state.allDone && goals.length > 0 && goals.every(id => verdicts.some(v => v.id === id && v.kind === 'pass')),
    parked: parked?.why ?? null,
  }
}

