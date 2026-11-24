// The fleet file: who pace may start and how many, in two layers. The machine's file (`~/.config/pace/fleet.json`) says
// what exists on this computer; the repo's (`.pace/fleet.json`) may only tighten it, so a cloned repo cannot name a
// program to run or raise a cap. Pure: `mergeFleet` takes both layers already read and validated, and returns the merged
// file and what the repo asked for and was refused.

export type Approval = 'harness' | 'always' | 'never'

export type Host = { kind: 'claude' | 'codex' | 'pi' | 'acp' | 'hermes'; argv: string[]; provider: string; models: string[]; efforts: string[] }

export type Template = {
  host: string
  role: string
  model: string | null
  effort: string | null
  instructions: string
  cwd: 'repo' | 'worktree'
  worktree: { branch: string; from: string } | null
  capabilities: string[]
  maxTurns: number
}

export type Fleet = {
  v: 1
  hosts: Record<string, Host>
  templates: Record<string, Template>
  limits: { agents: number; perProvider: Record<string, number>; perRole: Record<string, number>; spawnDepth: number; spawnsPerHour: number }
  spawn: { approval: Approval; requireRoom: boolean; reuseIdle: boolean }
  tmux: { session: string | null; layout: 'tiled' | 'even-horizontal' | 'even-vertical'; keepPaneOnExit: boolean }
  reap: { idleMinutes: number | null; onDone: 'keep' | 'close' }
  view: { tab: 'provider' | 'repo' | 'urgency'; contextFullPercent: number; band: { weeks: 'fit' | 'all'; cache: 'fit' | 'always' } }
}

/** The repo's layer: every part optional, and a template may be partial when it names one the machine has */
export type RepoFleet = {
  v: 1
  hosts?: Record<string, Host>
  templates?: Record<string, Partial<Template>>
  limits?: Partial<Omit<Fleet['limits'], 'perProvider' | 'perRole'>> & { perProvider?: Record<string, number>; perRole?: Record<string, number> }
  spawn?: Partial<Fleet['spawn']>
  tmux?: Partial<Fleet['tmux']>
  reap?: Partial<Fleet['reap']>
  view?: Partial<Omit<Fleet['view'], 'band'>> & { band?: Partial<Fleet['view']['band']> }
}

/** What the repo asked for that the merge refused or narrowed: the path in the file, what it asked, what it got */
export type Clipped = { path: string; asked: unknown; got: unknown }

/** Spawn approvals from the loosest to the strictest */
const APPROVALS: Approval[] = ['harness', 'always', 'never']

/** The machine's fleet tightened by the repo's: numbers take the lower, allow-lists intersect, the stricter approval
 * wins, the repo defines no host and its templates stay inside the machine's hosts, ladders and capabilities. */
