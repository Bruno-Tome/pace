import { type Run, type RunEvent, type Effect, idle, step } from '../run.ts'
import type { PlanPatch } from './tools.ts'
import type { WaitItem } from './waits.ts'
import type { Room } from '../pacing/throttle.ts'
// The run on a host: the port a host supplies to carry out the run's effects, and the runner that steps the run and carries them out. Split from core/api.ts (the door holds no code).

/**
 * What a host does for a run: one method for each kind of effect a step gives, the state stored by `store` before any other. A method may be
 * asynchronous; `runEffects` awaits each before the next. `send` puts a prompt into the session (after `/clear` when `clear`); `recall` takes back one
 * still queued; `arm` sets a timer that comes back as a `timer` event, `poll` the probes of a wait (its items' `probeOf`) that come back as `wait.item` events.
 */
export type RunHost = {
  store(state: Run): void | Promise<void>
  send(prompt: string, clear?: boolean): void | Promise<void>
  recall(): void | Promise<void>
  /** Tick the step at `index`; `evidence` is how the model knows it is done */
  tick(index: number, evidence?: string, substep?: string, by?: { agent: string; host: string }): void | Promise<void>
  /** Apply the model's patch to the plan file; what came of it comes back as a `plan.patched` event */
  replan(why: string, patch: PlanPatch): void | Promise<void>
  answer(result: { ok: boolean; text: string }): void | Promise<void>
  arm(timer: 'hold' | 'stall' | 'retry', at: number): void | Promise<void>
  disarm(timer: 'hold' | 'stall' | 'retry' | 'all'): void | Promise<void>
  poll(id: string, items: WaitItem[], indexes?: number[]): void | Promise<void>
  unpoll(id: string): void | Promise<void>
  /** Starts a Check: the goal's when `id` is absent; they may run at once */
  check(revision: number, id?: string): void | Promise<void>
  killCheck(): void | Promise<void>
  fanout(steps: string[]): void | Promise<void>
  /** Asks the fleet for a step of the plan (its `id`, title and the template it is started as); what comes of it is an `assigned` event. A host that cannot has none: the run waits and asks again after a while */
  assign?(plan: string, id: string, title: string, use: string): void | Promise<void>
  /** Runs the plan's check `check` for step `id` in the worktree of the task it went as (`task`, which the host reads off the board); how it ended comes back as a `verified` event. A host that cannot has none: the run gives up on it at its stall timer and the session decides */
  verify?(plan: string, id: string, check: string, task: string): void | Promise<void>
  toast(text: string): void | Promise<void>
}

/** A run on a host: the state and the one way in, `dispatch`, which steps the machine on an event against the room as it is now and carries the effects out on the port, one event at a time */
export type Runner = { state(): Run; dispatch(e: RunEvent): Promise<Effect[]> }

export function runner(host: RunHost, room: () => Room, from: Run = idle()): Runner {
  let state = from
  let queue: Promise<unknown> = Promise.resolve()
  return {
    state: () => state,
    dispatch(e) {
      const run = queue.then(async () => {
        const out = step(state, e, room())
        state = out.state
        await runEffects(state, out.effects, host)
        return out.effects
      })
      // swallowed: the caller of run gets the failure; the queue only keeps the order of what follows
      queue = run.catch(() => undefined)
      return run
    },
  }
}

/** Carries out a step's effects on a host, in order: the `store` the step puts first stores `state`, then each effect runs once the one before is done */
export async function runEffects(state: Run, effects: readonly Effect[], host: RunHost): Promise<void> {
  for (const e of effects) {
    switch (e.kind) {
      case 'store': await host.store(state); break
      case 'send': await host.send(e.prompt, e.clear); break
      case 'recall': await host.recall(); break
      case 'tick': await (e.by !== undefined ? host.tick(e.index, e.evidence, e.substep, e.by) : e.substep === undefined ? host.tick(e.index, e.evidence) : host.tick(e.index, e.evidence, e.substep)); break
      case 'replan': await host.replan(e.why, e.patch); break
      case 'answer': await host.answer(e.result); break
      case 'arm': await host.arm(e.timer, e.at); break
      case 'disarm': await host.disarm(e.timer); break
      case 'poll': await host.poll(e.id, e.items, e.indexes); break
      case 'unpoll': await host.unpoll(e.id); break
      case 'check': await host.check(e.revision, e.id); break
      case 'killCheck': await host.killCheck(); break
      case 'fanout': await host.fanout(e.steps); break
      case 'assign': await host.assign?.(e.plan, e.id, e.title, e.use); break
      case 'verify': await host.verify?.(e.plan, e.id, e.check, e.task); break
      case 'toast': await host.toast(e.text); break
    }
  }
}
