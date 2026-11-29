// The board: where agents talk and hand work to each other, as data. One per repo, shared by its worktrees; pace is its only
// writer (the store takes the lock and compares rev). This module is pure: the shape, a strict read of it, and the
// transitions, each taking the board and a call and returning the next board, or why the call is refused (the board
// is then untouched). Time comes in as a call's "at"; ids come from the board's own rev, so they are unique and need no clock.

import { Type, strict, validate, type Checked, type Problem, type Schema, type Static } from '../schema.ts'
import { sealProblem } from '../plan/seal.ts'

export const MAX_MESSAGES = 1000
/** an agent with no pane that has not been heard from for this long is gone */
export const SEEN_TTL_MS = 60_000
const BODY_MAX = 8000
const BRIEF_MAX = 16000


const AGENT_ID = /^a-[a-z0-9]+-\d+$/
const TASK_ID = /^t\d+$/
const SPAWN_ID = /^s\d+$/
const agentId = (v: unknown): v is string => typeof v === 'string' && AGENT_ID.test(v)

// ---- the schema: the board as a file holds it (ADR 0029, 0031), strict, each fault by its path ----

const nullable = <T extends Schema>(schema: T) => Type.Union([schema, Type.Null()])
/** One of these words: a union of constants, so a fault says which they are */
const oneOf = <T extends string[]>(...words: [...T]): Type.TUnion<{ [K in keyof T]: Type.TLiteral<T[K]> }> => Type.Union(words.map(w => Type.Literal(w))) as never
const AgentStatusS = oneOf('idle', 'working', 'blocked', 'gone')
const TaskStateS = oneOf('open', 'claimed', 'running', 'review', 'done', 'failed', 'cancelled')
const MessageKindS = oneOf('note', 'question', 'answer', 'handoff', 'alert')
const SpawnStateS = oneOf('pending', 'approved', 'denied', 'started', 'failed')
export type AgentStatus = Static<typeof AgentStatusS>
export type TaskState = Static<typeof TaskStateS>
export type MessageKind = Static<typeof MessageKindS>
export type SpawnState = Static<typeof SpawnStateS>
const text = (min = 0, max?: number) => Type.String({ minLength: min, ...(max === undefined ? {} : { maxLength: max }) })
const AgentId = Type.String({ pattern: AGENT_ID.source })
const TaskId = Type.String({ pattern: TASK_ID.source })
const SpawnId = Type.String({ pattern: SPAWN_ID.source })

const AgentS = Type.Object({
  host: text(1), template: nullable(Type.String()), role: text(1), provider: Type.String(), pane: nullable(Type.String()), session: nullable(Type.String()), worktree: Type.String(), branch: nullable(Type.String()),
  /** The tmux server its pane belongs to (the socket of `$TMUX` where it was registered): a pane id is only one per server. None: an older board, or outside tmux */
  tmux: Type.Optional(nullable(Type.String())),
  status: AgentStatusS, task: nullable(TaskId), parent: nullable(AgentId), capabilities: Type.Array(Type.String()), seen: Type.Number(),
})
const TaskS = Type.Object({
  title: text(1), brief: text(0, BRIEF_MAX), from: nullable(AgentId), to: nullable(AgentId), role: nullable(text(1)),
  step: nullable(Type.Object({ plan: Type.String(), id: text(1) })), needs: Type.Array(TaskId), state: TaskStateS,
  worktree: nullable(Type.Object({ path: Type.String(), branch: nullable(Type.String()) })), files: Type.Array(text(1)), budget: nullable(Type.Object({ turns: Type.Integer({ minimum: 0 }), minutes: Type.Integer({ minimum: 0 }) })),
  result: nullable(Type.Object({ summary: Type.String(), evidence: Type.String(), commit: nullable(Type.String()), artifacts: Type.Array(Type.String()) })),
  at: Type.Object({ created: Type.Number(), claimed: nullable(Type.Number()), finished: nullable(Type.Number()) }),
})
const MessageS = Type.Object({
  id: text(1), at: Type.Number(), from: nullable(AgentId), to: text(1), kind: MessageKindS,
  body: text(0, BODY_MAX), replyTo: nullable(Type.String()), task: nullable(TaskId), readBy: Type.Array(AgentId),
})
const SpawnS = Type.Object({
  by: nullable(AgentId), use: text(1), task: nullable(TaskId), why: Type.String(), overrides: Type.Object({ model: nullable(Type.String()), effort: nullable(Type.String()) }),
  state: SpawnStateS, approvedBy: nullable(oneOf('policy', 'user')), agent: nullable(AgentId), at: Type.Number(),
})
const ClaimS = Type.Object({ path: text(1), by: AgentId, task: TaskId, at: Type.Number() })

