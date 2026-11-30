import { describe, expect, test } from 'claude-code/testing'

import { BOARD_TOOLS, idle, runner, step, TOOLS, type Run, type RunEvent } from '../../core/api.ts'
import type { Step } from '../../core/plan.ts'
import type { Room } from '../../core/pacing/throttle.ts'
import { recorder, runContract } from '../../testing/run-contract.ts'
import { handle, MCP_VERSION, serve, type BoardCall } from './server.ts'
import { fileHost, inboxFrom, inboxPath, pump, readRunFile, runPath, seenRun, type Files } from './state.ts'

const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const STEPS: Step[] = [
  { text: 'Read the feed', state: 'done', section: 'A' },
  { text: 'Draw the band', state: 'now', section: 'A' },
  { text: 'Ship it', state: 'next', section: 'A' },
]
const T = 1_000_000
const D = '/mcp'
const K = 's1'

/** Files in memory */
function memory(): Files & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, read: p => map.get(p), write: (p, t) => { map.set(p, t) }, append: (p, t) => { map.set(p, (map.get(p) ?? '') + t) } }
}
const started = (): Run => step(idle(), { at: T, kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null }, ROOM).state
const put = (f: Files, run: Run, applied = 0) => f.write(runPath(D, K), JSON.stringify({ run, room: ROOM, steps: STEPS, applied }))
const rpc = (f: Files, method: string, params?: unknown, id: number | undefined = 1) => handle(f, D, K, JSON.stringify({ jsonrpc: '2.0', id, method, params }), T)
const tool = (f: Files, name: string, args: unknown = {}, id = 1): any => rpc(f, 'tools/call', { name, arguments: args }, id)!.result
const text = (r: any): string => r.content[0].text

