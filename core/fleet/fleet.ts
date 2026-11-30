// The fleet across hosts: every agent tmux runs, joined by its pane to what pace and ql report of it, and every
// provider's quotas, so work goes where there is room for it. Pure; times in ms.
//
// tmux says which agents are live (a pane that runs one) and what each is doing; pace's feeds say each provider's quotas and an agent's
// context; ql's feeds say its repo, how long it has held its state and the files it touched. A feed from outside
// tmux (no pane) is an agent too. ql's feed is read here by its shape, not imported: pace and ql share no code.

import type { PaceAuto } from '../../types'
import { repoOf } from '../history/dims.ts'
import { hostOfApp, providerOfHost } from '../pacing/hosts.ts'
import type { PaceRun } from '../../types'
import { asks, type Board } from './board.ts'
import { FEED_STALE, fleetOf, type FeedRun, type FleetRow, type PaceFeed, type PaceProvider, PROVIDER_NAME } from '../pacing/host.ts'
import type { Step } from '../plan.ts'
import { formatDuration } from '../format.ts'
import { FIVE_HOURS } from '../pacing/quota.ts'
import { agentOptionOf, agentStatusOf, type Pane } from './tmux.ts'
import { chipLines, fit, fittedLayout, paneLines, providerLines, runLine, stateText, STATUS_LOOK, type AgentStatus, type Hit, type Line, type Seg } from '../view.ts'
import { oneOf, type ChipRow } from '../chips.ts'

/** What the fleet reads of an agent live in a terminal pane: what it reports of itself, joined with the pane's folder and branch */
export type LiveAgent = { terminal: string; status: string; app: string | null; title: string; cwd: string | null; branch: string | null }

/** What the fleet reads of a ql feed (`~/.local/state/ql/feeds/<host>-<session>.json`) */
export type QlSession = {
  host: string
  session: string
  terminal?: string
  cwd: string
  at: number
  /** `working`, `blocked`, `done`, or '' before the first turn */
  state: string
  since: number
  repo: string
  tree: string
  edited: number
  read: number
}

/** ql's folder of feeds, relative to the home directory */
export const QL_FEEDS_DIR = '.local/state/ql/feeds'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v != null && !Array.isArray(v)

/** A ql feed as read from its file's JSON; null when it is not one */
export function qlFeedOf(v: unknown): QlSession | null {
  if (!isObject(v) || v.version !== 1) return null
  const { host, session, terminal, cwd, at, state: s } = v
  if (typeof host !== 'string' || typeof session !== 'string' || typeof cwd !== 'string' || typeof at !== 'number') return null
  if (!isObject(s) || typeof s.state !== 'string' || typeof s.since !== 'number' || typeof s.repo !== 'string' || typeof s.tree !== 'string') return null
  const files = isObject(s.files) ? Object.values(s.files).filter(isObject) : []
  const edited = files.filter(f => typeof f.edits === 'number' && f.edits > 0).length
  return {
    host, session, ...(typeof terminal === 'string' ? { terminal } : {}), cwd, at,
    state: s.state, since: s.since, repo: s.repo, tree: s.tree, edited, read: files.length - edited,
  }
}

/** One agent: who runs it, on whose quotas, what it is doing since when, where, and how full its context is */
export type FleetMember = {
  /** Its tmux pane, or `<host>-<session>` for one outside tmux */
  key: string
  /** Its tmux pane; null outside tmux */
  terminal: string | null
  host: string
  /** Whose quotas it draws on; null for a host pace does not read */
  provider: PaceProvider | null
  /** Its pace session, when it has a feed: which quota's row it is on */
  session?: string
  title: string
  state: AgentStatus
  /** Since when it has held its state, where ql says */
  since: number | null
  cwd: string
  repo: string
  branch: string | null
  /** Percent of its context window used; null where nothing says */
  context: number | null
  edited: number
  read: number
  /** Its provider's readings no longer hold */
  stale: boolean
  /** The run its feed carries */
  run?: FeedRun
  /** The run as its feed holds it whole (`snapshot.auto`), which the run's one line says */
  auto?: PaceAuto
  /** Who it is on the repo's board and the task it holds; absent when it is not on it or no board was read */
  board?: { id: string; role: string; task: { id: string; title: string; state: string } | null }
  /** The agents (board ids) its run waits for that still work: one that is idle or gone on the board, or that its pane says is done or blocked, ends the wait */
  waitsOn: string[]
}

