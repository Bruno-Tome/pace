// The seven tools a run is driven by (.agents/decisions/0027-meter-driver-tools.md), defined once for every host: names, JSON Schema
// inputs, descriptions, how a call is read and refused, how a step is named and what each tool answers. Claude Code registers them
// natively, pi from here, and the other hosts through one MCP server built from the same list. Pure; a result says what changed and
// what to do next, and a refusal says why and that nothing was changed. Versioned with PACE_API (core/api.ts): a change to a
// schema is additive, and tests/tools.test.ts pins the shapes of the version before it.

import type { CheckResult } from './checks.ts'
import type { Step } from './plan.ts'
import type { Room } from './throttle.ts'
import { describeItem, spanText, WAIT_MAX_S, WAIT_MIN_S, type WaitItem } from './waits.ts'

/** The part of JSON Schema the tools use; `oneOf` is a union told apart by its `kind` constant */
export type Schema = {
  type?: 'string' | 'integer' | 'boolean' | 'array' | 'object' | readonly ('string' | 'integer')[]
  description?: string
  enum?: readonly (string | number)[]
  const?: string
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  properties?: Record<string, Schema>
  required?: readonly string[]
  additionalProperties?: false
  items?: Schema
  oneOf?: readonly Schema[]
}

export type ToolName = 'pace_step_done' | 'pace_replan' | 'pace_room' | 'pace_wait' | 'pace_block' | 'pace_goal' | 'pace_check'

export type ToolDef = { name: ToolName; description: string; input: Schema }

/** A call that passed its schema, as the run reads it */
export type ToolCall =
  | { tool: 'pace_step_done'; step: string | number; evidence: string }
  | { tool: 'pace_replan'; why: string }
  | { tool: 'pace_room' }
  | { tool: 'pace_wait'; items: WaitItem[]; any: boolean }
  | { tool: 'pace_block'; task: string; why: string }
  | { tool: 'pace_goal'; summary: string }
  | { tool: 'pace_check'; check?: string }

/** What a tool answers the model: `ok` false for a refusal, which changed nothing */
export type ToolResult = { ok: boolean; text: string }

const text = (max: number, description: string): Schema => ({ type: 'string', minLength: 1, maxLength: max, description })
const id = (description: string): Schema => ({ type: 'string', minLength: 1, maxLength: 200, description })
const MAX: Schema = { type: 'integer', minimum: WAIT_MIN_S, maximum: WAIT_MAX_S, description: 'Seconds after which the wait is given up: from 10 to 86400 (24 hours)' }
const item = (kind: WaitItem['kind'], fields: Record<string, Schema>, description: string): Schema => ({
  type: 'object', description,
  properties: { kind: { type: 'string', const: kind }, ...fields, max: MAX },
  required: ['kind', ...Object.keys(fields).filter(k => !fields[k]!.description?.startsWith('Optional')), 'max'],
  additionalProperties: false,
})

