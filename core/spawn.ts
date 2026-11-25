// Whether an agent may be started, and how: pure (ADR 0031). `canSpawn` reads the fleet file's templates and limits, the board and the room of the
// provider the template draws on, and answers: start one, reuse an idle one, ask the person first, or refuse and say why.

import type { Board, Spawn, Task } from './board.ts'
import type { Fleet, Host, Template } from './fleetfile.ts'
import type { Hold } from './throttle.ts'

/** How the harness the requester runs in answers a request for an agent: `auto` approves, `ask` asks the person, `unknown` (a host that cannot say) asks */
export type HostMode = 'auto' | 'ask' | 'unknown'

/**
 * The mode of the harness as its host says it, from the host's own setting: Claude Code's permission mode (`bypassPermissions` and `auto` run without asking, the rest ask),
 * Codex's approval policy (`never` never asks, the others ask). A setting not known, or a host with none to read, is `unknown`, which asks the person.
 */
export function hostModeOf(host: string, setting: string | undefined): HostMode {
  if (host === 'claude') return setting === 'bypassPermissions' || setting === 'auto' ? 'auto' : setting === 'default' || setting === 'acceptEdits' || setting === 'plan' || setting === 'dontAsk' ? 'ask' : 'unknown'
  if (host === 'codex') return setting === 'never' ? 'auto' : setting === 'untrusted' || setting === 'on-request' || setting === 'on-failure' ? 'ask' : 'unknown'
  return 'unknown'
}

/**
 * The mode of the harness as its host's hook says it of the session (a feed's `permission`), which is more than the word a person typed in a config: Codex's hook puts its policy in the
 * payload as `permission_mode` in Claude Code's words (`default` under on-request, `bypassPermissions` under never, seen in a live trial), read through the same table. A host whose hook says
 * nothing of it, and a word not known, is `unknown`, which asks.
 */
export const hookModeOf = (host: string, word: string | undefined): HostMode => (host === 'codex' ? hostModeOf('claude', word) : 'unknown')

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
  // `always` is the person asked every time, on any harness: the stricter word of the two, which a repo's layer may choose over the machine's `harness`
  return fleet.spawn.approval !== 'always' && hostMode === 'auto' ? { kind: 'spawn', ...started } : { kind: 'ask', ...started }
}

// ---- carrying a spawn out: pure builders (the shell side runs them) ----

/** A branch or folder name that git and a shell cannot misread */
export const safeName = (name: string): boolean =>
  /^[A-Za-z0-9._/-]{1,100}$/.test(name) &&
  !/^[-./]/.test(name) &&
  !name.includes('..') && !name.includes('//') && !name.includes('@{') &&
  !/[/.]$/.test(name) && !name.endsWith('.lock')

/** The branch and the folder a spawn works in: a sibling of the repo, named for the branch; null when the template has none */
export const worktreeOf = (repoRoot: string, template: Template, spawnId: string): { path: string; branch: string; from: string } | { error: string } | null => {
  const w = template.worktree
  if (w === null) return null
  const root = repoRoot.replace(/\/+$/, '')
  const cut = root.lastIndexOf('/')
  if (!repoRoot.startsWith('/') || root.slice(cut + 1) === '') return { error: 'repoRoot is not an absolute path to a folder: ' + JSON.stringify(repoRoot) }
  if (!safeName(w.branch)) return { error: 'worktree.branch is not a safe name: ' + JSON.stringify(w.branch) }
  if (!safeName(w.from)) return { error: 'worktree.from is not a safe name: ' + JSON.stringify(w.from) }
  const branch = w.branch + '-' + spawnId
  if (!safeName(branch)) return { error: 'worktree.branch with the spawn id is not a safe name: ' + JSON.stringify(branch) }
  return { path: root.slice(0, cut) + '/' + root.slice(cut + 1) + '.' + branch.replaceAll('/', '-'), branch, from: w.from }
}

/** The value a flag has in an argv, as `--flag value` or `--flag=value`, with the words it was written in */
function flagValue(argv: readonly string[], names: readonly string[]): { text: string; value: string } | null {
  for (const [i, a] of argv.entries()) {
    for (const n of names) {
      if (a === n && argv[i + 1] !== undefined) return { text: a + ' ' + argv[i + 1], value: argv[i + 1]! }
      if (a.startsWith(n + '=')) return { text: a, value: a.slice(n.length + 1) }
    }
  }
  return null
}

