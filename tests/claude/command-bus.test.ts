import { expect, test } from 'claude-code/testing'

import { commandOf } from '../../core/command.ts'
import { route, type Host } from '../../core/api.ts'
import { drive, type DriverCtx } from '../../core/run/driver.ts'
import { world } from './world.ts'

// One command bus (ADR 0033): a /pace command says and does the same on the Claude Code mod as on the bus every other host calls (core/run/driver.ts's drive).
// This is the table of what each says to the same command in the same state; a row where they differ is the drift the Claude mod's own handlers (hooks/mod/commands.ts)
// have grown. The first-run onboarding is Claude's own and is skipped here (prefs say onboarded).

const HOST: Host = { name: 'Claude Code', input: 'prompt', surfaces: ['pane', 'window', 'band', 'status', 'toast'], drives: ['prompt', 'compact', 'clear', 'effort', 'model', 'ping'], cache: true }
const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)

/** The states a command meets: none, or the run that `auto ROADMAP.md` starts */
const STATES = [{ label: 'no run', before: [] as string[] }, { label: 'an auto run', before: ['auto ROADMAP.md'] }]
const COMMANDS: Record<string, string[]> = {
  'no run': ['status', 'auto off', 'ultra off', 'auto resume', 'auto burst', 'auto burst off', 'auto ignore opus', 'auto ROADMAP.md 5', 'auto nope.md', 'ultra ROADMAP.md'],
  'an auto run': ['status', 'auto burst', 'auto burst off', 'auto ignore fable', 'auto resume', 'auto off', 'ultra ROADMAP.md'],
}

for (const state of STATES) {
  for (const args of COMMANDS[state.label]!) {
    test(`/pace ${args}, with ${state.label}: the Claude mod and the bus say the same`, async ($, on) => {
      const w = world(on)
      w.stored.prefs = { band: true, line: true, onboarded: true }
      await start($)
      for (const b of state.before) await pace($, b)
      const stored = ((w.stored['session:session-a'] as any)?.auto ?? null) as DriverCtx['stored']
      const ctx: DriverCtx = {
        cwd: '/tmp', now: Date.now(), stored,
        list: async dir => [...new Set(Object.keys(w.files).filter(f => f.startsWith(dir.endsWith('/') ? dir : dir + '/')).map(f => f.slice(dir.length + 1).split('/')[0]!))],
        read: async path => w.files[path] ?? '',
      }
      const driven = await drive(route(commandOf(args), HOST), ctx)
      const before = w.toasts.length
      await pace($, args)
      // What it ends on: the first run of all shows a preview of auto mode before the start, which is Claude's own and comes first
      const said = w.toasts.slice(before).at(-1)
      expect(said).toBe(driven?.say ?? '(the bus does not drive it)')
    })
  }
}
