// The Hermes bridge end to end: the plugin's events in as JSON lines, the feed and the answers out, in a scratch home.
// Run by Node: `node --test bin/pace-hermes.node-test.ts`.

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { runBridge, type BridgeEvent } from '../testing/bridge.ts'
import { feedOf } from '../core/pacing/host.ts'
import { planText, seedRun } from '../core/plan/seed.ts'
import { planFiles, planOf } from '../testing/planfixture.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { sealed } from '../core/plan/seal.ts'
import { logFile } from '../core/history/log.ts'
import { readFeeds } from '../adapters/log.ts'
import { boardCallOf, type BoardToolCall } from '../core/api.ts'
import { callBoard } from '../adapters/board-port.ts'
import { readBoardStore, updateBoard } from '../adapters/board-store.ts'
import { board } from '../core/api.ts'
import { fleetWith, waitingSpawn } from '../testing/spawn-waiting.ts'
import { accountId, sha256Hex } from '../core/pacing/account.ts'

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'

const BIN = join(import.meta.dirname, 'pace-hermes.ts')

delete process.env.HC_TERMINAL_ID
delete process.env.TMUX
delete process.env.TMUX_PANE

/** Runs the bridge, sends the plugin's events a line each, and collects what it answers, once `until` says it is all there */
const bridge = (dir: string, events: BridgeEvent[], env: Record<string, string> = {}, until?: (out: any[]) => boolean): Promise<any[]> => runBridge(BIN, dir, events, env, until)

/** The bridge has injected `n` prompts */
/** The bridge for a run that waits on the host's own 15 second board poll: runBridge stops its child at 15 seconds, which is too soon */
async function slowBridge(dir: string, events: (object | (() => unknown))[]): Promise<void> {
  const child = spawn(process.execPath, [BIN], { env: { ...process.env, HOME: dir } })
  const exited = new Promise(r => child.on('exit', r))
  const killer = setTimeout(() => child.kill(), 60_000)
  let text = ''
  child.stdout.on('data', d => { text += d })
  for (const e of events) {
    if (typeof e === 'function') { await e(); continue }
    child.stdin.write(JSON.stringify(e) + '\n')
    for (let t = 0; t < 60 && (e as { id?: number }).id != null && !text.includes('"id":' + (e as { id: number }).id + ','); t++) await new Promise(r => setTimeout(r, 50))
  }
  child.stdin.end()
  await exited
  clearTimeout(killer)
}
/** The agent's call on pace's MCP server, as the bridge's tools are called: the reply's text */
const mcpTool = (dir: string, name: string, args: object): string => {
  const line = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }) + '\n'
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'pace-mcp.ts')], { input: line, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: dir, PACE_MCP_DIR: join(dir, '.local/state/pace/mcp'), PACE_MCP_KEY: 'hermes' } })
  return JSON.parse(r.stdout.trim().split('\n').at(-1)!).result.content[0].text
}
/** The agent ticks step 1 (tried until the run is up) */
const tickOne = async (dir: string) => { for (let t = 0; t < 100; t++) { if (mcpTool(dir, 'pace_step_done', { step: 1, evidence: 'did it' }).includes('Ticked step 1')) return; await new Promise(r => setTimeout(r, 50)) } }
/** The agent waits on a build (tried until the run is up) */
const waitOn = async (dir: string) => { for (let t = 0; t < 100; t++) { if (!mcpTool(dir, 'pace_wait', { items: [{ kind: 'time', max: 60 }] }).includes('no run')) return; await new Promise(r => setTimeout(r, 50)) } }
const injected = (n: number) => (out: any[]) => out.filter(m => m.method === '_pace/inject').length >= n

const NOW = Date.now()
const start = (mode = 'session') => ({ method: 'session/new', params: { session: 'h1', cwd: '/work/pace', mode, key: mode === 'bot' ? 'agent:main:telegram:dm:42' : undefined } })
const usage = { method: '_pace/usage', params: { session: 'h1', provider: 'openai-codex', model: 'gpt-5.6-sol', usage: { input_tokens: 2000, cache_read_tokens: 8000, cache_write_tokens: 0, output_tokens: 300 }, context_length: 272000 } }
/** The session's feed on a quota: one file per session and quota, so a move between providers keeps both */
/** The session's feed on a quota as a reader sees it: its history filled in from the log */
const feedIn = (dir: string, quota = 'codex') => readFeeds(dir, Date.now()).find(f => f.host === 'hermes' && f.session === 'h1' && f.provider === quota)!
const onDisk = (dir: string, quota = 'codex') => feedOf(readFileSync(join(dir, `.local/state/pace/feeds/hermes-h1-${quota}.json`), 'utf8'))!

