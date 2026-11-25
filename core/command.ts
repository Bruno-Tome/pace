// `/pace` and its arguments, read once for every host: what is asked, with its defaults, or why it cannot be read.
// Each host carries the command out its own way, or says it cannot. Pure.

import type { PaceWarmMode } from '../types'

/** The plan auto mode and ultra pace work through when none is named */
export const DEFAULT_PLAN = 'ROADMAP.md'
/** Turns an auto run takes before it stops to ask, and an ultra run */
export const AUTO_TURNS = 40
export const ULTRA_TURNS = 80

export const USAGE = 'split | pane | window | band | fleet | activity | refresh | status | timeline | close | on | off | auto [plan] [turns] | auto off | auto resume | auto burst [off] | auto ignore <model> [off] | ultra [plan] [turns] [floor..ceiling] | ultra off | ultra resume | ultra preview | plan [file] [file] | hide | show | line on | line off | warm compact | warm ping | warm off | say <agent|all> <text> | task <agent|role> <brief> | approve <spawn> | deny <spawn>'

/** Where a view opens: '' for the host's own choice */
export type ViewWhere = '' | 'split' | 'pane' | 'window' | 'band' | 'fleet' | 'activity'

/** What `/pace` asks for */
export type PaceCommand =
  | { kind: 'view'; where: ViewWhere }
  | { kind: 'refresh' | 'timeline' | 'close' | 'resume' | 'preview' | 'status' }
  | { kind: 'onPace'; on: boolean }
  | { kind: 'band'; show: boolean }
  | { kind: 'line'; on: boolean }
  | { kind: 'warm'; mode: PaceWarmMode }
  | { kind: 'plan'; files: string[] }
  /** `turnsGiven`: the command named the turns, which override the plan file's policy; otherwise `max` is the default */
  | { kind: 'auto'; plan: string; max: number; turnsGiven?: true }
  | { kind: 'ultra'; plan: string; max: number; turnsGiven?: true; floor?: string; ceiling?: string }
  | { kind: 'stop'; ultra: boolean }
  | { kind: 'burst'; on: boolean }
  | { kind: 'ignore'; model: string; on: boolean }
  /** The person's words to the board (ADR 0031): to an agent, all or a role; and a brief for an agent or a role */
  | { kind: 'say' | 'task'; to: string; body: string }
  /** The person's answer to a spawn that waits for them */
  | { kind: 'approve' | 'deny'; spawn: string }
  | { kind: 'error'; text: string }

const VIEWS: readonly ViewWhere[] = ['', 'split', 'pane', 'window', 'band', 'fleet', 'activity']
const WARM: readonly PaceWarmMode[] = ['off', 'ping', 'compact']

/** The most turns a run may be given: a count past it is not one a person means, and Infinity would never stop */
export const MAX_TURNS = 10_000

const turns = (n: string | undefined, fallback: number) => (n ? Math.max(1, Number(n)) : fallback)
const tooMany = (n: string | undefined) => n != null && !(Number(n) <= MAX_TURNS)
const TOO_MANY = `A run takes at most ${MAX_TURNS} turns`

/**
 * The words a person types after `auto` or `ultra` that are not a plan file: on, off, resume, burst, ignore and status,
 * and ultra pace's preview. Where one means something it is read as that; anywhere else it is a usage error, never a
 * plan (`/pace auto on` started a run on a file named "on"). A file of that name is `./on` or `on.md`.
 */
const KEYWORDS: Record<'auto' | 'ultra', readonly string[]> = {
  auto: ['on', 'off', 'resume', 'burst', 'ignore', 'status'],
  ultra: ['on', 'off', 'resume', 'burst', 'ignore', 'status', 'preview'],
}

/** The keyword a command's first word is, case aside; undefined for a plan file */
const keywordIn = (mode: 'auto' | 'ultra', rest: string): string | undefined => {
  const first = rest.split(' ')[0]!.toLowerCase()
  return KEYWORDS[mode].includes(first) ? first : undefined
}

const AUTO_USAGE = 'Use /pace auto [plan file] [turns], /pace auto off or /pace auto resume'
const ULTRA_USAGE = 'Use /pace ultra [plan file] [turns] [floor..ceiling], /pace ultra off or /pace ultra resume'
const IGNORE_USAGE = 'Use /pace auto ignore <model> [off]'
const SAY_USAGE = 'Use /pace say <agent|all|role:name> <text>'
const TASK_USAGE = 'Use /pace task <agent|role> <brief>'

/** `approve <spawn>` and `deny <spawn>`: the one word after it is the spawn's id; whether it waits for the person is the board's to say */
function answerOf(kind: 'approve' | 'deny', rest: string): PaceCommand {
  return /^\S+$/.test(rest) ? { kind, spawn: rest } : { kind: 'error', text: `Use /pace ${kind} <spawn>` }
}

/** `say <to> <words>` and `task <to> <brief>`: who it is for is the first word and the rest is what is said, which keeps its case and its words; whether `to` is an agent, all or a role the board says */
function toBoard(kind: 'say' | 'task', rest: string): PaceCommand {
  const m = /^(\S+)\s+(\S[\s\S]*)$/.exec(rest)
  // the lines and their indentation stay; only runs of blanks inside a line are one
  return m ? { kind, to: m[1]!, body: m[2]!.trim().replace(/(\S)[ \t]{2,}/g, '$1 ') } : { kind: 'error', text: kind === 'say' ? SAY_USAGE : TASK_USAGE }
}

