// A Host port for each host that is not Claude Code (ADR 0032, the audit's refactor): pi, ACP and Hermes through adapters/run-host.ts's nodeHostPort, Codex through
// adapters/codex/run.ts's codexHostPort, Antigravity through adapters/antigravity/feed.ts's antigravityHostPort. Each passes the contract every host's port passes
// (testing/host-port-contract.ts), and says for each member it lacks why it has none. No host gains a feature: the ports are the ones the hosts already carry out, named.
// Node-only. Run by Node: `node --test adapters/host-ports.node-test.ts`.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { mock } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { featuresOf } from '../core/api.ts'
import { hostPortContract, type PortFixture } from '../testing/host-port-contract.ts'
import { antigravityHostPort } from './antigravity/feed.ts'
import { codexHostPort } from './codex/run.ts'
import { nodeHostPort } from './run-host.ts'

const kit = { describe, test, expect }
const folder = (): { dir: string; files: { present: string; absent: string } } => {
  const dir = mkdtempSync(join(tmpdir(), 'pace-port-'))
  writeFileSync(join(dir, 'present.txt'), 'here')
  return { dir, files: { present: join(dir, 'present.txt'), absent: join(dir, 'absent.txt') } }
}

mock.timers.enable({ apis: ['setTimeout'] })

hostPortContract(kit, 'pi, ACP and Hermes (adapters/run-host.ts)', (): PortFixture => {
  const { dir, files } = folder()
  const sent: string[] = []
  const said: string[] = []
  return {
    port: nodeHostPort({ cwd: dir, send: async t => { sent.push(t) }, say: t => { said.push(t) }, board: async () => null }, plan => (plan === 'plan.json' ? 'the baseline' : undefined)),
    prompts: () => sent, toasts: () => said, advance: async ms => { mock.timers.tick(ms) }, files,
  }
})

hostPortContract(kit, 'Codex (adapters/codex/run.ts)', (): PortFixture => {
  const { dir, files } = folder()
  const prompts: string[] = []
  const says: string[] = []
  return { port: codexHostPort({ cwd: dir, prompts, says }), prompts: () => prompts, toasts: () => says, advance: async () => {}, files }
})

hostPortContract(kit, 'Antigravity (adapters/antigravity/feed.ts)', (): PortFixture => {
  const { files } = folder()
  const said: string[] = []
  return { port: antigravityHostPort({ say: t => { said.push(t) } }), prompts: () => [], toasts: () => said, advance: async () => {}, files }
})

describe('what each host lacks, and says it lacks', () => {
  test('pi, ACP and Hermes have no usage to read through the port: they write it into their feed', () => {
    const { on, off } = featuresOf(nodeHostPort({ cwd: '.', send: async () => {}, say: () => {} }))
    expect(on).toEqual(['prompt', 'tick', 'probe', 'runCheck', 'toast'])
    expect(off.map(o => o.port)).toEqual(['readUsage', 'guardPlan'])
  })

  test('Codex has no timer and no prompt it can send between turns: a hook lives one event, and what it says back is the prompt', () => {
    const { on, off } = featuresOf(codexHostPort({ cwd: '.', prompts: [], says: [] }))
    expect(on).toEqual(['prompt', 'probe', 'runCheck', 'toast'])
    expect(off.map(o => o.port)).toEqual(['tick', 'readUsage', 'guardPlan'])
  })

  test('Antigravity has no run of its own: it says a line, and nothing else goes through the port', () => {
    const { on, off } = featuresOf(antigravityHostPort({ say: () => {} }))
    expect(on).toEqual(['toast'])
    expect(off.map(o => o.port)).toEqual(['prompt', 'tick', 'probe', 'runCheck', 'readUsage', 'guardPlan'])
  })
})
