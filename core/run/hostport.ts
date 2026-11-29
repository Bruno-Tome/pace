// The Host port: what an adapter supplies to run pace on its harness, as one interface (ADR 0032). Every member is optional, and a member a
// host lacks is a feature that is off, said in FEATURES, never an error: Codex has no prompt it can send between turns, a Node hook has no timer
// that outlives its call. The shapes are the ones the run's host already takes (core/run/run-host.ts's RunEngine and RunPorts), named once here;
// testing/host-port-contract.ts is what every host's port must pass, and a port says why for each member it lacks (`absent`). Pure.

import type { RunPorts } from './run-host.ts'
import type { Probe, Reading } from './waits.ts'

/** One of the limits a host reports: its kind, how much of it is used, and when it resets */
export type UsageLimit = { kind: string; percentUsed: number; resetsAt?: string }

/** What a port can supply */
export type PortMember = 'prompt' | 'tick' | 'probe' | 'runCheck' | 'toast' | 'readUsage' | 'guardPlan'

export type HostPort = {
  /** Puts a prompt to the session, as the person would have typed it */
  prompt?(text: string): Promise<unknown>
  /** A timer on the host's own clock: it fires once after `ms`, and never after `cancel` */
  tick?(ms: number, fn: () => void): { cancel(): void }
  /** Reads one wait's probe (a file, a command, the board) and hands the reading back; what it means is read in core/run/waits.ts */
  probe?(p: Probe): Promise<Reading>
  /** Runs a Check as data: how it ended, and the end of its output */
  runCheck?: RunPorts['runCheck']
  /** Says a line to the person, where the host has a place for it */
  toast?(text: string): void
  /** The limits the host reports now, or none when it cannot say */
  readUsage?(): Promise<{ rateLimits: readonly UsageLimit[] } | null>
  /** The plan file as the turn began or as pace last wrote it, for a host that guards it; undefined for another file or outside a turn */
  guardPlan?(plan: string): string | undefined
  /** For each member the host lacks, why: the stub that says so (a host that supplies every member has none) */
  absent?: Partial<Record<PortMember, string>>
}

/** What is off when a member is missing: the words a status or a doctor says */
export const FEATURES: Record<PortMember, string> = {
  prompt: 'no prompt can be sent to the session: auto mode and ultra pace cannot send the next turn',
  tick: 'no timer: holds, waits with a time and the check-in of a fan-out do not fire',
  probe: 'no probe: a wait on a file, a command or the board is not polled',
  runCheck: 'no check runs: a plan\'s checks cannot gate a step or the goal',
  toast: 'no toast: what pace says goes only to the feed and the log',
  readUsage: 'no usage: pacing has no limits to read and a run is not throttled by them',
  guardPlan: 'no plan guard: an edit of the plan file by anything but pace_replan is not put back',
}

/** The members a port supplies, and the features that are off for the ones it lacks, each with the reason the host gives */
export function featuresOf(port: HostPort): { on: PortMember[]; off: { port: PortMember; feature: string; why: string }[] } {
  const keys = Object.keys(FEATURES) as PortMember[]
  return {
    on: keys.filter(k => typeof port[k] === 'function'),
    off: keys.filter(k => typeof port[k] !== 'function').map(k => ({ port: k, feature: FEATURES[k], why: port.absent?.[k] ?? '' })),
  }
}