/** A quota as the fleet compares it: percent used, its pace, its reset */
export type QuotaBrief = { percent: number; status: string | null; resetsAt: number | null }

/** One provider: its 5-hour and weekly use, the room the tighter leaves, its agents (by key) and how many work */
export type FleetProvider = {
  provider: PaceProvider
  fiveHour: QuotaBrief | null
  week: QuotaBrief | null
  /** Percent left in the tighter of the two */
  left: number
  tightest: '5 hours' | 'week'
  agents: string[]
  working: number
  /** Its readings no longer hold: shown, never recommended */
  stale: boolean
  /** What pace's drawing reads: its quotas with their pace and rates */
  row: FleetRow
}

/** Something that waits for the person: an open question an agent asked, or a spawn to approve or deny, and the words that answer it */
export type ForYou = { kind: 'question' | 'spawn'; id: string; from: string | null; text: string; answer: string }

export type FleetModel = {
  agents: FleetMember[]
  /** The one with the most room first; stale ones last */
  providers: FleetProvider[]
  /** Where the next piece of work goes, and why in one line; null with no provider live */
  recommended: { provider: PaceProvider; why: string } | null
  /** What waits for the person across the boards, the oldest first; empty with none */
  forYou: ForYou[]
}

/** The open questions and the pending spawns of the boards, the oldest first */
function forYouOf(boards: readonly Board[]): ForYou[] {
  const items = boards.flatMap(b => [
    ...asks(b).map(m => ({ at: m.at, item: { kind: 'question', id: m.id, from: m.from, text: m.body, answer: `/pace say ${m.from ?? '<agent>'} <text>` } as ForYou })),
    ...Object.entries(b.spawns).filter(([, s]) => s.state === 'pending').map(([id, s]) => ({
      at: s.at, item: { kind: 'spawn', id, from: s.by, text: `start an agent as ${s.use}: ${s.why}`, answer: `/pace approve ${id} | /pace deny ${id}` } as ForYou,
    })),
  ])
  return items.sort((a, b) => a.at - b.at).map(x => x.item)
}

export { PROVIDER_NAME }

const ROOM = ['push', 'cruise', 'ease', 'hold']
const STATUSES: readonly AgentStatus[] = ['working', 'blocked', 'done', 'idle']

/** The host an agent's report names: its pane's `app` */
const hostOf = (app: string | null): string => (app === null ? 'agent' : hostOfApp(app))
const providerOf = providerOfHost
const stateOf = (s: string): AgentStatus => (STATUSES.includes(s as AgentStatus) ? (s as AgentStatus) : 'idle')
const newest = <T extends { at: number }>(list: readonly T[]): T | undefined => list.reduce<T | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined)

/**
 * The agents among tmux's panes, as `fleetModel` reads them: a pane that runs one, each listed once (`parsePanes` sees to that).
 * A pane runs an agent when its `@brnt_agent` says so, or a live pace or ql feed names it as its terminal; a shell and a pane whose program ended
 * (`dead`) run none. Its status is what the pane says of it, else ql's state once it has one, else what its pace feed implies (`agentStatusOf`);
 * '' where nothing says. Its host is the pane's app, else its feed's host, else ql's. `branchOf` is asked the branch of an agent's folder only (tmux says
 * none; the caller looks it up, and may cache it).
 */
export function liveAgentsOf(
  panes: readonly Pane[],
  from: { pace: readonly PaceFeed[]; ql: readonly QlSession[]; branchOf?: (cwd: string) => string | null | undefined; now: number },
): LiveAgent[] {
  const pace = from.pace.filter(f => f.at >= from.now - FEED_STALE)
  const ql = from.ql.filter(f => f.at >= from.now - FEED_STALE)
  const out: LiveAgent[] = []
  for (const pane of panes) {
    if (pane.dead) continue
    const said = agentOptionOf(pane.agent)
    const mine = newest(pace.filter(f => f.terminal === pane.id))
    const asked = newest(ql.filter(f => f.terminal === pane.id))
    if (!Object.keys(said).length && !mine && !asked) continue
    out.push({
      terminal: pane.id, status: said.state ?? (asked?.state || undefined) ?? agentStatusOf(pane, pace, from.now) ?? '',
      app: said.app ?? mine?.host ?? asked?.host ?? null, title: pane.title, cwd: pane.cwd || null, branch: from.branchOf?.(pane.cwd) ?? null,
    })
  }
  return out
}

