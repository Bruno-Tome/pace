// The MCP server over stdio, as a client runs it: one process, JSON-RPC lines in and out, in a scratch folder. Run by Node: `node --test bin/pace-mcp.node-test.ts`.

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { fakeTmux } from '../testing/fake-tmux.ts'
import { fleetWith } from '../testing/spawn-waiting.ts'
import { idle, step } from '../core/api.ts'
import type { Room } from '../core/pacing/throttle.ts'

const BIN = join(import.meta.dirname, 'pace-mcp.ts')
const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const STEPS = [{ text: 'one', state: 'now', section: 'A' }, { text: 'two', state: 'next', section: 'A' }]

/** Runs the server on a folder and sends each message a line, answering what came back by id */
async function client(dir: string, messages: object[], env: Record<string, string> = {}): Promise<any[]> {
  const child = spawn(process.execPath, [BIN], { env: { ...process.env, PACE_MCP_DIR: dir, PACE_MCP_KEY: 'k1', ...env } })
  const exited = new Promise(r => child.on('exit', r))
  setTimeout(() => child.kill(), 15_000).unref()
  let out = ''
  child.stdout.on('data', d => { out += d })
  for (const m of messages as { id?: number }[]) {
    child.stdin.write(JSON.stringify(m) + '\n')
    for (let t = 0; t < 100 && m.id != null && !out.includes('"id":' + m.id + ','); t++) await new Promise(r => setTimeout(r, 30))
  }
  child.stdin.end()
  await exited
  return out.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
}

const init = [{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } } }, { jsonrpc: '2.0', method: 'notifications/initialized' }]

describe('pace-mcp over stdio', () => {
  test('a TMUX that is an unexpanded reference (Hermes passes the text when the variable is unset) is not a tmux the server is inside: no tmux is run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const repo = join(dir, 'repo')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    // A tmux that says it was run, with the TMUX it was run under
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'tmux'), '#!/bin/sh\necho "$TMUX" >> ' + JSON.stringify(join(dir, 'tmux-ran')) + '\nexit 1\n', { mode: 0o755 })
    const base = { PATH: bin + ':' + process.env.PATH, PACE_CWD: repo, PACE_MCP_KEY: 'hermes' }
    // The reaping looks at the machine only where a board is already, and once in 15 seconds a process: the board is made by a server that is not in tmux
    const made = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pace_say', arguments: { to: 'all', kind: 'note', body: 'here' } } }], { ...base, TMUX: '', TMUX_PANE: '' })
    expect(made.find(m => m.id === 2).result.isError).toBe(false)
    const r = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pace_board', arguments: {} } }], { ...base, TMUX: '${TMUX}', TMUX_PANE: '${TMUX_PANE}' })
    expect(r.find(m => m.id === 2).result.isError).toBe(false)
    expect(existsSync(join(dir, 'tmux-ran')) ? readFileSync(join(dir, 'tmux-ran'), 'utf8') : '').toBe('')
  })

  test('a client initializes, lists the fourteen tools (the seven and seven for the board) and is refused while no run is on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const r = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pace_room', arguments: {} } }])
    expect(r.find(m => m.id === 1).result.serverInfo.name).toBe('pace')
    expect(r.find(m => m.id === 2).result.tools.map((t: any) => t.name)).toEqual(['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal', 'pace_check', 'pace_say', 'pace_inbox', 'pace_delegate', 'pace_claim', 'pace_report', 'pace_board', 'pace_spawn'])
    expect(r.find(m => m.id === 3).result.isError).toBe(true)
    expect(r.length).toBe(3)
  })

  test('with a run stored, a call is answered and queued in the inbox the host reads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const run = step(idle(), { at: 1, kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }, ROOM).state
    writeFileSync(join(dir, 'k1.run.json'), JSON.stringify({ run, room: ROOM, steps: STEPS, applied: 0 }))
    const r = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pace_step_done', arguments: { step: 1, evidence: 'ran' } } }])
    const answer = r.find(m => m.id === 2).result
    expect(answer.isError).toBe(false)
    expect(answer.content[0].text).toContain('Ticked step 1')
    const inbox = readFileSync(join(dir, 'k1.inbox.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(inbox.length).toBe(1)
    expect(inbox[0].call).toMatchObject({ tool: 'pace_step_done', step: 1 })
  })

  test('characterization of the server on a plan file\'s run file, written here by hand with no hook involved: a step done by its first line, a replan with a patch and a check are answered and queued, with the plan file\'s steps on the event', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const run = step(idle(), { at: 1, kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }, ROOM).state
    const steps = [{ text: 'Read the feed.', state: 'now', section: null }, { text: 'Draw the band.', state: 'next', section: null }]
    writeFileSync(join(dir, 'k1.run.json'), JSON.stringify({ run, room: ROOM, steps, applied: 0 }))
    const call = (id: number, name: string, args: object) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
    const patch = [{ kind: 'add', title: 'Test it.', after: 'draw-the-band' }]
    const r = await client(dir, [...init, call(2, 'pace_step_done', { step: 'Read the feed.', evidence: 'ran it' }), call(3, 'pace_replan', { why: 'a step is missing', patch }), call(4, 'pace_replan', { why: 'x', patch: [{ kind: 'add' }] }), call(5, 'pace_check', {})])
    const answer = (id: number) => r.find(m => m.id === id).result
    expect(answer(2)).toMatchObject({ isError: false })
    expect(answer(2).content[0].text).toContain('Ticked step 1')
    expect(answer(3)).toMatchObject({ isError: false })
    // A patch that is not valid is refused with where, and not queued
    expect(answer(4).isError).toBe(true)
    expect(answer(4).content[0].text).toContain('patch')
    expect(answer(5).content[0].text.length).toBeGreaterThan(0)
    const inbox = readFileSync(join(dir, 'k1.inbox.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(inbox.map(e => e.call.tool)).toEqual(['pace_step_done', 'pace_replan', 'pace_check'])
    expect(inbox[0].steps.map((s: { text: string }) => s.text)).toEqual(['Read the feed.', 'Draw the band.'])
    expect(inbox[1].call.patch).toEqual(patch)
  })
})