/** The board: who is there and what each is doing, the tasks, the messages, the asks to start an agent, and the claims on paths */
export const Board = strict(Type.Object({
  v: Type.Literal(1),
  /** bumped on every write; a write that read an older one is retried */
  rev: Type.Integer({ minimum: 0 }),
  repo: Type.Object({ root: Type.String(), commonDir: Type.String() }),
  agents: Type.Record(AgentId, AgentS),
  tasks: Type.Record(TaskId, TaskS),
  messages: Type.Array(MessageS, { maxItems: MAX_MESSAGES }),
  spawns: Type.Record(SpawnId, SpawnS),
  claims: Type.Array(ClaimS),
}))

export type Agent = Static<typeof AgentS>
export type Task = Static<typeof TaskS>
export type Message = Static<typeof MessageS>
export type Spawn = Static<typeof SpawnS>
export type Claim = Static<typeof ClaimS>
export type TaskResult = NonNullable<Task['result']>
/** The board as the file holds it: a record keyed by a pattern is typed by hand, as the run file's steps are (this TypeBox gives such a record no type) */
export type Board = Omit<Static<typeof Board>, 'agents' | 'tasks' | 'spawns'> & { agents: Record<string, Agent>; tasks: Record<string, Task>; spawns: Record<string, Spawn> }
/** what an agent says of itself when it first appears */
export type AgentInfo = Omit<Agent, 'status' | 'task' | 'seen'>

export const emptyBoard = (repo: Board['repo']): Board => ({ v: 1, rev: 0, repo, agents: {}, tasks: {}, messages: [], spawns: {}, claims: [] })

const LIVE: TaskState[] = ['open', 'claimed', 'running', 'review']
const HELD: TaskState[] = ['claimed', 'running']

/** a path claims itself and everything under it: "core/" holds "core/fleet/board.ts" */
const dir = (p: string) => p.replace(/\/+$/, '')
export const overlaps = (a: string, b: string): boolean => {
  const x = dir(a), y = dir(b)
  return x === y || y.startsWith(x + '/') || x.startsWith(y + '/')
}

/** What a board must satisfy beyond its shape: references that resolve and the rules the transitions keep. Empty when it holds. */
export function invariants(b: Board): string[] {
  const out: string[] = []
  for (const [id, a] of Object.entries(b.agents)) {
    if (a.parent && !b.agents[a.parent]) out.push('agents.' + id + '.parent: no agent ' + a.parent)
    if (a.task) {
      const t = b.tasks[a.task]
      if (!t) out.push('agents.' + id + '.task: no task ' + a.task)
      else if (!HELD.includes(t.state) || t.to !== id) out.push('agents.' + id + '.task: ' + a.task + ' is not held by it')
      if (a.status === 'gone') out.push('agents.' + id + '.status: gone and holds ' + a.task)
      if (a.status === 'idle') out.push('agents.' + id + '.status: idle and holds ' + a.task)
    } else if (a.status === 'working') out.push('agents.' + id + '.status: working and holds nothing')
  }
  for (const [id, t] of Object.entries(b.tasks)) {
    if (t.from && !b.agents[t.from]) out.push('tasks.' + id + '.from: no agent ' + t.from)
    if (t.to && !b.agents[t.to]) out.push('tasks.' + id + '.to: no agent ' + t.to)
    t.needs.forEach((n, i) => { if (!b.tasks[n]) out.push('tasks.' + id + '.needs.' + i + ': no task ' + n) })
    if (t.state === 'open' && (t.to === null) === (t.role === null)) out.push('tasks.' + id + ': open and addressed to ' + (t.to === null ? 'nobody' : 'an agent and a role'))
    if (HELD.includes(t.state)) {
      if (!t.to) out.push('tasks.' + id + '.to: ' + t.state + ' and held by nobody')
      else if (b.agents[t.to]?.task !== id) out.push('tasks.' + id + '.to: ' + t.to + ' does not hold it')
    }
    if (t.state === 'review' && !t.to) out.push('tasks.' + id + '.to: in review and claimed by nobody')
    if (t.state === 'done' || t.state === 'failed' || t.state === 'review') { if (!t.result) out.push('tasks.' + id + '.result: ' + t.state + ' with no result') }
  }
  const ids = new Set<string>()
  b.messages.forEach((m, i) => {
    if (ids.has(m.id)) out.push('messages.' + i + '.id: duplicate ' + m.id)
    ids.add(m.id)
    if (m.from && !b.agents[m.from]) out.push('messages.' + i + '.from: no agent ' + m.from)
    if (!recipient(m.to)) out.push('messages.' + i + '.to: ' + m.to + ' is not an agent, all or a role')
  })
  for (const [id, s] of Object.entries(b.spawns)) {
    if (s.by && !b.agents[s.by]) out.push('spawns.' + id + '.by: no agent ' + s.by)
    if (s.task && !b.tasks[s.task]) out.push('spawns.' + id + '.task: no task ' + s.task)
    if (s.agent && !b.agents[s.agent]) out.push('spawns.' + id + '.agent: no agent ' + s.agent)
    if (s.state === 'started' && !s.agent) out.push('spawns.' + id + '.agent: started with no agent')
  }
  b.claims.forEach((c, i) => {
    const t = b.tasks[c.task]
    if (!t) out.push('claims.' + i + '.task: no task ' + c.task)
    else if (!LIVE.includes(t.state) || t.state === 'open') out.push('claims.' + i + '.task: ' + c.task + ' is ' + t.state)
    else if (t.to !== c.by) out.push('claims.' + i + '.by: ' + c.by + ' does not hold ' + c.task)
    else if (!t.files.includes(c.path)) out.push('claims.' + i + '.path: ' + c.task + ' does not name ' + c.path)
    for (let j = 0; j < i; j++) {
      const d = b.claims[j]!
      if (d.task !== c.task && overlaps(d.path, c.path)) out.push('claims.' + i + '.path: ' + c.path + ' is also claimed by ' + d.task)
    }
  })
  return out
}

