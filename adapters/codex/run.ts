// The run in a Codex hook: a hook lives one event at a time, so each call lifts the run the feed stores, steps it on the events the call brings (the
// person's command, a turn's start or end, the agent's tool calls from the MCP server's inbox, a wait's probes, a hold that is over) and stores it again.
// What the machine asks for (core/run.ts's effects) is carried out here, synchronously: a prompt is what the hook says back, a plan tick is a file write, a
// probe is a command or a stat. A timer or a wait that outlasts the hook's budget is looked at again by the next hook, as `rearm` reads it.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'

import { type HostPort, type Probe, type Reading, boardtools, patchPlan, planState, tickPlan, verifiedOf, type PlanIO, type Ticker, idle, probeOf, readProbe, rearm, roomRunOf, runOfAuto, step, type Effect, type Run, type RunEvent, type WaitItem, isJsonPlan, type HostMode, type PaceFeed, snapshotOf, roomOf, type Room } from '../../core/api.ts'
import { assignBoard, boardReading, closeBoard, type Session } from '../board-port.ts'
import { nodeReapPort } from '../reap.ts'
import { nodeRunCheck } from '../run-host.ts'

/**
 * Who Codex is on the board: the one identity the MCP server registers its board tools under (adapters/mcp/session.ts: host and provider from its key, no session id, the tmux pane),
 * and so the one the board is read as here; any other would read as an agent that is not on the board
 */
export const codexWho = (): Session => ({ host: 'codex', provider: 'codex', session: null, pane: process.env.TMUX_PANE || null })

/** The run a feed stores, or none */
export const runOfFeed = (feed: PaceFeed): Run => (feed.snapshot.auto ? runOfAuto(feed.snapshot.auto) : idle())

/** A run that is on: started and not ended */
export const live = (r: Run): boolean => r.phase !== 'idle' && r.phase !== 'done'

/** The room the quotas leave the run now */
export const roomFor = (feed: PaceFeed, now: number): Room => {
  const auto = feed.snapshot.auto
  return roomOf(snapshotOf(feed.snapshot, now), undefined, auto ? roomRunOf(auto) : {})
}

/** What carrying events out came to: the run after them, the prompts it wants sent (in order), what it said, and when its hold or timers fall due */
export type Carried = { run: Run; prompts: string[]; says: string[]; refused: string[]; /** The plan file's text after a patch pace carried out: pace's own write, no one's edit */ planText?: string }

/** The plan's files as the shared reader and ticker ask for them, in `cwd`: a file that is not there reads as empty */
export const fileIO = (cwd: string): PlanIO => {
  const at = (p: string) => resolve(cwd, p)
  return { read: p => readFile(at(p), 'utf8').catch(() => ''), write: (p, text) => writeFile(at(p), text), exists: p => access(at(p)).then(() => true, () => false) }
}

/**
 * Steps the run on `events` in order and carries out what each asks for; a plan tick goes through the shared ticker (core/plan/planread.ts): a Markdown plan has its line ticked, and a plan file
 * has the step done in its run file, by `who`. A tick of a plan file that is refused is said.
 */
export async function carry(from: Run, events: readonly RunEvent[], room: Room, cwd: string, who: Ticker['by'], mode?: HostMode, baseline?: string): Promise<Carried> {
  const io = fileIO(cwd)
  let run = from
  const prompts: string[] = []
  const says: string[] = []
  const port = codexHostPort({ cwd, prompts, says, ...(baseline !== undefined ? { baseline } : {}) })
  const refused: string[] = []
  let planText: string | undefined
  // The turn's baseline: a patch is refused when the plan on disk is anything else, and a patch pace wrote is the baseline of the next
  let baseText = baseline
  // A patch's outcome is the next event, stepped before the ones that follow it
  const queue: RunEvent[] = [...events]
  for (let e = queue.shift(); e; e = queue.shift()) {
    const out = step(run, e, room)
    run = out.state
    for (const fx of out.effects as Effect[]) {
      switch (fx.kind) {
        case 'send': await port.prompt(fx.prompt); break
        case 'recall': prompts.pop(); break
        case 'toast': port.toast(fx.text); break
        case 'replan': {
          const r = await patchPlan(io, run.plan, fx.patch, { why: fx.why, at: Date.now(), ...(baseText !== undefined ? { baseline: baseText } : {}) }).catch(err => ({ ok: false as const, why: String(err) }))
          if (!r.ok) says.push(`pace: the plan was not patched: ${r.why}`)
          // swallowed: an unreadable plan reads as none, which the next line handles
          else { planText = await io.read(run.plan).catch(() => undefined); if (baseText !== undefined && planText !== undefined) baseText = planText }
          queue.unshift(r.ok ? { at: Date.now(), kind: 'plan.patched', ok: true, revision: r.revision, summary: r.summary } : { at: Date.now(), kind: 'plan.patched', ok: false, why: r.why })
          break
        }
        case 'tick': {
          // A step an agent of the fleet did is ticked as that agent, by the session that checked it
          const by = fx.by ? { session: who.session, host: fx.by.host, model: null, agent: fx.by.agent } : who
          const r = await tickPlan(io, run.plan, fx.index, { at: Date.now(), evidence: fx.evidence ?? 'ticked by pace', by }, fx.substep).catch(e => ({ ok: false as const, why: String(e) }))
          if (!r.ok && isJsonPlan(run.plan)) refused.push(`pace: step ${fx.index + 1} was not ticked: ${r.why}`)
          break
        }
        case 'assign': {
          // A plan step for the fleet: the board is asked in this hook, and what comes of it is the run's next event (the task it waits on, the spawn that waits for the person, or a refusal that parks the step)
          const planned = (await planState(io, fx.plan).catch(() => null))?.steps.find(x => x.id === fx.id)
          const brief = boardtools.assignBrief(fx.plan, fx.id, fx.title, planned)
          const answer: boardtools.Assigned = await assignBoard({ plan: fx.plan, id: fx.id, title: fx.title, brief, use: fx.use }, codexWho(), cwd, Date.now(), { ...(mode ? { mode } : {}), reap: nodeReapPort() }).catch((err: unknown) => ({ refused: err instanceof Error ? err.message : String(err) }))
          queue.unshift({ at: Date.now(), kind: 'assigned', id: fx.id, ...answer })
          break
        }
        case 'verify': {
          // The task a step for the fleet went as is back: the plan's check for the step is run here, in this hook, in the worktree the board says the task was done in, and what it says is the run's next event
          const verified = await verifiedOf({ run, id: fx.id, check: fx.check, task: fx.task, board: () => boardReading(codexWho(), cwd), close: task => closeBoard(task, codexWho(), cwd), runCheck: port.runCheck, readPlan: () => planState(io, fx.plan) })
          queue.unshift({ at: Date.now(), ...verified })
          break
        }
        case 'check': {
          // Codex runs no check as data (its hook's time is short): the run's own next event ends it as unstarted, so it is recorded, shown no longer running, and the model is told why
          const plan = await planState(io, run.plan).catch(() => null)
          queue.unshift({ at: Date.now(), kind: 'check.finished', ...(fx.id !== undefined ? { check: fx.id } : {}), result: 'unstarted', revision: fx.revision, current: plan?.revision ?? fx.revision, ...(plan ? { ticks: plan.ticks } : {}), allTicked: !!plan && plan.steps.length > 0 && plan.steps.every(s => s.state === 'done'), output: 'Codex runs no check as data: run it yourself with the shell, or let the plan step\'s verify run it' })
          break
        }
        default: break
      }
    }
  }
  return { run, prompts, says, refused, ...(planText !== undefined ? { planText } : {}) }
}