export const TOOLS: readonly ToolDef[] = [
  {
    name: 'pace_step_done',
    description: "Mark a step of the plan done. Call it once a step's work is finished and checked, before you start the next one; pace ticks it in the plan file, so do not edit the checkbox yourself. " +
      "Name the step by its first line (safest) or by its number in the plan, counting the ticked ones too. Say in 'evidence' how you know: what you ran or read. " +
      'A step already ticked answers that and changes nothing.',
    input: {
      type: 'object',
      properties: {
        step: { type: ['string', 'integer'], description: "The step's first line, or its number (1 is the first step of the plan)" },
        evidence: text(2000, 'How you know it is done: the check you ran, the file you read'),
      },
      required: ['step', 'evidence'], additionalProperties: false,
    },
  },
  {
    name: 'pace_replan',
    description: 'Say the plan no longer fits what you found: a step is missing, wrong or too big. A review of the plan is owed when this turn is over; edit the plan then, and carry on with the step in hand until it. One line of why.',
    input: { type: 'object', properties: { why: text(2000, 'What you found, in a line') }, required: ['why'], additionalProperties: false },
  },
  {
    name: 'pace_room',
    description: 'Ask what the quotas leave this run: the headroom (push, cruise, ease or hold), the gear, how many subagents may run at once, a hold and for how long, how full the context is. Call it before you fan out subagents or start a long job. It changes nothing.',
    input: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'pace_wait',
    description: 'Wait for something outside this conversation, and end your turn: it returns at once, and pace wakes you with what cleared or timed out. ' +
      "Use it instead of a script's sleep or a polling loop, which it replaces. Name what to wait on in 'items' (a process, a PR's checks, a file, a time, a task, a subagent, a background shell, a Check), each with a 'max' in seconds after which it is given up. " +
      "It clears when all the items do, or when any does with 'any'. One wait at a time: a new call replaces the one set.",
    input: {
      type: 'object',
      properties: {
        items: {
          type: 'array', minItems: 1, maxItems: 8, description: 'What to wait on',
          items: {
            oneOf: [
              item('process', { pid: { type: 'integer', minimum: 1, description: 'The process id; it clears when the process is gone' } }, 'A process, gone'),
              item('pr', { pr: { type: 'integer', minimum: 1, description: 'The pull request number; it clears when none of its checks is pending' }, repo: { type: 'string', pattern: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$', description: 'Optional: owner/name, when it is not this repository' } }, "A pull request's checks, finished"),
              item('file', { path: { type: 'string', minLength: 1, maxLength: 4096, description: 'The file; it clears when it is there' } }, 'A file, there'),
              item('time', {}, 'A time: it clears when max seconds have passed'),
              item('task', { task: id('The id of a task the user was asked; it clears when it is answered') }, 'A task, answered'),
              item('subagent', { agent: id("The subagent's id; it clears when it reports, whatever it reports") }, 'A subagent, reported'),
              item('shell', { shell: id("The background shell's id; it clears when it finishes") }, 'A background shell, finished'),
              item('check', { check: id('Optional: the id of the check; it clears when that Check ends. Any check when left out') }, 'A Check, ended'),
            ],
          },
        },
        any: { type: 'boolean', description: 'Wake when any item clears, not all of them (default: all)' },
      },
      required: ['items'], additionalProperties: false,
    },
  },
  {
    name: 'pace_block',
    description: 'Say you cannot go on until the user acts: a task you asked them is open. Pace sends no prompt while the run is parked on it; the answer, or the next thing the user writes, lifts it. Then end your turn.',
    input: { type: 'object', properties: { task: id('The id of the task you asked'), why: text(2000, 'What you need, in a line') }, required: ['task', 'why'], additionalProperties: false },
  },
  {
    name: 'pace_goal',
    description: "Ultra pace: claim the goal is met, once every step is ticked. Say in 'summary' what holds. Pace runs the plan's Check by itself and wakes you with a pass, or with the failure's output and a review to do; do not run the Check yourself.",
    input: { type: 'object', properties: { summary: text(4000, 'What holds, and how you know') }, required: ['summary'], additionalProperties: false },
  },
  {
    name: 'pace_check',
    description: "Run the plan's Check now, without claiming the goal: it returns at once with a run id, the Check runs on pace's timer, and pace wakes you with its verdict, the exit, how long it took and the end of its output once this turn is over. " +
      'Use it to see where the goal stands before the last step. A call while one runs answers with the one under way, and a repeat with nothing changed since the last pass answers with that pass. ' +
      "Name the check by its id, or leave it out for the goal's. A failure it reports is no failure of the run's: it counts for nothing against it. Do not run the Check yourself: a script of yours is not the Check pace judges.",
    input: { type: 'object', properties: { check: id("Optional: the id of the check to run; the goal's when left out") }, additionalProperties: false },
  },
]

const NOTHING = ' Nothing was changed.'
const refused = (words: string): ToolResult => ({ ok: false, text: words + NOTHING })

/** What every tool answers while no run is on, which says how to start one */
export const NO_RUN: ToolResult = refused('No pace run is on in this session: the user starts one with /pace auto [plan file] or /pace ultra [plan file].')

const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)
const typeWords = (s: Schema): string => [s.type].flat().map(t => (/^[aeiou]/.test(t!) ? 'an ' : 'a ') + t).join(' or ')

/** What is wrong with `value` against `schema`, one sentence each; `at` names where it is, `what` what an extra field is not a field of */
function problems(schema: Schema, value: unknown, at: string, what: string): string[] {
  if (schema.oneOf) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return [at + ' must be an object']
    const kind = (value as { kind?: unknown }).kind
    const branch = schema.oneOf.find(b => b.properties?.kind?.const === kind)
    if (!branch) return [at + '.kind must be one of ' + schema.oneOf.map(b => b.properties!.kind!.const).join(', ')]
    return problems(branch, value, at, 'a ' + String(kind) + ' item')
  }
  if (schema.const !== undefined && value !== schema.const) return [at + ' must be ' + schema.const]
  const types = [schema.type ?? []].flat()
  const is = (t: string) => (t === 'integer' ? Number.isInteger(value) : t === 'array' ? Array.isArray(value) : t === 'object' ? typeof value === 'object' && value !== null && !Array.isArray(value) : typeof value === t)
  if (types.length && !types.some(is)) return [at + ' must be ' + typeWords(schema)]
  const out: string[] = []
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) out.push(at + ' must be at least ' + plural(schema.minLength, 'character'))
    if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(at + ' must be at most ' + plural(schema.maxLength, 'character'))
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) out.push(at + ' must match ' + schema.pattern)
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(at + ' must be at least ' + schema.minimum)
    if (schema.maximum !== undefined && value > schema.maximum) out.push(at + ' must be at most ' + schema.maximum)
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(at + ' must have at least ' + plural(schema.minItems, 'item'))
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(at + ' must have at most ' + plural(schema.maxItems, 'item'))
    if (schema.items) value.forEach((v, i) => out.push(...problems(schema.items!, v, at + '[' + i + ']', what)))
  }
  if (is('object') && schema.properties) {
    const o = value as Record<string, unknown>
    const label = (k: string) => (at === 'input' ? k : at + '.' + k)
    for (const k of schema.required ?? []) if (o[k] === undefined) out.push(label(k) + ' is required')
    for (const k of Object.keys(o)) {
      if (!schema.properties[k]) { if (schema.additionalProperties === false) out.push(label(k) + ' is not a field of ' + what) } else if (o[k] !== undefined) out.push(...problems(schema.properties[k]!, o[k], label(k), what))
    }
  }
  return out
}

