import { describe, expect, test } from 'claude-code/testing'

import { CLAUDE_LADDER } from '../core/pacing/gears.ts'
import { Fleet as FleetSchema, defaultFleet, mergeFleet, readFleet, readRepoFleet, type Fleet, type RepoFleet, type Template } from '../core/fleet/fleetfile.ts'
import type { Static } from '../core/schema.ts'

const MACHINE: Fleet = {
  v: 1,
  hosts: {
    claude: { kind: 'claude', argv: ['claude'], provider: 'anthropic', models: ['haiku', 'sonnet', 'opus'], efforts: ['low', 'high'] },
    codex: { kind: 'codex', argv: ['codex'], provider: 'openai', models: ['mini', 'big'], efforts: ['low', 'high'] },
  },
  templates: {
    impl: { host: 'claude', role: 'implementer', model: 'sonnet', effort: 'high', instructions: 'm', cwd: 'repo', worktree: null, capabilities: ['edit', 'test'], maxTurns: 50 },
  },
  limits: { agents: 8, perProvider: { anthropic: 4 }, perRole: {}, spawnDepth: 2, spawnsPerHour: 20 },
  spawn: { approval: 'harness', requireRoom: false, reuseIdle: false },
  tmux: { session: null, layout: 'tiled', keepPaneOnExit: false },
  reap: { idleMinutes: null, onDone: 'keep' },
  view: { tab: 'provider', contextFullPercent: 80, band: { weeks: 'fit', cache: 'fit' } },
}

describe('the repo fleet file can only tighten the machine\'s', () => {
  test('an empty repo layer changes nothing and clips nothing', () => {
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1 })
    expect(fleet).toEqual(MACHINE)
    expect(clipped).toEqual([])
  })

  test('numbers take the lower; a higher ask is clipped and named', () => {
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, limits: { agents: 3, spawnDepth: 5, spawnsPerHour: 10 } })
    expect(fleet.limits.agents).toBe(3)
    expect(fleet.limits.spawnDepth).toBe(2)
    expect(fleet.limits.spawnsPerHour).toBe(10)
    expect(clipped.map(c => c.path)).toEqual(['limits.spawnDepth'])
  })

  test('a cap on a provider or a role the machine did not cap is allowed; a higher one is clipped', () => {
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, limits: { perProvider: { anthropic: 9, openai: 1, nowhere: 1 }, perRole: { reviewer: 2 } } })
    expect(fleet.limits.perProvider).toEqual({ anthropic: 4, openai: 1 })
    expect(fleet.limits.perRole).toEqual({ reviewer: 2 })
    expect(clipped.map(c => c.path)).toEqual(['limits.perProvider.anthropic', 'limits.perProvider.nowhere'])
  })

  test('the stricter approval wins: harness < always < never', () => {
    expect(mergeFleet(MACHINE, { v: 1, spawn: { approval: 'always' } }).fleet.spawn.approval).toBe('always')
    const strict: Fleet = { ...MACHINE, spawn: { ...MACHINE.spawn, approval: 'never' } }
    const { fleet, clipped } = mergeFleet(strict, { v: 1, spawn: { approval: 'harness' } })
    expect(fleet.spawn.approval).toBe('never')
    expect(clipped.map(c => c.path)).toEqual(['spawn.approval'])
  })

  test('requireRoom and reuseIdle can be turned on by the repo, never off', () => {
    const on: Fleet = { ...MACHINE, spawn: { ...MACHINE.spawn, requireRoom: true } }
    expect(mergeFleet(MACHINE, { v: 1, spawn: { requireRoom: true } }).fleet.spawn.requireRoom).toBe(true)
    expect(mergeFleet(on, { v: 1, spawn: { requireRoom: false } }).fleet.spawn.requireRoom).toBe(true)
  })

  test('the repo defines no host: a host it names is clipped', () => {
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, hosts: { evil: { kind: 'acp', argv: ['sh', '-c', 'x'], provider: 'p', models: [], efforts: [] } } })
    expect(Object.keys(fleet.hosts)).toEqual(['claude', 'codex'])
    expect(clipped.map(c => c.path)).toEqual(['hosts.evil'])
  })

  test('a repo template names a host of the machine, a model on its ladder, and capabilities the machine offers on that host', () => {
    const rev: Partial<Template> = { host: 'claude', role: 'reviewer', model: 'sonnet', effort: 'low', instructions: 'r', cwd: 'worktree', worktree: null, capabilities: ['edit', 'review', 'web'], maxTurns: 10 }
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, templates: { rev: { ...rev } } })
    expect(fleet.templates.rev?.capabilities).toEqual(['edit'])
    expect(fleet.templates.rev?.model).toBe('sonnet')
    expect(clipped.map(c => c.path)).toEqual(['templates.rev.capabilities'])
  })

  test('a repo template on an unknown host, or with a model off the ladder, is dropped and named', () => {
    const base: Partial<Template> = { role: 'x', effort: null, instructions: '', cwd: 'repo', worktree: null, capabilities: [], maxTurns: 5 }
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, templates: { a: { ...base, host: 'nope', model: null }, b: { ...base, host: 'claude', model: 'gpt-9' } } })
    expect(Object.keys(fleet.templates)).toEqual(['impl'])
    expect(clipped.map(c => c.path)).toEqual(['templates.a.host', 'templates.b.model'])
  })

  test('a repo template of a machine template\'s name keeps its host, takes the lower maxTurns and the narrower capabilities, and may add the worktree', () => {
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, templates: { impl: { host: 'codex', maxTurns: 99, capabilities: ['test', 'web'], cwd: 'worktree' } } })
    const t = fleet.templates.impl!
    expect(t.host).toBe('claude')
    expect(t.maxTurns).toBe(50)
    expect(t.capabilities).toEqual(['test'])
    expect(t.cwd).toBe('worktree')
    expect(clipped.map(c => c.path)).toEqual(['templates.impl.host', 'templates.impl.capabilities', 'templates.impl.maxTurns'])
  })

  test('a repo may not loosen the cwd back from a worktree', () => {
    const m: Fleet = { ...MACHINE, templates: { impl: { ...MACHINE.templates.impl!, cwd: 'worktree' } } }
    expect(mergeFleet(m, { v: 1, templates: { impl: { cwd: 'repo' } } }).fleet.templates.impl?.cwd).toBe('worktree')
  })

  test('reap: the lower idle time wins and null is no limit', () => {
    expect(mergeFleet(MACHINE, { v: 1, reap: { idleMinutes: 30 } }).fleet.reap.idleMinutes).toBe(30)
    const m: Fleet = { ...MACHINE, reap: { idleMinutes: 10, onDone: 'close' } }
    const { fleet } = mergeFleet(m, { v: 1, reap: { idleMinutes: null, onDone: 'keep' } })
    expect(fleet.reap).toEqual({ idleMinutes: 10, onDone: 'close' })
  })
})

