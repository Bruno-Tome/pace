// Preferences by reach. What is drawn (the band, the status-line entry) and the onboarding are the person's, the
// same in every session. The modes a session runs in (warm mode, on pace mode, auto mode's run) are its own, kept
// under its id: `claude --resume` finds them again, and no other session ever acts on them. Pure; times in ms.

import type { PaceAuto, PaceCheckData, PaceCheckState, PaceGear, PaceGears, PacePolicy, PacePrefs, PaceRun, PaceUltra, PaceWarmMode } from '../types'
import { CHECK_MAX_MINUTES } from './plan.ts'

const DAY = 24 * 60 * 60_000

/** The store key a session's own modes are kept under, by its id */
export const sessionKey = (id: string) => `session:${id}`
export const isSessionKey = (key: string) => key.startsWith('session:')

/** A session's own modes as stored, and when the session last changed them */
export type SessionPrefs = { at: number; warm?: PaceWarmMode; onPace?: boolean; auto?: PaceAuto | null }

/** How long a session's modes are kept after it last changed them */
const SESSION_KEEP = 30 * DAY

const WARM: readonly PaceWarmMode[] = ['off', 'ping', 'compact']

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v != null && !Array.isArray(v)

const PHASES: readonly PaceUltra['phase'][] = ['plan', 'work', 'fanout', 'integrate', 'review', 'verify']
const EFFORTS: readonly PaceGear['effort'][] = ['low', 'medium', 'high', 'xhigh', 'max']

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')

/** A gear as stored, or null where it does not parse */
/** A gear as stored; Claude's efforts only, unless `anyEffort` (another host's thinking levels) */
function gearOf(v: unknown, anyEffort = false): PaceGear | null {
  if (!isObject(v) || typeof v.model !== 'string' || !(anyEffort ? typeof v.effort === 'string' : EFFORTS.includes(v.effort as PaceGear['effort']))) return null
  if (!isNumber(v.subagents) || typeof v.subagentModel !== 'string' || typeof v.fanout !== 'boolean') return null
  return { model: v.model, effort: v.effort as PaceGear['effort'], subagents: v.subagents, subagentModel: v.subagentModel, fanout: v.fanout }
}

/** Ultra pace's gears on another host, as stored; null where they do not parse */
function gearsOf(v: unknown): PaceGears | null {
  if (!isObject(v) || typeof v.floor !== 'string' || typeof v.ceiling !== 'string' || typeof v.model !== 'string' || typeof v.effort !== 'string' || !isNumber(v.streak)) return null
  const gear = gearOf(v.gear, true)
  return gear ? { floor: v.floor, ceiling: v.ceiling, model: v.model, effort: v.effort, gear, streak: v.streak } : null
}

/** An ultra pace run as stored, or null where it does not parse; a fan-out or a review owed that does not is left out */
function ultraOf(v: unknown): PaceUltra | null {
  if (!isObject(v) || typeof v.goal !== 'string' || (v.check !== null && typeof v.check !== 'string')) return null
  if (!PHASES.includes(v.phase as PaceUltra['phase'])) return null
  if (!isNumber(v.sinceReview) || !isNumber(v.quietReviews) || !isNumber(v.checkFails) || !isNumber(v.headroomStreak)) return null
  const m = v.models
  if (!isObject(m) || typeof m.floor !== 'string' || typeof m.ceiling !== 'string') return null
  const gear = gearOf(v.gear)
  if (!gear) return null
  const f = v.fanout
  const d = v.due
  return {
    goal: v.goal, check: v.check, phase: v.phase as PaceUltra['phase'],
    sinceReview: v.sinceReview, quietReviews: v.quietReviews, checkFails: v.checkFails,
    models: { floor: m.floor, ceiling: m.ceiling }, gear, headroomStreak: v.headroomStreak,
    ...(isObject(f) && isStrings(f.agentIds) && isStrings(f.steps)
      ? { fanout: { agentIds: f.agentIds, steps: f.steps, ...(isStrings(f.reported) ? { reported: f.reported } : {}) } }
      : {}),
    ...(isStrings(v.reviewers) && v.reviewers.length ? { reviewers: v.reviewers } : {}),
    ...(v.finish === 'pace' || v.finish === 'model' ? { finish: v.finish } : {}),
    ...(isNumber(v.checkTimeout) && v.checkTimeout > 0 ? { checkTimeout: Math.min(CHECK_MAX_MINUTES, v.checkTimeout) } : {}),
    ...(isObject(d) && typeof d.reason === 'string' ? { due: { reason: d.reason, ...(typeof d.tail === 'string' ? { tail: d.tail } : {}) } } : {}),
  }
}