describe('pace for Hermes', () => {
  test('meters a session: its prompts, its cache and context, and the account windows Hermes reads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(dir, [
      start(),
      { method: 'session/prompt', params: { session: 'h1' } },
      usage,
      { method: '_pace/reading', params: { provider: 'openai-codex', windows: [{ label: 'Session', used_percent: 40, reset_at: new Date(NOW + 7200_000).toISOString() }] } },
    ])
    const feed = feedIn(dir)
    expect(feed).toMatchObject({ host: 'hermes', provider: 'codex', session: 'h1', cwd: '/work/pace', context: { tokens: 10_000, window: 272_000 } })
    expect(feed.snapshot.prompts.length).toBe(1)
    expect(feed.snapshot.cache).toMatchObject({ tokens: 10_000, ttl: '1h' })
    expect(feed.snapshot.samples.at(-1)!.quotas.five_hour!.percent).toBe(40)
    // Written slim, the prompt and the reading in the session's log
    expect(onDisk(dir).snapshot.samples).toEqual([])
    const lines = readFileSync(join(dir, logFile('hermes', 'h1', Date.now())), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(lines.filter(l => l.p === 1).length).toBe(1)
    expect(lines.filter(l => l.r).at(-1).r.five_hour.percent).toBe(40)
    // The call's tokens, with its model, under a header naming Hermes and the folder
    expect(lines.find(l => l.q)).toMatchObject({ h: 'hermes', c: '/work/pace' })
    expect(lines.filter(l => l.tk).map(l => [l.m, l.tk])).toEqual([['gpt-5.6-sol', [2000, 300, 8000, 0, 0]]])
  })

  test('the feed names the model of the session\'s own calls, and a background call\'s model is not it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(dir, [start(), usage, { method: '_pace/usage', params: { ...usage.params, aux: true, model: 'gpt-5.4-mini' } }])
    expect(feedIn(dir).model).toBe('gpt-5.6-sol')
  })

  test('under tmux the feed names the pane the session runs in; a terminal id from another tool is none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(dir, [start(), usage], { TMUX_PANE: '%8', HC_TERMINAL_ID: 't8' })
    expect(feedIn(dir).terminal).toBe('%8')
    const none = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(none, [start(), usage], { HC_TERMINAL_ID: 't8' })
    expect(feedIn(none).terminal).toBeUndefined()
  })

  test('answers /pace in a session, and in a bot\'s chat, where only the chat shows anything', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const got = await bridge(dir, [start(), usage, { id: 1, method: '_pace/command', params: { session: 'h1', args: 'hide' } }])
    expect(got.find(m => m.id === 1).result.text).toBe('Hermes has no band of its own: /pace band opens one beside it')
    const bot = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const said = await bridge(bot, [start('bot'), usage, { id: 2, method: '_pace/command', params: { session: 'h1', args: 'window' } }])
    // A bot has no window: the charts are drawn into the chat
    expect(said.find(m => m.id === 2).result.text).toContain('Hermes (bot) has no window of its own; the charts open here')
  })

  /** A folder with a plan in it, where a session runs */
  const work = () => { const dir = mkdtempSync(join(tmpdir(), 'pace-work-')); mkdirSync(join(dir, '.pace')); for (const [p, text] of Object.entries(planFiles({ steps: ['one', 'two'] }))) writeFileSync(join(dir, p), text); return dir }
  const startIn = (cwd: string) => ({ method: 'session/new', params: { session: 'h1', cwd, mode: 'session' } })
  const cmd = (id: number, args: string) => ({ id, method: '_pace/command', params: { session: 'h1', args } })
  const text = (got: any[], id: number) => got.find(m => m.id === id).result.text

  test('/pace auto ignore <model> sets the run\'s ignored week and says so; off takes it away', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const cwd = work()
    const got = await bridge(dir, [startIn(cwd), usage, cmd(1, 'ignore fable'), cmd(2, 'auto .pace/plan.json'), cmd(3, 'auto ignore Fable')])
    expect(text(got, 1)).toContain('Unknown argument')
    expect(text(got, 3)).toContain('The run ignores the fable week')
    expect(feedIn(dir).snapshot.auto).toMatchObject({ plan: '.pace/plan.json', ignore: ['fable'] })
    const off = await bridge(dir, [startIn(cwd), usage, cmd(4, 'auto ignore fable off')])
    expect(text(off, 4)).toContain('The run counts the fable week again')
    expect(feedIn(dir).snapshot.auto!.ignore).toBeUndefined()
  })

  test('/pace status says where the run is, or how to start one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const got = await bridge(dir, [startIn(work()), usage, cmd(1, 'status'), cmd(2, 'auto .pace/plan.json'), cmd(3, 'status')])
    expect(text(got, 1)).toContain('No run under way')
    expect(text(got, 3)).toContain('auto ▶ · turn 1/40 · .pace/plan.json')
  })

  test('a plan that is not there is refused, and no run starts; one is started by its name on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const got = await bridge(dir, [startIn(work()), usage, cmd(1, 'auto .pace/missing.json'), cmd(2, 'auto .pace/plan.json')])
    expect(text(got, 1)).toContain('missing.json')
    expect(text(got, 2)).toBe('Auto mode on: .pace/plan.json')
    expect(got.filter(m => m.method === '_pace/inject').length).toBe(1)
  })

  test('auto mode sends the next prompt into the session, or the bot\'s chat, after each turn', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const got = await bridge(dir, [
      { method: 'session/new', params: { session: 'h1', cwd: work(), mode: 'bot', key: 'agent:main:telegram:dm:42' } },
      usage, cmd(1, 'auto .pace/plan.json'),
      () => tickOne(dir),
      { method: 'turn_end', params: { session: 'h1', answer: 'Step one done.' } },
    ], {}, injected(2))
    const sent = got.filter(m => m.method === '_pace/inject').map(m => m.params)
    expect(sent[0]).toMatchObject({ session: 'h1', key: 'agent:main:telegram:dm:42' })
    expect(sent[0].text).toContain('# Auto mode (pace)')
    expect(sent[0].text).toContain('.pace/plan.json')
    expect(sent.at(-1).text).toBe('Continue with the next unfinished step of .pace/plan.json. The plan\'s git policy: commit after each step, never push.')
  })

  test('ultra pace is not in Hermes yet, and starts nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const got = await bridge(dir, [startIn(work()), usage, cmd(1, 'ultra .pace/plan.json')])
    expect(text(got, 1)).toContain('Ultra pace is not in Hermes')
    expect(got.filter(m => m.method === '_pace/inject')).toEqual([])
  })

  test('a turn that made no pace call is nudged once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    // The second turn ends once the nudge for the first is out: turns are one after another, as the agent's are
    const got = await bridge(dir, [startIn(work()), usage, cmd(1, 'auto .pace/plan.json'), { method: 'turn_end', params: { session: 'h1', answer: 'Thought about it.' } }, ({ until }) => until(injected(2)), { method: 'turn_end', params: { session: 'h1', answer: 'Still thinking.' } }])
    const sent = got.filter(m => m.method === '_pace/inject').map(m => m.params.text)
    expect(sent.length).toBe(2)
    expect(sent[1]).toContain('Say what you did with a pace tool')
  })

  test('the agent\'s calls on pace\'s MCP server reach the run: a step done is ticked, and the turn is not nudged', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const cwd = work()
    const mcp = (name: string, args: object) => {
      const line = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }) + '\n'
      const r = spawnSync(process.execPath, [join(import.meta.dirname, 'pace-mcp.ts')], { input: line, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: dir, PACE_MCP_DIR: join(dir, '.local/state/pace/mcp'), PACE_MCP_KEY: 'hermes' } })
      return JSON.parse(r.stdout.trim().split('\n').at(-1)!).result
    }
    let answer: any
    const got = await bridge(dir, [
      startIn(cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => { for (let t = 0; t < 100; t++) { answer = mcp('pace_step_done', { step: 1, evidence: 'did it' }); if (answer.content[0].text.includes('Ticked step 1')) break; await new Promise(r => setTimeout(r, 50)) } },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done with one.' } },
    ], {}, injected(2))
    expect(answer.content[0].text).toContain('Ticked step 1')
    expect(JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8')).steps.one.state).toBe('done')
    const sent = got.filter(m => m.method === '_pace/inject').map(m => m.params.text)
    expect(sent.at(-1)).toContain('Continue with the next unfinished step of .pace/plan.json')
  })

  test('on a plan file the agent\'s step done ticks into run.json (its rev up) and plan.json is not written; a refused run file is said and not written over', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['Read the feed.', 'Draw the band.'] })
    const done: string[] = []
    const planned = planText(plan)
    const filed = (run: string) => { const cwd = mkdtempSync(join(tmpdir(), 'pace-work-')); mkdirSync(join(cwd, '.pace')); writeFileSync(join(cwd, '.pace/plan.json'), planned); writeFileSync(join(cwd, '.pace/run.json'), run); return cwd }
    const cwd = filed(JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(planned)), null, 2) + '\n')
    const runNow = () => readRunFile(readFileSync(join(cwd, '.pace/run.json'), 'utf8'), plan)
    const mcp = (name: string, args: object) => {
      const line = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }) + '\n'
      const r = spawnSync(process.execPath, [join(import.meta.dirname, 'pace-mcp.ts')], { input: line, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: dir, PACE_MCP_DIR: join(dir, '.local/state/pace/mcp'), PACE_MCP_KEY: 'hermes' } })
      return JSON.parse(r.stdout.trim().split('\n').at(-1)!).result
    }
    let answer: any
    let before = -1
    await bridge(dir, [
      startIn(cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => { for (let t = 0; t < 100 && !(runNow().ok && (runNow() as any).value.rev > 1); t++) await new Promise(r => setTimeout(r, 50)); const r = runNow(); before = r.ok ? r.value.rev : -1; for (let t = 0; t < 100; t++) { answer = mcp('pace_step_done', { step: 1, evidence: 'did it' }); if (answer.content[0].text.includes('Ticked step 1')) break; await new Promise(r => setTimeout(r, 50)) } },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done with one.' } },
    ], {}, injected(2))
    expect(answer.content[0].text).toContain('Ticked step 1')
    const now = runNow()
    expect(now.ok && [now.value.rev > before, now.value.steps['read-the-feed']!.state, now.value.steps['read-the-feed']!.done?.evidence]).toEqual([true, 'done', 'did it'])
    expect(readFileSync(join(cwd, '.pace/plan.json'), 'utf8')).toBe(planned)
    // A run file edited by hand is refused where the run starts, said, and left as it is
    const bad = filed('{"nonsense":true}\n')
    const got = await bridge(dir, [startIn(bad), usage, cmd(2, 'auto .pace/plan.json')])
    expect(text(got, 2)).toContain('run.json')
    expect(readFileSync(join(bad, '.pace/run.json'), 'utf8')).toBe('{"nonsense":true}\n')
    expect(readFileSync(join(bad, '.pace/plan.json'), 'utf8')).toBe(planned)
  })

  test('a background call (compression, Mixture of Agents) refreshes the figures, and leaves the session\'s context alone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(dir, [start(), usage, { method: '_pace/usage', params: { ...usage.params, aux: true, usage: { input_tokens: 90_000, cache_read_tokens: 0 }, context_length: 128_000 } }])
    expect(feedIn(dir).context).toEqual({ tokens: 10_000, window: 272_000 })
  })

  test('a subagent\'s calls are its parent session\'s: no context or cache of its own', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(dir, [start(), usage, { method: '_pace/usage', params: { ...usage.params, sub: true, usage: { input_tokens: 50_000, cache_read_tokens: 1000 } } }])
    expect(feedIn(dir).context).toEqual({ tokens: 10_000, window: 272_000 })
    expect(feedIn(dir).snapshot.cache).toMatchObject({ tokens: 10_000 })
  })

  test('a session that moves between Claude and ChatGPT keeps each one\'s history', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const claude = { method: '_pace/usage', params: { ...usage.params, provider: 'anthropic', model: 'claude-sonnet-4-6' } }
    await bridge(dir, [start(), { method: 'session/prompt', params: { session: 'h1' } }, usage, claude, usage])
    const feed = feedIn(dir)
    expect(feed.provider).toBe('codex')
    expect(feed.snapshot.prompts.length).toBe(1)
    // Claude's feed is still there for the fleet and the other harnesses to read
    expect(feedIn(dir, 'claude').provider).toBe('claude')
  })

  test('the pooled account Hermes read is the account: the same as Codex\'s own sign-in when it is that account', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    mkdirSync(join(dir, '.codex'), { recursive: true })
    // Codex signed in as a@b.co on account acct-1: an id_token whose payload is {"email":"a@b.co"}
    writeFileSync(join(dir, '.codex/auth.json'), JSON.stringify({ tokens: { account_id: 'acct-1', id_token: 'x.eyJlbWFpbCI6ImFAYi5jbyJ9.y' } }))
    mkdirSync(join(dir, '.local/state/pace'), { recursive: true })
    writeFileSync(join(dir, '.local/state/pace/key'), KEY)
    const window = { label: 'Session', used_percent: 10, reset_at: new Date(NOW + 7200_000).toISOString() }
    await bridge(dir, [start(), usage, { method: '_pace/reading', params: { provider: 'openai-codex', identity: 'codex:acct-1:user-1', windows: [window] } }])
    expect(feedIn(dir).account).toBe(accountId('a@b.co', KEY))
    const other = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(other, [start(), usage, { method: '_pace/reading', params: { provider: 'openai-codex', identity: 'codex:acct-2:user-9', windows: [window] } }])
    expect(feedIn(other).account).toMatch(/^[0-9a-f]{16}$/)
    expect(readFileSync(join(other, '.local/state/pace/feeds/hermes-h1-codex.json'), 'utf8')).not.toContain('acct-2')
  })

  test('a provider pace does not pace writes no feed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    await bridge(dir, [start(), { ...usage, params: { ...usage.params, provider: 'openrouter' } }])
    expect(existsSync(join(dir, '.local/state/pace/feeds/hermes-h1-codex.json'))).toBe(false)
  })
})