describe('the MCP server', () => {
  test('initialize answers the version the client asked for, with tools and the server\'s name', () => {
    const r: any = rpc(memory(), 'initialize', { protocolVersion: '2024-11-05' })!.result
    expect(r.protocolVersion).toBe('2024-11-05')
    expect(r.capabilities).toEqual({ tools: {} })
    expect(r.serverInfo.name).toBe('pace')
    expect((rpc(memory(), 'initialize', {})!.result as any).protocolVersion).toBe(MCP_VERSION)
  })

  test('tools/list is the seven tools of core/run/tools.ts and the board\'s seven, schemas and descriptions as they are', () => {
    const r: any = rpc(memory(), 'tools/list')!.result
    const all = [...TOOLS, ...BOARD_TOOLS]
    expect(r.tools.map((t: any) => t.name)).toEqual(all.map(t => t.name))
    expect(r.tools.length).toBe(14)
    for (const [i, t] of r.tools.entries()) {
      expect(t.inputSchema).toEqual(all[i]!.input)
      expect(t.description).toBe(all[i]!.description)
    }
  })

  test('a notification is answered with nothing, a ping with an empty result, an unknown method with an error', () => {
    expect(handle(memory(), D, K, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), T)).toBeUndefined()
    expect(rpc(memory(), 'ping')!.result).toEqual({})
    expect(rpc(memory(), 'nope')!.error!.code).toBe(-32601)
    expect(handle(memory(), D, K, 'not json', T)!.error!.code).toBe(-32700)
  })

  test('with no run on, a call is refused with how to start one, and nothing is queued', () => {
    const f = memory()
    const r = tool(f, 'pace_room')
    expect(r.isError).toBe(true)
    expect(text(r)).toContain('/pace auto')
    expect(inboxFrom(f, D, K)).toEqual([])
    put(f, idle())
    expect(tool(f, 'pace_room').isError).toBe(true)
  })

  test('a call the schema refuses says why and queues nothing; an unknown tool too', () => {
    const f = memory()
    put(f, started())
    const r = tool(f, 'pace_step_done', { step: 2 })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain('evidence is required')
    expect(tool(f, 'pace_nothing').isError).toBe(true)
    expect(inboxFrom(f, D, K)).toEqual([])
  })

  test('a call on a run answers as the run would, and is queued for the host', () => {
    const f = memory()
    put(f, started())
    const r = tool(f, 'pace_step_done', { step: 2, evidence: 'drawn' })
    expect(r.isError).toBe(false)
    expect(text(r)).toContain('Ticked step 2')
    const queued = inboxFrom(f, D, K)
    expect(queued.length).toBe(1)
    expect(queued[0]).toMatchObject({ kind: 'tool', call: { tool: 'pace_step_done', step: 2 } })
    expect(text(tool(f, 'pace_room'))).toContain('Headroom: cruise')
  })

  test('a sub-step call is answered as the run would and queued with its substep; the calls after it see it done, and the last ticks the step', () => {
    const f = memory()
    const SUBS: Step[] = [STEPS[0]!, { ...STEPS[1]!, substeps: [{ id: 'bars', title: 'Draw the bars', state: 'next' }, { id: 'sheen', title: 'Draw the sheen', state: 'next' }] }, STEPS[2]!]
    f.write(runPath(D, K), JSON.stringify({ run: started(), room: ROOM, steps: SUBS, applied: 0 }))
    expect(text(tool(f, 'pace_step_done', { step: 2, substep: 'bars', evidence: 'a' }))).toContain('Ticked sub-step 1 of 2 of step 2')
    expect(inboxFrom(f, D, K)[0]).toMatchObject({ kind: 'tool', call: { tool: 'pace_step_done', step: 2, substep: 'bars' } })
    const seen = seenRun(f, D, K)!.steps[1]!
    expect([seen.state, seen.substeps!.map(x => x.state)]).toEqual(['now', ['done', 'next']])
    const whole = tool(f, 'pace_step_done', { step: 2, evidence: 'x' })
    expect(whole.isError).toBe(true)
    expect(text(whole)).toContain('2: Draw the sheen')
    expect(text(whole)).not.toContain('Draw the bars')
    expect(text(tool(f, 'pace_step_done', { step: 2, substep: 'bars', evidence: 'again' }))).toContain('already ticked')
    expect(text(tool(f, 'pace_step_done', { step: 2, substep: 2, evidence: 'b' }))).toContain('Ticked step 2')
    expect(seenRun(f, D, K)!.steps[1]!.state).toBe('done')
  })

  test('several calls in a row see one another, in order, before the host has applied any', () => {
    const f = memory()
    put(f, started())
    const first = tool(f, 'pace_wait', { items: [{ kind: 'time', max: 60 }] })
    expect(first.isError).toBe(false)
    // one wait at a time: the second replaces the first, and the host gets both in the order made
    tool(f, 'pace_wait', { items: [{ kind: 'time', max: 90 }] }, 2)
    expect(inboxFrom(f, D, K).map(e => (e as any).call.items[0].max)).toEqual([60, 90])
    expect(seenRun(f, D, K)!.run.wait!.items[0]).toMatchObject({ max: 90 })
  })

  test('a call that changes nothing is queued as it is: a repeated step is answered as already ticked', () => {
    const f = memory()
    put(f, started())
    tool(f, 'pace_step_done', { step: 2, evidence: 'a' })
    expect(text(tool(f, 'pace_step_done', { step: 2, evidence: 'a' }, 2))).toContain('already')
  })

  test('the host applies the inbox in order, and the events it has applied are not stepped again', async () => {
    const f = memory()
    put(f, started())
    tool(f, 'pace_wait', { items: [{ kind: 'time', max: 60 }] })
    tool(f, 'pace_wait', { items: [{ kind: 'time', max: 90 }] }, 2)
    const seen: RunEvent[] = []
    const { host } = recorder()
    const applied = { n: 0 }
    const r = runner(fileHost(f, D, K, host, { room: () => ROOM, steps: () => STEPS, applied: () => applied.n }), () => ROOM, started())
    const orig = r.dispatch
    r.dispatch = e => { seen.push(e); return orig(e) }
    expect(await pump(f, D, K, r, applied)).toBe(2)
    expect(seen.length).toBe(2)
    expect(applied.n).toBe(2)
    // what the host stored says it has applied both: the server steps nothing over it
    expect(readRunFile(f, D, K)!.applied).toBe(2)
    expect(seenRun(f, D, K)!.run.wait!.items[0]).toMatchObject({ max: 90 })
    expect(await pump(f, D, K, r, applied)).toBe(0)
  })

  test('two pumps at once dispatch each event once, in order: the second waits for the first and applies what is left', async () => {
    const f = memory()
    put(f, started())
    tool(f, 'pace_wait', { items: [{ kind: 'time', max: 60 }] })
    tool(f, 'pace_wait', { items: [{ kind: 'time', max: 90 }] }, 2)
    const { host } = recorder()
    const applied = { n: 0 }
    const r = runner(fileHost(f, D, K, host, { room: () => ROOM, steps: () => STEPS, applied: () => applied.n }), () => ROOM, started())
    const orig = r.dispatch
    const seen: number[] = []
    r.dispatch = async e => { seen.push((e as any).call.items[0].max); await new Promise(res => setTimeout(res, 20)); return orig(e) }
    const [a, b] = await Promise.all([pump(f, D, K, r, applied), pump(f, D, K, r, applied)])
    expect(seen).toEqual([60, 90])
    expect(a + b).toBe(2)
    expect(applied.n).toBe(2)
  })
})

