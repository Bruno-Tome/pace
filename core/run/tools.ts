// The seven tools a run is driven by (.agents/decisions/0027-meter-driver-tools.md), defined once for every host: names, JSON Schema
// inputs, descriptions, how a call is read and refused, how a step is named and what each tool answers. Claude Code registers them
// natively, pi from here, and the other hosts through one MCP server built from the same list. Pure; a result says what changed and
// what to do next, and a refusal says why and that nothing was changed. Versioned with PACE_API (core/api.ts): a change to a
// schema is additive, and tests/tools.test.ts pins the shapes of the version before it.

import type { MessageKind } from '../fleet/board.ts'
import { BOARD_PROTOCOL } from '../fleet/boardtools.ts'
import type { CheckResult } from '../checks.ts'
import type { Step, SubStep } from '../plan.ts'
import { AGENT_HOSTS } from '../pacing/hosts.ts'
import type { Room } from '../pacing/throttle.ts'
import { Type, oneOfList, strict, type Schema as TypeSchema, type Static } from '../schema.ts'
import { spanText } from '../format.ts'
import { describeItem, WAIT_MAX_S, WAIT_MIN_S, type WaitItem } from './waits.ts'

/** The id of a step in a plan file (core/plan/planfile.ts's `Id`) */
const STEP_ID = '^[a-z0-9][a-z0-9-]{0,47}$'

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

/** The seven tools of the board (ADR 0031), apart from the seven a run is driven by: they are answered from the board (core/fleet/boardtools.ts), with or without a run */
export type BoardToolName = 'pace_say' | 'pace_inbox' | 'pace_delegate' | 'pace_claim' | 'pace_report' | 'pace_board' | 'pace_spawn'

export type BoardToolDef = { name: BoardToolName; description: string; input: Schema }

/** A board call that passed its schema, as the board reads it */
export type BoardToolCall =
  | { tool: 'pace_say'; to: string; body: string; kind: MessageKind; replyTo?: string; task?: string }
  | { tool: 'pace_inbox' }
  | { tool: 'pace_delegate'; title: string; brief: string; to?: string; role?: string; needs?: string[]; files?: string[]; budget?: { turns: number; minutes: number } }
  | { tool: 'pace_claim'; task: string }
  | { tool: 'pace_report'; task: string; state: 'running' | 'review' | 'done' | 'failed'; summary?: string; evidence?: string; commit?: string; artifacts?: string[] }
  | { tool: 'pace_board' }
  | { tool: 'pace_spawn'; use: string; why: string; task?: string; model?: string; effort?: string }

/** A call that passed its schema, as the run reads it */
export type ToolCall =
  | { tool: 'pace_step_done'; step: string | number; substep?: string | number; evidence: string }
  | { tool: 'pace_replan'; why: string; patch?: PlanPatch }
  | { tool: 'pace_room' }
  | { tool: 'pace_wait'; items: WaitItem[]; any: boolean }
  | { tool: 'pace_block'; task: string; why: string }
  | { tool: 'pace_goal'; summary: string }
  | { tool: 'pace_check'; check?: string }

/** What a tool answers the model: `ok` false for a refusal, which changed nothing */
export type ToolResult = { ok: boolean; text: string }

/** A string of 1 to \`max\` characters */
const text = (max: number, description: string) => Type.String({ minLength: 1, maxLength: max, description })
const id = (description: string) => Type.String({ minLength: 1, maxLength: 200, description })
/** A step's id in the plan file: what \`pace_replan\`'s patch names a step by */
const stepId = (description: string) => Type.String({ pattern: STEP_ID, description })
const MAX = Type.Integer({ minimum: WAIT_MIN_S, maximum: WAIT_MAX_S, description: 'Seconds after which the wait is given up: from 10 to 86400 (24 hours)' })
const optional = <T extends TypeSchema>(schema: T) => Type.Optional(schema)
const item = (kind: WaitItem['kind'], fields: Record<string, TypeSchema>, description: string) =>
  Type.Object({ kind: Type.Literal(kind), ...fields, max: MAX }, { description })

