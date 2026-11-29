// Claude Code as a run's host (ADR 0027): the RunHost that carries a step's effects out on the engine. It is written against `RunEngine`, the few things of the engine it
// uses, so it is tested with fakes and the hooks pass the real one. A prompt goes out once the hook that asked has returned, one at a time (a newer one replaces it
// and a recall takes it back); a timer, a probe or the Check that finishes comes back as an event through `dispatch`. No Node here: the engine's clock does the timing.

import type { Effect, Run, RunEvent, Timer } from '../run.ts'
import { checkOfRun } from '../run.ts'
import * as boardtools from '../fleet/boardtools.ts'
import type { RunHost } from './runner.ts'
import type { ToolResult } from './tools.ts'
import { describeItem, endsAtMax, probeOf, readProbe, type BoardReading, type Reading, type WaitItem } from './waits.ts'
import type { Check } from '../checks.ts'
import { isJsonPlan } from '../paths.ts'
import { patchPlan, planState, runFileOf, tickPlan, type PlanIO, type PlanState, type Ticker } from '../plan/planread.ts'
import { keepRun } from './runstore.ts'

/** How many lines of a Check's output a review is handed, and how many characters of it are kept while it runs */
export const CHECK_TAIL = 40
export const CHECK_TAIL_CHARS = 20_000

/**
 * How a Check ended, in the words a review or a wake carries: a pass or a failure with the end of its output, a timeout at the plan's limit, a Check that could not start. A pass is the exit the Check
 * names and, when it names a word, an output that holds it (the whole of what the host kept, not the tail alone): otherwise it failed, and says so.
 */
export function checkEnd(o: { code: number | null; timedOut?: true; error?: string }, out: string, minutes: number, pass: { exit: number; contains: string | null } = { exit: 0, contains: null }): { ok: boolean; tail: string; ended: 'pass' | 'fail' | 'timeout' | 'unstarted'; exit: number | null } {
  const tailOf = (s: string) => s.trimEnd().split('\n').slice(-CHECK_TAIL).join('\n')
  if (o.timedOut) {
    return { ok: false, ended: 'timeout', exit: null, tail: `The check took longer than ${minutes} minutes and was stopped (its limit is the plan's Check timeout: line, ten minutes when there is none).${out.trim() ? ` The end of its output so far:\n${tailOf(out)}` : ''}` }
  }
  if (o.error !== undefined) return { ok: false, ended: 'unstarted', exit: null, tail: `The check could not start: ${o.error}` }
  if (o.code !== pass.exit) return { ok: false, ended: 'fail', exit: o.code, tail: tailOf(out) }
  if (pass.contains !== null && !out.includes(pass.contains)) {
    return { ok: false, ended: 'fail', exit: o.code, tail: `The check exited ${o.code} but its output did not contain "${pass.contains}". The end of its output:\n${tailOf(out)}` }
  }
  return { ok: true, ended: 'pass', exit: o.code, tail: tailOf(out) }
}

/** What the host uses of the engine */
export type RunEngine = {
  now(): Promise<number>
  after(ms: number, fn: () => void): { cancel(): void }
  submit(text: string): Promise<unknown>
  clear(): Promise<unknown>
  toast(text: string): void
  /** Whether a prompt must wait for the hook that asked to return (a command's), else it goes at once; absent: it waits */
  later?(): boolean
  readFile(path: string): Promise<string>
  writeFile(path: string, text: string): Promise<void>
  exists(path: string): Promise<boolean>
  run(argv: string[]): Promise<{ exitCode: number; stdout: string }>
  /** The board as a wait on it reads it, for the session that waits (adapters/board-port.ts's readingOf over the store, or the same through the engine's files); none: the host cannot read the board, and a wait on it is cleared, saying so */
  board?(): Promise<BoardReading | null>
  spawnAgent(o: { prompt: string; description: string; model: string }): Promise<{ agentId?: string; deny?: unknown } | null>
  /** Closes a task of the board as done, as the session that delegated it, once its step's check passed (adapters/board-port.ts's closeBoard on Node, bin/pace-board.ts for Claude Code); none: the host cannot, and the task stays in review */
  close?(o: { task: string }): Promise<{ ok: true } | { ok: false; why: string }>
  /** Asks the fleet for a step of the plan (the brief is what the agent is told): the task it was delegated as, the spawn that waits for the person, or why it could not go (adapters/board-port.ts's assignBoard on Node, bin/pace-board.ts for Claude Code); none: the host cannot, and the run asks again after a while */
  assign?(o: { plan: string; id: string; title: string; brief: string; use: string }): Promise<boardtools.Assigned>
}