/** A fault of the schema as the board has always said it: the path with dots, then what is wrong */
const faultOf = (p: Problem): string => {
  const path = p.path.replace(/^\$\.?/, '').replace(/\["([^"]*)"\]/g, '.$1').replace(/\[(\d+)\]/g, '.$1')
  const said = /^must be (number|integer|string|array|object)$/.exec(p.message)
  const words = said ? { number: 'expected a number', integer: 'expected an integer', string: 'expected a string', array: 'expected a list', object: 'expected an object' }[said[1]!]! : p.message
  return (path || 'board') + ': ' + words
}

/** A board as read off disk: the shape strictly (an unknown key, a wrong type or a missing key names its path), then the references */
export function readBoard(raw: unknown): { ok: true; board: Board } | { ok: false; error: string } {
  const shape = validate(Board, raw)
  if (!shape.ok) return { ok: false, error: faultOf(shape.problems[0]!) }
  const board = shape.value
  const broken = invariants(board)
  return broken.length ? { ok: false, error: broken[0]! } : { ok: true, board }
}

/**
 * The board as pace's file holds it: the board and its seal (ADR 0030). The seal is no key of the board, so it is set aside and the rest is read as `readBoard` reads it (the first fault, at the root);
 * only a board that holds is held to its sum, so a board someone edited by hand, even into a valid one, is refused. Pace writes `sealed(board)`.
 */
export function readBoardFile(text: string): Checked<Board> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false, problems: [{ path: '$', message: 'is not JSON: ' + (e instanceof Error ? e.message : String(e)) }] }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, problems: [{ path: '$', message: 'is not an object' }] }
  const { sum, ...body } = raw as Record<string, unknown>
  const read = readBoard(body)
  if (!read.ok) return { ok: false, problems: [{ path: '$', message: read.error }] }
  if (typeof sum !== 'string') return { ok: false, problems: [{ path: '$.sum', message: 'missing' }] }
  const unsealed = sealProblem({ ...body, sum })
  return unsealed ? { ok: false, problems: [unsealed] } : { ok: true, value: read.board }
}

// ---- transitions ----

export type Refused = { ok: false; error: string }
export type Next = { ok: true; board: Board; id?: string; archived?: Message[] }
const refuse = (error: string): Refused => ({ ok: false, error })

/** the same board one revision on; every change goes through here, so rev only grows */
const bump = (b: Board, patch: Partial<Board>): Board => ({ ...b, ...patch, rev: b.rev + 1 })
const recipient = (to: string) => to === 'all' || to === 'user' || AGENT_ID.test(to) || /^role:[a-z0-9-]+$/.test(to)

