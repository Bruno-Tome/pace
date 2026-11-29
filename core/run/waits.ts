// What a run can wait on, as data (.agents/decisions/0027-meter-driver-tools.md, "Waits"). A wait is typed items, each with a
// maximum; pace builds the probe for each from its typed fields, never from a string the model wrote, so it is no way around
// the permission prompts and cannot be quoted wrong. A host only runs a probe (a command, or a file to look for) and hands the
// reading back; what it means is read here. Pure; a maximum is in seconds as the model gives it, a probe's interval in ms.

import type { PaceWaitItem } from '../../types'

/** The shortest and longest a wait item's maximum can be, in seconds: ten seconds to a day. A wait with no way out is not one */
export const WAIT_MIN_S = 10
export const WAIT_MAX_S = 24 * 60 * 60

/** What an item waits on, each with a maximum, `max`, after which it is given up (a time: after which it is over); the type is part of the stored run, in types/ */
export type WaitItem = PaceWaitItem

export const WAIT_KINDS = ['process', 'pr', 'file', 'time', 'task', 'subagent', 'shell', 'check', 'message', 'delegated', 'agent', 'spawn'] as const

/** What a wait on the board looks at, as data: who the waiting session is on the board (none before its first board call), what it has not read and from whom, the tasks it delegated by their state, every agent's status, and what is asked of the person */
export type BoardReading = {
  me: string | null
  unread: { id: string; from: string | null }[]
  delegated: Record<string, string>
  /** The tasks it delegated as a task came back is read: who holds it and their host, where its worktree is, and what its result says. A reading from before has none */
  tasks?: Record<string, { state: string; to: string | null; host: string | null; worktree: string | null; summary: string | null }>
  agents: Record<string, string>
  /** What agents have asked the person and the person has not answered: who asked and what (cut), for the person's toast and their view of the fleet */
  asks: { id: string; from: string; body: string }[]
  /** Each spawn by its state, and the agent it started: for a wait on a spawn. A reading from before has none */
  spawns?: Record<string, { state: string; agent: string | null }>
  /** What agents ask the person to approve: the spawns waiting for their answer, oldest first, for their toast and their view of the fleet. A reading from before has none */
  requests?: { id: string; by: string | null; use: string; why: string }[]
}

/** How a host looks: run `command` with `args` (no shell) and read its exit code and output, look for `path`, or read the board; again after `every` ms */
export type Probe =
  | { kind: 'command'; command: string; args: string[]; every: number }
  | { kind: 'file'; path: string; every: number }
  | { kind: 'board'; every: number }

/** What a host saw: a command's exit code and output, whether the file is there, or the board (none when it could not be read) */
export type Reading = { code: number; stdout: string } | { exists: boolean } | { board: BoardReading | null }

/** What a reading says: still waiting, the item cleared (and what happened), or the probe could not be read (a host tells the run) */
export type Cleared = { state: 'waiting' } | { state: 'cleared'; text: string } | { state: 'unreadable'; text: string }

/** What an event says happened to a subagent, a task, a background shell or a Check */
export type WaitEvent =
  | { kind: 'subagent'; agent: string; status?: string }
  | { kind: 'task'; task: string }
  | { kind: 'shell'; shell: string }
  | { kind: 'check'; check: string; status: string }

const SECOND = 1000
const POLL_FAST = 15 * SECOND
const POLL_PR = 60 * SECOND

/** Whether reaching the maximum is how the item clears: a time, which is over then, where any other item has timed out */
export const endsAtMax = (item: WaitItem): boolean => item.kind === 'time'

/** How to look at an item, or null for one nothing polls: a time ends by the clock, and a task, a subagent and a shell by an event */
export function probeOf(item: WaitItem): Probe | null {
  switch (item.kind) {
    case 'process': return { kind: 'command', command: 'ps', args: ['-p', String(item.pid)], every: POLL_FAST }
    case 'file': return { kind: 'file', path: item.path, every: POLL_FAST }
    case 'pr': return { kind: 'command', command: 'gh', args: ['pr', 'checks', String(item.pr), ...(item.repo ? ['--repo', item.repo] : []), '--json', 'bucket,name,state'], every: POLL_PR }
    case 'message': case 'delegated': case 'agent': case 'spawn': return { kind: 'board', every: POLL_FAST }
    case 'time': case 'task': case 'subagent': case 'shell': case 'check': return null
  }
}

/** Seconds as a person says them: 45 s, 5 min, 1 h 30 min */
export function spanText(seconds: number): string {
  if (seconds < 60) return seconds + ' s'
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60
  return [h ? h + ' h' : '', m ? m + ' min' : '', !h && s ? s + ' s' : ''].filter(Boolean).join(' ')
}

/** An item in words: what it waits on (a time: how long) */
export function describeItem(item: WaitItem): string {
  switch (item.kind) {
    case 'process': return 'process ' + item.pid
    case 'file': return item.path
    case 'pr': return 'PR #' + item.pr + "'s checks" + (item.repo ? ' in ' + item.repo : '')
    case 'time': return spanText(item.max)
    case 'task': return 'task ' + item.task
    case 'subagent': return 'subagent ' + item.agent
    case 'shell': return 'shell ' + item.shell
    case 'check': return item.check ? 'the Check ' + item.check : 'the Check'
    case 'message': return item.from ? 'a message from ' + item.from : 'a message'
    case 'delegated': return 'task ' + item.task + ' you delegated'
    case 'agent': return 'agent ' + item.agent
    case 'spawn': return 'spawn ' + item.spawn
  }
}

type Check = { name?: unknown; bucket?: unknown }

