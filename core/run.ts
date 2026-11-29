// The run as a state machine (.agents/decisions/0027-meter-driver-tools.md): `step(state, event, room)` returns the next state and the
// effects to carry out, as data and in the order they run. Pure: nothing here reads a clock (every event says when it
// happened), a file or the model's words; a host carries the effects out and feeds back what happened. This is auto mode's
// rules; ultra pace's phases come in their own step. The state is versioned and reads back equal through JSON.

import type { PaceGear, PacePolicy, PaceRun, PaceTurnOwner, PaceUltra } from '../types'
import type { Step } from './plan.ts'
import type { Check } from './checks.ts'
import type { Room } from './pacing/throttle.ts'
import type { PlanPatch, ToolCall, ToolResult } from './run/tools.ts'
import type { WaitItem } from './run/waits.ts'
import { advance } from './run/eventrows.ts'

export type Run = PaceRun

export type TurnOwner = PaceTurnOwner

export type RunEvent = { at: number } & (
  /** `lacks`: what the plan lacks (planLacks, resolvePlan), null when it has what the run needs */
  /** `turnUnderway`: a turn is running as the run starts (the user's, say): the run sends nothing on top of it */
  /** `steps`: the plan's steps as the start read them: a first step that is the fleet's is asked of the fleet before any prompt */
  | { kind: 'start'; plan: string; max: number; lacks: string | null; checks?: Check[]; policy?: PacePolicy; steps?: Step[]; turnUnderway?: true; burst?: true; ignore?: string[]; neverAnswer?: string[]; ultra?: UltraStart }
  | { kind: 'stop' }
  | { kind: 'resume'; lacks: string | null }
  /** A tool call that passed its schema, with the plan's steps as they are now and its revision (the count of lines under ## Revisions) */
  /** `refused`: why the plan file or its run file is refused, when it is (core/plan/planread.ts `PlanState.refused`): a step cannot be ticked in a plan that is not there to tick */
  | { kind: 'tool'; call: ToolCall; steps: readonly Step[]; revision?: number; ticks?: number; refused?: string }
  | { kind: 'turn.start'; owner: TurnOwner }
  /** `running`: a script, a shell, a subagent or a monitor still running; `progressed`: the plan or the handoff file changed */
  /** `ticked`: the turn ticked a step in the plan (a model that edits the file itself); `lock`: ticked steps it changed with no revision logged; `edited`: a plan file changed in the turn by anything but pace_replan, which the host put back (what it says, for the review); `waitingOn`: what a script or shell it left running is for */
  | { kind: 'turn.end'; why: 'answer' | 'error' | 'interrupt'; running: boolean; progressed?: boolean; ticked?: boolean; lock?: readonly string[]; edited?: string; waitingOn?: string; model?: string; effort?: PaceGear['effort']; steps?: readonly Step[]; revision?: number; ticks?: number }
  /** Subagents sent out on a fan-out, and one reporting */
  /** `started`: the steps whose subagents started (one that came back with no id, a remote one, is still out; the check-in covers it); absent: those with an id */
  | { kind: 'agents'; ids: string[]; started?: string[] }
  | { kind: 'report'; agentId: string }
  /** What came of asking the fleet for step `id` (an `assign` effect): the task it was delegated as (with the spawn waiting for the person, when the agent is not started yet), or why it could not go */
  | { kind: 'assigned'; id: string; task?: string; spawn?: string; refused?: string }
  /**
   * What came of the check of step `id` run in the worktree of the task it went as (a `verify` effect): `by` and `summary` say who reported the task and what they said; `why`, for `unstarted`, that the task was
   * not back to be checked or the check could not be had; `closeFailed`, on a pass, why the host could not close the task on the board (the step is ticked all the same); `steps`, `revision` and `ticks` are the plan as it stands, which the tick that follows a pass is made on
   */
  | { kind: 'verified'; id: string; result: 'pass' | 'fail' | 'timeout' | 'unstarted'; by?: { agent: string; host: string }; summary?: string; output?: string; exit?: number | null; why?: string; closeFailed?: string; revision: number; ticks: number; steps: readonly Step[] }
  /** An item of the wait `id` cleared, or reached its maximum */
  /** `quiet`: cleared by a turn the engine starts for it, which says so itself: no prompt of pace's says it again */
  | { kind: 'wait.item'; id: string; index: number; text: string; timedOut?: boolean; quiet?: true }
  /** `check`: the id of the Check that ended, the goal's when absent */
  | { kind: 'check.finished'; check?: string; result: 'pass' | 'fail' | 'timeout' | 'unstarted'; revision: number; current: number; allTicked: boolean; ticks?: number; exit?: number | null; output?: string }
  /**
   * What came of a patch the host was asked to apply (the `replan` effect): the revision it made and what it did, or why nothing was changed. The review that is owed says it.
   */
  | { kind: 'plan.patched'; ok: true; revision: number; summary: string }
  | { kind: 'plan.patched'; ok: false; why: string }
  | { kind: 'compaction' }
  /** The run is over: the plan is done (the marker fallback's `DONE` in auto mode); `why` is what is said */
  | { kind: 'done'; why?: string }
  /** The person's two calls about the meter, on and off */
  | { kind: 'burst'; on: boolean }
  | { kind: 'ignore'; model: string; on: boolean }
  | { kind: 'timer'; name: Timer }
)

