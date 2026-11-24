// Runs a bridge (a program that takes JSON lines on stdin and answers on stdout) for the Node tests. Node-only: a *.node-test.ts imports it.

import { spawn } from 'node:child_process'

/** What a function between lines can see of the bridge: its output so far, and a wait until that output is what the test needs (up to a limit) */
export type BridgeContext = { out: () => any[]; until: (done: (out: any[]) => boolean, limitMs?: number) => Promise<void> }

/** An event to send: an object (a line), or a function to run between lines */
export type BridgeEvent = object | ((ctx: BridgeContext) => unknown)

/** Runs `bin` with HOME `dir`, sends the events a line each, and answers what it printed */
export async function runBridge(bin: string, dir: string, events: BridgeEvent[], env: Record<string, string> = {}, done?: (out: any[]) => boolean, limitMs = 10_000): Promise<any[]> {
  const child = spawn(process.execPath, [bin], { env: { ...process.env, HOME: dir, ...env } })
  const exited = new Promise(r => child.on('exit', r))
  setTimeout(() => child.kill(), 15_000).unref()
  let text = ''
  child.stdout.on('data', d => { text += d })
  const lines = () => text.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
  const until = async (done: (out: any[]) => boolean, limitMs = 10_000) => {
    const from = Date.now()
    while (Date.now() - from < limitMs && !done(lines())) await new Promise(r => setTimeout(r, 25))
  }
  for (const e of events as ({ id?: number } | ((ctx: BridgeContext) => unknown))[]) {
    if (typeof e === 'function') { await e({ out: lines, until }); continue }
    child.stdin.write(JSON.stringify(e) + '\n')
    for (let t = 0; t < 60 && e.id != null && !text.includes(`"id":${e.id},`); t++) await new Promise(r => setTimeout(r, 50))
  }
  if (done) await until(done, limitMs)
  else await new Promise(r => setTimeout(r, 300))
  child.stdin.end()
  await exited
  return lines()
}