/** The checks `gh pr checks --json bucket,name,state` printed, or null when it printed no list of them */
function checksOf(stdout: string): Check[] | null {
  try {
    const rows: unknown = JSON.parse(stdout)
    return Array.isArray(rows) ? rows : null
  } catch { return null }
}

/**
 * What a reading of an item's probe says. gh exits 1 for a failed check and 8 for a pending one, with the JSON all the
 * same, so the JSON is what is read, not the exit; ps exits 1 when the process is gone. A PR with no checks yet waits.
 */
export function readProbe(item: WaitItem, reading: Reading): Cleared {
  if (item.kind === 'message' || item.kind === 'delegated' || item.kind === 'agent' || item.kind === 'spawn') return readBoard(item, 'board' in reading ? reading.board : null)
  if (item.kind === 'file' && 'exists' in reading) return reading.exists ? { state: 'cleared', text: item.path + ' is there' } : { state: 'waiting' }
  if (!('code' in reading)) return { state: 'unreadable', text: 'could not read ' + describeItem(item) }
  if (item.kind === 'process') {
    if (reading.code === 0) return { state: 'waiting' }
    if (reading.code === 1) return { state: 'cleared', text: describeItem(item) + ' is gone' }
    return { state: 'unreadable', text: 'could not look for ' + describeItem(item) + ' (ps exited ' + reading.code + ')' }
  }
  if (item.kind === 'pr') {
    const rows = checksOf(reading.stdout)
    if (!rows) return { state: 'unreadable', text: 'could not read PR #' + item.pr + "'s checks (gh exited " + reading.code + ')' }
    if (rows.length === 0 || rows.some(r => r.bucket === 'pending')) return { state: 'waiting' }
    const passed = rows.filter(r => r.bucket === 'pass').length
    const failed = rows.filter(r => r.bucket === 'fail' || r.bucket === 'cancel').map(r => String(r.name))
    const skipped = rows.filter(r => r.bucket === 'skipping').length
    const parts = [passed + ' passed', ...(failed.length ? [failed.length + ' did not pass (' + failed.join(', ') + ')'] : []), ...(skipped ? [skipped + ' skipped'] : [])]
    return { state: 'cleared', text: 'PR #' + item.pr + "'s checks finished: " + parts.join(', ') }
  }
  return { state: 'unreadable', text: describeItem(item) + ' has no probe' }
}

/** What the board says of an item that waits on it: a message unread for the waiter, a task it delegated that has ended (or waits for its review), an agent that is no longer working; what is not on the board clears, saying so, rather than waiting for a maximum */
function readBoard(item: Extract<WaitItem, { kind: 'message' | 'delegated' | 'agent' | 'spawn' }>, r: BoardReading | null): Cleared {
  if (!r) return { state: 'unreadable', text: 'could not read the board' }
  switch (item.kind) {
    case 'message': {
      const mine = r.me === null ? [] : item.from === undefined ? r.unread : r.unread.filter(m => m.from === item.from)
      if (!mine.length) return { state: 'waiting' }
      const names = [...new Set(mine.map(m => m.from ?? 'the user'))]
      return { state: 'cleared', text: mine.length === 1 ? 'a message from ' + names[0] + ' is waiting on the board' : mine.length + ' messages are waiting on the board (from ' + names.join(', ') + ')' }
    }
    case 'delegated': {
      if (r.me === null) return { state: 'waiting' }
      const state = r.delegated[item.task]
      if (state === undefined) return { state: 'cleared', text: 'task ' + item.task + ' is not a task you delegated' }
      if (state === 'review') return { state: 'cleared', text: 'task ' + item.task + ' is in review: its result waits for you' }
      return state === 'done' || state === 'failed' || state === 'cancelled' ? { state: 'cleared', text: 'task ' + item.task + ' is ' + state } : { state: 'waiting' }
    }
    case 'spawn': {
      const spawn = r.spawns?.[item.spawn]
      if (spawn === undefined) return { state: 'cleared', text: 'spawn ' + item.spawn + ' is not on the board' }
      if (spawn.state === 'pending' || spawn.state === 'approved') return { state: 'waiting' }
      if (spawn.state === 'started') return { state: 'cleared', text: 'spawn ' + item.spawn + ' started ' + (spawn.agent ?? 'its agent') }
      return { state: 'cleared', text: 'spawn ' + item.spawn + (spawn.state === 'denied' ? ' was denied' : ' ' + spawn.state) }
    }
    case 'agent': {
      const status = r.agents[item.agent]
      if (status === undefined) return { state: 'cleared', text: item.agent + ' is not on the board' }
      return status === 'idle' || status === 'blocked' || status === 'gone' ? { state: 'cleared', text: item.agent + ' is ' + status } : { state: 'waiting' }
    }
  }
}

/** What an event says of an item it clears, or null when it is not that item's: only a subagent, a task, a shell or a Check is cleared by one */
export function clearedBy(item: WaitItem, event: WaitEvent): string | null {
  if (item.kind === 'subagent' && event.kind === 'subagent' && event.agent === item.agent) return 'subagent ' + item.agent + ' reported' + (event.status ? ' (' + event.status + ')' : '')
  if (item.kind === 'task' && event.kind === 'task' && event.task === item.task) return 'task ' + item.task + ' was answered'
  if (item.kind === 'shell' && event.kind === 'shell' && event.shell === item.shell) return 'shell ' + item.shell + ' finished'
  if (item.kind === 'check' && event.kind === 'check' && (item.check === undefined || item.check === event.check)) return 'the Check ' + event.check + ' finished (' + event.status + ')'
  return null
}
