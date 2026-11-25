// What an MCP server and the host's process share for one session (bin/pace-mcp.ts): two files in a folder. The run file holds the run as the host
// last stored it, with the room, the plan's steps and how many of the inbox's events the host has applied; the inbox holds the tool calls the server
// answered, a line each, for the host to dispatch to its own runner. The host is the only writer of the run file (one writer of the feed); the server only
// appends to the inbox. The server answers from the run file with the inbox's unapplied events stepped over it, so several calls in a row see one another.
// Files are injected (a `Files` port), so this module and its tests run everywhere.

import { step, type Run, type RunEvent, type RunHost, type Runner, type Step } from '../../core/api.ts'
import type { Room } from '../../core/throttle.ts'

export type Files = { read(path: string): string | undefined; write(path: string, text: string): void; append(path: string, text: string): void }

/** `refused`: why the host's plan is refused (a plan file that is not valid), when it is: a step done is answered with it; `ticks`: the plan state's count of ticks, which the events the server queues carry (absent: the steps done stand in) */
export type RunFile = { run: Run; room: Room; steps: Step[]; applied: number; refused?: string; ticks?: number }

const safe = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, '_')
export const runPath = (dir: string, key: string) => `${dir}/${safe(key)}.run.json`
export const inboxPath = (dir: string, key: string) => `${dir}/${safe(key)}.inbox.jsonl`

const lines = (text: string | undefined): string[] => (text ?? '').split('\n').filter(Boolean)
const json = (line: string): unknown => { try { return JSON.parse(line) } catch { return undefined } }

/** The run file, or undefined when there is none or it does not read */
export function readRunFile(files: Files, dir: string, key: string): RunFile | undefined {
  const raw = files.read(runPath(dir, key))
  const v = raw === undefined ? undefined : (json(raw) as Partial<RunFile> | undefined)
  if (!v || typeof v !== 'object' || !v.run || !v.room || !Array.isArray(v.steps)) return undefined
  return { run: v.run, room: v.room, steps: v.steps, applied: typeof v.applied === 'number' ? v.applied : 0, ...(typeof v.refused === 'string' ? { refused: v.refused } : {}), ...(typeof v.ticks === 'number' ? { ticks: v.ticks } : {}) }
}

/** The inbox's events from the `from`th on; a line that does not read is skipped */
export function inboxFrom(files: Files, dir: string, key: string, from = 0): RunEvent[] {
  return lines(files.read(inboxPath(dir, key))).slice(from).flatMap(l => { const e = json(l); return e && typeof e === 'object' ? [e as RunEvent] : [] })
}

/** The run as the server sees it now: the run file with the inbox's unapplied events stepped over it; undefined while no run is on */
export function seenRun(files: Files, dir: string, key: string): { run: Run; room: Room; steps: Step[]; refused?: string; ticks?: number } | undefined {
  const f = readRunFile(files, dir, key)
  if (!f || f.run.phase === 'idle') return undefined
  let run = f.run
  // A step the host has not yet ticked in the plan is ticked here, so a repeated call is answered as the host will see it
  let steps = f.steps
  for (const e of inboxFrom(files, dir, key, f.applied)) {
    const out = step(run, { ...e, ...(e.kind === 'tool' ? { steps } : {}) } as RunEvent, f.room)
    run = out.state
    for (const fx of out.effects) {
      if (fx.kind !== 'tick') continue
      // A sub-step ticked marks that sub-step, and the step with its last; no sub-step named is the step
      steps = steps.map((s, i) => {
        if (i !== fx.index) return s
        if (fx.substep === undefined || !s.substeps) return { ...s, state: 'done' as const }
        const substeps = s.substeps.map(x => (x.id === fx.substep ? { ...x, state: 'done' as const } : x))
        return substeps.every(x => x.state === 'done') ? { ...s, substeps, state: 'done' as const } : { ...s, substeps }
      })
    }
  }
  return { run, room: f.room, steps, ...(f.refused ? { refused: f.refused } : {}), ...(f.ticks !== undefined ? { ticks: f.ticks } : {}) }
}

export const enqueue = (files: Files, dir: string, key: string, e: RunEvent): void => files.append(inboxPath(dir, key), JSON.stringify(e) + '\n')

/**
 * A port that keeps the run file as the run is stored, then passes every call on to `inner` (the host's own port). `refused` and `ticks` are what the host reads of its plan (a plan file that is not valid, the
 * plan state's count of ticks): they go into the file when it says them. `refile` writes the file again with what the host reads now and stores nothing, for a host that sees its plan change between stores.
 */
export function fileHost(files: Files, dir: string, key: string, inner: RunHost, now: { room: () => Room; steps: () => Step[]; applied: () => number; refused?: () => string | null; ticks?: () => number }): RunHost & { refile(run: Run): void } {
  const refile = (run: Run): void => {
    const refused = now.refused?.()
    const ticks = now.ticks?.()
    files.write(runPath(dir, key), JSON.stringify({ run, room: now.room(), steps: now.steps(), applied: now.applied(), ...(refused ? { refused } : {}), ...(ticks !== undefined ? { ticks } : {}) } satisfies RunFile))
  }
  return {
    ...inner,
    refile,
    store: async s => {
      refile(s)
      await inner.store(s)
    },
  }
}

/** The host's side of the inbox: dispatches each event the server queued since the last pump, in order, to the host's runner; returns how many it applied */
export function pump(files: Files, dir: string, key: string, r: Runner, applied: { n: number }): Promise<number> {
  const run = async (): Promise<number> => {
    const events = inboxFrom(files, dir, key, applied.n)
    for (const e of events) { applied.n++; await r.dispatch(e) }
    return events.length
  }
  // one pump at a time per applied counter: a second caller (the timer, the end of a turn) waits for the one running and then reads what is left, so no event is dispatched twice
  const after = (chain.get(applied) ?? Promise.resolve()).then(run, run)
  chain.set(applied, after.catch(() => 0))
  return after
}

const chain = new WeakMap<{ n: number }, Promise<unknown>>()