const keywordError = (mode: 'auto' | 'ultra', word: string): PaceCommand => ({
  kind: 'error',
  text: `"${word}" is a keyword, not a plan file. ${word === 'status' ? 'Use /pace status to see where the run is. ' : ''}${mode === 'auto' ? AUTO_USAGE : ULTRA_USAGE}; /pace auto burst [off] sets burst and /pace auto ignore <model> [off] ignores a model's week, ultra pace's runs too; a file of that name is ./${word}`,
})

/** `ignore <model> [on|off]`: the model in lower case, a family (`fable`) or an id; the run's, so the same under ultra pace */
function ignoreOf(arg: string): PaceCommand {
  const m = /^ignore ([\w.-]+)(?: (on|off))?$/.exec(arg)
  if (!m || m[1] === 'on' || m[1] === 'off') return { kind: 'error', text: IGNORE_USAGE }
  return { kind: 'ignore', model: m[1]!, on: m[2] !== 'off' }
}

function autoOf(rest: string): PaceCommand {
  const arg = rest.toLowerCase()
  if (arg === 'off') return { kind: 'stop', ultra: false }
  if (arg === 'resume') return { kind: 'resume' }
  if (/^burst( on| off)?$/.test(arg)) return { kind: 'burst', on: !arg.endsWith('off') }
  if (arg === 'ignore' || arg.startsWith('ignore ')) return ignoreOf(arg)
  const word = keywordIn('auto', rest)
  if (word) return keywordError('auto', word)
  const m = /^(\S+)(?:\s+(\d+))?$/.exec(rest || DEFAULT_PLAN)
  if (!m) return { kind: 'error', text: AUTO_USAGE }
  if (tooMany(m[2])) return { kind: 'error', text: TOO_MANY }
  return { kind: 'auto', plan: m[1]!, max: turns(m[2], AUTO_TURNS), ...(m[2] ? { turnsGiven: true as const } : {}) }
}

function ultraOf(rest: string): PaceCommand {
  const arg = rest.toLowerCase()
  if (arg === 'off') return { kind: 'stop', ultra: true }
  if (arg === 'resume') return { kind: 'resume' }
  if (arg === 'preview') return { kind: 'preview' }
  const word = keywordIn('ultra', rest)
  if (word) return keywordError('ultra', word)
  const m = /^(\S+)?(?:\s+(\d+))?(?:\s+([\w.-]+)\.\.([\w.-]+))?$/.exec(rest)
  if (!m) return { kind: 'error', text: ULTRA_USAGE }
  if (tooMany(m[2])) return { kind: 'error', text: TOO_MANY }
  return { kind: 'ultra', plan: m[1] ?? DEFAULT_PLAN, max: turns(m[2], ULTRA_TURNS), ...(m[2] ? { turnsGiven: true as const } : {}), ...(m[3] ? { floor: m[3], ceiling: m[4]! } : {}) }
}

/** What `/pace <args>` asks for; an error that says what it takes when it cannot be read */
export function commandOf(args: string): PaceCommand {
  const text = args.trim()
  const raw = text.replace(/\s+/g, ' ')
  const arg = raw.toLowerCase()
  if (VIEWS.includes(arg as ViewWhere)) return { kind: 'view', where: arg as ViewWhere }
  if (arg === 'refresh' || arg === 'timeline' || arg === 'close' || arg === 'status') return { kind: arg }
  if (arg === 'on' || arg === 'off') return { kind: 'onPace', on: arg === 'on' }
  if (arg === 'show' || arg === 'hide') return { kind: 'band', show: arg === 'show' }
  if (arg === 'line on' || arg === 'line off') return { kind: 'line', on: arg === 'line on' }
  if (arg.startsWith('warm ')) {
    const mode = arg.slice(5) as PaceWarmMode
    return WARM.includes(mode) ? { kind: 'warm', mode } : { kind: 'error', text: 'Use /pace warm compact, ping or off' }
  }
  if (arg === 'plan' || arg.startsWith('plan ')) return { kind: 'plan', files: raw.split(' ').slice(1, 3) }
  if (arg === 'auto' || arg.startsWith('auto ')) return autoOf(raw.slice(4).trim())
  if (arg === 'ultra' || arg.startsWith('ultra ')) return ultraOf(raw.slice(5).trim())
  if (arg === 'say' || arg.startsWith('say ')) return toBoard('say', text.slice(4).trim())
  if (arg === 'task' || arg.startsWith('task ')) return toBoard('task', text.slice(5).trim())
  if (arg === 'approve' || arg.startsWith('approve ')) return answerOf('approve', text.slice(8).trim())
  if (arg === 'deny' || arg.startsWith('deny ')) return answerOf('deny', text.slice(4).trim())
  return { kind: 'error', text: `Unknown argument "${arg}": use ${USAGE}` }
}

/** The arguments of a prompt that is `/pace` or `$pace` (a skill by name), alone or with any; null for any other prompt */
export function paceArgsOf(prompt: string): string | null {
  const m = /^[/$]pace(?:\s+([\s\S]*))?$/.exec(prompt.trim())
  return m ? (m[1] ?? '').trim() : null
}