const RUN_PHASES: readonly PaceRun['phase'][] = ['idle', 'running', 'waiting', 'held', 'parked', 'paused', 'done']
/** The kinds of a wait's items (core/run/waits.ts), which this module may not import: tests/prefs.test.ts holds the two lists equal */
export const STORED_WAIT_KINDS = ['process', 'pr', 'file', 'time', 'task', 'subagent', 'shell', 'check', 'message', 'delegated', 'agent', 'spawn'] as const

const isId = (x: unknown): x is string => typeof x === 'string' && x !== ''
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** A wait item as stored, or null where it does not parse: its kind, its fields by kind and its maximum */
function waitItemOf(v: unknown): PaceRun['wait'] extends infer W ? (W extends { items: (infer I)[] } ? I | null : never) : never {
  if (!isObject(v) || !isCount(v.max) || !(STORED_WAIT_KINDS as readonly unknown[]).includes(v.kind)) return null
  const max = v.max
  switch (v.kind) {
    case 'process': return Number.isInteger(v.pid) ? { kind: 'process', pid: v.pid as number, max } : null
    case 'pr': return Number.isInteger(v.pr) ? { kind: 'pr', pr: v.pr as number, ...(isId(v.repo) ? { repo: v.repo } : {}), max } : null
    case 'file': return isId(v.path) ? { kind: 'file', path: v.path, max } : null
    case 'time': return { kind: 'time', max }
    case 'task': return isId(v.task) ? { kind: 'task', task: v.task, max } : null
    case 'subagent': return isId(v.agent) ? { kind: 'subagent', agent: v.agent, max } : null
    case 'shell': return isId(v.shell) ? { kind: 'shell', shell: v.shell, max } : null
    case 'check': return v.check === undefined ? { kind: 'check', max } : isId(v.check) ? { kind: 'check', check: v.check, max } : null
    case 'message': return v.from === undefined ? { kind: 'message', max } : isId(v.from) ? { kind: 'message', from: v.from, max } : null
    case 'delegated': return isId(v.task) ? { kind: 'delegated', task: v.task, max } : null
    case 'agent': return isId(v.agent) ? { kind: 'agent', agent: v.agent, max } : null
    case 'spawn': return isId(v.spawn) ? { kind: 'spawn', spawn: v.spawn, max } : null
  }
  return null
}

const CHECK_RESULTS: readonly string[] = ['pass', 'fail', 'timeout', 'unstarted']
const isWhole = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0
const hasOnly = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k))

/** One Check's stored state, or null where it does not parse: strictly, so an unknown key is as wrong as a wrong type */
function checkStateOf(v: unknown): PaceCheckState | null {
  if (!isObject(v) || !hasOnly(v, ['last', 'running', 'runs', 'streak']) || !isWhole(v.runs) || !isWhole(v.streak)) return null
  const l = v.last, r = v.running
  if (l !== null && !(isObject(l) && hasOnly(l, ['result', 'revision', 'ticks', 'attempt', 'at', 'output']) && CHECK_RESULTS.includes(l.result as string)
    && isWhole(l.revision) && isWhole(l.ticks) && isWhole(l.attempt) && isNumber(l.at) && typeof l.output === 'string')) return null
  if (r !== null && !(isObject(r) && hasOnly(r, ['startedAt', 'revision', 'ticks', 'probe']) && isNumber(r.startedAt) && isWhole(r.revision) && isWhole(r.ticks) && (r.probe === undefined || r.probe === true))) return null
  return { last: l as PaceCheckState['last'], running: r as PaceCheckState['running'], runs: v.runs, streak: v.streak }
}

const GATES: readonly unknown[] = ['goal', 'step', 'none']
const WHENS: readonly unknown[] = ['last-step', 'each-step', 'review', 'manual']
const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''