function memberOf(key: string, terminal: string | null, host: string, a: LiveAgent | null, p: PaceFeed | undefined, q: QlSession | undefined): FleetMember {
  const cwd = a?.cwd ?? q?.cwd ?? p?.cwd ?? ''
  const context = p?.context ? Math.round((p.context.tokens / p.context.window) * 100) : null
  return {
    // A feed names the quota its session spends: pi's is Codex's or Claude's, by its sign-in
    key, terminal, host, provider: p?.provider ?? providerOf(host), ...(p ? { session: p.session } : {}), title: a?.title || host,
    state: stateOf(a?.status || q?.state || ''), since: q?.since ?? null,
    cwd, repo: q?.repo || repoOf(cwd), branch: a?.branch ?? null, context,
    edited: q?.edited ?? 0, read: q?.read ?? 0, stale: false, waitsOn: [], ...(p?.run ? { run: p.run, ...(p.snapshot.auto ? { auto: p.snapshot.auto } : {}) } : {}),
  }
}

/**
 * What a session's feed says of its run: the plan, the phase, the steps done of all and the step it is on, and the agents its wait still waits for. None where there
 * is no run (none, or idle). The host reads the steps where it keeps its plan.
 */
export function feedRunOf(run: PaceRun | null | undefined, steps: readonly Step[]): FeedRun | undefined {
  if (!run || run.phase === 'idle') return undefined
  const now = steps.find(s => s.state === 'now') ?? steps.find(s => s.state === 'next')
  const waiting = (run.wait?.items ?? []).flatMap((item, i) => (item.kind === 'agent' && run.wait!.cleared[i] === undefined ? [item.agent] : []))
  return {
    plan: run.plan, phase: run.phase, done: steps.filter(s => s.state === 'done').length, total: steps.length,
    ...(now ? { step: now.text } : {}), ...(waiting.length ? { waiting } : {}),
  }
}

/** The boards' say of each member (found by its pane, else its session, on whichever repo's board), and the agents each one's run waits for that still work */
function withBoard(members: FleetMember[], boards: readonly Board[]): FleetMember[] {
  if (!boards.length) return members
  const board = {
    agents: Object.assign({}, ...boards.map(b => b.agents)) as Board['agents'],
    tasks: Object.assign({}, ...boards.map(b => b.tasks)) as Board['tasks'],
  }
  const idOf = (m: FleetMember) =>
    Object.entries(board.agents).find(([, a]) => (m.terminal != null && a.pane === m.terminal) || (m.session != null && a.session === m.session))?.[0]
  const ids = new Map(members.map(m => [m, idOf(m)] as const))
  const memberOf = (id: string) => members.find(m => ids.get(m) === id)
  const working = (id: string) => {
    const there = board.agents[id]
    const pane = memberOf(id)?.state
    return there?.status === 'working' && pane !== 'done' && pane !== 'blocked'
  }
  return members.map(m => {
    const id = ids.get(m)
    const a = id ? board.agents[id] : undefined
    const t = a?.task ? board.tasks[a.task] : undefined
    return {
      ...m,
      ...(id && a ? { board: { id, role: a.role, task: a.task && t ? { id: a.task, title: t.title, state: t.state } : null } } : {}),
      waitsOn: (m.run?.waiting ?? []).filter(working),
    }
  })
}

function brief(row: FleetRow, key: string): QuotaBrief | null {
  const q = row.quotas.find(q => q.key === key)
  return q && q.percent != null ? { percent: q.percent, status: q.status, resetsAt: q.resetsAt } : null
}

/** A provider whose newest reading is older than the 5-hour window can't say what that window holds now: stale */
function providerRow(row: FleetRow, members: readonly FleetMember[], now: number, first: boolean): FleetProvider {
  const fiveHour = brief(row, 'five_hour')
  const week = brief(row, 'seven_day')
  const fiveLeft = fiveHour ? 100 - fiveHour.percent : 100
  const weekLeft = week ? 100 - week.percent : 100
  // On the row of the quota its feed spends; an agent with no feed on its provider's first row
  const on = members.filter(m => m.provider === row.provider && (m.session ? row.agents.some(a => a.session === m.session) : first))
  return {
    provider: row.provider, fiveHour, week,
    left: Math.max(0, Math.round(Math.min(fiveLeft, weekLeft))), tightest: weekLeft < fiveLeft ? 'week' : '5 hours',
    agents: on.map(m => m.key), working: on.filter(m => m.state === 'working').length,
    stale: now - (row.snapshot.samples[row.snapshot.samples.length - 1]?.at ?? 0) > FIVE_HOURS * 1000,
    row,
  }
}

