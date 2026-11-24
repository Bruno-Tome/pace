// A run's host for the persistent Node processes (pi, ACP, Hermes): core/run-host.ts's host on Node. `nodeEngine` is the narrow engine over real timers, files
// and `child_process`; `nodeRunCheck` runs the goal's Check spawned, killed at the plan's limit; each host supplies only how it sends a prompt and how it says
// things (`NodeHostOptions`). Codex, whose hook lives one turn at a time, keeps its own.

import { execFile, spawn } from 'node:child_process'
import { access, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { fanoutPrompt, type RunHost } from '../core/api.ts'
import { CHECK_TAIL_CHARS, checkEnd, engineRunHost, newHostState, type HostState, type RunEngine, type RunPorts } from '../core/run-host.ts'

/** What a host hands in: its prompt (after a clear when asked), its voice, and, where it can, a subagent; `cwd` is where the plan and the commands are */
export type NodeHostOptions = {
  cwd: string
  send(prompt: string): Promise<unknown>
  clear?(): Promise<unknown>
  say(text: string): void
  spawnAgent?: RunEngine['spawnAgent']
}

export function nodeEngine(o: NodeHostOptions): RunEngine {
  const at = (p: string) => resolve(o.cwd, p)
  return {
    now: async () => Date.now(),
    // Not kept alive by a timer alone: the host's own loop is what holds the process
    after: (ms, fn) => { const t = setTimeout(fn, ms); t.unref(); return { cancel: () => clearTimeout(t) } },
    submit: text => o.send(text),
    clear: async () => { await o.clear?.() },
    toast: text => o.say(text),
    readFile: p => readFile(at(p), 'utf8'),
    writeFile: (p, text) => writeFile(at(p), text),
    exists: p => access(at(p)).then(() => true, () => false),
    run: argv => new Promise(done => {
      execFile(argv[0]!, argv.slice(1), { cwd: o.cwd, encoding: 'utf8', timeout: 60_000 }, (err, stdout) => {
        const code = (err as { code?: unknown } | null)?.code
        done({ exitCode: !err ? 0 : typeof code === 'number' ? code : 127, stdout: String(stdout ?? '') })
      })
    }),
    // A host with no way to start a subagent denies it: a fan-out starts none, and the run goes on
    spawnAgent: o.spawnAgent ?? (async () => ({ deny: 'this host cannot start a subagent' })),
  }
}

/** Runs the goal's Check through `sh -c` in `cwd`, spawned and killed (with what it started) at `minutes`; how it ended is told in words (`checkEnd`) */
export const nodeRunCheck = (cwd: string): RunPorts['runCheck'] => (command, _plan, minutes) =>
  new Promise(done => {
    let out = ''
    let over = false
    let settled = false
    const finish = (o: { code: number | null; timedOut?: true; error?: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const r = checkEnd(o, out, minutes)
      done({ tail: r.tail, ended: r.ended, exit: r.exit })
    }
    const child = spawn('sh', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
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

/** The run's port on Node: the host supplies how it stores the run, hears an event and answers a tool call */
export function nodeRunHost(o: NodeHostOptions, ports: Omit<RunPorts, 'runCheck' | 'fanoutPrompt'>, st: HostState = newHostState()): RunHost {
  return engineRunHost(nodeEngine(o), { ...ports, runCheck: nodeRunCheck(o.cwd), fanoutPrompt }, st)
}
