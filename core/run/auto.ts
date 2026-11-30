// Auto mode and on pace mode, as decisions. Pure; times in ms.
//
// Auto mode works through a plan with no one at the keyboard: after each turn it continues with the next step,
// hands off to a fresh context when this one is heavy, holds while a quota is gassed out or the rate would gas one
// out, waits without prompting while Claude waits on background work or its turns stop making progress, and stops
// when the plan is done or blocked. On pace mode keeps a long-running session's context and cache
// in shape: it compacts a heavy context while the cache is warm, keeps an idle cache from lapsing, and thinks one
// effort level lighter while the rate would run a quota out.

import type { PaceAuto } from '../../types'
import { HEAVY } from '../pacing/onpace.ts'
import { HANDOFF_FILE } from '../paths.ts'
import type { Room, RoomRun } from '../pacing/throttle.ts'

export { HANDOFF_FILE }

const MIN = 60_000

/** A cold context this large costs more to read again than a handoff costs to start over */
const COLD_LARGE = 100_000
/** Turns in a row without progress before auto mode stops prompting */
export const STALL_LIMIT = 2
/** The first wait after turns stop making progress, doubled each time after, up to the cap */
const STALL_WAIT = 5 * MIN
const STALL_WAIT_MAX = 30 * MIN

/** `goal` and `replan` are ultra pace's: the goal claimed, a review asked for; auto mode reads them as `next` */
export type Marker = { kind: 'next' | 'done' | 'blocked' | 'waiting' | 'goal' | 'replan'; reason?: string }

/**
 * How the turn says it ended: its last `PACE:` line. With none, a turn that ends on a question is waiting on the
 * user, who is away: blocked, the question its reason. Any other is `next`.
 */
export function markerOf(answer: string): Marker {
  const lines = [...answer.matchAll(/^PACE: (NEXT|DONE|BLOCKED|WAITING|GOAL|REPLAN)\b[ \t]*(.*)$/gm)]
  const m = lines[lines.length - 1]
  if (!m) {
    const last = answer.trim().split('\n').pop()!.trim()
    return last.endsWith('?') ? { kind: 'blocked', reason: `Claude is waiting on you: ${last}` } : { kind: 'next' }
  }
  const kind = m[1]!.toLowerCase() as Marker['kind']
  return (kind === 'blocked' || kind === 'waiting' || kind === 'replan') && m[2] ? { kind, reason: m[2].trim() } : { kind }
}

/** How long to wait after `stalls` turns in a row without progress: 5 minutes, doubling, at most half an hour */
export const stallWait = (stalls: number) => Math.min(STALL_WAIT_MAX, STALL_WAIT * 2 ** (stalls - STALL_LIMIT))

/** The run told to ignore, or to count again, a model's own week: the model in lower case, listed once, the list left out when empty */
export function withIgnore(a: PaceAuto, model: string, on: boolean): PaceAuto {
  const name = model.toLowerCase()
  const { ignore: was = [], ...rest } = a
  const ignore = on ? [...new Set([...was, name])] : was.filter(m => m !== name)
  return ignore.length ? { ...rest, ignore } : rest
}

/** What `/pace auto ignore <model> [off]` tells the person, in the toast every host shows */
export const ignoreText = (model: string, on: boolean): string => {
  const name = model.toLowerCase()
  return on
    ? `The run ignores the ${name} week: auto mode and ultra pace decide without it. /pace auto ignore ${name} off puts it back`
    : `The run counts the ${name} week again`
}

/**
 * What a run tells the meter about itself: its `burst` and the weeks it `ignore`s, and, under ultra pace, the bounds (and a
 * ladder) its gear ranges within. The one way the driver asks the meter for a room.
 */
export const roomRunOf = (auto: PaceAuto, gear?: RoomRun['gear']): RoomRun => ({
  ...(auto.burst ? { burst: true } : {}), ...(auto.ignore ? { ignore: auto.ignore } : {}), ...(gear ? { gear } : {}),
})

export const startPrompt = (plan: string) =>
  `Work through the plan in ${plan}, one step per turn, following pace's auto mode instructions. Start with its first unfinished step.`

/** Whether the context is heavy, or cold and large enough, that a fresh start with a handoff beats continuing */
export const needsHandoff = (room: Room): boolean => {
  const c = room.cache
  return !!c && (room.fill >= HEAVY || (c.secondsLeft === 0 && c.tokens >= COLD_LARGE))
}

export const continueWith = (plan: string, notes: string) => `Continue with the next unfinished step of ${plan}.${notes}`

export const handoffWith = (plan: string, notes: string) =>
  `Resume the plan in ${plan} from ${HANDOFF_FILE}: it says what is done, what is next and what you need to know. Then continue with the next unfinished step.${notes}`