/** null if the caller is the user (null) or a live agent on the board; else why not */
function speaker(b: Board, who: string | null): string | null {
  if (who === null) return null
  const a = b.agents[who]
  return !a ? who + ' is not on the board' : a.status === 'gone' ? who + ' is gone' : null
}

/** the agent leaves its task: idle, nothing held */
const freed = (a: Agent): Agent => ({ ...a, status: a.status === 'gone' ? 'gone' : 'idle', task: null })

export type HeartbeatCall = { at: number; agent: string; info?: AgentInfo; status?: 'idle' | 'blocked' | 'gone' }
/** An agent is alive: it registers (with info, the first time), its seen time moves, and it may say it is blocked, idle or leaving. */
export function heartbeat(b: Board, c: HeartbeatCall): Next | Refused {
  const known = b.agents[c.agent]
  if (!known && !c.info) return refuse(c.agent + ' is not on the board')
  if (!agentId(c.agent)) return refuse(c.agent + ' is not an agent id')
  if (c.info?.parent && !b.agents[c.info.parent]) return refuse(c.info.parent + ' is not on the board')
  const base: Agent = known ?? { ...c.info!, status: 'idle', task: null, seen: c.at }
  let a: Agent = { ...base, ...(known && c.info ? { ...c.info, parent: known.parent } : {}), seen: Math.max(c.at, base.seen) }
  if (a.status === 'gone') a = { ...a, status: 'idle' }
  if (c.status === 'blocked') a = { ...a, status: 'blocked' }
  else if (c.status === 'idle' && !a.task) a = { ...a, status: 'idle' }
  let next = bump(b, { agents: { ...b.agents, [c.agent]: a } })
  if (c.status === 'gone') next = release(next, c.agent)
  return { ok: true, board: next }
}

/** An agent is gone: it holds nothing. A task it held goes back to open, for any agent of its role. Its claims go. */
function release(b: Board, id: string): Board {
  const a = b.agents[id]!
  const tasks = { ...b.tasks }
  let claims = b.claims
  if (a.task && tasks[a.task]) {
    const t = tasks[a.task]!
    tasks[a.task] = { ...t, state: 'open', to: null, role: t.role ?? a.role, worktree: null, at: { ...t.at, claimed: null } }
    claims = claims.filter(c => c.task !== a.task)
  }
  // a task in review keeps its state but nobody is there to hold its paths
  const held = Object.entries(tasks).filter(([, t]) => t.state === 'review' && t.to === id).map(([k]) => k)
  if (held.length) claims = claims.filter(c => !held.includes(c.task))
  return { ...b, tasks, claims, agents: { ...b.agents, [id]: { ...a, status: 'gone', task: null } } }
}

/** Agents with no pane that have been silent past the ttl are gone. The same board (same rev) when nobody is. */
export function expire(b: Board, now: number, ttl: number = SEEN_TTL_MS): Board {
  const stale = Object.entries(b.agents).filter(([, a]) => a.status !== 'gone' && a.pane === null && now - a.seen > ttl).map(([id]) => id)
  if (!stale.length) return b
  let next = b
  for (const id of stale) next = release(next, id)
  return bump(b, { agents: next.agents, tasks: next.tasks, claims: next.claims })
}

export type PaneState = '' | 'working' | 'idle' | 'blocked' | 'done'
export type ReapCall = {
  now: number
  /** The panes tmux says are there, and what each one's agent says of itself (its `@brnt_agent` state); null when tmux could not be asked: nothing is then concluded from a pane */
  panes: ReadonlyMap<string, PaneState> | null
  /** The tmux server `panes` is of (the reaper's own `$TMUX` socket, or null outside tmux); undefined: not said, every agent is judged by it */
  server?: string | null
  /** How long an agent with no pane may be silent before it is gone */
  silentMs: number
  /** The fleet file's `reap.idleMinutes` and `reap.onDone` */
  idleMinutes: number | null
  onDone: 'keep' | 'close'
}
/** An agent a spawn started that is to be closed: its pane, and where its worktree is, for the host to close and to look at */
export type Closing = { agent: string; pane: string | null; worktree: string; branch: string | null; why: 'idle' | 'done' }
/**
 * What a look at the machine says of the agents (ADR 0031): an agent whose pane has gone is gone and holds nothing (its task goes back to open, its paths are freed); so is one with no pane
 * that has been silent past `silentMs`; an agent a spawn started (it has a template, the person's own session never) that is idle with nothing to do is closed when it has been idle past
 * `reap.idleMinutes`, or at once when its task has ended and `reap.onDone` is close (a task in review keeps it: it may be sent back); and a pane that says its agent is blocked puts it on
 * the board as blocked, so that a wait on it clears. The same board, with nothing to say, when there is nothing to do.
 */
