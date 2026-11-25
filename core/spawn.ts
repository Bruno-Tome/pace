// Whether an agent may be started, and how: pure (ADR 0031). `canSpawn` reads the fleet file's templates and limits, the board and the room of the
// provider the template draws on, and answers: start one, reuse an idle one, ask the person first, or refuse and say why.

import type { Board } from './board.ts'
import type { Fleet } from './fleetfile.ts'
import type { Hold } from './throttle.ts'

/** How the harness the requester runs in answers a request for an agent: `auto` approves, `ask` asks the person, `unknown` (a host that cannot say) asks */
export type HostMode = 'auto' | 'ask' | 'unknown'

/** The mode a started agent runs in: never looser than the mode of whoever started it */
export type ChildMode = 'auto' | 'ask'

export type SpawnRequest = {
  /** The agent asking (a board id); null: the person or the driver */
  by: string | null
  /** The template to start it as */
  use: string
  /** A lighter model or effort than the template's, or null for the template's own */
  overrides: { model: string | null; effort: string | null }
  now: number
}

/** What a started agent will be: the template, its host and the provider it draws on, the gear it starts at and its mode */
export type Started = { use: string; host: string; provider: string; model: string | null; effort: string | null; mode: ChildMode }

export type SpawnDecision =
  | ({ kind: 'spawn' } & Started)
  | ({ kind: 'ask' } & Started)
  | { kind: 'reuse'; agent: string }
  | { kind: 'refuse'; why: string }

/** What the quotas of the provider the template draws on say: only a hold matters here; null where there is no reading */
export type SpawnRoom = { hold: Hold | null } | null

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
/** How many agents between the person and `id` (itself counted): 1 for one a person started */
function depthOf(b: Board, id: string | null): number {
  let n = 0
  for (let at = id; at !== null && n < 16; at = b.agents[at]?.parent ?? null) n++
  return n
}

/** Whether an agent may be started as a template of the fleet, by whom and in what mode (ADR 0031); the order is the order of what a person would want to know first */
export function canSpawn(fleet: Fleet, board: Board, r: SpawnRequest, room: SpawnRoom, hostMode: HostMode): SpawnDecision {
  const refuse = (why: string): SpawnDecision => ({ kind: 'refuse', why })
  const t = fleet.templates[r.use]
  if (!t) return refuse(`no template ${r.use}: the fleet has ${Object.keys(fleet.templates).join(', ') || 'none'}`)
  const host = fleet.hosts[t.host]
  if (!host) return refuse(`${r.use}: its host ${t.host} is not in the fleet`)
  if (fleet.spawn.approval === 'never') return refuse('the fleet file allows no spawns (spawn.approval is never)')

  // The gear: a lighter one than the template's, on the host's ladder
  const gear = (what: 'model' | 'effort', ladder: readonly string[]): string | null | SpawnDecision => {
    const asked = r.overrides[what]
    if (asked === null) return t[what]
    if (!ladder.includes(asked)) return refuse(`${what} ${asked} is not on the ladder of ${t.host}: ${ladder.join(', ')}`)
    const own = t[what]
    if (own !== null && ladder.includes(own) && ladder.indexOf(asked) > ladder.indexOf(own)) return refuse(`${what} ${asked} is heavier than the template's ${own}`)
    return asked
  }
  const model = gear('model', host.models)
  if (typeof model === 'object' && model !== null) return model
  const effort = gear('effort', host.efforts)
  if (typeof effort === 'object' && effort !== null) return effort

  // An idle agent of the role does the work without a new one: no limit, room or approval is asked of it
  if (fleet.spawn.reuseIdle) {
    const idle = Object.entries(board.agents).find(([id, a]) => id !== r.by && a.status === 'idle' && a.task === null && a.role === t.role && (a.host === t.host || a.host === host.kind))
    if (idle) return { kind: 'reuse', agent: idle[0] }
  }

  // The limits: agents not gone, and spawns approved that have not started yet (two at once must not both pass)
  const providerOf = (use: string) => fleet.hosts[fleet.templates[use]?.host ?? '']?.provider
  const live = [
    ...Object.values(board.agents).filter(a => a.status !== 'gone').map(a => ({ provider: a.provider, role: a.role })),
    ...Object.values(board.spawns).filter(s => s.state === 'approved' && s.agent === null).map(s => ({ provider: providerOf(s.use) ?? '', role: fleet.templates[s.use]?.role ?? '' })),
  ]
  const { limits } = fleet
  if (live.length >= limits.agents) return refuse(`the fleet is at its most: ${plural(limits.agents, 'agent')}`)
  const perProvider = limits.perProvider[host.provider]
  if (perProvider !== undefined && live.filter(a => a.provider === host.provider).length >= perProvider) return refuse(`${host.provider} is at its most: ${plural(perProvider, 'agent')}`)
  const perRole = limits.perRole[t.role]
  if (perRole !== undefined && live.filter(a => a.role === t.role).length >= perRole) return refuse(`the role ${t.role} is at its most: ${plural(perRole, 'agent')}`)
  const lastHour = Object.values(board.spawns).filter(s => s.state !== 'denied' && s.at > r.now - 3600_000).length
  if (lastHour >= limits.spawnsPerHour) return refuse(`${plural(lastHour, 'agent was', 'agents were')} started in the last hour, the most the fleet allows`)
  if (depthOf(board, r.by) > limits.spawnDepth) return refuse(`${r.by} may not start agents: spawnDepth is ${limits.spawnDepth}`)

  if (fleet.spawn.requireRoom && room?.hold) return refuse(`no room on ${host.provider}: ${room.hold.why}`)

  // Never looser than whoever starts it: the harness's mode, and `ask` where it cannot say
  const started: Started = { use: r.use, host: t.host, provider: host.provider, model, effort, mode: hostMode === 'auto' ? 'auto' : 'ask' }
  return fleet.spawn.approval === 'always' || hostMode === 'auto' ? { kind: 'spawn', ...started } : { kind: 'ask', ...started }
}