/** Better first: live before stale, more room, more left, fewer agents working */
const rank = (a: FleetProvider, b: FleetProvider) =>
  Number(a.stale) - Number(b.stale) || ROOM.indexOf(a.row.headroom) - ROOM.indexOf(b.row.headroom) || b.left - a.left || a.working - b.working

/** The fleet: every agent, every provider, and where the next piece of work goes */
export function fleetModel(input: { pace: readonly PaceFeed[]; ql: readonly QlSession[]; agents: readonly LiveAgent[]; now: number; boards?: readonly Board[] }): FleetModel {
  const { now } = input
  const pace = input.pace.filter(f => f.at >= now - FEED_STALE)
  const ql = input.ql.filter(f => f.at >= now - FEED_STALE)
  const inPanes = input.agents.map(a => memberOf(
    a.terminal, a.terminal, hostOf(a.app), a, newest(pace.filter(f => f.terminal === a.terminal)), newest(ql.filter(f => f.terminal === a.terminal)),
  ))
  // Outside tmux: a live feed with no pane, pace's and ql's of one session together
  const outside = new Map<string, { host: string; p?: PaceFeed; q?: QlSession; at: number }>()
  for (const p of pace.filter(f => f.terminal == null)) outside.set(`${p.host}-${p.session}`, { host: p.host, p, at: p.at })
  for (const q of ql.filter(f => f.terminal == null)) {
    const key = `${q.host}-${q.session}`
    const was = outside.get(key)
    outside.set(key, { host: q.host, ...was, q, at: Math.max(was?.at ?? 0, q.at) })
  }
  const elsewhere = [...outside].sort(([, a], [, b]) => b.at - a.at).map(([key, o]) => memberOf(key, null, o.host, null, o.p, o.q))
  const members = withBoard([...inPanes, ...elsewhere], input.boards ?? [])
  const rows = fleetOf(pace, now)
  const providers = rows.map(row => providerRow(row, members, now, rows.find(r => r.provider === row.provider) === row)).sort(rank)
  const stale = new Set(providers.filter(p => p.stale).map(p => p.provider))
  const best = providers.find(p => !p.stale)
  return {
    agents: members.map(m => (m.provider && stale.has(m.provider) ? { ...m, stale: true } : m)),
    providers,
    recommended: best ? { provider: best.provider, why: whyOf(best) } : null,
    forYou: forYouOf(input.boards ?? []),
  }
}

const whyOf = (p: FleetProvider) =>
  `${p.row.name}: ${p.left}% of the ${p.tightest} left, ${p.working} agent${p.working === 1 ? '' : 's'} working`

/** A view's group of agents: its title, its agents, the provider it stands for, and whether two share one tree */
export type FleetGroup = { title: string; agents: FleetMember[]; provider?: FleetProvider; clash?: boolean }

/** By provider: each provider, the most room first, with its agents; then the agents on no provider pace reads */
export function byProvider(m: FleetModel): FleetGroup[] {
  const known = new Set(m.providers.map(p => p.provider))
  const rest = m.agents.filter(a => !a.provider || !known.has(a.provider))
  return [
    ...m.providers.map(p => ({ title: p.row.name, agents: m.agents.filter(a => p.agents.includes(a.key)), provider: p })),
    ...(rest.length ? [{ title: 'No quotas', agents: rest }] : []),
  ]
}

/** By repo: the agents on each repo and branch, in the order first seen; two on one tree is a clash */
export function byRepo(m: FleetModel): FleetGroup[] {
  const groups = new Map<string, { title: string; agents: FleetMember[] }>()
  const titles = new Set<string>()
  for (const a of m.agents) {
    const named = a.branch ? `${a.repo} · ${a.branch}` : a.repo
    // A tree is its folder: two folders of one repo on one branch are two groups, the second said by its folder
    const was = groups.get(a.cwd)
    const title = was?.title ?? (titles.has(named) ? `${named} (${a.cwd})` : named)
    titles.add(named)
    groups.set(a.cwd, { title, agents: [...(was?.agents ?? []), a] })
  }
  return [...groups.values()].map(({ title, agents }) => ({ title, agents, clash: agents.length > 1 }))
}