export function mergeFleet(machine: Fleet, repo: RepoFleet): { fleet: Fleet; clipped: Clipped[] } {
  const clipped: Clipped[] = []
  const clip = (path: string, asked: unknown, got: unknown) => clipped.push({ path, asked, got })
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

  /** The lower of two numbers; the repo's ask above the machine's is clipped */
  const lower = (path: string, m: number, r: number | undefined): number => {
    if (r === undefined || r === m) return m
    if (r > m) { clip(path, r, m); return m }
    return r
  }

  for (const k of Object.keys(repo.hosts ?? {})) clip(`hosts.${k}`, repo.hosts![k], undefined)

  const providers = new Set(Object.values(machine.hosts).map(h => h.provider))
  const caps = (path: string, m: Record<string, number>, r: Record<string, number> | undefined, known: ((k: string) => boolean) | null) => {
    const out = { ...m }
    for (const [k, v] of Object.entries(r ?? {})) {
      if (known && !known(k)) { clip(`${path}.${k}`, v, undefined); continue }
      out[k] = k in m ? lower(`${path}.${k}`, m[k]!, v) : v
    }
    return out
  }
  const limits: Fleet['limits'] = {
    agents: lower('limits.agents', machine.limits.agents, repo.limits?.agents),
    perProvider: caps('limits.perProvider', machine.limits.perProvider, repo.limits?.perProvider, k => providers.has(k)),
    perRole: caps('limits.perRole', machine.limits.perRole, repo.limits?.perRole, null),
    spawnDepth: lower('limits.spawnDepth', machine.limits.spawnDepth, repo.limits?.spawnDepth),
    spawnsPerHour: lower('limits.spawnsPerHour', machine.limits.spawnsPerHour, repo.limits?.spawnsPerHour),
  }

  let approval = machine.spawn.approval
  const asked = repo.spawn?.approval
  if (asked !== undefined) {
    if (APPROVALS.indexOf(asked) < APPROVALS.indexOf(approval)) clip('spawn.approval', asked, approval)
    else approval = asked
  }
  const spawn: Fleet['spawn'] = {
    approval,
    requireRoom: machine.spawn.requireRoom || repo.spawn?.requireRoom === true,
    reuseIdle: machine.spawn.reuseIdle || repo.spawn?.reuseIdle === true,
  }

  const templates: Record<string, Template> = { ...machine.templates }
  for (const [name, r] of Object.entries(repo.templates ?? {})) {
    const at = `templates.${name}`
    const m = machine.templates[name]
    const hostName = m ? m.host : r.host
    if (m && r.host !== undefined && r.host !== m.host) clip(`${at}.host`, r.host, m.host)
    const host = hostName === undefined ? undefined : machine.hosts[hostName]
    if (!host) { clip(`${at}.host`, r.host, undefined); continue }
    const base: Template = m ?? { host: hostName!, role: name, model: null, effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 1 }
    let bad = false
    const onLadder = (path: string, v: string | null | undefined, ladder: string[], was: string | null): string | null => {
      if (v === undefined) return was
      if (v !== null && !ladder.includes(v)) { clip(path, v, was); if (!m) bad = true; return was }
      return v
    }
    const offered = m ? m.capabilities : Object.values(machine.templates).filter(x => x.host === hostName).flatMap(x => x.capabilities)
    const askedCaps = r.capabilities ?? (m ? m.capabilities : [])
    const capabilities = askedCaps.filter(c => offered.includes(c))
    if (!same(capabilities, askedCaps)) clip(`${at}.capabilities`, askedCaps, capabilities)
    const model = onLadder(`${at}.model`, r.model, host.models, base.model)
    const effort = onLadder(`${at}.effort`, r.effort, host.efforts, base.effort)
    if (bad) continue // a new template off its host's ladder is not a template
    templates[name] = {
      ...base,
      role: r.role ?? base.role,
      model,
      effort,
      instructions: r.instructions ?? base.instructions,
      cwd: m?.cwd === 'worktree' ? 'worktree' : r.cwd ?? base.cwd,
      worktree: r.worktree !== undefined ? r.worktree : base.worktree,
      capabilities,
      maxTurns: m ? lower(`${at}.maxTurns`, m.maxTurns, r.maxTurns) : r.maxTurns ?? base.maxTurns,
    }
  }

  // A repo may tighten how soon an idle agent is closed, never relax it
  const idle = repo.reap?.idleMinutes
  const idleMinutes = idle === undefined || idle === null ? machine.reap.idleMinutes : machine.reap.idleMinutes === null ? idle : Math.min(idle, machine.reap.idleMinutes)
  const reap: Fleet['reap'] = { idleMinutes, onDone: machine.reap.onDone === 'close' ? 'close' : repo.reap?.onDone ?? 'keep' }

  const fleet: Fleet = {
    ...machine,
    templates,
    limits,
    spawn,
    tmux: { ...machine.tmux, ...repo.tmux },
    reap,
    view: { ...machine.view, ...repo.view, band: { ...machine.view.band, ...repo.view?.band } },
  }
  return { fleet, clipped }
}