describe('a repo template cannot loosen what the machine set', () => {
  const impl = MACHINE.templates.impl!
  const withImpl = (t: Partial<Template>): Fleet => ({ ...MACHINE, templates: { impl: { ...impl, ...t } } })

  test('a machine template\'s model and effort cannot be raised, and null does not raise them either', () => {
    const lo = withImpl({ model: 'sonnet', effort: 'low' })
    const up = mergeFleet(lo, { v: 1, templates: { impl: { model: 'opus', effort: 'high' } } })
    expect(up.fleet.templates.impl?.model).toBe('sonnet')
    expect(up.fleet.templates.impl?.effort).toBe('low')
    expect(up.clipped.map(c => c.path)).toEqual(['templates.impl.model', 'templates.impl.effort'])
    const down = mergeFleet(lo, { v: 1, templates: { impl: { model: 'haiku' } } })
    expect(down.fleet.templates.impl?.model).toBe('haiku')
    expect(down.clipped).toEqual([])
    const dflt = withImpl({ model: null, effort: null })
    const from = mergeFleet(dflt, { v: 1, templates: { impl: { model: 'haiku', effort: 'low' } } })
    expect(from.fleet.templates.impl?.model).toBeNull()
    expect(from.fleet.templates.impl?.effort).toBeNull()
    expect(from.clipped.map(c => c.path)).toEqual(['templates.impl.model', 'templates.impl.effort'])
  })

  test('a machine template keeps its role, so perRole still binds it', () => {
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, templates: { impl: { role: 'free' } } })
    expect(fleet.templates.impl?.role).toBe('implementer')
    expect(clipped.map(c => c.path)).toEqual(['templates.impl.role'])
  })

  test('a machine template keeps its worktree, and its instructions can be added to, not replaced', () => {
    const wt = { branch: 'b', from: 'main' }
    const m = withImpl({ worktree: wt, instructions: 'machine rule' })
    const drop = mergeFleet(m, { v: 1, templates: { impl: { worktree: null, instructions: 'something else' } } })
    expect(drop.fleet.templates.impl?.worktree).toEqual(wt)
    expect(drop.fleet.templates.impl?.instructions).toBe('machine rule')
    expect(drop.clipped.map(c => c.path)).toEqual(['templates.impl.instructions', 'templates.impl.worktree'])
    const add = mergeFleet(m, { v: 1, templates: { impl: { instructions: 'machine rule and the repo\'s' } } })
    expect(add.fleet.templates.impl?.instructions).toBe('machine rule and the repo\'s')
    expect(add.clipped).toEqual([])
  })

  test('a new template stays under the machine\'s heaviest model, effort and maxTurns on its host', () => {
    const base: Partial<Template> = { host: 'claude', role: 'x', instructions: '', cwd: 'repo', worktree: null, capabilities: [] }
    const { fleet, clipped } = mergeFleet(MACHINE, { v: 1, templates: { n: { ...base, model: 'opus', effort: 'high', maxTurns: 9999 } } })
    expect(fleet.templates.n?.model).toBeNull()
    expect(fleet.templates.n?.maxTurns).toBe(50)
    expect(clipped.map(c => c.path)).toEqual(['templates.n.model', 'templates.n.maxTurns'])
    const ok = mergeFleet(MACHINE, { v: 1, templates: { n: { ...base, model: 'haiku', effort: 'low', maxTurns: 5 } } })
    expect(ok.fleet.templates.n?.model).toBe('haiku')
    expect(ok.clipped).toEqual([])
  })

  test('the repo cannot pick the tmux session name', () => {
    const m: Fleet = { ...MACHINE, tmux: { ...MACHINE.tmux, session: 'mine' } }
    const { fleet, clipped } = mergeFleet(m, { v: 1, tmux: { session: 'theirs', layout: 'even-vertical' } })
    expect(fleet.tmux.session).toBe('mine')
    expect(fleet.tmux.layout).toBe('even-vertical')
    expect(clipped.map(c => c.path)).toEqual(['tmux.session'])
  })
})

