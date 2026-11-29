// The fleet file: who pace may start and how many, in two layers. The machine's file (`~/.config/pace/fleet.json`) says
// what exists on this computer; the repo's (`.pace/fleet.json`) may only tighten it, so a cloned repo cannot name a
// program to run or raise a cap. Pure: `mergeFleet` takes both layers already read and validated, and returns the merged
// file and what the repo asked for and was refused.

import { CLAUDE_LADDER } from '../pacing/gears.ts'
import { AGENT_HOSTS } from '../pacing/hosts.ts'
import { Type, childPath, oneOfList, readStrict, sortProblems, strict, type Checked, type Problem, type Schema, type Static } from '../schema.ts'

const nullable = <T extends Schema>(schema: T) => Type.Union([schema, Type.Null()])
/** One of these words: a union of constants, so a fault says which they are */
const oneOf = <T extends string[]>(...words: [...T]): Type.TUnion<{ [K in keyof T]: Type.TLiteral<T[K]> }> => Type.Union(words.map(w => Type.Literal(w))) as never
const Approval = oneOf('harness', 'always', 'never')
export type Approval = Static<typeof Approval>

const Host = Type.Object({
  kind: oneOfList(AGENT_HOSTS),
  /** the program and its arguments, never a shell string */
  argv: Type.Array(Type.String(), { minItems: 1 }),
  /** whose quotas it draws on: how the room is asked */
  provider: Type.String(),
  /** its ladder, lightest first */
  models: Type.Array(Type.String()),
  efforts: Type.Array(Type.String()),
})
const Template = Type.Object({
  host: Type.String(),
  role: Type.String(),
  model: nullable(Type.String()),
  effort: nullable(Type.String()),
  /** added to its protocol prompt */
  instructions: Type.String({ maxLength: 4000 }),
  cwd: oneOf('repo', 'worktree'),
  /** a branch of its own, so that two agents never share files */
  worktree: nullable(Type.Object({ branch: Type.String(), from: Type.String() })),
  /** what it may be given */
  capabilities: Type.Array(Type.String()),
  maxTurns: Type.Integer({ minimum: 1 }),
})
const Count = Type.Integer({ minimum: 0 })
const Layout = oneOf('tiled', 'even-horizontal', 'even-vertical')
const Tab = oneOf('provider', 'repo', 'urgency')
const Band = Type.Object({ weeks: oneOf('fit', 'all'), cache: oneOf('fit', 'always') })

/** The fleet: who may be started and how many (ADR 0031): the hosts that exist, the templates an agent can be started as, the limits, the spawn policy, and how it is laid out and drawn */
export const Fleet = strict(Type.Object({
  v: Type.Literal(1),
  hosts: Type.Record(Type.String(), Host),
  templates: Type.Record(Type.String(), Template),
  limits: Type.Object({
    agents: Type.Integer({ minimum: 1, maximum: 32 }),
    perProvider: Type.Record(Type.String(), Count),
    perRole: Type.Record(Type.String(), Count),
    /** agents started by agents started by...: 0 means only a person and the driver start agents */
    spawnDepth: Type.Integer({ minimum: 0, maximum: 3 }),
    spawnsPerHour: Count,
  }),
  spawn: Type.Object({ approval: Approval, requireRoom: Type.Boolean(), reuseIdle: Type.Boolean() }),
  tmux: Type.Object({ session: nullable(Type.String()), layout: Layout, keepPaneOnExit: Type.Boolean() }),
  reap: Type.Object({ idleMinutes: nullable(Type.Integer({ minimum: 1 })), onDone: oneOf('keep', 'close') }),
  view: Type.Object({ tab: Tab, contextFullPercent: Type.Integer({ minimum: 1, maximum: 100 }), band: Band }),
}))

