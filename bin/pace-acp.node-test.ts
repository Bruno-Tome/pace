// The ACP proxy end to end: a client's JSON-RPC in, a fake agent behind it, the feed and the answers out, in a scratch
// home. Run by Node: `node --test bin/pace-acp.node-test.ts`.

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { feedOf } from '../core/pacing/host.ts'
import { planText, seedRun } from '../core/plan/seed.ts'
import { planFiles, planOf, type PlanSpec } from '../testing/planfixture.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { sealed } from '../core/plan/seal.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { logFile } from '../core/history/log.ts'
import { fakeTmux } from '../testing/fake-tmux.ts'
import { readFeeds } from '../adapters/log.ts'
import { boardCallOf, type BoardToolCall } from '../core/api.ts'
import { callBoard } from '../adapters/board-port.ts'
import { readBoardStore, updateBoard } from '../adapters/board-store.ts'
import { board as boards } from '../core/api.ts'
import { fleetWith, waitingSpawn } from '../testing/spawn-waiting.ts'

/** A folder's plan file and its run file, built by the plan fixture */
function putPlan(dir: string, spec: PlanSpec): void {
  mkdirSync(join(dir, '.pace'), { recursive: true })
  for (const [name, text] of Object.entries(planFiles(spec))) writeFileSync(join(dir, name), text)
}

const BIN = join(import.meta.dirname, 'pace-acp.ts')

// Whatever runs the tests: nothing here may reach the real tmux
delete process.env.HC_TERMINAL_ID
delete process.env.TMUX
delete process.env.TMUX_PANE

/** An ACP agent of the test's own: logs each method it gets, answers a session and a prompt, a prompt costing $0.50 */
function fakeAgent(dir: string): string {
  const path = join(dir, 'agent.mjs')
  writeFileSync(path, `
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
appendFileSync(${JSON.stringify(join(dir, 'env.log'))}, String(process.env.ANTIGRAVITY_CSRF_TOKEN ?? '') + '\\n')
// FAKE_EDIT: a model that rewrites a file once, on the first prompt that has the text on in it; FAKE_HOLD: a turn that lasts until that file exists
let edited = false
process.stdin.on('end', () => process.exit())
createInterface({ input: process.stdin }).on('line', async line => {
  const m = JSON.parse(line)
  appendFileSync(${JSON.stringify(join(dir, 'agent.log'))}, (m.method ?? 'response') + ' ' + JSON.stringify(m.params?.prompt ?? m.params?.mcpServers ?? '') + '\\n')
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } })
  if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1', configOptions: process.env.FAKE_OPTIONS ? [
    { id: 'model', category: 'model', type: 'select', currentValue: 'claude-sonnet-4-6', options: [{ value: 'gemini-3.8-flash' }, { value: 'claude-sonnet-4-6' }, { value: 'claude-opus-4-6-thinking' }] },
    { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: 'medium', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] },
  ] : undefined } })
  if (m.method === 'session/prompt') {
    const edit = process.env.FAKE_EDIT ? JSON.parse(process.env.FAKE_EDIT) : null
    if (edit && !edited && JSON.stringify(m.params.prompt).includes(edit.on)) { edited = true; writeFileSync(edit.path, edit.text) }
    while (process.env.FAKE_HOLD && !existsSync(process.env.FAKE_HOLD)) await new Promise(r => setTimeout(r, 20))
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'usage_update', used: 1000, size: 10000, cost: { amount: 0.5, currency: 'USD' } } } })
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: process.env.FAKE_ANSWER ?? 'ok' } } } })
    send({ id: m.id, result: { stopReason: 'end_turn' } })
  }
})
`)
  return path
}

/** Runs the proxy before the fake agent, sends the client's messages a line each, and collects what comes back */
async function session(dir: string, args: string[], messages: object[], wait = 1500, env: Record<string, string> = {}): Promise<any[]> {
  const child = spawn(process.execPath, [BIN, ...args, '--', process.execPath, fakeAgent(dir)], { env: { ...process.env, HOME: dir, ...env } })
  let text = ''
  child.stdout.on('data', d => { text += d })
  // As a client does: each request's answer awaited before the next
  for (const m of messages as { id?: number }[]) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    for (let t = 0; t < 100 && m.id != null && !text.includes(`"id":${m.id},`); t++) await new Promise(r => setTimeout(r, 50))
  }
  await new Promise(r => setTimeout(r, wait))
  child.stdin.end()
  child.kill()
  return text.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
}

const START = [
  { id: 1, method: 'initialize', params: { protocolVersion: 1 } },
  { id: 2, method: 'session/new', params: { cwd: '/work/pace', mcpServers: [] } },
]
const ask = (id: number, text: string) => ({ id, method: 'session/prompt', params: { sessionId: 's1', prompt: [{ type: 'text', text }] } })