export type Timer = 'hold' | 'stall' | 'retry'

export type Effect =
  /** The state, before the effects that follow it */
  | { kind: 'store' }
  | { kind: 'send'; prompt: string; clear?: true }
  /** Send subagents out, one on each of these steps */
  | { kind: 'fanout'; steps: string[] }
  /** Ask the fleet for the step: its plan's step `id`, its title and the template it is started as; the host answers with an `assigned` event */
  | { kind: 'assign'; plan: string; id: string; title: string; use: string }
  /** Run the plan's check `check` for step `id` in the worktree of the task it went as (read off the board by the host), and say how it ended with a `verified` event */
  | { kind: 'verify'; plan: string; id: string; check: string; task: string }
  /** Take back a prompt that is queued and has not started its turn */
  | { kind: 'recall' }
  /** Tick the step at `index`; `evidence`: how the model knows it is done, for a host that keeps it; `by`: the agent that did the step, when it was not the session */
  | { kind: 'tick'; index: number; evidence?: string; substep?: string; by?: { agent: string; host: string } }
  /** Apply the model's patch to the plan file (core/plan/planread.ts `patchPlan`); what came of it returns as a `plan.patched` event */
  | { kind: 'replan'; why: string; patch: PlanPatch }
  /** What a tool call answers the model */
  | { kind: 'answer'; result: ToolResult }
  | { kind: 'arm'; timer: Timer; at: number }
  | { kind: 'disarm'; timer: Timer | 'all' }
  /** Arm the probes and maximums of a wait's items; `indexes` are the positions in the wait they stand for, when some have cleared (a reload) */
  | { kind: 'poll'; id: string; items: WaitItem[]; indexes?: number[] }
  | { kind: 'unpoll'; id: string }
  /** Start a Check, the goal's when `id` is absent; `revision`: the plan's, as it starts */
  | { kind: 'check'; revision: number; id?: string }
  | { kind: 'killCheck' }
  | { kind: 'toast'; text: string }

/** What an ultra pace start brings: the goal and its Check as the host read them, the user's bounds and the gear to begin at; `phase` plan when the plan has no steps yet */
export type UltraStart = Pick<PaceUltra, 'goal' | 'check' | 'models' | 'gear'> & Partial<Pick<PaceUltra, 'checkTimeout' | 'reviewers' | 'finish'>> & { phase: 'plan' | 'work' }


/** The next state and the effects, in the order they run; a state that changed is stored first */
export function step(state: Run, e: RunEvent, room: Room): { state: Run; effects: Effect[] } {
  const fx: Effect[] = []
  const next = advance(state, e, room, fx)
  const changed = JSON.stringify(next) !== JSON.stringify(state)
  return { state: next, effects: changed ? [{ kind: 'store' }, ...fx] : fx }
}

export { markerEvents } from './run/markers.ts'
export * from './run/base.ts'
export * from './run/goal.ts'
export * from './run/moves.ts'
export * from './run/toolrows.ts'
export * from './run/eventrows.ts'
export * from './run/persist.ts'