export function reap(b: Board, c: ReapCall): { board: Board; closing: Closing[]; gone: string[] } {
  let next = b
  const gone: string[] = []
  const closing: Closing[] = []
  const live = () => Object.entries(next.agents).filter(([, a]) => a.status !== 'gone')
  // A pane id is one per tmux server: an agent of another server is not judged by this one's list, nor closed from here (a caller naming no server judges as it always did)
  const own = (a: Board['agents'][string]) => c.server === undefined || !a.tmux || a.tmux === c.server
  if (c.panes) for (const [id, a] of live()) if (a.pane !== null && own(a) && !c.panes.has(a.pane)) { next = release(next, id); gone.push(id) }
  for (const [id, a] of live()) if (a.pane === null && c.now - a.seen > c.silentMs) { next = release(next, id); gone.push(id) }
  for (const [id, a] of live()) {
    if (a.template === null || a.status !== 'idle' || a.task !== null || !own(a)) continue
    const mine = Object.values(next.tasks).filter(t => t.to === id)
    if (mine.some(t => t.state === 'review')) continue
    const ended = mine.some(t => t.state === 'done' || t.state === 'failed' || t.state === 'cancelled')
    const why = c.onDone === 'close' && ended ? 'done' : c.idleMinutes !== null && c.now - a.seen > c.idleMinutes * 60_000 ? 'idle' : null
    if (why === null) continue
    next = release(next, id)
    gone.push(id)
    closing.push({ agent: id, pane: a.pane, worktree: a.worktree, branch: a.branch, why })
  }
  if (c.panes) {
    for (const [id, a] of live()) {
      if (a.pane !== null && own(a) && c.panes.get(a.pane) === 'blocked' && a.status !== 'blocked') next = { ...next, agents: { ...next.agents, [id]: { ...a, status: 'blocked' } } }
    }
  }
  if (next === b) return { board: b, closing, gone }
  return { board: bump(b, { agents: next.agents, tasks: next.tasks, claims: next.claims }), closing, gone }
}

export type SayCall = { at: number; from: string | null; to: string; kind: MessageKind; body: string; replyTo?: string | null; task?: string | null }
/** Says something: to an agent, to all, or to a role. Past MAX_MESSAGES the oldest come back as "archived" for the store to append to its archive. */
export function say(b: Board, c: SayCall): Next | Refused {
  const bad = speaker(b, c.from)
  if (bad) return refuse(bad)
  if (c.from === null && c.to === 'user') return refuse('the user does not say to the user')
  if (!recipient(c.to)) return refuse('to: not an agent, all or role:<role>')
  if (AGENT_ID.test(c.to) && !b.agents[c.to]) return refuse(c.to + ' is not on the board')
  if (AGENT_ID.test(c.to) && b.agents[c.to]!.status === 'gone') return refuse(c.to + ' is gone')
  if (!c.body.trim()) return refuse('body: empty')
  if (c.body.length > BODY_MAX) return refuse('body: longer than ' + BODY_MAX)
  if (c.replyTo && !b.messages.some(m => m.id === c.replyTo)) return refuse('replyTo: no message ' + c.replyTo)
  if (c.task && !b.tasks[c.task]) return refuse('task: no task ' + c.task)
  const id = 'm' + (b.rev + 1)
  const all = [...b.messages, { id, at: c.at, from: c.from, to: c.to, kind: c.kind, body: c.body, replyTo: c.replyTo ?? null, task: c.task ?? null, readBy: [] }]
  const cut = Math.max(0, all.length - MAX_MESSAGES)
  return { ok: true, board: bump(b, { messages: all.slice(cut) }), id, archived: all.slice(0, cut) }
}

/** What agents have asked the person that the person has not answered: the messages to 'user' that no message of the person's is a reply to, oldest first */
export function asks(b: Board): Message[] {
  const answered = new Set(b.messages.filter(m => m.from === null && m.replyTo).map(m => m.replyTo))
  return b.messages.filter(m => m.to === 'user' && !answered.has(m.id))
}