describe('pace between an ACP client and an agent', () => {
  test('passes the session through, and meters its prompts, cost and context into the feed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    const got = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...START, ask(3, 'fix the tests')])
    expect(got.find(m => m.id === 3)?.result).toEqual({ stopReason: 'end_turn' })
    const feed = readFeeds(dir, Date.now()).find(f => f.session === 's1')!
    expect(feed).toMatchObject({ host: 'codex', provider: 'codex', session: 's1', cwd: '/work/pace', context: { tokens: 1000, window: 10000 } })
    expect(feed.snapshot.prompts.length).toBe(1)
    expect(feed.snapshot.spend!.reduce((n, x) => n + x.usd, 0)).toBe(0.5)
    // Written slim, the prompt and its cost in the session's log
    expect(feedOf(readFileSync(join(dir, '.local/state/pace/feeds/codex-s1.json'), 'utf8'))!.snapshot.prompts).toEqual([])
    const lines = readFileSync(join(dir, logFile('codex', 's1', Date.now())), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(lines.filter(l => l.p === 1).length).toBe(1)
    expect(lines.filter(l => l.usd != null).map(l => l.usd)).toEqual([0.5])
  })

  test('under tmux the feed names the pane the session runs in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    await session(dir, ['--host', 'codex', '--provider', 'codex'], [...START, ask(3, 'fix the tests')], 800, { TMUX_PANE: '%6', HC_TERMINAL_ID: 't6' })
    expect(readFeeds(dir, Date.now()).find(f => f.session === 's1')!.terminal).toBe('%6')
    const none = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    await session(none, ['--host', 'codex', '--provider', 'codex'], [...START, ask(3, 'fix the tests')], 800, { HC_TERMINAL_ID: 't6' })
    expect(readFeeds(none, Date.now()).find(f => f.session === 's1')!.terminal).toBeUndefined()
  })

  test('a /pace typed under tmux opens the harness\'s charts in a split, marked as the pane, and typed again focuses it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    const tmux = fakeTmux(dir)
    const env = { ...tmux.env, TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%6' }
    const got = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...START, ask(3, 'fix the tests'), ask(4, '/pace'), ask(5, '/pace')], 500, env)
    const said = got.filter(m => m.method === 'session/update' && m.params.update.sessionUpdate === 'agent_message_chunk').map(m => m.params.update.content.text)
    expect(said).toContain('Pace opened in a tmux split; q there closes it')
    expect(said).toContain('Pace is already open in a tmux split')
    const split = tmux.calls().filter(c => c[0] === 'split-window')
    expect(split.length).toBe(1)
    expect(split[0]!.at(-1)).toContain('--harness')
    expect(tmux.panes()).toEqual([['%20', 'pane:codex']])
    expect(tmux.calls().map(c => c.join(' '))).toContain('select-pane -t %20')
  })

  test('the feed names the model the agent offers as the session\'s now; an agent that offers none leaves it out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    await session(dir, ['--host', 'antigravity', '--provider', 'antigravity'], [...START, ask(3, 'fix the tests')], 800, { FAKE_OPTIONS: '1' })
    expect(readFeeds(dir, Date.now()).find(f => f.session === 's1')!.model).toBe('claude-sonnet-4-6')
    const none = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    await session(none, ['--host', 'codex', '--provider', 'codex'], [...START, ask(3, 'fix the tests')], 800)
    expect(readFeeds(none, Date.now()).find(f => f.session === 's1')!.model).toBeUndefined()
  })

  test('answers /pace itself: the agent never gets it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    const got = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...START, ask(3, '/pace hide')])
    expect(got.find(m => m.id === 3)?.result).toEqual({ stopReason: 'end_turn' })
    const said = got.find(m => m.params?.update?.sessionUpdate === 'agent_message_chunk')
    expect(said.params.update.content.text).toContain('no band of its own')
    expect(readFileSync(join(dir, 'agent.log'), 'utf8')).not.toContain('session/prompt')
  })

  test('/pace ultra on a plan with a goal starts the run; the agent gets the protocol and the plan', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    putPlan(dir, { mode: 'ultra', goal: 'Ship it.', doneWhen: ['ok'], check: 'true', run: { maxTurns: 10 }, steps: ['one', 'two'] })
    const start = [START[0]!, { id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } }]
    const got = await session(dir, ['--host', 'antigravity', '--provider', 'antigravity'], [...start, ask(3, '/pace ultra .pace/plan.json 10')], 800, { FAKE_OPTIONS: '1' })
    const said = got.find(m => m.params?.update?.sessionUpdate === 'agent_message_chunk').params.update.content.text
    expect(said).toBe('Ultra pace on: .pace/plan.json (Check: true)')
    const log = readFileSync(join(dir, 'agent.log'), 'utf8')
    expect(log).toContain('# Ultra pace (pace)')
    expect(log).toContain('.pace/plan.json')
  })

  test('says a Markdown plan is not a plan and where a plan lives, and starts nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    writeFileSync(join(dir, 'PLAN.md'), 'one\n')
    const got = await session(dir, ['--host', 'antigravity', '--provider', 'antigravity'], [START[0]!, { id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } }, ask(3, '/pace ultra PLAN.md')], 800, { FAKE_OPTIONS: '1' })
    expect(got.find(m => m.params?.update?.sessionUpdate === 'agent_message_chunk').params.update.content.text).toContain('.pace/plan.json')
    expect(readFileSync(join(dir, 'agent.log'), 'utf8')).not.toContain('session/prompt')
  })

  test('/pace auto refuses a plan that is not there, resolves one by its name on disk, and sends the protocol with the first prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    putPlan(dir, { steps: ['one', 'two'] })
    const start = [START[0]!, { id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } }]
    const text = (got: any[]) => got.find(m => m.params?.update?.sessionUpdate === 'agent_message_chunk').params.update.content.text
    const missing = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...start, ask(3, '/pace auto .pace/missing.json')])
    expect(text(missing)).toContain('.pace/missing.json')
    expect(readFileSync(join(dir, 'agent.log'), 'utf8')).not.toContain('session/prompt')
    const ok = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...start, ask(3, '/pace auto .pace/plan.json')])
    expect(text(ok)).toBe('Auto mode on: .pace/plan.json')
    const log = readFileSync(join(dir, 'agent.log'), 'utf8')
    expect(log).toContain('# Auto mode (pace)')
    expect(log).toContain('pace_step_done')
  })

  test('a turn that ends with no pace call is nudged once, through the run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    putPlan(dir, { steps: ['one', 'two'] })
    await session(dir, ['--host', 'codex', '--provider', 'codex'], [START[0]!, { id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } }, ask(3, '/pace auto .pace/plan.json')], 1500)
    const prompts = readFileSync(join(dir, 'agent.log'), 'utf8').split('\n').filter(l => l.startsWith('session/prompt'))
    expect(prompts.length).toBe(2)
    expect(prompts[1]).toContain('Say what you did with a pace tool')
  })

  test('every session is given pace\'s tools as an MCP server, and a call on it ticks the plan through the run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    putPlan(dir, { steps: ['one', 'two'] })
    const child = spawn(process.execPath, [BIN, '--host', 'codex', '--provider', 'codex', '--', process.execPath, fakeAgent(dir)], { env: { ...process.env, HOME: dir } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    const until = async (f: () => boolean) => { for (let t = 0; t < 100 && !f(); t++) await new Promise(r => setTimeout(r, 50)) }
    send(START[0]!); send({ id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } })
    await until(() => out.includes('"id":2,'))
    const servers = JSON.parse(readFileSync(join(dir, 'agent.log'), 'utf8').split('\n').find(l => l.startsWith('session/new'))!.slice('session/new '.length))
    const pace = servers.find((s: any) => s.name === 'pace')
    expect(pace.command).toBe(process.execPath)
    const env = Object.fromEntries(pace.env.map((e: any) => [e.name, e.value]))
    send(ask(3, '/pace auto .pace/plan.json'))
    await until(() => out.includes('"id":3,'))
    // The agent's own call: the server, as the agent starts it
    const mcp = spawn(process.execPath, pace.args, { env: { ...process.env, ...env } })
    let reply = ''
    mcp.stdout.on('data', d => { reply += d })
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'pace_step_done', arguments: { step: 1, evidence: 'did it' } } }) + '\n')
    await until(() => reply.includes('"id":9,'))
    expect(reply).toContain('Ticked step 1')
    const ticked = () => JSON.parse(readFileSync(join(dir, '.pace/run.json'), 'utf8')).steps.one.state === 'done'
    await until(ticked)
    expect(ticked()).toBe(true)
    mcp.kill(); child.stdin.end(); child.kill()
  })

  test('on a plan file a call on the tools ticks into run.json (its rev up) and plan.json is not written; a refused run file is said and not written over', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['Read the feed.', 'Draw the band.'] })
    const done: string[] = []
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const child = spawn(process.execPath, [BIN, '--host', 'codex', '--provider', 'codex', '--', process.execPath, fakeAgent(dir)], { env: { ...process.env, HOME: dir } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    const until = async (f: () => boolean) => { for (let t = 0; t < 100 && !f(); t++) await new Promise(r => setTimeout(r, 50)) }
    const mcps: { kill(): void }[] = []
    const stop = () => { mcps.forEach(m => m.kill()); child.stdin.end(); child.kill() }
    try {
    send(START[0]!); send({ id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } })
    await until(() => out.includes('"id":2,'))
    const servers = JSON.parse(readFileSync(join(dir, 'agent.log'), 'utf8').split('\n').find(l => l.startsWith('session/new'))!.slice('session/new '.length))
    const pace = servers.find((s: any) => s.name === 'pace')
    const env = Object.fromEntries(pace.env.map((e: any) => [e.name, e.value]))
    send(ask(3, '/pace auto .pace/plan.json'))
    await until(() => out.includes('"id":3,'))
    const said = out.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(m => m.method === 'session/update' && m.params.update.sessionUpdate === 'agent_message_chunk').map(m => m.params.update.content.text).join('\n')
    expect(said).not.toContain('no step')
    const revOf = () => { const r = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), plan); return r.ok ? r.value.rev : -1 }
    await until(() => revOf() > 1)
    const before = revOf()
    const mcp = spawn(process.execPath, pace.args, { env: { ...process.env, ...env } })
    mcps.push(mcp)
    let reply = ''
    mcp.stdout.on('data', d => { reply += d })
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'pace_step_done', arguments: { step: 1, evidence: 'did it' } } }) + '\n')
    await until(() => reply.includes('"id":9,'))
    expect(reply).toContain('Ticked step 1')
    const doneNow = () => { const r = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), plan); return r.ok && r.value.steps['read-the-feed']!.state === 'done' }
    await until(doneNow)
    const now = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), plan)
    // The call's keep of what the run saw of the plan, then the tick: each a write of its own, so rev goes up
    expect(now.ok && [now.value.rev > before, now.value.steps['read-the-feed']!.state, now.value.steps['read-the-feed']!.done?.evidence]).toEqual([true, 'done', 'did it'])
    expect(readFileSync(join(dir, '.pace/plan.json'), 'utf8')).toBe(text)
    } finally { stop() }
    // A run file edited by hand is refused where the run starts, said, and left as it is
    const bad = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    mkdirSync(join(bad, '.pace'))
    writeFileSync(join(bad, '.pace/plan.json'), text)
    writeFileSync(join(bad, '.pace/run.json'), '{"nonsense":true}\n')
    const got = await session(bad, ['--host', 'codex', '--provider', 'codex'], [START[0]!, { id: 2, method: 'session/new', params: { cwd: bad, mcpServers: [] } }, ask(3, '/pace auto .pace/plan.json')], 800)
    const refused = got.filter(m => m.method === 'session/update').map(m => m.params.update.content?.text ?? '').join('\n')
    expect(refused).toContain('run.json')
    expect(readFileSync(join(bad, '.pace/run.json'), 'utf8')).toBe('{"nonsense":true}\n')
    expect(readFileSync(join(bad, '.pace/plan.json'), 'utf8')).toBe(text)
  })

  test('burst and ignore are refused with no run, a run is stopped by off, and status says where it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    putPlan(dir, { steps: ['one', 'two'] })
    const start = [START[0]!, { id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } }]
    // The fake agent's own reply to a prompt of pace's is 'ok'
    const said = (got: any[]) => got.filter(m => m.params?.update?.sessionUpdate === 'agent_message_chunk').map(m => m.params.update.content.text).filter((t: string) => t !== 'ok')
    const none = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...start, ask(3, '/pace auto burst'), ask(4, '/pace auto ignore fable')], 300)
    expect(said(none).every(t => t.includes('not running'))).toBe(true)
    const run = await session(dir, ['--host', 'codex', '--provider', 'codex'], [...start, ask(3, '/pace auto .pace/plan.json'), ask(4, '/pace status'), ask(5, '/pace auto off'), ask(6, '/pace status')], 300)
    const t = said(run)
    expect(t[0]).toBe('Auto mode on: .pace/plan.json')
    expect(t[1]).toContain('Auto mode')
    expect(t[1]).toContain('.pace/plan.json')
    expect(t.includes('Auto mode off')).toBe(true)
    expect(t.at(-1)).toContain('No run under way')
  })

  test('refuses a host or provider no reader of the feeds accepts, saying which it takes', () => {
    const r = spawnSync(process.execPath, [BIN, '--provider', 'gemini', '--', 'true'], { encoding: 'utf8' })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--provider takes claude, codex or antigravity')
    expect(spawnSync(process.execPath, [BIN, '--host', 'acp', '--', 'true'], { encoding: 'utf8' }).status).toBe(2)
  })

  test('starts agy with a CSRF token of its own, so pace can ask its server for the quotas', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    await session(dir, ['--host', 'antigravity', '--provider', 'antigravity'], START, 300)
    expect(readFileSync(join(dir, 'env.log'), 'utf8').trim()).toMatch(/^[0-9a-f]{32,}$/)
    expect(existsSync(join(dir, '.local/state/pace/feeds/antigravity-s1.json'))).toBe(true)
  })
})