describe('a plan file in Hermes, past its first read', () => {
  const startIn = (cwd: string) => ({ method: 'session/new', params: { session: 'h1', cwd, mode: 'session' } })
  const cmd = (id: number, args: string) => ({ id, method: '_pace/command', params: { session: 'h1', args } })
  /** A folder with a plan file (two steps) whose run file has its own count of ticks */
  function folder(ticks: number, own = false, fleet = false, checked = false) {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['Read the feed.', 'Draw the band.'] })
    // The models Hermes offers are its own ids, which a plan may name
    if (own) plan.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
    // The second step is the fleet's, in a repository, with a home whose fleet has the template it names
    if (fleet) plan.steps[1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    // The fleet's step names a check, which passes where a file is: the worktree of an agent
    if (checked) {
      plan.steps[1]!.verify = 'tests'
      plan.checks.push({ id: 'tests', command: { shell: 'test -f marker.txt' }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 } as never)
    }
    const planned = planText(plan)
    const cwd = mkdtempSync(join(tmpdir(), 'pace-work-'))
    const tree = join(mkdtempSync(join(tmpdir(), 'pace-tree-')), 'tree')
    if (fleet) {
      fleetWith(dir, 8)
      for (const a of [['init', '-q', '-b', 'trunk'], ['commit', '-q', '--allow-empty', '-m', 'x']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...a], { cwd, stdio: 'ignore' })
      if (checked) { execFileSync('git', ['worktree', 'add', '-q', '-b', 'feat', tree], { cwd }); writeFileSync(join(tree, 'marker.txt'), 'x') }
    }
    mkdirSync(join(cwd, '.pace'))
    writeFileSync(join(cwd, '.pace/plan.json'), planned)
    const { sum: _sum, ...seed } = seedRun(plan, [], 1, 1, sha256Hex(planned))
    writeFileSync(join(cwd, '.pace/run.json'), JSON.stringify(sealed({ ...seed, ticks }), null, 2) + '\n')
    // A file being written reads as nothing for a moment: that is no file yet, and the next look finds it
    const runFile = (): any => { try { return JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8')) } catch { return { rev: 0, steps: {} } } }
    const mcp = (name: string, args: object): string => {
      const line = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }) + '\n'
      const r = spawnSync(process.execPath, [join(import.meta.dirname, 'pace-mcp.ts')], { input: line, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: dir, PACE_MCP_DIR: join(dir, '.local/state/pace/mcp'), PACE_MCP_KEY: 'hermes' } })
      return JSON.parse(r.stdout.trim().split('\n').at(-1)!).result.content[0].text
    }
    const until = async (f: () => boolean) => { for (let t = 0; t < 100 && !f(); t++) await new Promise(r => setTimeout(r, 50)) }
    return { dir, cwd, tree, plan, planned, runFile, mcp, until }
  }

  const rewritten = (f: { planned: string }) => f.planned.replace('Draw the band.', 'Draw the band twice.')
  const plan = (f: { cwd: string }, p = '.pace/plan.json') => readFileSync(join(f.cwd, p), 'utf8')
  const rejected = (f: { cwd: string }) => existsSync(join(f.cwd, '.pace/plan.json.rejected'))

  test('a plan file whose models are Hermes\'s own ids starts a run: the bridge ranks no model, and its first prompt is injected', async () => {
    const f = folder(0, true)
    const got = await bridge(f.dir, [startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json')], {}, injected(1))
    expect(got.filter(m => m.method === '_pace/inject').map(m => m.params.text).join('\n')).toContain('.pace/plan.json')
  })

  test('a plan file the model rewrote in pace\'s own turn is put back byte for byte, kept in plan.json.rejected, and the review it owes names it', async () => {
    const f = folder(0)
    const got = await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async ({ until }) => { await until(injected(1)); await tickOne(f.dir); writeFileSync(join(f.cwd, '.pace/plan.json'), rewritten(f)) },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done.' } },
    ], {}, injected(2))
    expect(plan(f)).toBe(f.planned)
    expect(plan(f, '.pace/plan.json.rejected')).toBe(rewritten(f))
    const sent = got.filter(m => m.method === '_pace/inject').map(m => m.params.text)
    expect(sent.at(-1)).toContain('.pace/plan.json was edited during the turn and pace put it back')
    expect(sent.at(-1)).toContain('pace_replan')
  })

  test('a plan file the model rewrote in the person\'s turn is put back too', async () => {
    const f = folder(0)
    await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async ({ until }) => { await until(injected(1)) },
      // The run's own turn ends waiting, so that nothing of pace's own is sent before the person's
      () => waitOn(f.dir),
      { method: 'turn_end', params: { session: 'h1', answer: 'Waiting.' } },
      // The turn's end is carried out before the next event: they come one after another, as the agent's turns do
      () => new Promise(r => setTimeout(r, 500)),
      { method: 'session/prompt', params: { session: 'h1' } },
      () => new Promise(r => setTimeout(r, 200)),
      () => writeFileSync(join(f.cwd, '.pace/plan.json'), rewritten(f)),
      { method: 'turn_end', params: { session: 'h1', answer: 'Waiting.' } },
    ], {}, undefined)
    expect(plan(f)).toBe(f.planned)
    expect(plan(f, '.pace/plan.json.rejected')).toBe(rewritten(f))
  })

  test('what a pace_replan carried out in the turn wrote is no edit: the plan keeps the patch', async () => {
    const f = folder(0)
    const got = await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async ({ until }) => {
        await until(injected(1))
        expect(f.mcp('pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })).toContain('a review of the plan is owed')
        await f.until(() => plan(f).includes('ship-it'))
      },
      { method: 'turn_end', params: { session: 'h1', answer: 'Noted.' } },
    ], {}, injected(2))
    expect(plan(f)).toContain('ship-it')
    expect(rejected(f)).toBe(false)
    expect(got.filter(m => m.method === '_pace/inject').at(-1).params.text).toContain('Your patch was applied')
  })

  test('a person\'s edit made before their prompt is accepted', async () => {
    const f = folder(0)
    const edited = JSON.parse(f.planned)
    edited.steps.push({ id: 'ship-it', title: 'Ship it', detail: '', owner: 'model', kind: 'work', needs: [], parallel: null, substeps: [], agent: null, verify: null, tags: [] })
    const theirs = JSON.stringify(edited, null, 2) + '\n'
    await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async ({ until }) => { await until(injected(1)) },
      () => waitOn(f.dir),
      { method: 'turn_end', params: { session: 'h1', answer: 'Waiting.' } },
      // The turn's end is carried out before the next event: they come one after another, as the agent's turns do
      () => new Promise(r => setTimeout(r, 500)),
      () => writeFileSync(join(f.cwd, '.pace/plan.json'), theirs),
      { method: 'session/prompt', params: { session: 'h1' } },
      { method: 'turn_end', params: { session: 'h1', answer: 'Waiting.' } },
    ], {}, undefined)
    expect(plan(f)).toBe(theirs)
    expect(rejected(f)).toBe(false)
  })

  test('a step that is the fleet\'s is delegated on the board when the step before it is done, and the agent it needs waits for the person', async () => {
    const f = folder(0, false, true)
    await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => {
        await f.until(() => f.runFile().rev > 1)
        for (let t = 0; t < 100; t++) { if (f.mcp('pace_step_done', { step: 1, evidence: 'did it' }).includes('Ticked step 1')) break; await new Promise(r => setTimeout(r, 50)) }
        await f.until(() => f.runFile().steps['read-the-feed'].state === 'done')
      },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done with one.' } },
      async () => { await new Promise(r => setTimeout(r, 400)) },
    ], {}, injected(2))
    const asked = boardCallOf('pace_board', {})
    if (!('call' in asked)) throw new Error(asked.result.text)
    const view = await callBoard(asked.call, { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, f.cwd, Date.now(), { home: f.dir })
    expect(view.text).toContain('Draw the band')
  })

  test('/pace auto in Hermes on a plan whose first step is the fleet\'s delegates it on the board at the start, with no turn of the model', async () => {
    const f = folder(0, false, true)
    // The first step is the fleet's, not the second
    const mine = structuredClone(f.plan)
    mine.steps[0]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    mine.steps[1]!.agent = null as never
    const text = planText(mine)
    const { sum: _sum, ...seed } = seedRun(mine, [], 1, 1, sha256Hex(text))
    writeFileSync(join(f.cwd, '.pace/plan.json'), text)
    writeFileSync(join(f.cwd, '.pace/run.json'), JSON.stringify(sealed({ ...seed, ticks: 0 }), null, 2) + '\n')
    await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => { await new Promise(r => setTimeout(r, 400)) },
    ], {}, injected(2))
    const asked = boardCallOf('pace_board', {})
    if (!('call' in asked)) throw new Error(asked.result.text)
    const view = await callBoard(asked.call, { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, f.cwd, Date.now(), { home: f.dir })
    expect(view.text).toContain('Read the feed.')
    expect(view.text).toContain('review')
  })

  test('a step for the fleet that comes back with its check passing in the agent\'s worktree is done as that agent, and its task is closed on the board', async () => {
    const f = folder(0, false, true, true)
    const stepOf = () => {
      const r = readRunFile(readFileSync(join(f.cwd, '.pace/run.json'), 'utf8'), f.plan)
      if (!r.ok) throw new Error('run.json is refused: ' + r.problems.join('; '))
      return r.value.steps['draw-the-band']!
    }
    let task = ''
    await slowBridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => {
        await f.until(() => f.runFile().rev > 1)
        for (let t = 0; t < 100; t++) { if (f.mcp('pace_step_done', { step: 1, evidence: 'did it' }).includes('Ticked step 1')) break; await new Promise(r => setTimeout(r, 50)) }
        await f.until(() => f.runFile().steps['read-the-feed'].state === 'done')
      },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done with one.' } },
      async () => {
        for (let t = 0; t < 50 && !task; t++) {
          const b = readBoardStore(f.cwd)
          task = b.state === 'ok' ? Object.keys(b.value.tasks)[0] ?? '' : ''
          if (!task) await new Promise(r => setTimeout(r, 100))
        }
        if (!task) throw new Error('the step was never put on the board')
        const at = Date.now()
        const up = (change: Parameters<typeof updateBoard>[1]) => { const r = updateBoard(f.cwd, change); if (!r.ok) throw new Error(r.error) }
        up(b => board.heartbeat(b, { at, agent: 'a-claude-3', info: { host: 'claude', template: 'review', role: 'reviewer', provider: 'claude', pane: null, session: 's-9', worktree: f.tree, branch: 'feat', capabilities: [], parent: null } }))
        up(b => board.claim(b, { at, agent: 'a-claude-3', task }))
        up(b => board.report(b, { at, agent: 'a-claude-3', task, state: 'review', result: { summary: 'wired the store', evidence: 'ran it', commit: null, artifacts: [] } }))
        // The host's own board poll (every 15 seconds) clears the wait: the step is done when the run file says so
        for (let t = 0; t < 150 && stepOf().state !== 'done'; t++) await new Promise(r => setTimeout(r, 200))
        if (stepOf().state !== 'done') throw new Error('the step was not done 30 seconds after the agent reported: ' + readFileSync(join(f.cwd, '.pace/run.json'), 'utf8').slice(0, 1500))
      },
    ])
    expect(stepOf()).toMatchObject({ state: 'done', done: { by: { host: 'claude', agent: 'a-claude-3' }, evidence: 'the check tests passed in the worktree of task ' + task + '; a-claude-3 reported: wired the store' } })
    const after = readBoardStore(f.cwd)
    expect(after.state === 'ok' ? after.value.tasks[task]?.state : after.state).toBe('done')
  })

  test('the plan state\'s ticks are what the run counts from: the run file\'s own count, which is not the steps done once a step was reopened or dropped', async () => {
    const f = folder(5)
    await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => {
        await f.until(() => f.runFile().rev > 1)
        for (let t = 0; t < 100; t++) { if (f.mcp('pace_step_done', { step: 1, evidence: 'did it' }).includes('Ticked step 1')) break; await new Promise(r => setTimeout(r, 50)) }
        await f.until(() => f.runFile().seen?.ticks === 6)
      },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done with one.' } },
    ], {}, injected(2))
    // five before, and this one: the steps done alone (none before) would say one
    expect(f.runFile().seen?.ticks).toBe(6)
  })

  test('a plan file that breaks mid-run is refused by name: a step done is answered with why, and nothing is ticked', async () => {
    const f = folder(0)
    let reply = ''
    await bridge(f.dir, [
      startIn(f.cwd), usage, cmd(1, 'auto .pace/plan.json'),
      async () => {
        await f.until(() => f.runFile().rev > 1)
        writeFileSync(join(f.cwd, '.pace/plan.json'), f.planned.replace('"v": 1', '"v": 2'))
        for (let t = 0; t < 60 && !reply.includes('is refused'); t++) { reply = f.mcp('pace_step_done', { step: 1, evidence: 'did it' }); if (!reply.includes('is refused')) await new Promise(r => setTimeout(r, 100)) }
      },
      { method: 'turn_end', params: { session: 'h1', answer: 'Done with one.' } },
    ], {}, injected(2))
    expect(reply).toContain('.pace/plan.json is refused')
    expect(reply).toContain('$.v')
    expect(reply).not.toContain('Ticked')
    expect(f.runFile().steps['read-the-feed'].state).toBe('todo')
  })
})