/** The repo's layer: every part optional, and a template may be partial when it names one the machine has */
export const RepoFleet = strict(Type.Object({
  v: Type.Literal(1),
  hosts: Type.Optional(Type.Record(Type.String(), Host)),
  templates: Type.Optional(Type.Record(Type.String(), Type.Partial(Template))),
  limits: Type.Optional(Type.Partial(Type.Object({
    agents: Type.Integer({ minimum: 1, maximum: 32 }),
    perProvider: Type.Record(Type.String(), Count),
    perRole: Type.Record(Type.String(), Count),
    spawnDepth: Type.Integer({ minimum: 0, maximum: 3 }),
    spawnsPerHour: Count,
  }))),
  spawn: Type.Optional(Type.Partial(Type.Object({ approval: Approval, requireRoom: Type.Boolean(), reuseIdle: Type.Boolean() }))),
  tmux: Type.Optional(Type.Partial(Type.Object({ session: nullable(Type.String()), layout: Layout, keepPaneOnExit: Type.Boolean() }))),
  reap: Type.Optional(Type.Partial(Type.Object({ idleMinutes: nullable(Type.Integer({ minimum: 1 })), onDone: oneOf('keep', 'close') }))),
  view: Type.Optional(Type.Partial(Type.Object({ tab: Tab, contextFullPercent: Type.Integer({ minimum: 1, maximum: 100 }), band: Type.Partial(Band) }))),
}))

export type Host = Static<typeof Host>
export type Template = Static<typeof Template>
type Limits = { agents: number; perProvider: Record<string, number>; perRole: Record<string, number>; spawnDepth: number; spawnsPerHour: number }
/** The fleet as the file holds it: a record is typed by hand, as the run file's steps are (this TypeBox gives a record no type) */
export type Fleet = Omit<Static<typeof Fleet>, 'hosts' | 'templates' | 'limits'> & { hosts: Record<string, Host>; templates: Record<string, Template>; limits: Limits }
export type RepoFleet = Omit<Static<typeof RepoFleet>, 'hosts' | 'templates' | 'limits'> & {
  hosts?: Record<string, Host>
  templates?: Record<string, Partial<Template>>
  limits?: Partial<Omit<Limits, 'perProvider' | 'perRole'>> & { perProvider?: Record<string, number>; perRole?: Record<string, number> }
}

/** What a schema cannot say about a fleet, by path: a template's host is one of the hosts, its model and effort are on that host's ladder, and a cap per provider is for a provider some host has */
export function fleetProblems(fleet: Fleet): Problem[] {
  const out: Problem[] = []
  const add = (path: string, message: string) => out.push({ path, message })
  for (const [name, t] of Object.entries(fleet.templates)) {
    const at = childPath('$.templates', name)
    const host = fleet.hosts[t.host]
    if (!host) { add(at + '.host', 'names no host'); continue }
    if (t.model !== null && !host.models.includes(t.model)) add(at + '.model', 'is not on the ladder of its host (' + t.host + ')')
    if (t.effort !== null && !host.efforts.includes(t.effort)) add(at + '.effort', 'is not on the ladder of its host (' + t.host + ')')
  }
  const providers = new Set(Object.values(fleet.hosts).map(h => h.provider))
  for (const key of Object.keys(fleet.limits.perProvider)) if (!providers.has(key)) add(childPath('$.limits.perProvider', key), 'is no provider of a host')
  return sortProblems(out)
}

/** A fleet file as read off disk: the shape strictly, then the references */
export function readFleet(text: string): Checked<Fleet> {
  const read = readStrict(Fleet, text)
  if (!read.ok) return read
  const problems = fleetProblems(read.value)
  return problems.length ? { ok: false, problems } : read
}

/** The repo's layer as read off disk: the shape strictly; what it asks that the machine's layer does not allow is the merge's to clip and say */
export function readRepoFleet(text: string): Checked<RepoFleet> {
  return readStrict(RepoFleet, text)
}