/** Auto mode's instructions, a system-prompt section while it runs: fixed text, so the prompt cache keeps it */
export function protocol(): string {
  return [
    '# Auto mode (pace)',
    'You are working through a plan with no one at the keyboard. pace sends the next prompt after each turn, and you tell it where the run stands with its tools.',
    '- Do one step of the plan per turn, then stop. When a step holds, call `pace_step_done` with the step and the evidence: pace records it, so do not edit the steps in the plan file or .pace/run.json yourself.',
    '- Never wait for the user. Where you would ask, take the recommended option and say which you took, except on merging, secrets, credentials and protected files, and on what the plan lists in `neverAnswer`: those are the user\'s, pace declines the question, and you give the user a task for it and keep working.',
    "- Calls to pace's tools may share one script: they apply in order, and a repeated call changes nothing. No tool blocks.",
    "- Waiting on something outside this conversation (a build, CI, a process, a file, a subagent, the user): call `pace_wait` with what to wait on and a maximum, then end the turn; pace wakes you when it clears. Never wait with a script's `sleep` or a polling loop.",
    "- When you hand the user a task or need their feedback (a decision only they can make, a credential, an action on their machine or an account), give them the task and call `pace_block` with its id: pace sends nothing until they answer. Never end a turn on a question.",
    '- `pace_room` says what the quotas leave: the headroom, the gear, how many subagents may run, a hold. Call it before you fan out subagents or start a long job.',
    `- Before ending each turn, update ${HANDOFF_FILE}: what is done, what is next, and the facts a fresh session needs (files, commands, decisions). pace may clear the context and resume from it.`,
    '- Use subagents for work that does not need the main thread: searches, reading many files, mechanical edits, test runs. Give them a lighter model (haiku for search and reads, sonnet for routine edits) and keep the main thread for decisions.',
    '- When the plan is finished, or before calling `pace_block` and stopping, write a closing report for the user, who was away, under these headings: **What got done** (each step finished this run, one line each); **Why it stopped** (the plan is finished, or what blocks it); **What needs you** (each thing only the user can do, with its reason and its urgency: blocking, soon or whenever, most urgent first; "Nothing" when there is none); **How to do it** (the exact steps or commands for each); **The plan now** (the plan file\'s checklist as it stands after this run, ticked and unticked).',
    "- The `PACE:` last lines (`NEXT`, `WAITING <what>`, `DONE`, `BLOCKED <reason>`) are a deprecated fallback that still works when you cannot call a tool; with a tool call, do not add one. `PACE: DONE` ends the run once the closing report is written; before `PACE: DONE` or `PACE: BLOCKED`, write that report.",
  ].join('\n')
}

/** What pace never answers for the user, whatever the plan says: a question on one of these is theirs to settle */
export const NEVER_AUTO_ANSWER = ['merge', 'secret', 'credential', 'protected file'] as const

/** A topic's words as a pattern: each word and the forms of it (merge: merges, merged, merging), together and in order */
const topicPattern = (topic: string): RegExp => {
  const stem = (w: string) => (w.length > 3 ? w.replace(/s$/, '').replace(/e$/, '') : w)
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`\\b${topic.trim().split(/\s+/).map(w => `${esc(stem(w))}\\w*`).join('\\s+')}`, 'i')
}

type Asked = { question: string; header?: string; options?: readonly { label?: string; description?: string }[] }

/**
 * The topic, of those pace never answers (`NEVER_AUTO_ANSWER` and the plan's own `extra`), that the first question
 * touching one is about, in its text, header or options; undefined when none does
 */
export function askedAbout(questions: readonly Asked[], extra: readonly string[] = []): string | undefined {
  const topics = [...NEVER_AUTO_ANSWER, ...extra].map(t => [t, topicPattern(t)] as const)
  for (const q of questions) {
    const text = [q.question, q.header ?? '', ...(q.options ?? []).flatMap(o => [o.label ?? '', o.description ?? ''])].join('\n')
    const hit = topics.find(([, rx]) => rx.test(text))
    if (hit) return hit[0]
  }
  return undefined
}

/** What pace tells Claude when it declines to answer a question on `topic` */
export const neverAnswerMessage = (topic: string) =>
  `pace does not answer questions about ${topic}: it is the user's to decide. Give the user a task for it (a task in human-in-the-loop, or a line in the plan) and keep working on what does not wait on it; call pace_block with the task's id only when nothing else is left.`

type Question = { question: string; header?: string; kind?: string; multiSelect?: boolean; options: readonly { label: string }[]; min?: number; max?: number; defaultValue?: number }

/** Answers to `AskUserQuestion` for auto mode: the option marked `(Recommended)`, else the first */
export function answerQuestions(questions: readonly Question[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const q of questions) {
    if (q.kind === 'number') out[q.question] = String(q.defaultValue ?? q.min ?? 0)
    else if (q.kind === 'text' || !q.options.length) out[q.question] = 'Use your judgment and take the recommended approach.'
    else out[q.question] = (q.options.find(o => /\(recommended\)/i.test(o.label)) ?? q.options[0]!).label
  }
  return out
}