/** A context this full is close to a compaction */
export const CONTEXT_FULL = 80

/** The ordering rule of the urgency and run tabs: each agent in the first group whose test it meets, the groups in the order given, empty ones left out */
function groupsBy(agents: readonly FleetMember[], rules: readonly [title: string, test: (a: FleetMember) => boolean][]): FleetGroup[] {
  const placed = new Set<FleetMember>()
  return rules.map(([title, test]) => {
    const mine = agents.filter(a => !placed.has(a) && test(a))
    for (const a of mine) placed.add(a)
    return { title, agents: mine }
  }).filter(g => g.agents.length)
}

/** By urgency: blocked, then a context nearly full, then done, then working, then idle; empty groups left out */
export function byUrgency(m: FleetModel): FleetGroup[] {
  return groupsBy(m.agents, [
    ['Blocked', a => a.state === 'blocked'],
    [`Context ≥ ${CONTEXT_FULL}%`, a => (a.context ?? 0) >= CONTEXT_FULL],
    ...(['done', 'working', 'idle'] as const).map((s): [string, (a: FleetMember) => boolean] => [s[0]!.toUpperCase() + s.slice(1), a => a.state === s]),
  ])
}

/** The phases of a run, in the order the run tab puts them: what needs you (parked, held) first, then paused, waiting, running and done */
const RUN_ORDER = ['parked', 'held', 'paused', 'waiting', 'running', 'done'] as const

/** The phases that need you: a run parked on your answer, held on a quota, or paused */
const NEEDS_YOU: readonly string[] = ['parked', 'held', 'paused']

/** The fleet's count line over its tabs: the runs, those that need you, waiting and running, from the run tab's groups; null with no run */
export function runCountLine(m: FleetModel): Line | null {
  const runners = byRun(m).filter(g => g.title !== 'No run').flatMap(g => g.agents)
  const count = (...phases: string[]) => runners.filter(a => phases.includes(a.run!.phase)).length
  const runs = runners.length
  if (!runs) return null
  const needs = count(...NEEDS_YOU)
  const out: Line = [{ t: runs + ' run' + (runs === 1 ? '' : 's'), bold: true }]
  if (needs) out.push(DOT, { t: needs + (needs === 1 ? ' needs you' : ' need you'), color: 'warning', bold: true })
  for (const p of ['waiting', 'running'] as const) { const n = count(p); if (n) out.push(DOT, { t: n + ' ' + p, dim: true }) }
  return out
}

/** By run: by what an agent's run needs from you, in RUN_ORDER, then the agents with no run; empty groups left out */
export function byRun(m: FleetModel): FleetGroup[] {
  return groupsBy(m.agents, [
    // Each group titled as every view of a run says its state: the glyph and the word
    ...RUN_ORDER.map((p): [string, (a: FleetMember) => boolean] => [stateText(p), a => a.run?.phase === p]),
    ['No run', () => true],
  ])
}

// ----------------------------------------------------------------------
// The drawing: view.ts's segments, as pace's band and fleet draw them
// ----------------------------------------------------------------------

const DOT: Seg = { t: ' · ', dim: true }

/** An agent in one line: its state in its color and how long it has held it, its host, repo, branch, context, files */
export function memberLine(a: FleetMember, now: number): Line {
  const look = STATUS_LOOK[a.state]
  const held = a.since != null && now - a.since >= 1000 ? formatDuration((now - a.since) / 1000).split(' ')[0] : ''
  const out: Line = [{ t: '● ', ...look }, { t: a.state, ...look }, ...(held ? [{ t: ` ${held}`, dim: true }] : []), { t: '  ' }, { t: a.host, bold: true }, DOT, { t: a.repo }]
  if (a.branch) out.push(DOT, { t: a.branch, dim: true })
  if (a.context != null) out.push(DOT, { t: `ctx ${a.context}%`, ...(a.context >= CONTEXT_FULL ? { color: 'warning' } : { dim: true }) })
  if (a.edited || a.read) out.push(DOT, { t: `${a.edited} edited, ${a.read} read`, dim: true })
  // Its run, in the run's one line, and what a parked run asks
  if (a.auto) {
    out.push(DOT, ...runLine(a.auto, now))
    if (a.auto.run?.phase === 'parked' && a.auto.run.block) out.push(DOT, { t: 'asks: ' + a.auto.run.block.why, color: 'warning' })
  } else if (a.run && a.run.total > 0) out.push(DOT, { t: `${a.run.done}/${a.run.total}${a.run.step ? ' ' + a.run.step : ''}`, dim: true })
  if (a.board?.task) out.push(DOT, { t: `${a.board.task.id} ${a.board.task.title}`, dim: true })
  if (a.waitsOn.length) out.push(DOT, { t: `waits on ${a.waitsOn.join(', ')}`, color: 'warning' })
  if (a.stale) out.push(DOT, { t: 'stale', dim: true })
  return out
}