// The contract on the server's port: the run stored in the file the server reads, and read back equal
describe('a plan that the host says is refused', () => {
  const REFUSED = '.pace/plan.json is refused: $.v is not 1'
  test('answers a step done with why, and the event queued for the host carries it', () => {
    const f = memory()
    f.write(runPath(D, K), JSON.stringify({ run: started(), room: ROOM, steps: [], applied: 0, refused: REFUSED }))
    const r = tool(f, 'pace_step_done', { step: 1, evidence: 'x' })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain(REFUSED)
    expect(inboxFrom(f, D, K)[0]).toMatchObject({ kind: 'tool', refused: REFUSED })
  })

  test('is in the run file as the host wrote it, and a file with none says none', () => {
    const f = memory()
    f.write(runPath(D, K), JSON.stringify({ run: started(), room: ROOM, steps: [], applied: 0, refused: REFUSED }))
    expect(readRunFile(f, D, K)!.refused).toBe(REFUSED)
    put(f, started())
    expect('refused' in readRunFile(f, D, K)!).toBe(false)
  })
})

describe('the plan state\'s ticks, in the run file', () => {
  test('are the ones the host stored, and the event the server queues for the host carries them', () => {
    const f = memory()
    f.write(runPath(D, K), JSON.stringify({ run: started(), room: ROOM, steps: STEPS, applied: 0, ticks: 5 }))
    expect(readRunFile(f, D, K)!.ticks).toBe(5)
    tool(f, 'pace_step_done', { step: 2, evidence: 'x' })
    expect(inboxFrom(f, D, K)[0]).toMatchObject({ kind: 'tool', ticks: 5 })
  })

  test('a file with none gives the event none: the steps done stand in', () => {
    const f = memory()
    put(f, started())
    expect('ticks' in readRunFile(f, D, K)!).toBe(false)
    tool(f, 'pace_step_done', { step: 2, evidence: 'x' })
    expect('ticks' in inboxFrom(f, D, K)[0]!).toBe(false)
  })

  test('are written with the refusal when the host says them, and rewritten without storing the run by refile', async () => {
    const f = memory()
    const { host, calls } = recorder()
    let refused: string | null = null
    let ticks = 2
    const filed = fileHost(f, D, K, host, { room: () => ROOM, steps: () => STEPS, applied: () => 0, refused: () => refused, ticks: () => ticks })
    const r = runner(filed, () => ROOM, idle())
    await r.dispatch({ at: T, kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null })
    expect(readRunFile(f, D, K)).toMatchObject({ ticks: 2 })
    expect('refused' in readRunFile(f, D, K)!).toBe(false)
    refused = '.pace/plan.json is refused: $.v is not 1'
    ticks = 7
    const stores = calls.all.filter(c => c.startsWith('store')).length
    filed.refile(r.state())
    expect(readRunFile(f, D, K)).toMatchObject({ ticks: 7, refused })
    expect(calls.all.filter(c => c.startsWith('store')).length).toBe(stores)
  })
})

