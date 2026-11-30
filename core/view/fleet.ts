// The fleet: every host's agents, by the provider they draw on. Pure; times in ms.

import { ratedOf, rowsOf } from '../pacing/model.ts'
import type { FleetAgent, FleetRow } from '../pacing/host.ts'
import type { Headroom } from '../pacing/throttle.ts'
import { type Line, type Seg, columns, compact, quotaLine, rateSegs, width } from './shared.ts'
import { runLine } from './rundash.ts'

// ----------------------------------------------------------------------
// The fleet: every host's agents, by the provider they draw on
// ----------------------------------------------------------------------

const ROOM: Record<Headroom, Seg> = {
  push: { t: 'room to push', color: 'success' },
  cruise: { t: 'on pace', color: 'text' },
  ease: { t: 'ease off', color: 'warning' },
  hold: { t: 'hold off', color: 'error', bold: true },
}

/** A context this full is close to a compaction */
const CONTEXT_WARN = 80

/** What an agent is doing, where its host knows: the status its pane reports */
export type AgentStatus = 'working' | 'blocked' | 'done' | 'idle'

export const STATUS_LOOK: Record<AgentStatus, Partial<Seg>> = {
  working: { color: 'success' },
  blocked: { color: 'warning', bold: true },
  done: { color: 'text' },
  idle: { dim: true },
}

/**
 * An agent in one line: its host, its folder, its tmux pane, its context, its age once a minute old, and
 * what it is doing when the host says
 */
export function agentLine(a: FleetAgent, now: number, status?: AgentStatus): Line {
  const dot: Seg = { t: ' · ', dim: true }
  const folder = a.cwd.split('/').filter(Boolean).pop() ?? a.cwd
  const out: Line = [{ t: a.host, bold: true }, dot, { t: folder }]
  if (a.terminal) out.push(dot, { t: a.terminal, dim: true })
  if (a.context) {
    const pct = Math.round(a.context.percent)
    out.push(dot, { t: `ctx ${pct}%`, ...(pct >= CONTEXT_WARN ? { color: 'warning' } : { dim: true }) })
  }
  const age = Math.floor((now - a.at) / 1000)
  if (age >= 60) out.push(dot, { t: `${compact(age)} ago`, dim: true })
  if (status) out.push(dot, { t: status, ...STATUS_LOOK[status] })
  // Its run, in the run's one line; a run parked on a task says what it asks
  if (a.run) {
    out.push(dot, ...runLine(a.run, now))
    if (a.run.run?.phase === 'parked' && a.run.run.block) out.push(dot, { t: 'asks: ' + a.run.run.block.why, color: 'warning' })
  }
  return out
}

/** One provider of the fleet: its name and the room it leaves, then its quotas as the band draws them */
export function providerLines(f: FleetRow, now: number, cols: number): Line[] {
  const indent: Seg = { t: '  ' }
  const rated = ratedOf(f.snapshot, rowsOf(f.snapshot.samples, now), now)
  const labelW = Math.max(5, ...rated.map(({ row }) => row.short.length))
  const wide = cols >= 70
  const lay = (barWidth: number) => columns(rated.map(({ row, r }): [Line, Line] => [[indent, ...quotaLine(row, labelW, barWidth, wide)], rateSegs(r, wide)]))
  const room = rated.length ? cols - Math.max(...lay(0).map(width)) - 1 : 0
  return [
    [{ t: f.name, bold: true }, { t: ' · ', dim: true }, ROOM[f.headroom]],
    ...(rated.length ? lay(room >= 8 ? Math.min(32, room) : 0) : [[indent, { t: 'no reading yet', dim: true }]]),
  ]
}

/** What the fleet says with no feed yet */
export const NO_FLEET: Line = [{ t: 'No agents yet: pace shows each one here once it reports', dim: true }]

/** The fleet: each provider, the one with the most room first, with its quotas as the band draws them and its agents */
export function fleetLines(fleet: readonly FleetRow[], now: number, cols: number): Line[] {
  if (!fleet.length) return [NO_FLEET]
  return fleet.flatMap((f, i): Line[] => [
    ...(i ? [[] as Line] : []),
    ...providerLines(f, now, cols),
    ...f.agents.map(a => [{ t: '  ' }, ...agentLine(a, now)]),
  ])
}