describe('a plan file in ACP, past its first read', () => {
  /** The proxy on a plan file (two steps) whose run file has its own count of ticks; the pace tools' server is started as the agent would, and a call on it answered */
  async function planRun(ticks: number, agentEnv: (dir: string, text: string) => Record<string, string> = () => ({}), own = false, fleetStep: boolean | 'first' = false, checked = false) {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['Read the feed.', 'Draw the band.'] })
    // The models the agent behind the proxy offers are its own ids, which a plan may name
    if (own) plan.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
    // The second step is the fleet's, in a repository whose home has a fleet with the template it names
    if (fleetStep) {
      plan.steps[fleetStep === 'first' ? 0 : 1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
      fleetWith(dir, 8)
      // A step that names a check, which the plan has: it is what a step's coming back is held to
      if (checked) {
        plan.steps[1]!.verify = 'tests'
        plan.checks.push({ id: 'tests', command: { shell: 'test -f marker.txt' }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 } as never)
      }
      for (const a of [['init', '-q', '-b', 'trunk'], ['add', '.'], ['commit', '-q', '--allow-empty', '-m', 'x']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...a], { cwd: dir, stdio: 'ignore' })
    }
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    const { sum: _sum, ...seed } = seedRun(plan, [], 1, 1, sha256Hex(text))
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(sealed({ ...seed, ticks }), null, 2) + '\n')
    const child = spawn(process.execPath, [BIN, '--host', 'codex', '--provider', 'codex', '--', process.execPath, fakeAgent(dir)], { env: { ...process.env, HOME: dir, ...agentEnv(dir, text) } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    const until = async (f: () => boolean, tries = 100) => { for (let t = 0; t < tries && !f(); t++) await new Promise(r => setTimeout(r, 50)) }
    const kids: { kill(): void }[] = [child]
    send(START[0]!); send({ id: 2, method: 'session/new', params: { cwd: dir, mcpServers: [] } })
    await until(() => out.includes('"id":2,'))
    const servers = JSON.parse(readFileSync(join(dir, 'agent.log'), 'utf8').split('\n').find(l => l.startsWith('session/new'))!.slice('session/new '.length))
    const pace = servers.find((s: any) => s.name === 'pace')
    const env = Object.fromEntries(pace.env.map((e: any) => [e.name, e.value]))
    send(ask(3, '/pace auto .pace/plan.json'))
    await until(() => out.includes('"id":3,'))
    let n = 100
    /** A call on the tools' server, as the agent makes it: what it answers */
    const call = async (name: string, args: object): Promise<string> => {
      const mcp = spawn(process.execPath, pace.args, { env: { ...process.env, ...env } })
      kids.push(mcp)
      let reply = ''
      mcp.stdout.on('data', d => { reply += d })
      const id = ++n
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n')
      await until(() => reply.includes(`"id":${id},`))
      mcp.kill()
      return reply
    }
    // A file being written reads as nothing for a moment: that is no file yet, and the next look finds it
    const runFile = (): any => { try { return JSON.parse(readFileSync(join(dir, '.pace/run.json'), 'utf8')) } catch { return { rev: 0, steps: {} } } }
    return { dir, plan, text, until, call, runFile, send, stop: () => { kids.forEach(k => k.kill()); child.stdin.end() } }
  }

  const agentLog = (dir: string) => { try { return readFileSync(join(dir, 'agent.log'), 'utf8') } catch { return '' } }
  const exists = (dir: string, p: string) => existsSync(join(dir, p))

  test('a plan file whose models are the agent\'s own ids starts a run: the proxy ranks no model, and its first prompt reaches the agent', async () => {
    const r = await planRun(0, undefined, true)
    try {
      await r.until(() => agentLog(r.dir).includes('Work through the plan in .pace/plan.json'), 150)
      expect(agentLog(r.dir)).toContain('Work through the plan in .pace/plan.json')
    } finally { r.stop() }
  })

  test('a plan file the model rewrote in pace\'s own turn is put back byte for byte, kept in plan.json.rejected, and the review it owes names it', async () => {
    const r = await planRun(0, (dir, text) => ({ FAKE_EDIT: JSON.stringify({ path: join(dir, '.pace/plan.json'), text: text.replace('Draw the band.', 'Draw the band twice.'), on: '' }), FAKE_HOLD: join(dir, 'release'), FAKE_ANSWER: 'Done.' }))
    try {
      // The turn is held with the plan rewritten: the agent ticks a step, which is the turn's progress, and the turn ends
      await r.until(() => agentLog(r.dir).includes('Work through the plan'), 150)
      expect(await r.call('pace_step_done', { step: 1, evidence: 'did it' })).toContain('Ticked step 1')
      writeFileSync(join(r.dir, 'release'), 'x')
      await r.until(() => exists(r.dir, '.pace/plan.json.rejected'), 150)
      expect(readFileSync(join(r.dir, '.pace/plan.json'), 'utf8')).toBe(r.text)
      expect(readFileSync(join(r.dir, '.pace/plan.json.rejected'), 'utf8')).toBe(r.text.replace('Draw the band.', 'Draw the band twice.'))
      await r.until(() => agentLog(r.dir).includes('pace put it back'), 150)
      expect(agentLog(r.dir)).toContain('.pace/plan.json was edited during the turn and pace put it back')
      expect(agentLog(r.dir)).toContain('pace_replan')
    } finally { r.stop() }
  })

  test('a plan file the model rewrote in the person\'s turn is put back too', async () => {
    const r = await planRun(0, (dir, text) => ({ FAKE_EDIT: JSON.stringify({ path: join(dir, '.pace/plan.json'), text: text.replace('Draw the band.', 'Draw the band twice.'), on: 'zebra-edit' }) }))
    try {
      // The run's own turns first, so that the rewrite is the person's turn's
      let size = -1
      for (let t = 0; t < 60 && size !== agentLog(r.dir).length; t++) { size = agentLog(r.dir).length; await new Promise(res => setTimeout(res, 300)) }
      expect(exists(r.dir, '.pace/plan.json.rejected')).toBe(false)
      r.send(ask(4, 'zebra-edit now'))
      await r.until(() => exists(r.dir, '.pace/plan.json.rejected'), 150)
      expect(readFileSync(join(r.dir, '.pace/plan.json'), 'utf8')).toBe(r.text)
      expect(readFileSync(join(r.dir, '.pace/plan.json.rejected'), 'utf8')).toBe(r.text.replace('Draw the band.', 'Draw the band twice.'))
    } finally { r.stop() }
  })

  test('what a pace_replan carried out in the turn wrote is no edit: the plan keeps the patch', async () => {
    const r = await planRun(0, dir => ({ FAKE_HOLD: join(dir, 'release') }))
    try {
      await r.until(() => agentLog(r.dir).includes('session/prompt'))
      expect(await r.call('pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })).toContain('a review of the plan is owed')
      await r.until(() => readFileSync(join(r.dir, '.pace/plan.json'), 'utf8').includes('ship-it'), 150)
      writeFileSync(join(r.dir, 'release'), '')
      // The turn ends, and the review it owes says what came of the patch, not that the plan was edited
      await r.until(() => agentLog(r.dir).includes('Your patch was applied'), 150)
      expect(readFileSync(join(r.dir, '.pace/plan.json'), 'utf8')).toContain('ship-it')
      expect(exists(r.dir, '.pace/plan.json.rejected')).toBe(false)
      expect(agentLog(r.dir)).not.toContain('pace put it back')
    } finally { r.stop() }
  })

  test('a person\'s edit made before their prompt is accepted', async () => {
    const r = await planRun(0)
    try {
      let size = -1
      for (let t = 0; t < 60 && size !== agentLog(r.dir).length; t++) { size = agentLog(r.dir).length; await new Promise(res => setTimeout(res, 300)) }
      const edited = JSON.parse(r.text)
      edited.steps.push({ id: 'ship-it', title: 'Ship it', detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [] })
      const theirs = JSON.stringify(edited, null, 2) + '\n'
      writeFileSync(join(r.dir, '.pace/plan.json'), theirs)
      r.send(ask(4, 'carry on'))
      await r.until(() => agentLog(r.dir).includes('carry on'))
      await new Promise(res => setTimeout(res, 1200))
      expect(readFileSync(join(r.dir, '.pace/plan.json'), 'utf8')).toBe(theirs)
      expect(exists(r.dir, '.pace/plan.json.rejected')).toBe(false)
    } finally { r.stop() }
  })

  test('a step that is the fleet\'s is delegated on the board when the step before it is done, and the agent it needs waits for the person', async () => {
    const r = await planRun(0, undefined, false, true)
    try {
      await r.until(() => r.runFile().rev > 1)
      expect(await r.call('pace_step_done', { step: 1, evidence: 'did it' })).toContain('Ticked step 1')
      await r.until(() => r.runFile().steps['read-the-feed'].state === 'done')
      // A turn ends, and the driver looks at the next step
      r.send(ask(4, 'carry on'))
      const board = () => callBoard((() => { const b = boardCallOf('pace_board', {}); if (!('call' in b)) throw new Error(b.result.text); return b.call })(), { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, r.dir, Date.now(), { home: r.dir })
      let text = ''
      for (let t = 0; t < 100 && !text.includes('Draw the band'); t++) { text = (await board()).text; await new Promise(x => setTimeout(x, 50)) }
      expect(text).toContain('Draw the band')
    } finally { r.stop() }
  })

  test('/pace auto on a plan whose first step is the fleet\'s delegates it on the board at the start, in ACP, with no turn of the model', async () => {
    const r = await planRun(0, undefined, false, 'first')
    try {
      const board = () => callBoard((() => { const b = boardCallOf('pace_board', {}); if (!('call' in b)) throw new Error(b.result.text); return b.call })(), { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, r.dir, Date.now(), { home: r.dir })
      let text = ''
      for (let t = 0; t < 100 && !text.includes('Read the feed'); t++) { text = (await board()).text; await new Promise(x => setTimeout(x, 50)) }
      expect(text).toContain('Read the feed')
      expect(text).toContain('review')
      // The live trial: the start sent the first prompt on to the agent, which did the step itself
      expect(agentLog(r.dir)).not.toContain('Work through the plan in .pace/plan.json')
    } finally { r.stop() }
  })

  test('a fleet step that comes back with its check passing in the task\'s worktree is done, and the task is closed on the board', async () => {
    const r = await planRun(0, undefined, false, true, true)
    try {
      await r.until(() => r.runFile().rev > 1)
      expect(await r.call('pace_step_done', { step: 1, evidence: 'did it' })).toContain('Ticked step 1')
      await r.until(() => r.runFile().steps['read-the-feed'].state === 'done')
      r.send(ask(4, 'carry on'))
      const tree = join(r.dir, 'tree')
      execFileSync('git', ['worktree', 'add', '-q', '-b', 'feat', tree], { cwd: r.dir, stdio: 'ignore' })
      writeFileSync(join(tree, 'marker.txt'), 'x')
      const tasks = () => { const b = readBoardStore(r.dir); return b.state === 'ok' ? b.value.tasks : {} }
      await r.until(() => Object.keys(tasks()).length > 0, 100)
      const task = Object.keys(tasks())[0]!
      const at = Date.now()
      const agent = 'a-claude-3'
      const info = { host: 'claude', template: 'review', role: 'reviewer', provider: 'claude', pane: null, session: 's-9', worktree: tree, branch: 'feat', capabilities: [], parent: null }
      for (const change of [
        (b: any) => boards.heartbeat(b, { at, agent, info } as never),
        (b: any) => boards.claim(b, { at, agent, task } as never),
        (b: any) => boards.report(b, { at, agent, task, state: 'review', result: { summary: 'wired the store', evidence: 'ran it', commit: null, artifacts: [] } } as never),
      ]) { const u = updateBoard(r.dir, change); if (!u.ok) throw new Error(JSON.stringify(u)) }
      // The host's board poll clears the wait on a real clock
      const stepState = () => r.runFile().steps[r.plan.steps[1]!.id]
      for (let t = 0; t < 300 && stepState()?.state !== 'done'; t++) await new Promise(x => setTimeout(x, 100))
      expect(stepState()).toMatchObject({ state: 'done', done: { by: { host: 'claude', agent } } })
      expect(stepState().done.evidence).toBe(`the check tests passed in the worktree of task ${task}; a-claude-3 reported: wired the store`)
      expect(tasks()[task]!.state).toBe('done')
    } finally { r.stop() }
  })

  test('the plan state\'s ticks are what the run counts from: the run file\'s own count, which is not the steps done once a step was reopened or dropped', async () => {
    const r = await planRun(5)
    try {
      await r.until(() => r.runFile().rev > 1)
      expect(await r.call('pace_step_done', { step: 1, evidence: 'did it' })).toContain('Ticked step 1')
      await r.until(() => r.runFile().steps['read-the-feed'].state === 'done')
      // five before, and this one: the steps done alone (none before) would say one
      await r.until(() => r.runFile().seen?.ticks === 6)
      expect(r.runFile().seen?.ticks).toBe(6)
    } finally { r.stop() }
  })

  test('a plan file that breaks mid-run is refused by name: a step done is answered with why, and nothing is ticked', async () => {
    const r = await planRun(0)
    try {
      await r.until(() => r.runFile().rev > 1)
      const before = readFileSync(join(r.dir, '.pace/run.json'), 'utf8')
      writeFileSync(join(r.dir, '.pace/plan.json'), r.text.replace('"v": 1', '"v": 2'))
      let reply = ''
      for (let t = 0; t < 40 && !reply.includes('is refused'); t++) { reply = await r.call('pace_step_done', { step: 1, evidence: 'did it' }); if (!reply.includes('is refused')) await new Promise(res => setTimeout(res, 100)) }
      expect(reply).toContain('.pace/plan.json is refused')
      expect(reply).toContain('$.v')
      expect(reply).not.toContain('Ticked')
      // The run file is as it was but for what the run itself stores: no step is done
      expect(JSON.parse(before).steps['read-the-feed'].state).toBe('todo')
      expect(r.runFile().steps['read-the-feed'].state).toBe('todo')
    } finally { r.stop() }
  })
})

describe('a message on the board wakes the ACP session', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
  const call = (name: string, input: unknown): BoardToolCall => {
    const r = boardCallOf(name, input)
    if (!('call' in r)) throw new Error(r.result.text)
    return r.call
  }
  // The identity the proxy's tools' server registers under: host and provider from the proxy's flags, no session, the pane
  const ME = { host: 'codex', provider: 'codex', session: null, pane: null }
  const OTHER = { host: 'pi', provider: 'pi', session: 'p-1', pane: null }
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  const WAKE = 'pace: a message for you is on the board, from a-pi-2: read it with pace_inbox.'

  async function live(env: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'pace-acp-'))
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-acp-repo-')))
    git(root, 'init', '-q')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    const child = spawn(process.execPath, [BIN, '--host', 'codex', '--provider', 'codex', '--', process.execPath, fakeAgent(dir)], { env: { ...process.env, HOME: dir, PACE_BOARD_WAKE_MS: '40', ...env } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    const got = async (id: number) => { for (let t = 0; t < 100 && !out.includes(`"id":${id},`); t++) await sleep(50) }
    send({ id: 1, method: 'initialize', params: { protocolVersion: 1 } })
    await got(1)
    send({ id: 2, method: 'session/new', params: { cwd: root, mcpServers: [] } })
    await got(2)
    const prompts = () => { try { return readFileSync(join(dir, 'agent.log'), 'utf8').split('\n').filter(l => l.startsWith('session/prompt')) } catch { return [] } }
    return { dir, root, send, got, prompts, said: () => out, stop: () => { child.stdin.end(); child.kill() } }
  }
  const tell = (root: string, body: string, at: number) => callBoard(call('pace_say', { to: 'a-codex-1', body }), OTHER, root, at)

  test('an idle session is woken once with the wake text, and not told what the message says', async () => {
    const s = await live()
    try {
      await tell(s.root, 'the secret words', 2)
      for (let t = 0; t < 60 && !s.prompts().length; t++) await sleep(50)
      expect(s.prompts().length).toBe(1)
      expect(s.prompts()[0]).toContain(WAKE)
      expect(s.prompts()[0]).not.toContain('secret')
      await sleep(400)
      expect(s.prompts().length).toBe(1)
    } finally { s.stop() }
  })

  test('a turn under way is not spoken over: the wake comes as the turn ends, once', async () => {
    const hold = join(tmpdir(), 'pace-acp-hold-' + Math.random().toString(36).slice(2))
    const s = await live({ FAKE_HOLD: hold })
    try {
      s.send({ id: 3, method: 'session/prompt', params: { sessionId: 's1', prompt: [{ type: 'text', text: 'work' }] } })
      for (let t = 0; t < 60 && !s.prompts().length; t++) await sleep(50)
      await tell(s.root, 'hello', 2)
      await sleep(400)
      expect(s.prompts().length).toBe(1)
      writeFileSync(hold, '')
      for (let t = 0; t < 60 && s.prompts().length < 2; t++) await sleep(50)
      expect(s.prompts().length).toBe(2)
      expect(s.prompts()[1]).toContain(WAKE)
      await sleep(400)
      expect(s.prompts().length).toBe(2)
    } finally { s.stop() }
  })

  test('a board with nothing on it wakes nothing', async () => {
    const s = await live()
    try {
      await sleep(400)
      expect(s.prompts()).toEqual([])
    } finally { s.stop() }
  })

  // The person's own words on the board, over the proxy: a /pace typed as a prompt, answered in the turn
  const typed = async (s: Awaited<ReturnType<typeof live>>, id: number, text: string) => {
    s.send({ id, method: 'session/prompt', params: { sessionId: 's1', prompt: [{ type: 'text', text }] } })
    await s.got(id)
    return s.said()
  }
  const inbox = async (root: string, who = ME) => (await callBoard(call('pace_inbox', {}), who, root, 50)).text

  test('/pace say to an agent is on the board from nobody, and the answer says so', async () => {
    const s = await live()
    try {
      expect(await typed(s, 3, '/pace say a-codex-1 look at the tests')).toContain('Said to a-codex-1')
      expect(await inbox(s.root)).toContain('look at the tests')
      expect(s.prompts().some(p => p.includes('/pace say'))).toBe(false)
    } finally { s.stop() }
  })

  test('/pace say to an agent that asked is its answer', async () => {
    const s = await live()
    try {
      await callBoard(call('pace_say', { to: 'user', body: 'which branch?' }), OTHER, s.root, 3)
      expect(await typed(s, 3, '/pace say a-pi-2 main')).toContain("Answered a-pi-2's question")
    } finally { s.stop() }
  })

  test('/pace task is on the board', async () => {
    const s = await live()
    try {
      expect(await typed(s, 3, '/pace task a-codex-1 fix the flaky test')).toContain('Handed')
      expect(await inbox(s.root)).toContain('fix the flaky test')
    } finally { s.stop() }
  })

  test('a say the board refuses says its words, and writes nothing', async () => {
    const s = await live()
    try {
      const said = await typed(s, 3, '/pace say a-nobody-9 hello')
      expect(said).not.toContain('Said to')
      expect(said).toContain('a-nobody-9')
      expect(await inbox(s.root)).not.toContain('hello')
    } finally { s.stop() }
  })

  test('a question an agent asked is toasted once, and again for a new one, whatever the session is doing', async () => {
    const hold = join(tmpdir(), 'pace-acp-hold-' + Math.random().toString(36).slice(2))
    const s = await live({ FAKE_HOLD: hold })
    const toasts = () => s.said().split('a-pi-2 asks you').length - 1
    try {
      s.send({ id: 3, method: 'session/prompt', params: { sessionId: 's1', prompt: [{ type: 'text', text: 'work' }] } })
      for (let t = 0; t < 60 && !s.prompts().length; t++) await sleep(50)
      await callBoard(call('pace_say', { to: 'user', body: 'which branch?' }), OTHER, s.root, 3)
      for (let t = 0; t < 60 && !toasts(); t++) await sleep(50)
      await sleep(300)
      expect(toasts()).toBe(1)
      writeFileSync(hold, '')
      await sleep(300)
      expect(toasts()).toBe(1)
      await callBoard(call('pace_say', { to: 'user', body: 'and which remote?' }), OTHER, s.root, 4)
      for (let t = 0; t < 60 && s.said().split('questions for you').length < 2; t++) await sleep(50)
      expect(s.said()).toContain('2 questions for you')
    } finally { s.stop() }
  })
  test('a spawn waiting for the person is toasted once, from the poll', async () => {
    const s = await live()
    try {
      await waitingSpawn(s.root, s.dir)
      const toasts = () => s.said().split('asks to start an agent').length - 1
      for (let t = 0; t < 60 && !toasts(); t++) await sleep(50)
      await sleep(300)
      expect(toasts()).toBe(1)
    } finally { s.stop() }
  })

  test('/pace deny is the person\'s answer: nothing is started, and the toast does not come back', async () => {
    const s = await live()
    try {
      const id = await waitingSpawn(s.root, s.dir)
      expect(await typed(s, 3, `/pace deny ${id}`)).toContain(`Denied ${id}: nothing was started.`)
      expect(s.prompts().some(p => p.includes('/pace deny'))).toBe(false)
    } finally { s.stop() }
  })

  test('/pace approve asks the fleet again: a limit reached since the request denies it, saying why', async () => {
    const s = await live()
    try {
      const id = await waitingSpawn(s.root, s.dir)
      fleetWith(s.dir, 1)
      expect(await typed(s, 3, `/pace approve ${id}`)).toContain(`Denied ${id}: not started, the fleet is at its most: 1 agent.`)
    } finally { s.stop() }
  })
})