/** The call a name and an input make, or why it is not answered: a tool pace has not, a subagent's call (only the main loop moves a run), or input the schema refuses */
export function callOf(name: string, input: unknown, agentId?: string): { call: ToolCall } | { result: ToolResult } {
  const def = TOOLS.find(t => t.name === name)
  if (!def) return { result: refused('pace has no tool "' + name + '": its tools are ' + TOOLS.map(t => t.name).join(', ') + '.') }
  if (agentId) return { result: refused("A subagent's call is not answered: report to the main conversation, which makes pace's calls, so two loops never move one run.") }
  const wrong = problems(def.input, input, 'input', def.name)
  if (wrong.length) return { result: refused(def.name + ': ' + wrong.join('; ') + '.') }
  const v = input as Record<string, any>
  switch (def.name) {
    case 'pace_step_done': return { call: { tool: def.name, step: v.step, evidence: v.evidence } }
    case 'pace_replan': return { call: { tool: def.name, why: v.why } }
    case 'pace_room': return { call: { tool: def.name } }
    case 'pace_wait': return { call: { tool: def.name, items: v.items, any: v.any === true } }
    case 'pace_block': return { call: { tool: def.name, task: v.task, why: v.why } }
    case 'pace_goal': return { call: { tool: def.name, summary: v.summary } }
    case 'pace_check': return { call: { tool: def.name, ...(v.check !== undefined ? { check: v.check } : {}) } }
  }
}