/**
 * What a `verify` effect comes to, as the `verified` event says it (without its time): the plan's check for step `id` run in the worktree of the task the step went as, how it ended, who reported the task and what they
 * said, and the plan as it stands after. The task's worktree and its agent are what the board's reading says (`board`: none where the host cannot read it); a task that is not back to be checked, a board that cannot be
 * read and a check the plan lacks or that cannot be run are `unstarted`, with the reason. Shared by the hosts that carry the effect out (the engine's and Codex's).
 */
export async function verifiedOf(o: {
  run: Run; id: string; check: string; task: string
  board?: () => Promise<BoardReading | null> | BoardReading | null
  /** Closes the task as done once the check passed: what it says is kept in the event when it could not */
  close?: (task: string) => Promise<{ ok: true } | { ok: false; why: string }>
  runCheck: RunPorts['runCheck']
  readPlan: () => Promise<PlanState | null>
}): Promise<Omit<Extract<RunEvent, { kind: 'verified' }>, 'at'>> {
  const told = async (r: { result: 'pass' | 'fail' | 'timeout' | 'unstarted'; by?: { agent: string; host: string }; summary?: string; output?: string; exit?: number | null; why?: string; closeFailed?: string }) => {
    const state = await o.readPlan().catch(() => null)
    return { kind: 'verified' as const, id: o.id, ...r, revision: state?.revision ?? 0, ticks: state?.ticks ?? 0, steps: state?.steps ?? [] }
  }
  const c = checkOfRun(o.run, o.check)
  if (!c) return told({ result: 'unstarted', why: 'the plan has no check ' + o.check })
  if (!o.board) return told({ result: 'unstarted', why: 'this host cannot read the board' })
  const back = boardtools.taskBack(await Promise.resolve(o.board()).catch(() => null), o.task)
  if (!back.ok) return told({ result: 'unstarted', why: back.why })
  const r = await o.runCheck(c, o.run.plan, back.worktree).catch((e: unknown) => ({ ended: 'unstarted' as const, tail: '', exit: undefined, why: 'the check could not be run: ' + (e instanceof Error ? e.message : String(e)) }))
  // The check passed: the task is the delegator's to close, so that its agent is freed to be closed; what keeps it from closing is said with the pass, and the step is ticked all the same
  const closed = r.ended === 'pass' && o.close ? await o.close(o.task).catch((e: unknown) => ({ ok: false as const, why: e instanceof Error ? e.message : String(e) })) : null
  return told({ result: r.ended, by: back.by, summary: back.summary, ...(r.tail ? { output: r.tail } : {}), ...(r.exit !== undefined ? { exit: r.exit } : {}), ...('why' in r ? { why: r.why } : {}), ...(closed && !closed.ok ? { closeFailed: closed.why } : {}) })
}

/** What the host needs of the hooks around it */
export type RunPorts = {
  /** The run as it is now: its plan, its Check */
  run(): Run
  save(run: Run): Promise<void>
  /** An event the host heard: a timer, a probe, the Check, a subagent started */
  dispatch(e: RunEvent): void | Promise<void>
  answer(result: ToolResult): void
  /** Who ticks and keeps the run: the session, the host and the model, for run.json to say who finished a step; absent: pace itself */
  who?(): Ticker['by']
  /** The plan file as the turn began or as pace last wrote it, for a host that guards it: a patch is refused when the file on disk is anything else (changed outside pace_replan) */
  baseline?(plan: string): string | undefined
  /** Runs a Check as data, the goal's as captured at the start (core/run/checkrun.ts says what it runs, where and with what environment; `plan` says which kind of plan it came from): how it ended, and the end of its output */
  runCheck(check: Check, plan: string, cwd?: string): Promise<{ tail: string; ended: 'pass' | 'fail' | 'timeout' | 'unstarted'; exit?: number | null }>
  /** The prompt for a subagent out on a fan-out, for its step */
  fanoutPrompt(goal: string, step: string, n: number): string
}

/**
 * What a host keeps between calls: the prompt waiting to go out, the armed timers, each wait's probes, the Checks under way. Hooks build a host (and its engine) on
 * each call, as the engine's `$` may not be kept, so this lives apart, once.
 */
export type HostState = { pending: { cancel(): void } | undefined; timers: Map<Timer, { cancel(): void }>; polls: Map<string, () => void>; checking: Map<string, object>; running: Set<Promise<void>>; checkDone: Promise<void> | undefined; told: string | null }
export const newHostState = (): HostState => ({ pending: undefined, timers: new Map(), polls: new Map(), checking: new Map(), running: new Set(), checkDone: undefined, told: null })

/**
 * `checking` holds, for each Check id, the token of the run of it that counts: a newer check() of the same id, or a killCheck() (which empties it), makes an older end be ignored, and another id is left alone.
 * `running` holds the Checks in flight, and `checkDone` is the promise of all of them, for a hook that holds its turn until they are done.
 */