describe('pace-mcp, for a Codex whose hook keeps the permission word in its feed', () => {
  // Codex starts the server with no word of its policy, and the entry's PACE_PERMISSION is typed by a person: the feed of the Codex in the server's pane has the hook's
  const spawnUnder = async (typed: string, told: string | null) => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-mcp-home-')))
    const repo = join(home, 'repo')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', '-b', 'trunk'], { cwd: repo })
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: repo })
    fleetWith(home, 8)
    if (told !== null) {
      mkdirSync(join(home, '.local/state/pace/feeds'), { recursive: true })
      writeFileSync(join(home, '.local/state/pace/feeds/codex-s-1.json'), JSON.stringify({ version: 1, host: 'codex', provider: 'codex', session: 's-1', terminal: '%7', cwd: repo, at: Date.now(), snapshot: { samples: [], prompts: [], cache: null }, permission: told }))
    }
    const tmux = fakeTmux()
    const r = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pace_spawn', arguments: { use: 'review', why: 'a second pair of eyes' } } }],
      { HOME: home, PACE_CWD: repo, PACE_MCP_KEY: 'codex', PACE_PERMISSION: typed, TMUX_PANE: '%7', ...tmux.env, TMUX: 'fake,1,0' })
    return { text: r.find(m => m.id === 2).result.content[0].text as string, started: tmux.calls().some(c => c[0] === 'new-window') }
  }

  test('a spawn follows the policy the hook told, not the word typed: typed never under default waits for the person, typed on-request under bypassPermissions starts', async () => {
    const asks = await spawnUnder('never', 'default')
    expect(asks.text).toContain('waits for the user')
    expect(asks.started).toBe(false)
    const auto = await spawnUnder('on-request', 'bypassPermissions')
    expect(auto.text).toContain('Started')
    expect(auto.started).toBe(true)
  })

  test('with no feed for its pane the typed word is what there is, as it was', async () => {
    const auto = await spawnUnder('never', null)
    expect(auto.started).toBe(true)
    const asks = await spawnUnder('on-request', null)
    expect(asks.started).toBe(false)
  })
})