/** One of the plan's Checks as data, or null where it does not parse: strictly, as the plan file reads it */
function planCheckOf(v: unknown): PaceCheckData | null {
  if (!isObject(v) || !hasOnly(v, ['id', 'command', 'cwd', 'timeoutMinutes', 'env', 'pass', 'gate', 'when', 'retries']) || !isText(v.id)) return null
  const c = v.command, p = v.pass
  const command = isObject(c) && hasOnly(c, ['argv']) && Array.isArray(c.argv) && c.argv.length > 0 && c.argv.every(isText) ? { argv: c.argv as string[] }
    : isObject(c) && hasOnly(c, ['shell']) && isText(c.shell) ? { shell: c.shell } : null
  if (!command || !(v.cwd === null || isText(v.cwd)) || !isNumber(v.timeoutMinutes) || v.timeoutMinutes <= 0 || v.timeoutMinutes > CHECK_MAX_MINUTES) return null
  if (!Array.isArray(v.env) || !v.env.every(isText) || !isObject(p) || !hasOnly(p, ['exit', 'contains']) || !Number.isInteger(p.exit) || !(p.contains === null || isText(p.contains))) return null
  if (!GATES.includes(v.gate) || !WHENS.includes(v.when) || !isWhole(v.retries) || v.retries > 3) return null
  return { id: v.id, command, cwd: v.cwd, timeoutMinutes: v.timeoutMinutes, env: v.env as string[], pass: { exit: p.exit as number, contains: p.contains }, gate: v.gate as PaceCheckData['gate'], when: v.when as PaceCheckData['when'], retries: v.retries }
}

/** The plan's Checks a run carries, or null where any of them does not parse ): all or none, as the Checks' states are */
function planChecksOf(v: unknown): PaceCheckData[] | null {
  if (!Array.isArray(v)) return null
  const out = v.map(planCheckOf)
  return out.every(c => c !== null) ? out as PaceCheckData[] : null
}

/** The plan's revision and ticks as the run last saw them, or null where they do not parse */
function seenOf(v: unknown): PaceRun['seen'] | null {
  return isObject(v) && hasOnly(v, ['revision', 'ticks']) && isWhole(v.revision) && isWhole(v.ticks) ? { revision: v.revision, ticks: v.ticks } : null
}

const COMMITS: readonly unknown[] = ['none', 'per-step', 'per-group']
const PUSHES: readonly unknown[] = ['never', 'branch']

/** The plan's policy a run carries, or null where it does not parse */
function policyOf(v: unknown): PacePolicy | null {
  if (!isObject(v) || !hasOnly(v, ['reviewEvery', 'checkFailLimit', 'subagents', 'effort', 'git', 'overrides'])) return null
  const { subagents: s, effort: e, git: g } = v
  const positive = (x: unknown): x is number => isWhole(x) && x > 0
  if (!positive(v.reviewEvery) || !positive(v.checkFailLimit)) return null
  if (!isObject(s) || !hasOnly(s, ['allowed', 'max', 'model']) || typeof s.allowed !== 'boolean' || !isWhole(s.max) || s.max > 8 || !(s.model === null || typeof s.model === 'string')) return null
  if (!isObject(e) || !hasOnly(e, ['floor', 'ceiling']) || !isText(e.floor) || !isText(e.ceiling)) return null
  if (!isObject(g) || !hasOnly(g, ['commit', 'push', 'merge']) || !COMMITS.includes(g.commit) || !PUSHES.includes(g.push)) return null
  if (g.merge !== undefined && (!isObject(g.merge) || !hasOnly(g.merge, ['into']) || !isText(g.merge.into))) return null
  if (v.overrides !== undefined && !isStrings(v.overrides)) return null
  return {
    reviewEvery: v.reviewEvery, checkFailLimit: v.checkFailLimit,
    subagents: { allowed: s.allowed, max: s.max, model: s.model },
    effort: { floor: e.floor, ceiling: e.ceiling },
    git: { commit: g.commit as PacePolicy['git']['commit'], push: g.push as PacePolicy['git']['push'], ...(isObject(g.merge) ? { merge: { into: g.merge.into as string } } : {}) },
    ...(v.overrides !== undefined ? { overrides: v.overrides } : {}),
  }
}

/** The Checks' stored states by id, or null where any of them does not parse */
function checkStatesOf(v: unknown): Record<string, PaceCheckState> | null {
  if (!isObject(v)) return null
  const out: Record<string, PaceCheckState> = {}
  for (const [id, st] of Object.entries(v)) {
    const state = checkStateOf(st)
    if (!state) return null
    out[id] = state
  }
  return out
}