/** Who ticked a step when the host does not say */
const PACE: Ticker['by'] = { session: 'run', host: 'pace', model: null, agent: null }

export function engineRunHost(eng: RunEngine, p: RunPorts, st: HostState = newHostState()): RunHost {
  const { timers, polls } = st
  /** The plan's files through the engine: a file that is not there reads as empty, and a whole-file write is all there is (a `.prev` that must go is emptied) */
  const io: PlanIO = { read: path => eng.readFile(path).catch(() => ''), write: (path, text) => eng.writeFile(path, text), exists: path => eng.exists(path) }
  const emit = async (make: (at: number) => RunEvent) => { await p.dispatch(make(await eng.now())) }

  /** The run on a plan file is kept in its run file (core/run/runstore.ts); what cannot be kept is said once, until it can, and the run goes on in memory */
  const keep = async (run: Run, plan: string, quiet: boolean): Promise<void> => {
    const kept = await keepRun(io, plan, { ...run, plan }, await eng.now())
    if (kept.ok) { st.told = null; return }
    if (quiet || st.told === kept.why) return
    st.told = kept.why
    eng.toast(`pace: the run is not kept in ${runFileOf(plan)}: ${kept.why}`)
  }

  /** One item's probe, polled until it clears (or the item's maximum, which the other timer holds) */
  function watch(id: string, item: WaitItem, index: number, off: { v: boolean }, handles: { cancel(): void }[]): void {
    const probe = probeOf(item)
    if (!probe) return
    const look = (): void => {
      handles.push(eng.after(0, async () => {
        if (off.v) return
        let reading: Reading
        try {
          reading = probe.kind === 'file' ? { exists: await eng.exists(probe.path) } : probe.kind === 'board' ? { board: (await eng.board?.()) ?? null } : await eng.run([probe.command, ...probe.args]).then(r => ({ code: r.exitCode, stdout: r.stdout }))
        } catch { reading = { code: 127, stdout: '' } }
        if (off.v) return
        const r = readProbe(item, reading)
        if (r.state === 'waiting') { handles.push(eng.after(probe.every, look)); return }
        void emit(at => ({ at, kind: 'wait.item', id, index, text: r.text }))
      }))
    }
    look()
  }

  return {
    async store(state) {
      const before = p.run()
      await p.save(state)
      const plan = isJsonPlan(state.plan) ? state.plan : isJsonPlan(before.plan) ? before.plan : null
      // A run that is done is the file's to say once its last step is (a step is ticked after the run is stored): the tick that finishes the plan keeps it
      if (plan) await keep(state, plan, state.phase === 'done')
    },
    send(prompt, clear) {
      st.pending?.cancel()
      st.pending = undefined
      const go = (): void | Promise<void> => {
        if (eng.later && !eng.later()) return eng.submit(prompt).then(() => {}, told(eng, 'the prompt could not be sent'))
        st.pending = eng.after(0, () => { st.pending = undefined; void eng.submit(prompt).catch(told(eng, 'the prompt could not be sent')) })
      }
      if (!clear) return go()
      eng.toast('pace: handing off to a fresh context')
      return eng.clear().then(go)
    },
    recall() { st.pending?.cancel(); st.pending = undefined },
    async tick(index, evidence, substep, by) {
      const plan = p.run().plan
      // A step an agent of the fleet did is ticked as that agent (its host and id), by the session that checked it
      const who = p.who?.() ?? PACE
      const r = await tickPlan(io, plan, index, { at: await eng.now(), evidence: evidence ?? 'ticked by pace', by: by ? { session: who.session, host: by.host, model: null, agent: by.agent } : who }, substep)
      if (!r.ok) { eng.toast(`pace: step ${index + 1} was not ticked: ${r.why}`); return }
      const now = p.run()
      if (isJsonPlan(plan) && now.phase === 'done') await keep(now, plan, false)
    },
    async replan(why, patch) {
      const planPath = p.run().plan
      const baseline = p.baseline?.(planPath)
      const r = await patchPlan(io, planPath, patch, { why, at: await eng.now(), ...(baseline !== undefined ? { baseline } : {}) }).catch(e => ({ ok: false as const, why: String(e) }))
      if (!r.ok) eng.toast(`pace: the plan was not patched: ${r.why}`)
      // Not awaited: the event comes back through the run's queue, which is waiting on this effect
      void emit((at): RunEvent => (r.ok ? { at, kind: 'plan.patched', ok: true, revision: r.revision, summary: r.summary } : { at, kind: 'plan.patched', ok: false, why: r.why }))
    },
    answer: r => p.answer(r),
    async arm(timer, at) {
      timers.get(timer)?.cancel()
      const left = Math.max(0, at - (await eng.now()))
      timers.set(timer, eng.after(left, () => { timers.delete(timer); void emit(now => ({ at: now, kind: 'timer', name: timer })) }))
    },
    disarm(timer) {
      for (const [name, t] of timers) if (timer === 'all' || timer === name) { t.cancel(); timers.delete(name) }
    },
    poll(id, items, indexes) {
      polls.get(id)?.()
      const off = { v: false }
      const handles: { cancel(): void }[] = []
      items.forEach((item, k) => {
        const index = indexes?.[k] ?? k
        handles.push(eng.after(item.max * 1000, () => { if (!off.v) void emit(at => ({ at, kind: 'wait.item', id, index, text: describeItem(item) + (endsAtMax(item) ? ' is up' : ''), ...(endsAtMax(item) ? {} : { timedOut: true }) })) }))
        watch(id, item, index, off, handles)
      })
      polls.set(id, () => { off.v = true; handles.forEach(h => h.cancel()) })
    },
    unpoll(id) { polls.get(id)?.(); polls.delete(id) },
    async check(revision, id) {
      const run = p.run()
      const check = checkOfRun(run, id)
      if (!check) return
      const mine = {}
      st.checking.set(check.id, mine)
      // The promise of the whole Check, its end told to the run included, is kept for a hook that holds its turn until the Checks are done
      const done: Promise<void> = p.runCheck(check, run.plan).then(async r => {
        if (st.checking.get(check.id) !== mine) return
        st.checking.delete(check.id)
        const plan = await planState(io, run.plan)
        await emit(at => ({ at, kind: 'check.finished', ...(id !== undefined ? { check: id } : {}), result: r.ended, revision, current: plan.revision, ticks: plan.ticks, allTicked: plan.steps.length > 0 && plan.steps.every(s => s.state === 'done'), ...(r.exit !== undefined ? { exit: r.exit } : {}), ...(r.tail ? { output: r.tail } : {}) }))
      }).catch(told(eng, 'the end of a Check could not be told to the run')).then(() => { st.running.delete(done) })
      st.running.add(done)
      st.checkDone = Promise.all(st.running).then(() => {})
    },
    killCheck() { st.checking.clear() },
    verify(plan, id, check, task) {
      // In the background, as a Check is: the run's queue is waiting on this effect, and what the check says comes back through it as an event
      const done: Promise<void> = verifiedOf({ run: p.run(), id, check, task, ...(eng.board ? { board: eng.board } : {}), ...(eng.close ? { close: (t: string) => eng.close!({ task: t }) } : {}), runCheck: p.runCheck, readPlan: () => planState(io, plan) })
        .then(e => emit(at => ({ at, ...e })))
        .catch(told(eng, 'what a task check found could not be told to the run')).then(() => { st.running.delete(done) })
      st.running.add(done)
      st.checkDone = Promise.all(st.running).then(() => {})
    },
    async fanout(steps) {
      const run = p.run()
      const ids: string[] = []
      const started: string[] = []
      for (const [i, step] of steps.entries()) {
        const r = await eng.spawnAgent({ prompt: p.fanoutPrompt(run.ultra?.goal ?? '', step, i + 1), description: ('pace: ' + step).slice(0, 60), model: run.ultra?.gear.subagentModel ?? '' }).catch(() => null)
        if (!r || r.deny) continue
        started.push(step)
        if (r.agentId) ids.push(r.agentId)
      }
      // Not awaited: the event comes back through the run's queue, which is waiting on this effect
      void emit(at => ({ at, kind: 'agents', ids, started }))
    },
    async assign(plan, id, title, use) {
      if (!eng.assign) return
      const step = (await planState(io, plan).catch(() => null))?.steps.find(x => x.id === id)
      const brief = boardtools.assignBrief(plan, id, title, step)
      const answer: boardtools.Assigned = await eng.assign({ plan, id, title, brief, use }).catch((e: unknown) => ({ refused: e instanceof Error ? e.message : String(e) }))
      // Not awaited: the event comes back through the run's queue, which is waiting on this effect
      void emit((at): RunEvent => ({ at, kind: 'assigned', id, ...answer }))
    },
    toast: text => eng.toast(text),
  }
}

/** The effects a step gave that need the engine, for a test to read; not used by the hooks */
export type { Effect }

/** A handler for what fails where no one waits on the result: the person is told, as a toast, and what came of it is the run's to take up again */
const told = (eng: RunEngine, what: string) => (e: unknown): void => eng.toast(`pace: ${what}: ${e instanceof Error ? e.message : String(e)}`)
