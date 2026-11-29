// A run's host for the persistent Node processes (pi, ACP, Hermes): core/run/run-host.ts's host on Node. `nodeEngine` is the narrow engine over real timers, files
// and `child_process`; `nodeRunCheck` runs the goal's Check spawned, killed at the plan's limit; each host supplies only how it sends a prompt and how it says
// things (`NodeHostOptions`). Codex, whose hook lives one turn at a time, keeps its own.

import { execFile, spawn } from 'node:child_process'
import { access, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { type HostPort, CHECK_TAIL_CHARS, checkEnd, engineRunHost, fanoutPrompt, newHostState, type BoardReading, type HostState, type RunEngine, type RunHost, type RunPorts, checkArgv, checkStart, isJsonPlan } from '../core/api.ts'

/** What a host hands in: its prompt (after a clear when asked), its voice, and, where it can, a subagent; `cwd` is where the plan and the commands are */
export type NodeHostOptions = {
  cwd: string
  send(prompt: string): Promise<unknown>
  clear?(): Promise<unknown>
  say(text: string): void
  spawnAgent?: RunEngine['spawnAgent']
  /** The board as a wait on it reads it, for the host's session (adapters/board-port.ts's boardReading); a host that gives none clears a wait on the board, saying it could not read it */
  board?(): Promise<BoardReading | null> | BoardReading | null
  /** Told each file the engine wrote, by its full path, once it is written: a host that guards the plan file moves its baseline when pace writes it */
  wrote?(path: string, text: string): void
  /** Asks the fleet for a step of the plan, for the host's session (adapters/board-port.ts's assignBoard); a host that gives none leaves the run to ask again after a while */
  assign?: RunEngine['assign']
  /** Closes the task a plan step went as, once its check passed (adapters/board-port.ts's closeBoard, for the host's session); a host that gives none leaves the task in review */
  close?: RunEngine['close']
}

/** A timer on real time, not kept alive by a timer alone: the host's own loop is what holds the process */
const timer = (ms: number, fn: () => void): { cancel(): void } => { const t = setTimeout(fn, ms); t.unref(); return { cancel: () => clearTimeout(t) } }

/** Whether a file is there, its path taken from the host's folder */
const there = (cwd: string, p: string): Promise<boolean> => access(resolve(cwd, p)).then(() => true, () => false)

/** A command run in the host's folder: its exit code (127 where it cannot start) and what it printed */
const exec = (cwd: string, argv: string[]): Promise<{ exitCode: number; stdout: string }> => new Promise(done => {
  execFile(argv[0]!, argv.slice(1), { cwd, encoding: 'utf8', timeout: 60_000 }, (err, stdout) => {
    const code = (err as { code?: unknown } | null)?.code
    done({ exitCode: !err ? 0 : typeof code === 'number' ? code : 127, stdout: String(stdout ?? '') })
  })
})

export function nodeEngine(o: NodeHostOptions): RunEngine {
  const at = (p: string) => resolve(o.cwd, p)
  return {
    now: async () => Date.now(),
    after: timer,
    submit: text => o.send(text),
    clear: async () => { await o.clear?.() },
    toast: text => o.say(text),
    readFile: p => readFile(at(p), 'utf8'),
    writeFile: async (p, text) => { await writeFile(at(p), text); o.wrote?.(at(p), text) },
    exists: p => there(o.cwd, p),
    run: argv => exec(o.cwd, argv),
    ...(o.board ? { board: async () => o.board!() } : {}),
    ...(o.assign ? { assign: o.assign } : {}),
    ...(o.close ? { close: o.close } : {}),
    // A host with no way to start a subagent denies it: a fan-out starts none, and the run goes on
    spawnAgent: o.spawnAgent ?? (async () => ({ deny: 'this host cannot start a subagent' })),
  }
}

/**
 * Runs a Check as data, spawned and killed (with what it started) at its limit; how it ended is told in words (`checkEnd`, with the Check's own rule). One from a plan file runs in its folder inside the worktree
 * with only the environment it lists (and the basics), and is not started when its folder leaves the worktree; the `Check:` line of a Markdown plan keeps its shell line and the whole environment, as it always did.
 */
export const nodeRunCheck = (host: string): RunPorts['runCheck'] => (check, plan, at) =>
  new Promise(done => {
    // A step for the fleet is checked in the worktree of its task: that folder, and not the host's, is the worktree the Check's own folder is inside
    const cwd = at ?? host
    const minutes = check.timeoutMinutes
    const confined = isJsonPlan(plan)
    const start = confined ? checkStart(check, cwd) : { ok: true as const, argv: checkArgv(check), cwd, env: null }
    if (!start.ok) {
      const r = checkEnd({ code: null, error: start.why }, '', minutes, check.pass)
      return done({ tail: r.tail, ended: r.ended, exit: r.exit })
    }
    const env = start.env ? Object.fromEntries(start.env.filter(n => process.env[n] !== undefined).map(n => [n, process.env[n]!])) : process.env
    let out = ''
    let over = false
    let settled = false
    const finish = (o: { code: number | null; timedOut?: true; error?: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const r = checkEnd(o, out, minutes, check.pass)
      done({ tail: r.tail, ended: r.ended, exit: r.exit })
    }
    const child = spawn(start.argv[0]!, start.argv.slice(1), { cwd: start.cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => {
      over = true
      // The group, so what the Check started goes with it
      try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') }
      finish({ code: null, timedOut: true })
    }, minutes * 60_000)
    const take = (d: Buffer) => { out = (out + d.toString()).slice(-CHECK_TAIL_CHARS) }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('error', e => finish({ code: null, error: e.message }))
    child.on('close', code => { if (!over) finish({ code }) })
  })

/**
 * The Host port of pi, ACP and Hermes (ADR 0032): what the run's host takes of them, named once. They have no usage to ask the host for (each writes its own into its feed from the
 * agent's reports) and guard the plan file where their `baseline` says so; a port with no baseline says it guards nothing.
 */
export function nodeHostPort(o: NodeHostOptions, baseline?: (plan: string) => string | undefined): HostPort & Required<Pick<HostPort, 'prompt' | 'tick' | 'probe' | 'runCheck' | 'toast'>> {
  return {
    prompt: text => o.send(text),
    tick: timer,
    probe: async p => (p.kind === 'file' ? { exists: await there(o.cwd, p.path) } : p.kind === 'board' ? { board: (await o.board?.()) ?? null } : await exec(o.cwd, [p.command, ...p.args]).then(r => ({ code: r.exitCode, stdout: r.stdout }))),
    runCheck: nodeRunCheck(o.cwd),
    toast: text => o.say(text),
    ...(baseline ? { guardPlan: baseline } : {}),
    absent: { readUsage: 'it writes its usage into its feed from the agent\'s own reports, not by asking the host', ...(baseline ? {} : { guardPlan: 'no baseline was given, so the plan file is not guarded' }) },
  }
}

/** The run's port on Node: the host supplies how it stores the run, hears an event and answers a tool call */
export function nodeRunHost(o: NodeHostOptions, ports: Omit<RunPorts, 'runCheck' | 'fanoutPrompt'>, st: HostState = newHostState()): RunHost {
  return engineRunHost(nodeEngine(o), { ...ports, runCheck: nodeHostPort(o, ports.baseline).runCheck, fanoutPrompt }, st)
}