/** The one wait of a run as stored, or null where it does not parse */
function waitOf(v: unknown): PaceRun['wait'] {
  if (!isObject(v) || !isId(v.id) || !Array.isArray(v.items) || !isCount(v.at) || !isObject(v.cleared)) return null
  const items = v.items.map(waitItemOf)
  if (!items.length || items.some(i => i === null)) return null
  const cleared: Record<number, string> = {}
  for (const [k, t] of Object.entries(v.cleared)) if (Number.isInteger(Number(k)) && typeof t === 'string') cleared[Number(k)] = t
  return { id: v.id, items: items as NonNullable<ReturnType<typeof waitItemOf>>[], any: v.any === true, cleared, at: v.at }
}

/** The step a run holds for the fleet as stored: its title, id and template, its check, the task it went as, and where it stands (asked, answered, its check running or not passed); none where it does not parse */
function fleetOf(v: unknown): PaceRun['fleet'] {
  if (!isObject(v) || !isId(v.step) || !isId(v.id) || !isId(v.use)) return undefined
  return {
    step: v.step, id: v.id, use: v.use,
    ...(isId(v.verify) ? { verify: v.verify } : {}), ...(v.asked === true ? { asked: true as const } : {}), ...(v.answered === true ? { answered: true as const } : {}),
    ...(isId(v.task) ? { task: v.task } : {}), ...(v.verifying === true ? { verifying: true as const } : {}),
    ...(v.verified === 'fail' || v.verified === 'timeout' || v.verified === 'unstarted' ? { verified: v.verified } : {}),
  }
}

/**
 * The run's own state as stored under `PaceAuto.run`, or null where it does not parse: a run of another shape is no run, never read as the nearest one.
 * A wait that does not parse is left out, the rest kept; the plan's Checks, their states, the plan seen and the policy are all or none, and one that does not parse refuses the run
 */
export function runOf(v: unknown): PaceRun | null {
  if (!isObject(v) || v.v !== 1 || (v.mode !== 'auto' && v.mode !== 'ultra') || typeof v.plan !== 'string' || !RUN_PHASES.includes(v.phase as PaceRun['phase'])) return null
  if (!isCount(v.turns) || !isCount(v.max) || !isCount(v.stalls) || !isCount(v.waitSeq) || !isCount(v.reviews) || !isCount(v.done)) return null
  if (typeof v.sent !== 'boolean' || typeof v.ticked !== 'boolean') return null
  const t = v.turn
  if (t !== null && !(isObject(t) && (t.owner === 'pace' || t.owner === 'user' || t.owner === 'other') && isCount(t.calls) && typeof t.progressed === 'boolean')) return null
  const b = v.block, c = v.check, h = v.hold, l = v.last, d = v.due
  if (b !== null && !(isObject(b) && typeof b.task === 'string' && typeof b.why === 'string')) return null
  if (c !== null && !(isObject(c) && isCount(c.revision) && (c.probe === undefined || c.probe === true))) return null
  if (v.wake !== null && !isStrings(v.wake)) return null
  if (v.ignore !== undefined && !isStrings(v.ignore)) return null
  if (v.neverAnswer !== undefined && !isStrings(v.neverAnswer)) return null
  const ultra = ultraOf(v.ultra)
  const checks = checkStatesOf(v.checks)
  const planChecks = planChecksOf(v.planChecks)
  const seen = seenOf(v.seen)
  const policy = policyOf(v.policy)
  // A part a run keeps that does not parse makes the whole stored run no run; one it keeps none of (absent) is none
  if ((v.checks !== undefined && !checks) || (v.planChecks !== undefined && !planChecks) || (v.seen !== undefined && !seen) || (v.policy !== undefined && !policy)) return null
  return {
    v: 1, mode: v.mode, plan: v.plan, phase: v.phase as PaceRun['phase'], turns: v.turns, max: v.max, sent: v.sent, ticked: v.ticked, stalls: v.stalls, waitSeq: v.waitSeq, reviews: v.reviews, done: v.done,
    turn: t === null ? null : { owner: t.owner as 'pace' | 'user' | 'other', calls: t.calls as number, progressed: t.progressed as boolean, ...(t.ticked === true ? { ticked: true as const } : {}) },
    wait: waitOf(v.wait), wake: v.wake as string[] | null, block: b === null ? null : { task: b.task as string, why: b.why as string }, check: c === null ? null : { revision: c.revision as number, ...(c.probe === true ? { probe: true as const } : {}) },
    ...(ultra ? { ultra } : {}),
    ...(checks ? { checks } : {}),
    ...(planChecks ? { planChecks } : {}),
    ...(seen ? { seen } : {}),
    ...(policy ? { policy } : {}),
    ...(isStrings(v.parallel) ? { parallel: v.parallel } : {}),
    ...(fleetOf(v.fleet) ? { fleet: fleetOf(v.fleet)! } : {}),
    ...(typeof v.model === 'string' ? { model: v.model } : {}),
    ...(EFFORTS.includes(v.effort as PaceGear['effort']) ? { effort: v.effort as PaceGear['effort'] } : {}),
    ...(v.verify === true ? { verify: true as const } : {}),
    ...(v.closing === true ? { closing: true as const } : {}),
    ...(isObject(l) && typeof l.prompt === 'string' ? { last: { prompt: l.prompt, ...(l.clear === true ? { clear: true as const } : {}) } } : {}),
    ...(isObject(d) && typeof d.reason === 'string' ? { due: { reason: d.reason, ...(typeof d.tail === 'string' ? { tail: d.tail } : {}) } } : {}),
    ...(typeof v.step === 'string' ? { step: v.step } : {}),
    ...(isCount(v.total) ? { total: v.total } : {}),
    ...(isObject(h) && isCount(h.until) && typeof h.why === 'string' ? { hold: { until: h.until, why: h.why } } : {}),
    ...(isCount(v.until) ? { until: v.until } : {}),
    ...(typeof v.why === 'string' ? { why: v.why } : {}),
    ...(v.burst === true ? { burst: true as const } : {}),
    ...(isStrings(v.ignore) && v.ignore.length ? { ignore: v.ignore } : {}),
    ...(isStrings(v.neverAnswer) && v.neverAnswer.length ? { neverAnswer: v.neverAnswer } : {}),
  }
}

