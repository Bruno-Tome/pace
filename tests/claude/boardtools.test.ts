import { expect, test } from 'claude-code/testing'

import { emptyBoard } from '../../core/fleet/board.ts'
import { sealed } from '../../core/plan/seal.ts'
import { NOW, world } from './world.ts'

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const call = ($: any, name: string, input: object = {}, more: object = {}) => $.tool.call({ tool: `mcp__pace__${name}`, tool_use_id: 'u1', ...input, ...more } as any)
const SEVEN = ['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal', 'pace_check']
const SIX = ['pace_say', 'pace_inbox', 'pace_delegate', 'pace_claim', 'pace_report', 'pace_board', 'pace_spawn']
const COMMON = '/repo/.git'
const BOARD = `${COMMON}/pace/board.json`

/** A board with one agent who said "hello board" to all, sealed as pace writes it */
const boardText = () => {
  const b = emptyBoard({ root: '/repo', commonDir: COMMON })
  b.agents['a-codex-1'] = { host: 'codex', template: null, role: 'main', provider: 'codex', pane: null, session: 's-x', worktree: '/repo', branch: 'main', status: 'idle', task: null, parent: null, capabilities: [], seen: NOW }
  b.messages.push({ id: 'm1', at: NOW, from: 'a-codex-1', to: 'all', kind: 'note', body: 'hello board', replyTo: null, task: null, readBy: [] })
  b.rev = 2
  return JSON.stringify(sealed(b))
}

/** The Node bin as the engine runs it: what each start was given, and what it answers */
function bin() {
  const starts: { argv: string[]; cwd?: string; stdin?: string }[] = []
  const answer: { exitCode: number; stdout: string; stderr: string } = { exitCode: 0, stdout: JSON.stringify({ ok: true, text: 'said it' }) + '\n', stderr: '' }
  return { starts, answer }
}
/** The world on an `on` whose process.run tells the bin's starts apart (a handler registers once): the world's own handler answers the rest */
function worldWith(on: any, b: ReturnType<typeof bin>, env: Record<string, string> = {}) {
  const around = (event: string, ...rest: any[]) => {
    const handler = rest.pop()
    if (event !== 'process.run') return on(event, ...rest, handler)
    return on(event, ...rest, async (_$: unknown, e: any) => {
      if (e.argv[0] !== '/opt/node/bin/node') return handler(_$, e)
      b.starts.push({ argv: e.argv, cwd: e.init?.cwd, stdin: e.init?.stdin })
      return { value: b.answer }
    })
  }
  return world(around, env)
}

test('the board\'s seven tools are registered beside the seven, listed from the first prompt', async ($, on) => {
  const w = world(on)
  await start($)
  expect(w.registeredTools.map((t: any) => t.name)).toEqual([...SEVEN, ...SIX])
  for (const t of w.registeredTools.slice(7)) {
    expect(t.isDeferred).toBe(false)
    expect(t.inputSchema.type).toBe('object')
  }
})

test('pace_board is answered in the engine from the board file, with no run on and no Node started', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  w.files[BOARD] = boardText()
  await start($)
  const r: any = await call($, 'pace_board')
  expect(r.deny).toBeUndefined()
  expect(String(r.result)).toContain('hello board')
  expect(String(r.result)).toContain('a-codex-1')
  expect(b.starts).toEqual([])
})

test('pace_board stands on the last good .prev when the board file is damaged, and says the board is empty when there is none', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  await start($)
  expect(String(((await call($, 'pace_board')) as any).result)).toContain('empty')
  w.files[BOARD] = boardText().replace('hello', 'jello')
  w.files[BOARD + '.prev'] = boardText()
  const r: any = await call($, 'pace_board')
  expect(String(r.result)).toContain('hello board')
})

test('pace_board outside a git repository is refused, changing nothing', async ($, on) => {
  const w = world(on)
  w.git.commonDir = ''
  await start($)
  const r: any = await call($, 'pace_board')
  expect(r.deny).toContain('git')
  expect(r.deny).toContain('Nothing was changed')
})