/** Codex's approval policy set as a config value: `-c approval_policy="never"`, a TOML literal `'never'`, `--config=approval_policy=never` or `-capproval_policy=never` */
function codexPolicy(argv: readonly string[]): { text: string; value: string } | null {
  for (const [i, a] of argv.entries()) {
    const text = a === '-c' || a === '--config' ? (argv[i + 1] === undefined ? undefined : a + ' ' + argv[i + 1]) : a
    const v = a === '-c' || a === '--config' ? argv[i + 1] : a.startsWith('--config=') ? a.slice(9) : a.startsWith('-c') ? a.slice(2) : undefined
    const m = v === undefined ? null : /^approval_policy\s*=\s*(.*?)\s*$/.exec(v)
    if (m && text !== undefined) return { text, value: m[1]!.replace(/^(["'])(.*)\1$/, '$2') }
  }
  return null
}

/** What in a host's own argv runs the agent without asking: a flag that skips the prompts, or a mode that does. Settled against the hosts' documentation and the live trial (ADR 0031) */
function loosening(kind: Host['kind'], argv: readonly string[]): string | null {
  if (kind === 'claude') {
    const skip = ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions'].find(f => argv.includes(f))
    if (skip) return skip
    const mode = flagValue(argv, ['--permission-mode'])
    return mode && ['bypassPermissions', 'auto', 'acceptEdits'].includes(mode.value) ? mode.text : null
  }
  if (kind === 'codex') {
    const skip = ['--dangerously-bypass-approvals-and-sandbox', '--yolo', '--full-auto'].find(f => argv.includes(f))
    if (skip) return skip
    const policy = flagValue(argv, ['-a', '--ask-for-approval']) ?? codexPolicy(argv)
    return policy && policy.value === 'never' ? policy.text : null
  }
  return null
}

/** The flags that hold an agent to asking, when the argv does not already say how it asks; null for a host that has none */
function askFlags(kind: Host['kind'], argv: readonly string[]): string[] | null {
  if (kind === 'claude') return flagValue(argv, ['--permission-mode']) ? [] : ['--permission-mode', 'default']
  if (kind === 'codex') return flagValue(argv, ['-a', '--ask-for-approval']) ?? codexPolicy(argv) ? [] : ['--ask-for-approval', 'on-request']
  return null
}

/** The argv that starts the host with its gear, its mode and the first prompt as the last element: one element whatever it holds, never a shell string */
export const startArgv = (host: Host, started: Started, prompt: string): string[] | { error: string } => {
  if (host.kind === 'acp' || host.kind === 'hermes') return { error: 'a ' + host.kind + ' agent cannot be given a first prompt' }
  if (prompt.trim() === '') return { error: 'the first prompt is empty' }
  const { model, effort } = started
  if (model !== null && !host.models.includes(model)) return { error: 'model ' + JSON.stringify(model) + ' is not on the host\'s models' }
  if (effort !== null && !host.efforts.includes(effort)) return { error: 'effort ' + JSON.stringify(effort) + ' is not on the host\'s efforts' }
  const gear: string[] = []
  if (host.kind === 'codex') {
    if (model !== null) gear.push('-m', model)
    if (effort !== null) gear.push('-c', 'model_reasoning_effort="' + effort + '"')
  } else {
    if (model !== null) gear.push('--model', model)
    if (effort !== null && host.kind === 'claude') gear.push('--effort', effort)
  }
  // Never looser than whoever started it: under a harness that asks the agent is held to asking, and an argv that says otherwise is refused, not trusted
  const mode: string[] = []
  if (started.mode === 'ask') {
    const loose = loosening(host.kind, host.argv)
    if (loose) return { error: 'the argv carries ' + loose + ', which runs without asking: not under a harness that asks' }
    const flags = askFlags(host.kind, host.argv)
    if (flags === null) return { error: 'a ' + host.kind + ' agent cannot be held to a harness that asks: it has no way to ask' }
    mode.push(...flags)
  }
  return [...host.argv, ...gear, ...mode, prompt]
}

const FIRST_MAX = 3900

/** What a started agent is told first: its task (or why it was started) and the tools to answer with, in plain text */
export const firstPrompt = (taskId: string | null, task: Task | null, spawn: Spawn, instructions = ''): string => {
  const base = promptOf(taskId, task, spawn)
  return instructions === '' ? base : base + '\n\n' + instructions
}

const promptOf = (taskId: string | null, task: Task | null, spawn: Spawn): string => {
  const cut = (s: string, room: number) => (s.length <= room ? s : s.slice(0, Math.max(0, room - 1)) + '…')
  if (task === null) return 'pace: you were started: ' + cut(spawn.why, FIRST_MAX - 80) + '\nCall pace_board to see the board.'
  const head = 'pace: you were started for task ' + (taskId ?? '') + ': ' + cut(task.title, 300)
  const tail = '\nClaim it with pace_claim and report with pace_report.'
  const room = FIRST_MAX - head.length - tail.length - 1
  return head + (task.brief === '' ? '' : '\n' + cut(task.brief, room)) + tail
}