/** An auto mode run as stored, or null where it does not parse; an ultra pace part that does not is left out */
export function autoOf(v: unknown): PaceAuto | null {
  if (!isObject(v) || typeof v.plan !== 'string' || typeof v.turns !== 'number' || typeof v.max !== 'number') return null
  const num = (k: string) => (typeof v[k] === 'number' ? { [k]: v[k] as number } : {})
  const ultra = ultraOf(v.ultra)
  const gears = gearsOf(v.gears)
  const run = runOf(v.run)
  return {
    plan: v.plan, turns: v.turns, max: v.max,
    ...num('heldUntil'), ...num('waitingUntil'), ...num('stalls'),
    ...(typeof v.why === 'string' ? { why: v.why } : {}),
    ...(v.paused === true ? { paused: true } : {}),
    ...(v.burst === true ? { burst: true } : {}),
    ...(isStrings(v.neverAnswer) && v.neverAnswer.length ? { neverAnswer: v.neverAnswer } : {}),
    ...(isStrings(v.ignore) && v.ignore.length ? { ignore: v.ignore } : {}),
    ...(ultra ? { ultra } : {}),
    ...(gears ? { gears } : {}),
    ...(run ? { run } : {}),
  }
}

/** The prefs every session shares, as stored: never a session's modes */
export const sharedOf = (p: PacePrefs): PacePrefs => ({ band: p.band, line: p.line, ...(p.onboarded ? { onboarded: true } : {}) })

/** A session's own modes, as stored at `at` */
export const sessionOf = (p: PacePrefs, at: number): SessionPrefs => ({ at, warm: p.warm ?? 'off', onPace: p.onPace ?? false, auto: p.auto ?? null })

/**
 * A session's prefs from what is stored: the shared ones, and its own modes. Modes in the shared copy are left out: they are another
 * session's. What does not parse falls back to the default.
 */
export function prefsFrom(shared: unknown, own: unknown): PacePrefs {
  const s = isObject(shared) ? shared : {}
  const o = isObject(own) ? own : {}
  return {
    band: typeof s.band === 'boolean' ? s.band : true,
    line: typeof s.line === 'boolean' ? s.line : true,
    ...(s.onboarded === true ? { onboarded: true } : {}),
    warm: WARM.includes(o.warm as PaceWarmMode) ? (o.warm as PaceWarmMode) : 'off',
    onPace: o.onPace === true,
    auto: autoOf(o.auto),
  }
}

/** Whether a session's stored modes are old enough to forget, or do not parse */
export const isStale = (v: unknown, now: number) => !isObject(v) || !isNumber(v.at) || v.at < now - SESSION_KEEP