/** Where in the plan a step goes, as a patch says it: after a step by its id, or first; at the end when it says neither */
const WHERE = { after: optional(stepId('Optional: the id of the step it goes after')), first: optional(Type.Boolean({ description: 'Optional: make it the first step' })) }
const AGENT = Type.Object({
  where: Type.Union([Type.Literal('subagent'), Type.Literal('fleet')], { description: 'A subagent of this session, or an agent of the fleet' }),
  use: optional(text(200, 'Optional: the fleet template to use')),
  type: optional(text(200, 'Optional: the subagent type')),
  model: optional(text(200, 'Optional: the model')),
  effort: optional(Type.Union(['low', 'medium', 'high', 'xhigh', 'max'].map(e => Type.Literal(e)), { description: 'Optional: the effort' })),
  host: optional(oneOfList(AGENT_HOSTS, { description: 'Optional: the host' })),
}, { description: 'Who does the step, when it is not the main thread' })
const op = <K extends string, F extends Record<string, TypeSchema>>(kind: K, fields: F, description: string) => Type.Object({ kind: Type.Literal(kind), ...fields }, { description })
const NEEDS = optional(Type.Array(stepId('The id of an earlier step'), { maxItems: 20, description: 'Optional: the steps it runs after, each before it in the plan' }))

/** An edit of the plan: ops over steps that are not done, each by the id of the step (a step that is done is never changed) */
export const PlanPatch = strict(Type.Array(Type.Union([
  op('add', { title: text(300, 'The new step\'s first line'), detail: optional(Type.String({ maxLength: 20000, description: 'Optional: its text under the first line' })), ...WHERE, needs: NEEDS, agent: optional(AGENT) }, 'A new step'),
  op('remove', { id: stepId('The id of the step to drop') }, 'Drop a step that is not done'),
  op('move', { id: stepId('The id of the step to move'), ...WHERE }, 'Move a step that is not done'),
  op('edit', { id: stepId('The id of the step to change'), title: optional(text(300, 'Optional: its new first line')), detail: optional(Type.String({ maxLength: 20000, description: 'Optional: its new text' })), needs: NEEDS, agent: optional(AGENT) }, 'Change a step that is not done'),
]), { minItems: 1, maxItems: 40, description: 'Optional: the edit of the plan you propose, as ops over steps by their ids' }))
export type PlanPatch = Static<typeof PlanPatch>

/** The ids of the board: an agent's (a-codex-2) and a task's (t4) */
const AGENT_ID = '^a-[a-z0-9]+-\\d+$'
const TASK_ID = '^t\\d+$'
const agentRef = (description: string) => Type.String({ pattern: AGENT_ID, description })
const taskRef = (description: string) => Type.String({ pattern: TASK_ID, description })
const spawnRef = (description: string) => Type.String({ pattern: '^s\\d+$', description })