/** Where the next piece of work goes, or why nothing is recommended */
export function recommendLine(m: FleetModel): Line {
  if (!m.recommended) return [{ t: 'No provider has a live reading yet', dim: true }]
  return [{ t: 'Send work to ', dim: true }, { t: m.recommended.why, color: 'success' }]
}

/** A group as drawn: a provider's quotas as pace draws them, else the group's title; then its agents, a line each */
export function groupLines(g: FleetGroup, now: number, cols: number): Line[] {
  const n = g.agents.length
  const head: Line[] = g.provider
    ? providerLines(g.provider.row, now, cols)
    : [[{ t: g.title, bold: true }, ...(g.clash ? [DOT, { t: `${n} agents on one tree`, color: 'warning' }] : [])]]
  if (g.provider?.stale) head[0] = [...head[0]!, DOT, { t: 'stale: no reading in 5 hours', dim: true }]
  return [...head, ...(n ? g.agents.map(a => [{ t: '  ' }, ...memberLine(a, now)]) : [[{ t: '  no agents', dim: true }]])]
}

/** The fleet's three views */
export type FleetTab = 'provider' | 'repo' | 'urgency' | 'run'

/** The tabs: each view's label and the groups it draws */
const TABS: { tab: FleetTab; label: string; groups: (m: FleetModel) => FleetGroup[] }[] = [
  { tab: 'provider', label: 'By provider', groups: byProvider },
  { tab: 'repo', label: 'By repo', groups: byRepo },
  { tab: 'urgency', label: 'By urgency', groups: byUrgency },
  { tab: 'run', label: 'By run', groups: byRun },
]

/** One line of the screen's body, and the pane it stands for when it is an agent's */
type Entry = { line: Line; pane?: string }

/** What the fleet draws for a terminal: its lines, its hits, its chips, the place of the chip in focus across them, and how far the body is scrolled */
/** The For you section: its title and a line for each item, the answer dim after a dot when it fits, else on a line of its own; nothing with none */
export function forYouLines(items: readonly ForYou[], cols: number): Line[] {
  if (!items.length) return []
  const cut = (s: string) => (s.length > cols ? s.slice(0, Math.max(0, cols - 1)) + '…' : s)
  return [
    [{ t: 'For you', bold: true }],
    ...items.flatMap((i): Line[] => {
      const said = `  ${i.from ?? 'the driver'} ${i.kind === 'spawn' ? 'asks to' : 'asks:'} ${i.text}`
      return said.length + 3 + i.answer.length <= cols
        ? [[{ t: said }, { t: ' · ' + i.answer, dim: true }]]
        : [[{ t: cut(said) }], [{ t: cut('  ' + i.answer), dim: true }]]
    }),
  ]
}

export type FleetScreen = { lines: Line[]; hits: Hit[]; chips: ChipRow[]; focus: number; scroll: number }

/**
 * The fleet's whole screen for a terminal: the tabs as chips (and Send work after them), the recommendation (these stay put), then the body: the groups of the tab shown, each an empty
 * line and its lines. The chips are the tabs and Send work, then a row for each agent that has a pane (one outside tmux has none to go to); `focus` is the key of the one in
 * focus (`tab:repo`, `agent:%3`; none given draws none), a tab in brackets, an agent with a marker, and its place across the chips comes back to move from. An
 * agent's line is a hit across the screen. A body longer than the rows scrolls: `scroll` is how many lines are above, kept while the focus stays in view and moved
 * only as far as keeps it there, with what is above and below counted in a line each, never cut in silence. A terminal of fewer rows than the tabs and three more
 * is drawn a little over.
 */