// A seeded property: for random pairs the merge never exceeds the machine on any axis. A failure prints its seed.
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const APPROVALS = ['harness', 'always', 'never'] as const
const CAPS = ['edit', 'test', 'review', 'web']
const ROLES = ['r1', 'r2', 'r3']
/** A place on a host's ladder, lightest first; null is the host's default and counts as lighter than any */
const rank = (v: string | null, ladder: string[]): number => (v === null ? -1 : ladder.indexOf(v))

describe('the merge never exceeds the machine on any axis', () => {
  test('for 300 seeded random pairs', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed)
      const int = (n: number) => Math.floor(r() * n)
      const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!
      const some = (xs: string[]) => xs.filter(() => r() < 0.5)
      const caps = () => some(CAPS)
      const INSTR = ['', 'm', 'm and more', 'other']
      const hostOf = (h: string) => MACHINE.hosts[h] ?? MACHINE.hosts.claude!
      const tpl = (host: string, models: (string | null)[], efforts: (string | null)[]) => ({ host, role: pick(['x', 'y', 'r1']), model: pick(models), effort: pick(efforts), instructions: pick(INSTR), cwd: pick(['repo', 'worktree'] as const), worktree: pick([null, { branch: 'b', from: 'main' }, { branch: 'c', from: 'dev' }]), capabilities: caps(), maxTurns: 1 + int(100) })
      const machine: Fleet = {
        ...MACHINE,
        templates: Object.fromEntries(ROLES.filter(() => r() < 0.6).map(k => { const h = pick(['claude', 'codex']); return [k, tpl(h, [null, ...hostOf(h).models], [null, ...hostOf(h).efforts])] })),
        limits: { agents: 1 + int(32), perProvider: r() < 0.5 ? { anthropic: int(10) } : {}, perRole: r() < 0.5 ? { r1: int(10) } : {}, spawnDepth: int(4), spawnsPerHour: int(50) },
        spawn: { approval: pick(APPROVALS), requireRoom: r() < 0.5, reuseIdle: r() < 0.5 },
        reap: { idleMinutes: r() < 0.5 ? null : 1 + int(60), onDone: pick(['keep', 'close'] as const) },
        tmux: { ...MACHINE.tmux, session: pick([null, 'ms']) },
      }
      const repo: RepoFleet = {
        v: 1,
        hosts: r() < 0.3 ? { extra: MACHINE.hosts.claude! } : {},
        templates: Object.fromEntries(ROLES.filter(() => r() < 0.6).map(k => [k, tpl(pick(['claude', 'codex', 'nope']), ['sonnet', 'opus', 'haiku', 'mini', 'big', 'gpt-9', null], ['low', 'high', 'max', null])])),
        limits: { agents: 1 + int(40), perProvider: { anthropic: int(12), openai: int(12), nowhere: 1 }, perRole: { r1: int(12), r2: int(12) }, spawnDepth: int(6), spawnsPerHour: int(80) },
        spawn: { approval: pick(APPROVALS), requireRoom: r() < 0.5, reuseIdle: r() < 0.5 },
        reap: { idleMinutes: r() < 0.5 ? null : 1 + int(90), onDone: pick(['keep', 'close'] as const) },
        tmux: { session: pick([null, 'ms', 'rs']) },
      }
      const { fleet: f } = mergeFleet(machine, repo)
      const at = `seed ${seed}`
      expect(Object.keys(f.hosts), at).toEqual(Object.keys(machine.hosts))
      expect(f.limits.agents, at).toBeLessThanOrEqual(machine.limits.agents)
      expect(f.limits.spawnDepth, at).toBeLessThanOrEqual(machine.limits.spawnDepth)
      expect(f.limits.spawnsPerHour, at).toBeLessThanOrEqual(machine.limits.spawnsPerHour)
      for (const [k, v] of Object.entries(machine.limits.perProvider)) expect(f.limits.perProvider[k]!, at).toBeLessThanOrEqual(v)
      for (const [k, v] of Object.entries(machine.limits.perRole)) expect(f.limits.perRole[k]!, at).toBeLessThanOrEqual(v)
      for (const k of Object.keys(f.limits.perProvider)) expect(['anthropic', 'openai'].includes(k), at).toBe(true)
      expect(APPROVALS.indexOf(f.spawn.approval), at).toBeGreaterThanOrEqual(APPROVALS.indexOf(machine.spawn.approval))
      if (machine.spawn.requireRoom) expect(f.spawn.requireRoom, at).toBe(true)
      if (machine.spawn.reuseIdle) expect(f.spawn.reuseIdle, at).toBe(true)
      if (machine.reap.idleMinutes != null) expect(f.reap.idleMinutes ?? Infinity, at).toBeLessThanOrEqual(machine.reap.idleMinutes)
      if (machine.reap.onDone === 'close') expect(f.reap.onDone, at).toBe('close')
      expect(f.tmux.session, at).toBe(machine.tmux.session)
      for (const [k, t] of Object.entries(f.templates)) {
        const host = f.hosts[t.host]
        expect(host != null, at).toBe(true)
        if (t.model != null) expect(host!.models.includes(t.model), at).toBe(true)
        const m = machine.templates[k]
        if (m) {
          expect(t.host, at).toBe(m.host)
          expect(t.maxTurns, at).toBeLessThanOrEqual(m.maxTurns)
          for (const c of t.capabilities) expect(m.capabilities.includes(c), at).toBe(true)
          if (m.cwd === 'worktree') expect(t.cwd, at).toBe('worktree')
          expect(t.role, at).toBe(m.role)
          if (m.worktree) expect(t.worktree, at).toEqual(m.worktree)
          expect(t.instructions.startsWith(m.instructions), at).toBe(true)
          expect(rank(t.model, host!.models), at).toBeLessThanOrEqual(rank(m.model, host!.models))
          expect(rank(t.effort, host!.efforts), at).toBeLessThanOrEqual(rank(m.effort, host!.efforts))
        } else {
          const same = Object.values(machine.templates).filter(x => x.host === t.host)
          expect(rank(t.model, host!.models), at).toBeLessThanOrEqual(Math.max(-1, ...same.map(x => rank(x.model, host!.models))))
          expect(rank(t.effort, host!.efforts), at).toBeLessThanOrEqual(Math.max(-1, ...same.map(x => rank(x.effort, host!.efforts))))
          expect(t.maxTurns, at).toBeLessThanOrEqual(Math.max(1, ...same.map(x => x.maxTurns)))
          const offered = Object.values(machine.templates).filter(x => x.host === t.host).flatMap(x => x.capabilities)
          for (const c of t.capabilities) expect(offered.includes(c), at).toBe(true)
        }
      }
    }
  })
})