/** The fleet of a machine with no file: Claude Code alone, a few agents, spawns approved by the harness. A fresh object each call, so a caller's change never leaks into the next */
export const defaultFleet = (): Fleet => ({
  v: 1,
  hosts: { claude: { kind: 'claude', argv: ['claude'], provider: 'claude', models: [...CLAUDE_LADDER.models], efforts: [...CLAUDE_LADDER.efforts] } },
  templates: {},
  limits: { agents: 4, perProvider: {}, perRole: {}, spawnDepth: 1, spawnsPerHour: 6 },
  spawn: { approval: 'harness', requireRoom: true, reuseIdle: true },
  tmux: { session: null, layout: 'tiled', keepPaneOnExit: false },
  reap: { idleMinutes: 30, onDone: 'keep' },
  view: { tab: 'provider', contextFullPercent: 80, band: { weeks: 'fit', cache: 'fit' } },
})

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

  // the repo may lay the panes out, not name the session
  if (repo.tmux?.session !== undefined && repo.tmux.session !== machine.tmux.session) clip('tmux.session', repo.tmux.session, machine.tmux.session)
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
    /** A place on a ladder, lightest first; null is the host's default and counts as lighter than any */
    const rank = (v: string | null, ladder: string[]) => v === null ? -1 : ladder.indexOf(v)
    const onHost = Object.values(machine.templates).filter(x => x.host === hostName)
    /** On the ladder, and no heavier than the machine's own template, or for a new one the heaviest the machine has on its host */
    const onLadder = (path: string, v: string | null | undefined, ladder: string[], was: string | null, of: (t: Template) => string | null): string | null => {
      if (v === undefined) return was
      if (v !== null && !ladder.includes(v)) { clip(path, v, was); if (!m) bad = true; return was }
      const top = m ? rank(was, ladder) : Math.max(-1, ...onHost.map(x => rank(of(x), ladder)))
      if (rank(v, ladder) > top) { clip(path, v, was); return was }
      return v
    }
    const offered = m ? m.capabilities : Object.values(machine.templates).filter(x => x.host === hostName).flatMap(x => x.capabilities)
    const askedCaps = r.capabilities ?? (m ? m.capabilities : [])
    const capabilities = askedCaps.filter(c => offered.includes(c))
    if (!same(capabilities, askedCaps)) clip(`${at}.capabilities`, askedCaps, capabilities)
    const model = onLadder(`${at}.model`, r.model, host.models, base.model, t => t.model)
    const effort = onLadder(`${at}.effort`, r.effort, host.efforts, base.effort, t => t.effort)
    const keep = <V>(key: string, asked: V | undefined, was: V, ok: (a: V) => boolean = a => same(a, was)): V => {
      if (asked === undefined) return was
      if (ok(asked)) return asked
      clip(`${at}.${key}`, asked, was)
      return was
    }
    // a machine template keeps its role and its worktree, and its instructions may be added to, not replaced
    const role = m ? keep('role', r.role, m.role) : r.role ?? base.role
    const instructions = m ? keep('instructions', r.instructions, m.instructions, a => a.startsWith(m.instructions)) : r.instructions ?? base.instructions
    const worktree = m && m.worktree ? keep('worktree', r.worktree, m.worktree) : r.worktree !== undefined ? r.worktree : base.worktree
    // a new template runs no longer than the longest the machine allows on its host
    const turnsTop = Math.max(base.maxTurns, ...onHost.map(x => x.maxTurns))
    const maxTurns = lower(`${at}.maxTurns`, m ? m.maxTurns : turnsTop, r.maxTurns ?? (m ? undefined : base.maxTurns))
    if (bad) continue // a new template off its host's ladder is not a template
    templates[name] = {
      ...base,
      role,
      model,
      effort,
      instructions,
      cwd: m?.cwd === 'worktree' ? 'worktree' : r.cwd ?? base.cwd,
      worktree,
      capabilities,
      maxTurns,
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
    tmux: { ...machine.tmux, ...repo.tmux, session: machine.tmux.session },
    reap,
    view: { ...machine.view, ...repo.view, band: { ...machine.view.band, ...repo.view?.band } },
  }
  return { fleet, clipped }
}