/** Each tool's input, a TypeBox schema (ADR 0029): what is taken is written here once, and the JSON Schema a host is given is made from it */
const closedInputs = <T extends Record<string, TypeSchema>>(inputs: T): T => Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, strict(v)])) as T
export const INPUTS = closedInputs({
  pace_step_done: Type.Object({
    step: Type.Union([Type.String(), Type.Integer()], { description: "The step's first line, or its number (1 is the first step of the plan)" }),
    substep: optional(Type.Union([Type.String(), Type.Integer()], { description: "A sub-step of that step: its id, its title or its number in the step (1 is its first). The step is ticked with its last sub-step, and not before" })),
    evidence: text(2000, 'How you know it is done: the check you ran, the file you read'),
  }),
  pace_replan: Type.Object({ why: text(2000, 'What you found, in a line'), patch: optional(PlanPatch) }),
  pace_room: Type.Object({}),
  pace_wait: Type.Object({
    items: Type.Array(Type.Union([
      item('process', { pid: Type.Integer({ minimum: 1, description: 'The process id; it clears when the process is gone' }) }, 'A process, gone'),
      item('pr', { pr: Type.Integer({ minimum: 1, description: 'The pull request number; it clears when none of its checks is pending' }), repo: optional(Type.String({ pattern: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$', description: 'Optional: owner/name, when it is not this repository' })) }, "A pull request's checks, finished"),
      item('file', { path: Type.String({ minLength: 1, maxLength: 4096, description: 'The file; it clears when it is there' }) }, 'A file, there'),
      item('time', {}, 'A time: it clears when max seconds have passed'),
      item('task', { task: id('The id of a task the user was asked; it clears when it is answered') }, 'A task, answered'),
      item('subagent', { agent: id("The subagent's id; it clears when it reports, whatever it reports") }, 'A subagent, reported'),
      item('shell', { shell: id("The background shell's id; it clears when it finishes") }, 'A background shell, finished'),
      item('check', { check: optional(id('Optional: the id of the check; it clears when that Check ends. Any check when left out')) }, 'A Check, ended'),
      item('message', { from: optional(agentRef('Optional: only a message from this agent, by id. From anyone when left out')) }, 'A message for you on the board, unread'),
      item('delegated', { task: taskRef('The id of a task you delegated; it clears when it is done, failed, cancelled or in review') }, 'A task you delegated, ended'),
      item('agent', { agent: agentRef('The id of a board agent; it clears when that agent is idle, blocked or gone') }, 'A board agent, no longer working'),
      item('spawn', { spawn: spawnRef('The id of a spawn pace_spawn answered (s7); it clears when it is no longer pending: started, failed or denied') }, 'A spawn, decided'),
    ]), { minItems: 1, maxItems: 8, description: 'What to wait on' }),
    any: optional(Type.Boolean({ description: 'Wake when any item clears, not all of them (default: all)' })),
  }),
  pace_block: Type.Object({ task: id('The id of the task you asked'), why: text(2000, 'What you need, in a line') }),
  pace_goal: Type.Object({ summary: text(4000, 'What holds, and how you know') }),
  pace_check: Type.Object({ check: optional(id("Optional: the id of the check to run; the goal's when left out")) }),
})

/** Each board tool's input, as `INPUTS` is the run tools' */
export const BOARD_INPUTS = closedInputs({
  pace_say: Type.Object({
    to: Type.String({ pattern: '^(all|user|a-[a-z0-9]+-\\d+|role:[a-z0-9-]+)$', description: "Who it is for: an agent's id (a-codex-2), 'all', 'role:<role>', or 'user' to ask the person" }),
    body: text(8000, 'What you say'),
    kind: optional(Type.Union(['note', 'question', 'answer', 'handoff', 'alert'].map(k => Type.Literal(k)), { description: 'Optional: note (the default), question, answer, handoff or alert' })),
    replyTo: optional(id('Optional: the id of the message this answers')),
    task: optional(taskRef('Optional: the id of the task it is about')),
  }),
  pace_inbox: Type.Object({}),
  pace_delegate: Type.Object({
    title: text(300, 'The task in a line'),
    brief: text(16000, 'What is to be done and how it will be known to be done: whoever takes it has not seen this conversation'),
    to: optional(agentRef("Optional: the agent it is for, by id. Name this or 'role'")),
    role: optional(Type.String({ pattern: '^[a-z0-9-]+$', description: "Optional: the role of whoever may take it. Name this or 'to'" })),
    needs: optional(Type.Array(taskRef('The id of a task that must be done first'), { maxItems: 20, description: 'Optional: the tasks it waits on' })),
    files: optional(Type.Array(text(300, 'A path or folder'), { maxItems: 50, description: 'Optional: the paths it will touch: a task cannot be taken while another holds one of them' })),
    budget: optional(Type.Object({ turns: Type.Integer({ minimum: 0 }), minutes: Type.Integer({ minimum: 0 }) }, { description: 'Optional: how many turns and minutes it may take' })),
  }),
  pace_claim: Type.Object({ task: taskRef('The id of the open task to take') }),
  pace_report: Type.Object({
    task: taskRef('The id of the task you hold'),
    state: Type.Union(['running', 'review', 'done', 'failed'].map(s => Type.Literal(s)), { description: 'Where it stands: running, review, done or failed' }),
    summary: optional(text(4000, 'What was done, or why it failed: required with review, done and failed')),
    evidence: optional(text(4000, 'How you know: what you ran or read')),
    commit: optional(text(200, 'The commit that holds the work, when it is in git')),
    artifacts: optional(Type.Array(text(500, 'A path or a link'), { maxItems: 50, description: 'Optional: what else it made' })),
  }),
  pace_board: Type.Object({}),
  pace_spawn: Type.Object({
    use: Type.String({ pattern: '^[A-Za-z0-9_-]{1,60}$', description: "The template to start the agent as: a name in the fleet file's templates" }),
    why: text(500, 'Why another agent: what it is for, in a line'),
    task: optional(taskRef('Optional: the id of the task it is for; it takes it with pace_claim')),
    model: optional(text(60, "Optional: a lighter model than the template's")),
    effort: optional(text(60, "Optional: a lighter effort than the template's")),
  }),
})

/**
 * The JSON Schema a host is given for a TypeBox schema: every object closed, and the plain dialect the hosts read and tests/tools.test.ts pins: a union of plain types is a list of types, a union of
 * constants an enum, a union of objects told apart by their \`kind\` a \`oneOf\`.
 */
export function jsonSchemaOf(schema: TypeSchema): Schema {
  const plain = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(plain)
    if (typeof node !== 'object' || node === null) return node
    const { anyOf, ...rest } = node as Record<string, unknown> & { anyOf?: Record<string, unknown>[] }
    const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, plain(v)]))
    if (!anyOf) return out
    const members = anyOf.map(plain) as Record<string, unknown>[]
    if (members.every(m => Object.keys(m).length === 1 && typeof m.type === 'string')) return { ...out, type: members.map(m => m.type) }
    if (members.every(m => 'const' in m && m.type === 'string')) return { ...out, type: 'string', enum: members.map(m => m.const) }
    return { ...out, oneOf: members }
  }
  return plain(JSON.parse(JSON.stringify(strict(schema)))) as Schema
}

/** A tool as a host registers it */
const tool = (name: ToolName, description: string): ToolDef => ({ name, description, input: jsonSchemaOf(INPUTS[name]) })

export const TOOLS: readonly ToolDef[] = [
  tool('pace_step_done',
    "Mark a step of the plan done. Call it once a step's work is finished and checked, before you start the next one; pace ticks it in the plan file, so do not edit the checkbox yourself. " +
      "Name the step by its first line (safest) or by its number in the plan, counting the ticked ones too. Say in 'evidence' how you know: what you ran or read. " +
      "A step with sub-steps is ticked one sub-step at a time, naming it in 'substep' (its id, title or number in the step): the last one ticks the step, and a step with sub-steps left is not ticked whole. " +
      'A step or sub-step already ticked answers that and changes nothing.'),
  tool('pace_replan',
    'Say the plan no longer fits what you found: a step is missing, wrong or too big. A review of the plan is owed when this turn is over; edit the plan then, and carry on with the step in hand until it. One line of why. ' +
      "You may add 'patch', the edit you propose as ops over steps by their ids (add, remove, move, edit: never a step that is done); pace applies it at once if it is valid and logs a revision (a step you add takes an id from its title), and the review says what came of it; a patch that is refused changes nothing."),
  tool('pace_room',
    'Ask what the quotas leave this run: the headroom (push, cruise, ease or hold), the gear, how many subagents may run at once, a hold and for how long, how full the context is. Call it before you fan out subagents or start a long job. It changes nothing.'),
  tool('pace_wait',
    'Wait for something outside this conversation, and end your turn: it returns at once, and pace wakes you with what cleared or timed out. ' +
      "Use it instead of a script's sleep or a polling loop, which it replaces. Name what to wait on in 'items' (a process, a PR's checks, a file, a time, a task, a subagent, a background shell, a Check, a message for you on the board, a task you delegated, a board agent), each with a 'max' in seconds after which it is given up. " +
      "It clears when all the items do, or when any does with 'any'. One wait at a time: a new call replaces the one set."),
  tool('pace_block',
    'Say you cannot go on until the user acts: a task you asked them is open. Pace sends no prompt while the run is parked on it; the answer, or the next thing the user writes, lifts it. Then end your turn.'),
  tool('pace_goal',
    "Ultra pace: claim the goal is met, once every step is ticked. Say in 'summary' what holds. Pace runs the plan's Check by itself and wakes you with a pass, or with the failure's output and a review to do; do not run the Check yourself."),
  tool('pace_check',
    "Run the plan's Check now, without claiming the goal: it returns at once with a run id, the Check runs on pace's timer, and pace wakes you with its verdict, the exit, how long it took and the end of its output once this turn is over. " +
      'Use it to see where the goal stands before the last step. A call while one runs answers with the one under way, and a repeat with nothing changed since the last pass answers with that pass. ' +
      "Name the check by its id, or leave it out for the goal's. A failure it reports is no failure of the run's: it counts for nothing against it. Do not run the Check yourself: a script of yours is not the Check pace judges."),
]

/** A board tool as a host registers it */
const boardDef = (name: BoardToolName, description: string): BoardToolDef => ({ name, description, input: jsonSchemaOf(BOARD_INPUTS[name]) })

/** The seven tools of the board, as a host registers them beside `TOOLS` */
export const BOARD_TOOLS: readonly BoardToolDef[] = [
  boardDef('pace_say',
    "Say something to another agent on the board: its id (a-codex-2), 'all', or 'role:<role>', or to 'user' to ask the person, who sees it in /pace fleet and as a toast. 'kind' says what it is: a note, a question, an answer, a handoff or an alert. It returns the message's id; the answer comes to your inbox. " + BOARD_PROTOCOL),
  boardDef('pace_inbox',
    'Read what has been said to you on the board and you have not read: up to twenty messages a call, and what you read is marked read. Read it between steps, and when pace tells you a message is waiting. ' + BOARD_PROTOCOL),
  boardDef('pace_delegate',
    "Hand a task to an agent by its id, or to any agent of a role, with a brief that stands alone: whoever takes it has not seen this conversation. It is open until the other takes it with pace_claim and says where it stands with pace_report; a handoff is in its inbox. " +
      "Name the paths it will touch in 'files', so that two tasks do not edit one. A task is a request: the one it is for may refuse it. " + BOARD_PROTOCOL),
  boardDef('pace_claim',
    'Take an open task addressed to you or to your role, once the tasks it needs are done and its paths are free. It answers with the brief. You hold one task at a time.'),
  boardDef('pace_report',
    "Say where a task you hold stands: running, review, done or failed. Review, done and failed carry a 'summary' and the 'evidence' (what you ran or read) and, for work in git, the 'commit'. Done and failed end the task and free you. " +
      'A report is a record on the board: it ticks no step of a plan, and the work is done when pace says so.'),
  boardDef('pace_board',
    'See the board: who is there and what each is doing, the tasks that are live, the last messages, and which of the agents you are. It changes nothing.'),
  boardDef('pace_spawn',
    "Ask for another agent, started from a template of the fleet file ('use'), with 'why' and, when it is for a task on the board, 'task'. Where the harness approves, it starts at once and the answer names it; where the harness asks, the request waits for the user and the answer says what to wait on. " +
      'An idle agent of the role is named instead of a new one, and a refusal says which limit it hit. An agent that was itself started by an agent cannot start one at the default depth. A request may ask for a lighter model or effort, never a heavier one.'),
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
  if (schema.enum && !schema.enum.includes(value as string | number)) return [at + ' must be one of ' + schema.enum.join(', ')]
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
    for (const k of schema.required ?? []) if (!Object.hasOwn(o, k) || o[k] === undefined) out.push(label(k) + ' is required')
    for (const k of Object.keys(o)) {
      if (!Object.hasOwn(schema.properties, k)) { if (schema.additionalProperties === false) out.push(label(k) + ' is not a field of ' + what) } else if (o[k] !== undefined) out.push(...problems(schema.properties[k]!, o[k], label(k), what))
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
    case 'pace_step_done': return { call: { tool: def.name, step: v.step, ...(v.substep !== undefined ? { substep: v.substep } : {}), evidence: v.evidence } }
    case 'pace_replan': return { call: { tool: def.name, why: v.why, ...(v.patch !== undefined ? { patch: v.patch } : {}) } }
    case 'pace_room': return { call: { tool: def.name } }
    case 'pace_wait': return { call: { tool: def.name, items: v.items, any: v.any === true } }
    case 'pace_block': return { call: { tool: def.name, task: v.task, why: v.why } }
    case 'pace_goal': return { call: { tool: def.name, summary: v.summary } }
    case 'pace_check': return { call: { tool: def.name, ...(v.check !== undefined ? { check: v.check } : {}) } }
  }
}

/** Whether a tool's name is one of the board's */
export const isBoardTool = (name: string): name is BoardToolName => BOARD_TOOLS.some(t => t.name === name)

/** The call a name and an input make for a board tool, or why it is not answered: a name that is no board tool, a subagent's call (the main conversation speaks on the board for its session), or input the schema refuses */
export function boardCallOf(name: string, input: unknown, agentId?: string): { call: BoardToolCall } | { result: ToolResult } {
  const def = BOARD_TOOLS.find(t => t.name === name)
  if (!def) return { result: refused(name + ' is not a board tool: they are ' + BOARD_TOOLS.map(t => t.name).join(', ') + '.') }
  if (agentId) return { result: refused("A subagent's call is not answered: say it to the main conversation, which speaks on the board for its session.") }
  const wrong = problems(def.input, input, 'input', def.name)
  if (wrong.length) return { result: refused(def.name + ': ' + wrong.join('; ') + '.') }
  const v = input as Record<string, any>
  const has = (k: string) => v[k] !== undefined
  switch (def.name) {
    case 'pace_say': return { call: { tool: def.name, to: v.to, body: v.body, kind: v.kind ?? 'note', ...(has('replyTo') ? { replyTo: v.replyTo } : {}), ...(has('task') ? { task: v.task } : {}) } }
    case 'pace_inbox': return { call: { tool: def.name } }
    case 'pace_delegate':
      return { call: { tool: def.name, title: v.title, brief: v.brief, ...(has('to') ? { to: v.to } : {}), ...(has('role') ? { role: v.role } : {}), ...(has('needs') ? { needs: v.needs } : {}), ...(has('files') ? { files: v.files } : {}), ...(has('budget') ? { budget: v.budget } : {}) } }
    case 'pace_claim': return { call: { tool: def.name, task: v.task } }
    case 'pace_report':
      return { call: { tool: def.name, task: v.task, state: v.state, ...(has('summary') ? { summary: v.summary } : {}), ...(has('evidence') ? { evidence: v.evidence } : {}), ...(has('commit') ? { commit: v.commit } : {}), ...(has('artifacts') ? { artifacts: v.artifacts } : {}) } }
    case 'pace_board': return { call: { tool: def.name } }
    case 'pace_spawn': return { call: { tool: def.name, use: v.use, why: v.why, ...(has('task') ? { task: v.task } : {}), ...(has('model') ? { model: v.model } : {}), ...(has('effort') ? { effort: v.effort } : {}) } }
  }
}

const norm = (s: string) => s.replace(/[*`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
/** A title closed as a sentence: with a full stop, unless it ends in one already or in another mark */
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : s + '.')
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

/**
 * The sub-step of a step a model names: by its number in the step, by its id, or by its title, whole or as the start of it, without regard to case or markdown. A start two sub-steps share is refused
 * as ambiguous; one none has, with the sub-steps not yet ticked.
 */
export function resolveSubstep(subs: readonly SubStep[], ref: string | number): { index: number } | { refusal: string } {
  const list = (at: readonly number[]) => at.map(i => (i + 1) + ': ' + brief(subs[i]!.title)).join('; ')
  const n = typeof ref === 'number' ? ref : /^\s*\d+\s*$/.test(ref) ? Number(ref) : null
  if (n !== null) return n >= 1 && n <= subs.length ? { index: n - 1 } : { refusal: 'The step has ' + plural(subs.length, 'sub-step') + ': there is no sub-step ' + n }
  const want = norm(String(ref))
  const all = Array.from(subs, (_s, i) => i)
  for (const hit of [(s: SubStep) => s.id === String(ref).trim(), (s: SubStep) => norm(s.title) === want, (s: SubStep) => want !== '' && norm(s.title).startsWith(want)]) {
    const found = all.filter(i => hit(subs[i]!))
    if (found.length === 1) return { index: found[0]! }
    if (found.length > 1) return { refusal: '"' + brief(String(ref).trim(), 60) + '" is ambiguous: it names ' + list(found) + '. Say its id, or its number in the step' }
  }
  const left = all.filter(i => subs[i]!.state !== 'done')
  return { refusal: 'No sub-step of the step starts with "' + brief(String(ref).trim(), 60) + '". Not yet ticked: ' + list(left.slice(0, 8)) + (left.length > 8 ? '; and ' + (left.length - 8) + ' more' : '') }
}

const ok = (words: string): ToolResult => ({ ok: true, text: words })

/** `pace_step_done`'s answer for sub-step `sub` of step `index` as they were before it, when that tick leaves the step open: which one, of how many, and what is left; or, `wasDone`, that it was ticked already */
export function substepDoneResult(steps: readonly Step[], index: number, sub: number, wasDone: boolean): ToolResult {
  const subs = steps[index]?.substeps ?? []
  const where = 'sub-step ' + (sub + 1) + ' of ' + subs.length + ' of step ' + (index + 1)
  if (wasDone) return ok(where.charAt(0).toUpperCase() + where.slice(1) + ' is already ticked: nothing was changed.')
  const left = subs.filter((s, i) => i !== sub && s.state !== 'done')
  return ok('Ticked ' + where + ': ' + sentence(brief(subs[sub]!.title, 80)) + ' ' + (left.length === 1 ? 'One sub-step is left: ' : left.length + ' sub-steps are left: ') + left.map(s => brief(s.title, 60)).join('; ') + '. The step is ticked with the last one.')
}

/** `pace_step_done`'s answer for step `index` of `steps` as they were before it: ticked now, or already ticked and left as it was; `checking`: that was the last step and pace is starting the goal's Check */
export function stepDoneResult(steps: readonly Step[], index: number, wasDone: boolean, checking = false): ToolResult {
  const done = steps.filter(s => s.state === 'done').length + (wasDone ? 0 : 1)
  const count = done + ' of ' + plural(steps.length, 'step') + ' done'
  if (wasDone) return ok('Step ' + (index + 1) + ' is already ticked: nothing was changed. ' + count + '.')
  const next = steps.findIndex((s, i) => i !== index && s.state !== 'done')
  return ok('Ticked step ' + (index + 1) + ': ' + sentence(brief(steps[index]!.text, 80)) + ' ' + count + '. ' + (next < 0 ? 'Every step is ticked.' + (checking ? " Pace now runs the plan's Check by itself and wakes you with a pass, or with the failure's output and a review to do. Do not claim the goal. End your turn." : '') : 'Next: ' + brief(steps[next]!.text, 80) + subsLeft(steps[next]!)))
}

/** What a step still has of its sub-steps, for the answer that names it as the next: how many are left, of how many, and which; nothing for a step with none */
function subsLeft(s: Step): string {
  const subs = s.substeps ?? []
  const left = subs.filter(x => x.state !== 'done')
  return subs.length && left.length ? ' (' + left.length + ' of ' + subs.length + ' sub-steps left: ' + left.map(x => brief(x.title, 40)).join('; ') + ')' : ''
}

export const replanResult = (patch = false, reviewing = false): ToolResult =>
  reviewing
    ? ok('Noted: this review is its answer, and no other review is owed.' + (patch ? ' Your patch is applied at once if it is valid; a patch that is refused changes nothing, and a review that says why follows.' : ''))
    : ok('Noted: a review of the plan is owed. It starts when this turn is over and no wait is set; until then, carry on with the step in hand.' + (patch ? ' Your patch is applied at once if it is valid, and the review says what came of it: a patch that is refused changes nothing.' : ''))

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