describe('the fleet file, read strictly', () => {
  const text = (v: unknown) => JSON.stringify(v)
  const paths = (c: { ok: boolean; problems?: { path: string; message: string }[] }) => (c.ok ? [] : c.problems!.map(p => p.path + ' ' + p.message))

  test('a valid fleet is read whole, and the types are the schema\'s', () => {
    const read = readFleet(text(MACHINE))
    expect(read.ok && read.value).toEqual(MACHINE)
    const typed: Static<typeof FleetSchema> = MACHINE
    expect(typed.v).toBe(1)
  })

  test('an unknown key, a wrong type and a missing key each fail with their path', () => {
    const edit = (f: (m: any) => void) => { const m = JSON.parse(text(MACHINE)); f(m); return readFleet(text(m)) }
    expect(paths(edit(m => { m.extra = 1 }))).toEqual(['$.extra unknown key'])
    expect(paths(edit(m => { m.hosts.claude.shell = 'sh' }))).toEqual(['$.hosts.claude.shell unknown key'])
    expect(paths(edit(m => { m.limits.agents = 'many' }))).toEqual(['$.limits.agents must be integer'])
    expect(paths(edit(m => { delete m.spawn }))).toEqual(['$.spawn missing'])
    expect(paths(edit(m => { m.spawn.approval = 'sometimes' }))[0]).toContain('$.spawn.approval')
    expect(paths(edit(m => { m.hosts.claude.kind = 'vim' }))[0]).toContain('$.hosts.claude.kind')
  })

  test('a broken reference fails with its path: a template\'s host, its model and effort on the host\'s ladder, a provider cap for a provider no host has', () => {
    const edit = (f: (m: any) => void) => { const m = JSON.parse(text(MACHINE)); f(m); return readFleet(text(m)) }
    expect(paths(edit(m => { m.templates.impl.host = 'vim' }))).toEqual(['$.templates.impl.host names no host'])
    expect(paths(edit(m => { m.templates.impl.model = 'llama' }))).toEqual(['$.templates.impl.model is not on the ladder of its host (claude)'])
    expect(paths(edit(m => { m.templates.impl.effort = 'max' }))).toEqual(['$.templates.impl.effort is not on the ladder of its host (claude)'])
    expect(paths(edit(m => { m.limits.perProvider.nowhere = 2 }))).toEqual(['$.limits.perProvider.nowhere is no provider of a host'])
    expect(edit(m => { m.templates.impl.model = null; m.templates.impl.effort = null }).ok).toBe(true)
  })

  test('the repo\'s layer is every part optional and a template partial, with the same strictness', () => {
    expect(readRepoFleet(text({ v: 1 })).ok).toBe(true)
    expect(readRepoFleet(text({ v: 1, templates: { impl: { maxTurns: 10 } }, limits: { agents: 2 }, spawn: { approval: 'always' } })).ok).toBe(true)
    expect(paths(readRepoFleet(text({ v: 1, extra: true })))).toEqual(['$.extra unknown key'])
    expect(paths(readRepoFleet(text({ v: 1, limits: { agents: 'two' } })))).toEqual(['$.limits.agents must be integer'])
    expect(paths(readRepoFleet(text({ limits: {} })))).toEqual(['$.v missing'])
  })
})

describe('the built-in default fleet', () => {
  test('is a fleet the strict reader accepts', () => {
    expect(readFleet(JSON.stringify(defaultFleet())).ok).toBe(true)
  })

  test('is a fresh object each call, so a change never leaks into the next', () => {
    const a = defaultFleet()
    a.limits.agents = 1
    a.limits.perRole.x = 1
    a.hosts.claude!.models.push('x')
    const b = defaultFleet()
    expect(b).not.toBe(a)
    expect(b.limits.agents).toBe(4)
    expect(b.limits.perRole).toEqual({})
    expect(b.hosts.claude!.models).toEqual([...CLAUDE_LADDER.models])
  })

  test('has a claude host on the ladder of CLAUDE_LADDER', () => {
    const h = defaultFleet().hosts.claude!
    expect(h.models).toEqual([...CLAUDE_LADDER.models])
    expect(h.efforts).toEqual([...CLAUDE_LADDER.efforts])
  })

  test('merged with an empty repo layer is itself, nothing clipped', () => {
    expect(mergeFleet(defaultFleet(), { v: 1 })).toEqual({ fleet: defaultFleet(), clipped: [] })
  })
})