/** A wait's probe in a Codex hook, read at once (a hook's time is short): a file by its stat, a command by running it with a limit, the board by reading it */
export function codexProbe(cwd: string, probe: Probe): Reading {
  if (probe.kind === 'file') return { exists: existsSync(isAbsolute(probe.path) ? probe.path : join(cwd, probe.path)) }
  // A board that cannot be read (outside a repo, a store that is refused) reads as null: the item clears saying so
  if (probe.kind === 'board') return { board: boardReading(codexWho(), cwd) }
  try { return { code: 0, stdout: execFileSync(probe.command, probe.args, { cwd, encoding: 'utf8', timeout: 20_000 }) } } catch (e) { const c = (e as { status?: unknown }).status; return { code: typeof c === 'number' ? c : 127, stdout: String((e as { stdout?: unknown }).stdout ?? '') } }
}

/**
 * Codex's Host port (ADR 0032): what a hook carries out of the run. A prompt is what the hook says back, so it is queued in `prompts`; a line is queued in `says`; a probe is read at once;
 * a Check as data is run where a step for the fleet is verified (the plan's own are not: a hook's time is short, and the run ends them as unstarted). It has no timer (a hook lives one
 * event; a hold or a wait that outlasts it is looked at again by the next hook, as `rearm` reads it), reads no usage through the port (its feed has it, from the rollout), and guards the plan
 * file by the baseline the turn kept, which it gives when it has one.
 */
export function codexHostPort(o: { cwd: string; prompts: string[]; says: string[]; baseline?: string }): HostPort & Required<Pick<HostPort, 'prompt' | 'probe' | 'runCheck' | 'toast'>> {
  return {
    prompt: async text => { o.prompts.push(text) },
    probe: async p => codexProbe(o.cwd, p),
    runCheck: nodeRunCheck(o.cwd),
    toast: text => { o.says.push(text) },
    ...(o.baseline !== undefined ? { guardPlan: () => o.baseline } : {}),
    absent: {
      tick: 'a hook lives one event: a hold or a wait that outlasts it is looked at again by the next hook',
      readUsage: 'its usage comes from the rollout into its feed, not by asking the host',
      ...(o.baseline !== undefined ? {} : { guardPlan: 'no baseline was kept for this turn, so the plan file is not guarded' }),
    },
  }
}

/** One look at a wait's items: the `wait.item` events of those that cleared (a probe that cannot be read clears its item and says so) */
export function lookAtWait(run: Run, cwd: string, now: number): RunEvent[] {
  const w = run.wait
  if (!w) return []
  const events: RunEvent[] = []
  w.items.forEach((item: WaitItem, index: number) => {
    if (w.cleared[index] !== undefined) return
    const probe = probeOf(item)
    if (!probe) return
    let r
    try {
      r = readProbe(item, codexProbe(cwd, probe))
    } catch { r = { state: 'unreadable' as const, text: 'could not read the wait' } }
    if (r.state !== 'waiting') events.push({ at: now, kind: 'wait.item', id: w.id, index, text: r.text })
  })
  return events
}

/** What fell due while no hook ran: a wait past its maximum, a hold that is over */
export const dueEvents = (run: Run, now: number): RunEvent[] => rearm(run, now).events