describe('a message on the board wakes the Hermes session', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
  const call = (name: string, input: unknown): BoardToolCall => {
    const r = boardCallOf(name, input)
    if (!('call' in r)) throw new Error(r.result.text)
    return r.call
  }
  // The identity the bridge's tools' server registers under (its key is hermes): host and provider hermes, no session, the pane
  const ME = { host: 'hermes', provider: 'hermes', session: null, pane: null }
  const OTHER = { host: 'pi', provider: 'pi', session: 'p-1', pane: null }
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  const WAKE = 'pace: a message for you is on the board, from a-pi-2: read it with pace_inbox.'
  const injects = (out: any[]) => out.filter(m => m.method === '_pace/inject')
  const tell = (root: string, body: string, at: number) => callBoard(call('pace_say', { to: 'a-hermes-1', body }), OTHER, root, at)

  async function repo(): Promise<string> {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-hermes-repo-')))
    git(root, 'init', '-q')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
    await callBoard(call('pace_say', { to: 'all', body: 'register me' }), ME, root, 1)
    return root
  }
  const opened = (root: string) => ({ method: 'session/new', params: { session: 'h1', cwd: root, mode: 'session' } })
  const env = { PACE_BOARD_WAKE_MS: '40' }

  test('an idle session is woken once with the wake text, and not told what the message says', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const out = await bridge(dir, [opened(root), async ctx => { await tell(root, 'the secret words', 2); await ctx.until(injected(1)); await sleep(400) }], env, injected(1))
    expect(injects(out).length).toBe(1)
    expect(injects(out)[0].params).toMatchObject({ session: 'h1', text: WAKE })
    expect(JSON.stringify(out)).not.toContain('secret')
  })

  test('a turn under way is not spoken over: the wake comes as the turn ends, once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    let during = -1
    const out = await bridge(dir, [
      opened(root),
      { method: 'session/prompt', params: { session: 'h1' } },
      async ctx => { await tell(root, 'hello', 2); await sleep(400); during = injects(ctx.out()).length },
      { method: 'turn_end', params: { session: 'h1', answer: '' } },
      async ctx => { await ctx.until(injected(1)); await sleep(400) },
    ], env, injected(1))
    expect(during).toBe(0)
    expect(injects(out).length).toBe(1)
    expect(injects(out)[0].params.text).toBe(WAKE)
  })

  test('a board with nothing on it wakes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const out = await bridge(dir, [opened(root), async () => { await sleep(400) }], env)
    expect(injects(out)).toEqual([])
  })

  // The person's own words on the board, over the bridge: /pace say and /pace task, and what an agent asked them
  const cmd = (id: number, args: string) => ({ id, method: '_pace/command', params: { session: 'h1', args } })
  const typed = (out: any[], id: number) => out.find(m => m.id === id).result.text as string
  const inbox = async (root: string) => (await callBoard(call('pace_inbox', {}), ME, root, 50)).text
  const notices = (out: any[]) => out.filter(m => m.method === '_pace/notice')

  test('/pace say to an agent is on the board from nobody, and the answer says so', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const out = await bridge(dir, [opened(root), usage, cmd(1, 'say a-hermes-1 look at the tests')])
    expect(typed(out, 1)).toContain('Said to a-hermes-1')
    expect(await inbox(root)).toContain('look at the tests')
  })

  test('/pace say to an agent that asked is its answer', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    await callBoard(call('pace_say', { to: 'user', body: 'which branch?' }), OTHER, root, 3)
    const out = await bridge(dir, [opened(root), usage, cmd(1, 'say a-pi-2 main')])
    expect(typed(out, 1)).toContain("Answered a-pi-2's question")
  })

  test('/pace task is on the board', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const out = await bridge(dir, [opened(root), usage, cmd(1, 'task a-hermes-1 fix the flaky test')])
    expect(typed(out, 1)).toContain('Handed')
    expect(await inbox(root)).toContain('fix the flaky test')
  })

  test('a say the board refuses says its words, and writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const out = await bridge(dir, [opened(root), usage, cmd(1, 'say a-nobody-9 hello')])
    expect(typed(out, 1)).not.toContain('Said to')
    expect(typed(out, 1)).toContain('a-nobody-9')
    expect(await inbox(root)).not.toContain('hello')
  })

  test('a question an agent asked is told to the person once, and again for a new one, whatever the session is doing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const until = (n: number) => (o: any[]) => notices(o).length >= n
    const out = await bridge(dir, [
      opened(root),
      { method: 'session/prompt', params: { session: 'h1' } },
      async ctx => { await callBoard(call('pace_say', { to: 'user', body: 'which branch?' }), OTHER, root, 3); await ctx.until(until(1)); await sleep(300) },
      { method: 'turn_end', params: { session: 'h1', answer: '' } },
      async ctx => { await sleep(300); await callBoard(call('pace_say', { to: 'user', body: 'and which remote?' }), OTHER, root, 4); await ctx.until(until(2)); await sleep(200) },
    ], env, until(2))
    expect(notices(out).length).toBe(2)
    expect(notices(out)[0].params).toMatchObject({ session: 'h1' })
    expect(notices(out)[0].params.text).toContain('a-pi-2 asks you')
    expect(notices(out)[1].params.text).toContain('2 questions for you')
  })
  test('a spawn waiting for the person is told to them once, from the poll', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const until = (n: number) => (o: any[]) => notices(o).length >= n
    const out = await bridge(dir, [
      opened(root),
      { method: 'session/prompt', params: { session: 'h1' } },
      async ctx => { await waitingSpawn(root, dir); await ctx.until(until(1)); await sleep(400) },
    ], env, until(1))
    expect(notices(out).length).toBe(1)
    expect(notices(out)[0].params).toMatchObject({ session: 'h1' })
    expect(notices(out)[0].params.text).toContain('asks to start an agent')
  })

  test('/pace deny is the person\'s answer: nothing is started', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const id = await waitingSpawn(root, dir)
    const out = await bridge(dir, [opened(root), usage, cmd(1, `deny ${id}`)])
    expect(typed(out, 1)).toContain(`Denied ${id}: nothing was started.`)
  })

  test('/pace approve asks the fleet again: a limit reached since the request denies it, saying why', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-'))
    const root = await repo()
    const id = await waitingSpawn(root, dir)
    fleetWith(dir, 1)
    const out = await bridge(dir, [opened(root), usage, cmd(1, `approve ${id}`)])
    expect(typed(out, 1)).toContain(`Denied ${id}: not started, the fleet is at its most: 1 agent.`)
  })
})
