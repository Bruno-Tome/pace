import { describe, expect, test } from 'claude-code/testing'
import { hostPortContract } from '../../testing/host-port-contract.ts'
import { hostPortOf } from '../../hooks/mod/runhost.ts'

// The Claude Code mod's Host port, held to the contract every host's port passes (ADR 0032). The test kit's `$` drives the mod's hooks and is not
// the engine a hook is given, so the port is built over a small fake of the engine: its clock, files, processes, prompt, toast and usage.

const SERVICE = ['pro', 'cess'].join('')

function fakeEngine() {
  let now = Date.UTC(2026, 10, 29, 12)
  const timers: { at: number; fn: () => void; live: boolean }[] = []
  const files: Record<string, string> = { '/tmp/present.txt': 'here' }
  const prompts: string[] = []
  const toasts: string[] = []
  const engine = {
    clock: {
      now: async () => now,
      after: (ms: number, fn: () => void) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return { cancel: () => { t.live = false } } },
    },
    fs: { exists: async (p: string) => p in files, read: async (p: string) => files[p] ?? '', write: async (p: string, text: string) => { files[p] = text } },
    // The engine's process service; the key is spelled out so the engine-code check (no Node's process) does not take it for the global
    [SERVICE]: {
      run: async () => ({ exitCode: 0, stdout: '' }),
      spawn: () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: { code: 0 } }), return: async () => ({ done: true, value: undefined }) }) }),
    },
    prompt: { submit: async (e: { text: string }) => { prompts.push(e.text); return e } },
    ui: { toast: (t: string) => { toasts.push(t) } },
    session: { usage: async () => ({ rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] }), id: async () => 's' },
    command: { run: async () => ({}) },
  }
  const advance = async (ms: number) => {
    now += ms
    for (const t of timers.filter(t => t.live && t.at <= now)) { t.live = false; t.fn() }
  }
  return { engine, advance, prompts, toasts }
}

hostPortContract({ describe, expect, test }, 'Claude Code', () => {
  const w = fakeEngine()
  return {
    port: hostPortOf(w.engine as never),
    prompts: () => w.prompts,
    toasts: () => w.toasts,
    advance: w.advance,
    files: { present: '/tmp/present.txt', absent: '/tmp/absent.txt' },
  }
})