describe('what the host has applied', () => {
  test('is not stepped again: an event at or below the file\'s count leaves the steps as the host stored them', () => {
    const f = memory()
    const tick: RunEvent = { at: T, kind: 'tool', call: { tool: 'pace_step_done', step: 2, evidence: 'x' }, steps: STEPS }
    f.write(inboxPath(D, K), JSON.stringify(tick) + '\n')
    put(f, started(), 1)
    expect(seenRun(f, D, K)!.steps[1]!.state).toBe('now')
    put(f, started(), 0)
    expect(seenRun(f, D, K)!.steps[1]!.state).toBe('done')
  })
})

describe('the run file', () => {
  test('is written whenever the run is stored, with the room, the steps and what was applied', async () => {
    const f = memory()
    const { host } = recorder()
    const r = runner(fileHost(f, D, K, host, { room: () => ROOM, steps: () => STEPS, applied: () => 0 }), () => ROOM, idle())
    await r.dispatch({ at: T, kind: 'start', plan: '.pace/plan.json', max: 40, lacks: null })
    expect(readRunFile(f, D, K)).toEqual({ run: r.state(), room: ROOM, steps: STEPS, applied: 0 })
  })
  test('one that does not read is no run', () => {
    const f = memory()
    f.write(runPath(D, K), '{"run":')
    expect(readRunFile(f, D, K)).toBeUndefined()
    expect(tool(f, 'pace_room').isError).toBe(true)
  })
})

runContract('the MCP server\'s file port', port => {
  const f = memory()
  return runner(fileHost(f, D, K, port, { room: () => ROOM, steps: () => STEPS, applied: () => 0 }), () => ROOM, idle())
})

describe('serve: a board call goes to what answers the board, and nothing else does', () => {
  const at = { session: { host: 'codex', provider: 'codex', session: null, pane: '%2' }, cwd: '/repo' }
  const asked: unknown[] = []
  const board: BoardCall = async (call, session, cwd, now) => {
    asked.push([call, session, cwd, now])
    return { ok: true, text: 'on the board' }
  }
  const line = (name: string, args: unknown, id: number | undefined = 1) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })

  test('is asked for a board tool with the call, who calls, the folder and the time, with no run file at all', async () => {
    asked.length = 0
    const r: any = await serve(memory(), D, K, line('pace_say', { to: 'all', body: 'hi' }), T, at, board)
    expect(r.result.content[0].text).toBe('on the board')
    expect(asked).toEqual([[{ tool: 'pace_say', to: 'all', body: 'hi', kind: 'note' }, at.session, '/repo', T]])
  })

  test('hands the board the mode of the harness when the session has one, and none otherwise', async () => {
    const modes: unknown[] = []
    const spy: BoardCall = async (_c, _s, _d, _n, mode) => { modes.push(mode); return { ok: true, text: 'x' } }
    await serve(memory(), D, K, line('pace_say', { to: 'all', body: 'hi' }), T, { ...at, mode: 'auto' }, spy)
    await serve(memory(), D, K, line('pace_say', { to: 'all', body: 'hi' }), T, at, spy)
    expect(modes).toEqual(['auto', undefined])
  })

  test('refuses a call that fails its schema without asking the board, and leaves a run tool and any other message to handle', async () => {
    asked.length = 0
    const bad: any = await serve(memory(), D, K, line('pace_say', { to: 'nobody', body: 'hi' }), T, at, board)
    expect(bad.result.content[0].text).toContain('pace_say: to must match')
    expect(asked).toEqual([])
    const f = memory()
    put(f, started())
    const viaServe: any = await serve(f, D, K, line('pace_room', {}), T, at, board)
    expect(viaServe).toEqual(rpc(f, 'tools/call', { name: 'pace_room', arguments: {} }))
    expect(await serve(memory(), D, K, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), T, at, board)).toBe(undefined)
    expect(((await serve(memory(), D, K, '{', T, at, board)) as any).error.code).toBe(-32700)
    expect(asked).toEqual([])
  })
})
