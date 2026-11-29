// The Claude mod runs core's shared run host and nothing of its own (the audit's refactor): hooks/mod/runhost.ts builds its host with
// engineRunHost over the Host port (ADR 0032), so what the host does for a Check is said once, in the port. Node-only: it reads the source.
// Run by Node: `node --test testing/claude-run-host.node-test.ts`.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')
const hookSources = (): string[] => ['hooks/register.tsx', ...readdirSync(join(ROOT, 'hooks/mod')).map(f => `hooks/mod/${f}`)]

describe('the Claude mod\'s run host', () => {
  test('is core\'s engineRunHost, and no hook carries out the run\'s effects of its own', () => {
    expect(read('hooks/mod/runhost.ts')).toContain('engineRunHost(')
    // An effect executor switches on the effect's kind; the shared one is the only one
    const own = hookSources().filter(f => /case 'arm'|case 'send'|case 'verify'/.test(read(f)))
    expect(own).toEqual([])
  })

  test('takes its Check from the Host port: one lambda of runCheck, in the port, which says it is running', () => {
    const text = read('hooks/mod/runhost.ts')
    expect([...text.matchAll(/runCheck: \(check, plan, at\) =>/g)].length).toBe(1)
    expect(text).toMatch(/runCheck: port\.runCheck/)
  })

  test('has one function for the plan baseline, used by the port and by the host', () => {
    const text = read('hooks/mod/runhost.ts')
    expect([...text.matchAll(/resolveFrom\(runhostSt\.cwd, runhostSt\.planBaseline\.path\)/g)].length).toBe(1)
  })
})