const norm = (s: string) => s.replace(/[*`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const brief = (s: string, n = 70) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const numbered = (steps: readonly Step[], at: readonly number[]) => at.map(i => (i + 1) + ': ' + brief(steps[i]!.text)).join('; ')

/**
 * The step a model names: by its number (1 is the first step, the ticked ones counted), or by its first line, whole or as the start
 * of it, without regard to case or markdown. A line two steps share is refused as ambiguous; one no step has, with the steps left.
 */
export function resolveStep(steps: readonly Step[], ref: string | number): { index: number } | { refusal: string } {
  if (steps.length === 0) return { refusal: 'The plan has no steps' }
  const n = typeof ref === 'number' ? ref : /^\s*\d+\s*$/.test(ref) ? Number(ref) : null
  if (n !== null) return n >= 1 && n <= steps.length ? { index: n - 1 } : { refusal: 'The plan has ' + plural(steps.length, 'step') + ': there is no step ' + n }
  const want = norm(String(ref))
  const all = Array.from(steps, (_s, i) => i)
  for (const hit of [(s: Step) => norm(s.text) === want, (s: Step) => want !== '' && norm(s.text).startsWith(want)]) {
    const found = all.filter(i => hit(steps[i]!))
    if (found.length === 1) return { index: found[0]! }
    if (found.length > 1) return { refusal: '"' + brief(String(ref).trim(), 60) + '" is ambiguous: it names ' + numbered(steps, found) + '. Say its first line in full, or its number' }
  }
  const left = all.filter(i => steps[i]!.state !== 'done')
  const shown = left.slice(0, 8)
  return { refusal: 'No step of the plan starts with "' + brief(String(ref).trim(), 60) + '". Not yet ticked: ' + numbered(steps, shown) + (left.length > shown.length ? '; and ' + (left.length - shown.length) + ' more' : '') }
}

const ok = (words: string): ToolResult => ({ ok: true, text: words })

/** `pace_step_done`'s answer for step `index` of `steps` as they were before it: ticked now, or already ticked and left as it was; `checking`: that was the last step and pace is starting the goal's Check */
export function stepDoneResult(steps: readonly Step[], index: number, wasDone: boolean, checking = false): ToolResult {
  const done = steps.filter(s => s.state === 'done').length + (wasDone ? 0 : 1)
  const count = done + ' of ' + plural(steps.length, 'step') + ' done'
  if (wasDone) return ok('Step ' + (index + 1) + ' is already ticked: nothing was changed. ' + count + '.')
  const next = steps.findIndex((s, i) => i !== index && s.state !== 'done')
  return ok('Ticked step ' + (index + 1) + ': ' + brief(steps[index]!.text, 80) + '. ' + count + '. ' + (next < 0 ? 'Every step is ticked.' + (checking ? " Pace now runs the plan's Check by itself and wakes you with a pass, or with the failure's output and a review to do. Do not claim the goal. End your turn." : '') : 'Next: ' + brief(steps[next]!.text, 80)))
}

export const replanResult = (): ToolResult => ok('Noted: a review of the plan is owed. It starts when this turn is over and no wait is set; until then, carry on with the step in hand.')

export function waitResult(waitId: string, items: readonly WaitItem[], any: boolean): ToolResult {
  const on = items.map(i => (i.kind === 'time' ? 'in ' + describeItem(i) : describeItem(i) + ' (up to ' + spanText(i.max) + ')')).join(', ')
  return ok('Waiting (' + waitId + ') on ' + on + '; woken when ' + (any ? 'any of them clears' : 'all of them clear') + ' or the maximum passes. End your turn now: pace wakes you with what happened. Do not sleep or poll.')
}

export const blockResult = (task: string, why: string): ToolResult => ok('Parked on task ' + task + ': ' + why + '. Pace sends no prompt until the user answers or writes. End your turn.')

/** What `pace_check` answers when it started the Check: the run's id, that the call returned at once and what wakes the session */
export const checkStartedResult = (runId: string): ToolResult =>
  ok("Started the Check (run " + runId + "): it runs on pace's timer and this call returns at once. Pace wakes you with its verdict, the exit, how long it took and the end of its output once this turn is over. Carry on or end your turn; do not run the Check yourself.")

/** What `pace_check` answers while a Check runs: the one under way, and that nothing was started */
export const checkRunningResult = (runId: string): ToolResult => ok('The Check is already running (run ' + runId + '): nothing was started. Pace wakes you with what it says.')

/** What `pace_check` answers when the Check already passed on the plan as it stands: that pass, and that it was not run again */
export const checkPassedResult = (id: string): ToolResult => ok('The Check ' + id + ' already passed on the plan as it stands: it was not run again.')

/** What wakes the session when a Check ends: how it ended, its exit, how long it took, whether the plan changed while it ran, and the end of its output */
export function checkWake(id: string, o: { result: CheckResult; exit?: number | null; seconds: number; current: boolean; output: string }): string {
  const verb = { pass: 'passed', fail: 'failed', timeout: 'timed out', unstarted: 'could not start' }[o.result]
  const exit = (o.result === 'pass' || o.result === 'fail') && typeof o.exit === 'number' ? ' (exit ' + o.exit + ')' : ''
  const took = o.result === 'unstarted' ? '' : ' in ' + spanText(Math.max(0, Math.round(o.seconds)))
  const stale = o.current ? '' : ', on a plan that changed while it ran: that says nothing of the plan as it stands'
  return 'The Check ' + id + ' ' + verb + exit + took + stale + (o.output ? ':\n' + o.output : '.')
}

export const goalResult = (): ToolResult => ok("Goal claimed. Pace now runs the plan's Check by itself and wakes you with a pass, or with the failure's output and a review to do. End your turn.")

/** `pace_room`'s answer: what the quotas leave, as of `now` */
export function roomResult(room: Room, now: number): ToolResult {
  const lines = ['Headroom: ' + room.headroom + '.']
  if (room.gear) lines.push('Gear: ' + room.gear.model + ' at ' + room.gear.effort + ' effort, ' + plural(room.gear.subagents, 'subagent') + ' on ' + room.gear.subagentModel + '.')
  lines.push(room.subagents === null ? 'Subagents: no limit.' : 'Subagents: ' + (room.subagents === 0 ? 'none may run' : room.subagents + ' may run at once') + '.')
  if (room.hold) lines.push('Hold: ' + room.hold.why + '. Held for ' + spanText(Math.max(0, Math.round((room.hold.until - now) / 1000))) + '.')
  lines.push('Context: ' + Math.round(room.fill * 100) + '% full. Cache: ' + (room.cold ? 'cold' : 'warm') + '.')
  if (room.notes.trim()) lines.push(room.notes.trim())
  return ok(lines.join('\n'))
}