test('a tool that writes the board starts the Node bin with the call, who calls and the folder on stdin, and answers what it printed', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b, { TMUX_PANE: '%3' })
  w.git.commonDir = COMMON
  await start($)
  const r: any = await call($, 'pace_say', { to: 'all', body: 'hi there' })
  expect(r).toEqual({ result: 'said it' })
  expect(b.starts).toHaveLength(1)
  const s = b.starts[0]!
  expect(s.argv).toHaveLength(2)
  expect(s.argv[1]).toMatch(/\/bin\/pace-board\.ts$/)
  expect(s.cwd).toBe('/tmp')
  expect(JSON.parse(s.stdin!)).toEqual({ name: 'pace_say', input: { to: 'all', body: 'hi there' }, who: { host: 'claude', provider: 'claude', session: 'session-a', pane: '%3' }, cwd: '/tmp' })
})

test('every board tool but pace_board goes through the bin, with no run on', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  await start($)
  const inputs: Record<string, object> = { pace_inbox: {}, pace_delegate: { title: 't', brief: 'b' }, pace_claim: { task: 't1' }, pace_report: { task: 't1', state: 'done' } }
  for (const [name, input] of Object.entries(inputs)) expect(((await call($, name, input)) as any).result).toBe('said it')
  expect(b.starts.map(s => JSON.parse(s.stdin!).name)).toEqual(Object.keys(inputs))
})

test('the permission mode the call came in is told to the bin as the mode of the harness, and never reaches the input of the tool', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  await start($)
  expect(((await call($, 'pace_inbox', {}, { permission_mode: 'bypassPermissions' })) as any).result).toBe('said it')
  expect(((await call($, 'pace_inbox', {}, { permission_mode: 'default' })) as any).result).toBe('said it')
  await call($, 'pace_inbox', {})
  const sent = b.starts.map(s => JSON.parse(s.stdin!))
  expect(sent.map(s => s.mode)).toEqual(['auto', 'ask', undefined])
  expect(sent.every(s => !('permission_mode' in s.input))).toBe(true)
})

test('a refusal the bin prints is the answer, a denial', async ($, on) => {
  const b = bin()
  b.answer.exitCode = 1
  b.answer.stdout = JSON.stringify({ ok: false, text: 'No such task. Nothing was changed.' })
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  await start($)
  expect(((await call($, 'pace_claim', { task: 't9' })) as any).deny).toBe('No such task. Nothing was changed.')
})

test('with no Node on the PATH a write is refused and nothing is started', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  w.failing.add('/usr/bin/which')
  await start($)
  const r: any = await call($, 'pace_say', { to: 'all', body: 'x' })
  expect(r.deny).toBe('The board needs Node on the PATH to write, and none was found. Nothing was changed.')
  expect(b.starts).toEqual([])
})

test('a bin that fails, or prints no JSON, is a refusal that says so and that nothing changed', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  await start($)
  b.answer.exitCode = 2
  b.answer.stdout = ''
  b.answer.stderr = 'boom'
  const failed: any = await call($, 'pace_say', { to: 'all', body: 'x' })
  expect(failed.deny).toContain('did not answer')
  expect(failed.deny).toContain('boom')
  expect(failed.deny).toContain('Nothing was changed')
  b.answer.exitCode = 0
  b.answer.stdout = 'plain words'
  expect(((await call($, 'pace_say', { to: 'all', body: 'x' })) as any).deny).toContain('did not answer')
})

test('a subagent\'s board call is refused, on the board and off it', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  w.files[BOARD] = boardText()
  await start($)
  const say: any = await call($, 'pace_say', { to: 'all', body: 'x' }, { agentId: 'agent-1' })
  expect(say.deny).toContain('subagent')
  const read: any = await call($, 'pace_board', {}, { agentId: 'agent-1' })
  expect(read.deny).toContain('subagent')
  expect(b.starts).toEqual([])
})

test('input the schema refuses is refused in the engine, before the bin', async ($, on) => {
  const b = bin()
  const w = worldWith(on, b)
  w.git.commonDir = COMMON
  await start($)
  const r: any = await call($, 'pace_say', { to: 'all' })
  expect(r.deny).toContain('body')
  expect(b.starts).toEqual([])
})