export type UserSayCall = { at: number; to: string; body: string }
/** The person says something: to an agent, to all or to a role. To an agent that asked it something, it is the answer to its latest open question (a reply, on the question's task); to any other, a note */
export function userSay(b: Board, c: UserSayCall): Next | Refused {
  const last = AGENT_ID.test(c.to) ? asks(b).filter(m => m.from === c.to).at(-1) : undefined
  return say(b, { at: c.at, from: null, to: c.to, kind: last ? 'answer' : 'note', body: c.body, ...(last ? { replyTo: last.id, ...(last.task ? { task: last.task } : {}) } : {}) })
}

export type UserTaskCall = { at: number; to: string; body: string }
/** The person hands work to an agent (by id) or to any agent of a role: a task from nobody, titled by the first line of its brief */
export function userTask(b: Board, c: UserTaskCall): Next | Refused {
  const first = c.body.split('\n').map(l => l.trim()).find(l => l) ?? ''
  const title = first.length > 80 ? first.slice(0, 79) + '…' : first
  return delegate(b, { at: c.at, from: null, title, brief: c.body, ...(AGENT_ID.test(c.to) ? { to: c.to } : { role: c.to }) })
}

/** What an agent has not read: addressed to it, to all (not its own) or to its role */
export function inbox(b: Board, agent: string): Message[] {
  const role = b.agents[agent]?.role
  return b.messages.filter(m => m.from !== agent && !m.readBy.includes(agent) && (m.to === agent || m.to === 'all' || (role !== undefined && m.to === 'role:' + role)))
}

/** The agent has read what is in its inbox, or only the messages named. The same board when there is nothing to read. */
export function read(b: Board, agent: string, only?: readonly string[]): Board {
  const unread = new Set(inbox(b, agent).map(m => m.id).filter(id => only === undefined || only.includes(id)))
  if (!unread.size) return b
  return bump(b, { messages: b.messages.map(m => unread.has(m.id) ? { ...m, readBy: [...m.readBy, agent] } : m) })
}

export type DelegateCall = {
  at: number; from: string | null; title: string; brief: string; to?: string; role?: string
  step?: Task['step']; needs?: string[]; files?: string[]; budget?: Task['budget']
}
/** Hands work to an agent or to any agent of a role. The task is open until it is claimed; its addressee gets a handoff message. */
export function delegate(b: Board, c: DelegateCall): Next | Refused {
  const bad = speaker(b, c.from)
  if (bad) return refuse(bad)
  if (c.to === undefined && c.role === undefined) return refuse('a task goes to an agent or a role')
  if (c.to !== undefined && c.role !== undefined) return refuse('a task goes to an agent or a role, not both')
  if (c.to !== undefined && !b.agents[c.to]) return refuse(c.to + ' is not on the board')
  if (c.to !== undefined && b.agents[c.to]!.status === 'gone') return refuse(c.to + ' is gone')
  if (c.role !== undefined && (!/^[a-z0-9-]+$/.test(c.role) || c.role === 'all' || c.role === 'user')) return refuse('role: not a role name')
  if (!c.title.trim()) return refuse('title: empty')
  if (c.brief.length > BRIEF_MAX) return refuse('brief: longer than ' + BRIEF_MAX)
  for (const n of c.needs ?? []) if (!b.tasks[n]) return refuse('needs: no task ' + n)
  const id = 't' + (b.rev + 1)
  const task: Task = {
    title: c.title, brief: c.brief, from: c.from, to: null, role: null, step: c.step ?? null, needs: c.needs ?? [], state: 'open',
    worktree: null, files: [...new Set(c.files ?? [])], budget: c.budget ?? null, result: null, at: { created: c.at, claimed: null, finished: null },
  }
  if (c.to !== undefined) task.to = c.to
  else task.role = c.role!
  const handoff: Message = { id: 'm' + (b.rev + 1), at: c.at, from: c.from, to: c.to ?? 'role:' + c.role, kind: 'handoff', body: id + ': ' + c.title.slice(0, 200), replyTo: null, task: id, readBy: [] }
  const all = [...b.messages, handoff]
  const cut = Math.max(0, all.length - MAX_MESSAGES)
  return { ok: true, board: bump(b, { tasks: { ...b.tasks, [id]: task }, messages: all.slice(cut) }), id, archived: all.slice(0, cut) }
}

