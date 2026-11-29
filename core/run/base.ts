// The run's constants and its smallest moves: the idle run, whether one is live, a toast, a field dropped. Split from core/run.ts (the audit's refactor); core/run.ts re-exports it.

import { isJsonPlan } from '../paths.ts'
import type { Run, Effect } from '../run.ts'

/** Failed checks in a row, and reviews in a row with no new step done, before an ultra pace run stops */
export const WAIT_CHECK = 15 * 60_000

/** How long pace waits on subagents out on a fan-out before checking in, in case one hung without reporting */
export const FANOUT_CHECK = 15 * 60_000

export const CHECK_FAILS = 3

export const QUIET_REVIEWS = 3

/** How long a turn that ended on an error waits before it is sent again */
export const BACK_OFF = 30_000

export const modeName = (m: Run['mode']) => (m === 'ultra' ? 'Ultra pace' : 'Auto mode')

/** What a start says: what it stopped of the other mode, and what the run does and costs */
export const startText = (m: Run['mode'], plan: string, stopped?: Run['mode']) =>
  (stopped ? modeName(stopped) + ' stopped. ' : '') + (m === 'ultra'
    ? 'Ultra pace on: works toward the goal in ' + plan + ' on its own and spends quota while you are away. /pace ultra off stops it.'
    : 'Auto mode on: works through ' + plan + ' on its own and spends quota while you are away. /pace auto off stops it.')

/** No run */
export const idle = (): Run => ({ v: 1, mode: 'auto', plan: '', phase: 'idle', turns: 0, max: 0, turn: null, sent: false, ticked: false, stalls: 0, wait: null, waitSeq: 0, wake: null, block: null, check: null, reviews: 0, done: 0 })

export const live = (s: Run) => s.phase !== 'idle' && s.phase !== 'done'

export const toast = (text: string): Effect => ({ kind: 'toast', text })

export const drop = (s: Run, ...keys: (keyof Run)[]): Run => { const n = { ...s }; for (const k of keys) delete n[k]; return n }

export const NUDGE = (plan: string) => 'Say what you did with a pace tool: pace_step_done for a step you finished, pace_wait to wait on something, pace_block if you need the user, pace_replan if the plan is wrong. Then continue with the next unfinished step of ' + plan + '.'

export const REVIEW = (plan: string, due?: { reason: string; tail?: string }) => 'Review the plan in ' + plan + ' against its goal: ' + (isJsonPlan(plan) ? 'change the steps with pace_replan (add, split, drop or reorder them) and say why in its why.' : 'add, split, drop or reorder steps, and log each change.') + (due ? ' ' + due.reason + '.' + (due.tail ? '\n' + due.tail : '') : '') + ' Then continue with the next unfinished step.'
