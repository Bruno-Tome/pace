// The MCP server over stdio, as a client runs it: one process, JSON-RPC lines in and out, in a scratch folder. Run by Node: `node --test bin/pace-mcp.node-test.ts`.

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { idle, step } from '../core/api.ts'
import type { Room } from '../core/throttle.ts'

const BIN = join(import.meta.dirname, 'pace-mcp.ts')
const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const STEPS = [{ text: 'one', state: 'now', section: 'A' }, { text: 'two', state: 'next', section: 'A' }]

/** Runs the server on a folder and sends each message a line, answering what came back by id */
async function client(dir: string, messages: object[]): Promise<any[]> {
  const child = spawn(process.execPath, [BIN], { env: { ...process.env, PACE_MCP_DIR: dir, PACE_MCP_KEY: 'k1' } })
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
  test('a client initializes, lists the seven tools and is refused while no run is on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const r = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pace_room', arguments: {} } }])
    expect(r.find(m => m.id === 1).result.serverInfo.name).toBe('pace')
    expect(r.find(m => m.id === 2).result.tools.map((t: any) => t.name)).toEqual(['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal', 'pace_check'])
    expect(r.find(m => m.id === 3).result.isError).toBe(true)
    expect(r.length).toBe(3)
  })

  test('with a run stored, a call is answered and queued in the inbox the host reads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-mcp-'))
    const run = step(idle(), { at: 1, kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }, ROOM).state
    writeFileSync(join(dir, 'k1.run.json'), JSON.stringify({ run, room: ROOM, steps: STEPS, applied: 0 }))
    const r = await client(dir, [...init, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pace_step_done', arguments: { step: 1, evidence: 'ran' } } }])
    const answer = r.find(m => m.id === 2).result
    expect(answer.isError).toBe(false)
    expect(answer.content[0].text).toContain('Ticked step 1')
    const inbox = readFileSync(join(dir, 'k1.inbox.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(inbox.length).toBe(1)
    expect(inbox[0].call).toMatchObject({ tool: 'pace_step_done', step: 1 })
  })
})