export type ClaimCall = { at: number; agent: string; task: string }
/** An agent takes an open task: the one addressed to it, or one for its role, once what it needs is done and its paths are free. */
export function claim(b: Board, c: ClaimCall): Next | Refused {
  const a = b.agents[c.agent]
  if (!a) return refuse(c.agent + ' is not on the board')
  if (a.status === 'gone') return refuse(c.agent + ' is gone')
  const t = b.tasks[c.task]
  if (!t) return refuse('no task ' + c.task)
  if (a.task) return refuse(c.agent + ' already holds ' + a.task)
  if (t.state !== 'open') return refuse(c.task + ' is ' + (t.state === 'claimed' || t.state === 'running' ? 'claimed' : t.state))
  if (t.to !== null && t.to !== c.agent) return refuse(c.task + ' is addressed to ' + t.to)
  if (t.to === null && t.role !== a.role) return refuse(c.task + ' is for the role ' + t.role)
  for (const n of t.needs) if (b.tasks[n]!.state !== 'done') return refuse(c.task + ' waits on ' + n)
  for (const f of t.files) {
    const held = b.claims.find(k => overlaps(k.path, f))
    if (held) return refuse(f + ' is claimed by ' + held.task)
  }
  const task: Task = { ...t, state: 'claimed', to: c.agent, worktree: { path: a.worktree, branch: a.branch }, at: { ...t.at, claimed: c.at } }
  return {
    ok: true,
    board: bump(b, {
      tasks: { ...b.tasks, [c.task]: task },
      agents: { ...b.agents, [c.agent]: { ...a, status: 'working', task: c.task } },
      claims: [...b.claims, ...t.files.map(path => ({ path, by: c.agent, task: c.task, at: c.at }))],
    }),
  }
}

/** a task ends or is handed to review: the agent holding it is free; an end also frees its paths */
function settle(b: Board, id: string, task: Task, ending: boolean): Partial<Board> {
  const agents = { ...b.agents }
  const holder = task.to && agents[task.to]
  if (holder && holder.task === id) agents[task.to!] = freed(holder)
  return { tasks: { ...b.tasks, [id]: task }, agents, claims: ending ? b.claims.filter(k => k.task !== id) : b.claims }
}

export type ReportCall = { at: number; agent: string | null; task: string; state: 'running' | 'review' | 'done' | 'failed'; result?: TaskResult }
/** The agent holding a task (or the user, null) says where it stands. Review, done and failed carry a result; done and failed end it. */
export function report(b: Board, c: ReportCall): Next | Refused {
  const bad = speaker(b, c.agent)
  if (bad) return refuse(bad)
  const t = b.tasks[c.task]
  if (!t) return refuse('no task ' + c.task)
  if (t.state === 'open') return refuse(c.task + ' is not claimed')
  if (t.state === 'done' || t.state === 'failed' || t.state === 'cancelled') return refuse(c.task + ' is ' + t.state)
  const closer = t.state === 'review' && c.agent !== null && c.agent === t.from && c.state !== 'review'
  if (c.agent !== null && t.to !== c.agent && !closer) return refuse(c.agent + ' does not hold ' + c.task)
  if (c.state !== 'running' && !c.result) return refuse(c.state + ' needs a result')
  if (c.result && !c.result.summary.trim()) return refuse('summary: empty')
  if (t.state === 'review' && c.state === 'review') return refuse(c.task + ' is in review')
  if (t.state === 'review' && c.state === 'running') {
    const h = b.agents[t.to!]!
    if (h.status === 'gone') return refuse(t.to + ' is gone')
    if (h.task) return refuse(t.to + ' already holds ' + h.task)
    const task: Task = { ...t, state: 'running' }
    return { ok: true, board: bump(b, { tasks: { ...b.tasks, [c.task]: task }, agents: { ...b.agents, [t.to!]: { ...h, status: 'working', task: c.task } } }) }
  }
  const ending = c.state === 'done' || c.state === 'failed'
  const task: Task = { ...t, state: c.state, result: c.result ?? t.result, at: { ...t.at, finished: ending ? c.at : t.at.finished } }
  return { ok: true, board: bump(b, c.state === 'running' ? { tasks: { ...b.tasks, [c.task]: task } } : settle(b, c.task, task, ending)) }
}

export type CancelCall = { at: number; by: string | null; task: string }
/** The one who asked, the one who holds it, or the user stops a task that is not finished. */
export function cancel(b: Board, c: CancelCall): Next | Refused {
  const bad = speaker(b, c.by)
  if (bad) return refuse(bad)
  const t = b.tasks[c.task]
  if (!t) return refuse('no task ' + c.task)
  if (!LIVE.includes(t.state)) return refuse(c.task + ' is ' + t.state)
  if (c.by !== null && c.by !== t.from && c.by !== t.to) return refuse(c.by + ' may not cancel ' + c.task)
  return { ok: true, board: bump(b, settle(b, c.task, { ...t, state: 'cancelled', at: { ...t.at, finished: c.at } }, true)) }
}

