// Claude Code as a run's host (ADR 0027): the RunHost that carries a step's effects out on the engine. It is written against `RunEngine`, the few things of the engine it
// uses, so it is tested with fakes and the hooks pass the real one. A prompt goes out once the hook that asked has returned, one at a time (a newer one replaces it
// and a recall takes it back); a timer, a probe or the Check that finishes comes back as an event through `dispatch`. No Node here: the engine's clock does the timing.

import type { Effect, Run, RunEvent, RunHost, Timer, ToolResult, WaitItem } from '../core/api.ts'
import { describeItem, endsAtMax, probeOf, readProbe, type Reading } from '../core/api.ts'
import { checkMinutes, revisionsOf, stepsOf, tickStep } from '../core/plan.ts'

/** What the host uses of the engine */
export type RunEngine = {
  now(): Promise<number>
  after(ms: number, fn: () => void): { cancel(): void }
  submit(text: string): Promise<unknown>
  clear(): Promise<unknown>
  toast(text: string): void
  readFile(path: string): Promise<string>
  writeFile(path: string, text: string): Promise<void>
  exists(path: string): Promise<boolean>
  run(argv: string[]): Promise<{ exitCode: number; stdout: string }>
  spawnAgent(o: { prompt: string; description: string; model: string }): Promise<{ agentId?: string; deny?: unknown } | null>
}

/** What the host needs of the hooks around it */
export type RunPorts = {
  /** The run as it is now: its plan, its Check */
  run(): Run
  save(run: Run): Promise<void>
  /** An event the host heard: a timer, a probe, the Check, a subagent started */
  dispatch(e: RunEvent): void
  answer(result: ToolResult): void
  /** Runs the goal's Check as captured at the start; its tail says how it ended (see \`checkEnded\`) */
  runCheck(command: string, plan: string, minutes: number): Promise<{ ok: boolean; tail: string }>
  /** The prompt for a subagent out on a fan-out, for its step */
  fanoutPrompt(goal: string, step: string, n: number): string
}

/** How a Check that did not pass ended, from the words \`runCheck\` gives its tail */
export const checkEnded = (r: { ok: boolean; tail: string }): 'pass' | 'fail' | 'timeout' | 'unstarted' =>
  r.ok ? 'pass' : r.tail.startsWith('The check took longer') ? 'timeout' : r.tail.startsWith('The check could not start') ? 'unstarted' : 'fail'

export function claudeRunHost(eng: RunEngine, p: RunPorts): RunHost {
  let pending: { cancel(): void } | undefined
  const timers = new Map<Timer, { cancel(): void }>()
  const polls = new Map<string, () => void>()
  let checking = 0
  const emit = async (make: (at: number) => RunEvent) => p.dispatch(make(await eng.now()))

  /** One item's probe, polled until it clears (or the item's maximum, which the other timer holds) */
  function watch(id: string, item: WaitItem, index: number, off: { v: boolean }, handles: { cancel(): void }[]): void {
    const probe = probeOf(item)
    if (!probe) return
    const look = (): void => {
      handles.push(eng.after(0, async () => {
        if (off.v) return
        let reading: Reading
        try {
          reading = probe.kind === 'file' ? { exists: await eng.exists(probe.path) } : await eng.run([probe.command, ...probe.args]).then(r => ({ code: r.exitCode, stdout: r.stdout }))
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
    store: state => p.save(state),
    send(prompt, clear) {
      pending?.cancel()
      pending = undefined
      const go = () => { pending = eng.after(0, () => { pending = undefined; void eng.submit(prompt).catch(() => {}) }) }
      if (!clear) return go()
      eng.toast('pace: handing off to a fresh context')
      return eng.clear().then(go)
    },
    recall() { pending?.cancel(); pending = undefined },
    async tick(index) {
      const plan = p.run().plan
      const out = tickStep(await eng.readFile(plan), index)
      if (out !== null) await eng.writeFile(plan, out)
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
    async check(revision) {
      const run = p.run()
      const command = run.ultra?.check
      if (!command) return
      const mine = ++checking
      void p.runCheck(command, run.plan, checkMinutes(run.ultra?.checkTimeout)).then(async r => {
        if (mine !== checking) return
        const text = await eng.readFile(run.plan).catch(() => '')
        const steps = stepsOf(text, false)
        await emit(at => ({ at, kind: 'check.finished', result: checkEnded(r), revision, current: revisionsOf(text), allTicked: steps.length > 0 && steps.every(s => s.state === 'done'), ...(r.tail ? { output: r.tail } : {}) }))
      })
    },
    killCheck() { checking++ },
    async fanout(steps) {
      const run = p.run()
      const ids: string[] = []
      for (const [i, step] of steps.entries()) {
        const r = await eng.spawnAgent({ prompt: p.fanoutPrompt(run.ultra?.goal ?? '', step, i + 1), description: ('pace: ' + step).slice(0, 60), model: run.ultra?.gear.subagentModel ?? '' }).catch(() => null)
        if (r && !r.deny && r.agentId) ids.push(r.agentId)
      }
      await emit(at => ({ at, kind: 'agents', ids }))
    },
    toast: text => eng.toast(text),
  }
}

/** The effects a step gave that need the engine, for a test to read; not used by the hooks */
export type { Effect }