export function fleetScreen(m: FleetModel, o: { tab: FleetTab; cols: number; rows: number; now: number; focus?: string; scroll?: number }): FleetScreen {
  const groups = TABS.find(t => t.tab === o.tab)!.groups(m)
  const withPane = groups.flatMap(g => g.agents).filter(a => a.terminal != null)
  // After the tabs, on their line: Send work, which opens the form in a pane of its own and is no view
  const views = oneOf('tab', 'View', TABS.map(t => ({ value: t.tab, label: t.label })), o.tab)
  const tabs: ChipRow = { ...views, chips: [...views.chips, { group: 'action', value: 'send', label: 'Send work', on: false }] }
  const chips: ChipRow[] = [tabs, ...withPane.map(a => ({ group: 'agent', title: '', chips: [{ group: 'agent', value: a.terminal!, label: a.host, on: false }] }))]
  const keys = chips.flatMap(r => r.chips.map(c => `${c.group}:${c.value}`))
  const shown = o.focus !== undefined
  const focus = shown ? Math.max(0, keys.indexOf(o.focus!)) : 0
  const top = chipLines([tabs], o.cols, shown && focus < tabs.chips.length ? focus : undefined)

  const body: Entry[] = groups.flatMap(g => {
    const lines = groupLines(g, o.now, o.cols)
    const head = g.agents.length ? lines.slice(0, lines.length - g.agents.length) : lines
    return [
      { line: [] as Line }, ...head.map(line => ({ line })),
      ...g.agents.map((a): Entry => {
        const mark: Seg = shown && a.terminal != null && keys[focus] === `agent:${a.terminal}` ? { t: '▸ ', bold: true } : { t: '  ' }
        return { line: fit([mark, ...memberLine(a, o.now)], o.cols), ...(a.terminal != null ? { pane: a.terminal } : {}) }
      }),
    ]
  })
  const counted = runCountLine(m)
  const head: Line[] = [...top.lines, ...(counted ? [counted] : []), [], recommendLine(m), ...forYouLines(m.forYou, o.cols)]
  const room = Math.max(3, o.rows - head.length)
  const n = body.length
  const f = shown ? body.findIndex(e => e.pane != null && keys[focus] === `agent:${e.pane}`) : -1

  // What the lines above and below cost: a line each, so the window shows what is left
  const layout = (s: number) => {
    const above = s > 0 ? 1 : 0
    const below = s + room - above < n ? 1 : 0
    return { above, below, vis: room - above - below }
  }
  let s = 0
  if (n > room) {
    s = Math.min(Math.max(0, o.scroll ?? 0), n - room + 1)
    if (f >= 0) {
      if (f < s) s = f
      while (f >= s + layout(s).vis) s++
      // The first agent shows the top, where its group's head is
      if (f === body.findIndex(e => e.pane != null)) s = 0
    }
  }
  const { above, below, vis } = n > room ? layout(s) : { above: 0, below: 0, vis: n }
  const window = body.slice(s, s + vis)
  const lines: Line[] = [
    ...head, ...(above ? [[{ t: `… ${s} lines above`, dim: true }]] : []), ...window.map(e => e.line), ...(below ? [[{ t: `… ${n - s - vis} more lines`, dim: true }]] : []),
  ]
  const at = head.length + above
  const hits = [...top.hits, ...window.flatMap((e, i): Hit[] => (e.pane != null ? [{ x: 1, y: at + i + 1, w: o.cols, label: e.pane, key: `agent:${e.pane}` }] : []))]
  return { lines, hits, chips, focus, scroll: s }
}

/**
 * A harness's pane: its name and how many sessions are live on it, then the charts of its quota grown to fill the pane's rows. The quota is the provider's, and
 * the account's when one is named (two accounts of one provider are two panes); with none live, the title says so and nothing follows.
 */
export function harnessLines(fleet: readonly FleetRow[], o: { provider: PaceProvider; account?: string; now: number; cols: number; rows: number }): Line[] {
  const row = fleet.find(r => r.provider === o.provider && (!o.account || r.account === o.account))
  const sessions = row?.agents.length ?? 0
  const title: Line = [
    { t: row?.name ?? PROVIDER_NAME[o.provider], bold: true },
    { t: row ? ` · ${sessions} session${sessions === 1 ? '' : 's'}` : ' · none live yet', dim: true },
  ]
  if (!row) return [title]
  return [title, [], ...paneLines(row.snapshot, o.now, fittedLayout(row.snapshot, o.now, o.cols, o.rows - 2))]
}