export type SpawnCall = { at: number; by: string | null; use: string; task: string | null; why: string; overrides: Spawn['overrides'] }
/** Asks for an agent to be started from a fleet template. It is pending until something decides it (policy or the user). */
export function requestSpawn(b: Board, c: SpawnCall): Next | Refused {
  const bad = speaker(b, c.by)
  if (bad) return refuse(bad)
  if (!c.use) return refuse('use: empty')
  if (c.task && !b.tasks[c.task]) return refuse('task: no task ' + c.task)
  const id = 's' + (b.rev + 1)
  const spawn: Spawn = { by: c.by, use: c.use, task: c.task, why: c.why, overrides: c.overrides, state: 'pending', approvedBy: null, agent: null, at: c.at }
  return { ok: true, board: bump(b, { spawns: { ...b.spawns, [id]: spawn } }), id }
}

/** The id a host's name makes: letters and digits only, since an agent's id is a-<host>-<n> */
const hostName = (host: string) => host.toLowerCase().replace(/[^a-z0-9]/g, '') || 'agent'
/** A fresh agent id for a host: the same as a session that registers itself gets (core/fleet/boardtools.ts keeps its own copy of this rule). */
export function newAgentId(b: Board, host: string): string {
  const n = 1 + Math.max(0, ...Object.keys(b.agents).map(k => Number(/-(\d+)$/.exec(k)?.[1] ?? 0)))
  return 'a-' + hostName(host) + '-' + n
}

/** A plan step's task that no agent holds yet is cancelled when the spawn made for it will not start one: nothing is left open for an agent that will not come, and the run that waits on it is told */
function withdrawn(b: Board, s: Spawn, at: number): Partial<Board> {
  const t = s.task ? b.tasks[s.task] : undefined
  if (!t || t.step === null || t.state !== 'open' || t.to !== null) return {}
  return settle(b, s.task!, { ...t, state: 'cancelled', at: { ...t.at, finished: at } }, true)
}

export type DecideSpawnCall = { at: number; spawn: string; state: 'approved' | 'denied'; by: 'policy' | 'user' }
/** A pending spawn is approved or denied, by policy or by the user. */
export function decideSpawn(b: Board, c: DecideSpawnCall): Next | Refused {
  const s = b.spawns[c.spawn]
  if (!s) return refuse('no spawn ' + c.spawn)
  if (s.state !== 'pending') return refuse(c.spawn + ' is ' + s.state)
  const next: Spawn = { ...s, state: c.state, approvedBy: c.state === 'approved' ? c.by : null }
  return { ok: true, board: bump(b, { spawns: { ...b.spawns, [c.spawn]: next }, ...(c.state === 'denied' ? withdrawn(b, s, c.at) : {}) }) }
}

export type SpawnedCall = { at: number; spawn: string; agent: string; info: AgentInfo }
/** An approved spawn has started its agent: the agent is on the board, idle, of the spawn's template and child of whoever asked. */
export function spawned(b: Board, c: SpawnedCall): Next | Refused {
  const s = b.spawns[c.spawn]
  if (!s) return refuse('no spawn ' + c.spawn)
  if (s.state !== 'approved' || s.agent) return refuse(c.spawn + ' is ' + s.state)
  if (!agentId(c.agent)) return refuse(c.agent + ' is not an agent id')
  if (b.agents[c.agent]) return refuse(c.agent + ' is already on the board')
  const agent: Agent = { ...c.info, template: s.use, parent: s.by, status: 'idle', task: null, seen: c.at }
  const next: Spawn = { ...s, state: 'started', agent: c.agent }
  return { ok: true, board: bump(b, { agents: { ...b.agents, [c.agent]: agent }, spawns: { ...b.spawns, [c.spawn]: next } }) }
}

export type FailedSpawnCall = { at: number; spawn: string }
/** An approved spawn could not start its agent. */
export function failedSpawn(b: Board, c: FailedSpawnCall): Next | Refused {
  const s = b.spawns[c.spawn]
  if (!s) return refuse('no spawn ' + c.spawn)
  if (s.state !== 'approved') return refuse(c.spawn + ' is ' + s.state)
  return { ok: true, board: bump(b, { spawns: { ...b.spawns, [c.spawn]: { ...s, state: 'failed' } }, ...withdrawn(b, s, c.at) }) }
}
