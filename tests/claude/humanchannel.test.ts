import { expect, test } from 'claude-code/testing'

import { emptyBoard } from '../../core/fleet/board.ts'
import { sealed } from '../../core/plan/seal.ts'
import { NOW, world } from './world.ts'

// The person's words on the board from Claude Code (/pace say, /pace task: the Node bin writes them as the person) and the questions agents ask the person, told as a toast

const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const pace = ($: any, args: string) => $.command.run({ command: 'pace', args } as any)
const turnStarts = ($: any) => $.turn.start({ turnId: 't1', prompt: 'go' } as any)
const turnEnds = ($: any) => $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' } as any)
const COMMON = '/repo/.git'
const BOARD = `${COMMON}/pace/board.json`

/** The Node bin as the engine runs it: what each start was given and what it answers */
function worldWithBin(on: any, answer: { exitCode: number; stdout: string; stderr: string }) {
  const starts: { argv: string[]; cwd?: string; stdin?: string }[] = []
  const around = (event: string, ...rest: any[]) => {
    const handler = rest.pop()
    if (event !== 'process.run') return on(event, ...rest, handler)
    return on(event, ...rest, async (_$: unknown, e: any) => {
      if (e.argv[0] !== '/opt/node/bin/node') return handler(_$, e)
      starts.push({ argv: e.argv, cwd: e.init?.cwd, stdin: e.init?.stdin })
      return { value: answer }
    })
  }
  return { starts, w: world(around) }
}
const said = (text: string, ok = true, exitCode = 0) => ({ exitCode, stdout: JSON.stringify({ ok, text }) + '\n', stderr: '' })

test('/pace say goes to the Node bin as the person\'s words, and its answer is what the person is told', async ($, on) => {
  const { starts, w } = worldWithBin(on, said('Said to a-codex-1 (m3).'))
  w.git.commonDir = COMMON
  await start($)
  await pace($, 'say a-codex-1 use the cache')
  expect(starts).toHaveLength(1)
  expect(starts[0]!.argv[1]).toMatch(/\/bin\/pace-board\.ts$/)
  expect(starts[0]!.cwd).toBe('/tmp')
  expect(JSON.parse(starts[0]!.stdin!)).toEqual({ user: { kind: 'tell', to: 'a-codex-1', body: 'use the cache' }, cwd: '/tmp' })
  expect(w.toasts).toContain('Said to a-codex-1 (m3).')
  expect(w.toasts.join('\n')).not.toContain('not in Claude Code')
})

test('/pace task goes to the bin as an assign, to an agent or a role', async ($, on) => {
  const { starts, w } = worldWithBin(on, said('Handed t1 to the role reviewer: a handoff is in its role\'s inboxes.'))
  w.git.commonDir = COMMON
  await start($)
  await pace($, 'task reviewer look at the diff')
  expect(JSON.parse(starts[0]!.stdin!).user).toEqual({ kind: 'assign', to: 'reviewer', body: 'look at the diff' })
  expect(w.toasts.some(t => t.startsWith('Handed t1'))).toBe(true)
})

test('a refusal of the board is told in its words, and with no Node nothing is started', async ($, on) => {
  const refused = worldWithBin(on, said('No agent a-nobody-9 is on the board. Nothing was changed.', false, 1))
  refused.w.git.commonDir = COMMON
  await start($)
  await pace($, 'say a-nobody-9 hello')
  expect(refused.w.toasts).toContain('No agent a-nobody-9 is on the board. Nothing was changed.')
})

test('with no Node on the PATH the person\'s words are refused and nothing is started', async ($, on) => {
  const { starts, w } = worldWithBin(on, said('never'))
  w.git.commonDir = COMMON
  w.failing.add('/usr/bin/which')
  await start($)
  await pace($, 'say all hello')
  expect(starts).toEqual([])
  expect(w.toasts.join('\n')).toContain('Node')
})

const agent = { host: 'codex', template: null, role: 'main', provider: 'codex', pane: null, session: 's-x', worktree: '/repo', branch: 'main', status: 'idle', task: null, parent: null, capabilities: [], seen: NOW } as any
/** A board on which a-codex-1 asked the person each of the questions (ids m1, m2...), the first `answered` of them answered */
function asked(questions: string[], answered = 0, andWake = false) {
  const b = emptyBoard({ root: '/repo', commonDir: COMMON })
  b.agents['a-codex-1'] = { ...agent }
  questions.forEach((body, i) => b.messages.push({ id: `m${i + 1}`, at: NOW, from: 'a-codex-1', to: 'user', kind: 'question', body, replyTo: null, task: null, readBy: [] }))
  for (let i = 0; i < answered; i++) b.messages.push({ id: `m${questions.length + i + 1}`, at: NOW, from: null, to: 'a-codex-1', kind: 'answer', body: 'ok', replyTo: `m${i + 1}`, task: null, readBy: [] })
  // This session on the board, with a note for it unread: what the wake is for
  if (andWake) {
    b.agents['a-claude-1'] = { ...agent, host: 'claude', provider: 'claude', session: 'session-a' }
    b.messages.push({ id: 'm99', at: NOW, from: 'a-codex-1', to: 'all', kind: 'note', body: 'hello', replyTo: null, task: null, readBy: [] })
  }
  b.rev = 2
  return JSON.stringify(sealed(b))
}
const asks = (w: ReturnType<typeof world>) => w.toasts.filter(t => t.includes('asks you') || t.includes('questions for you'))

test('a question an agent asked the person is toasted once, and again for a new one, while the session is idle', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  w.files[BOARD] = asked(['which database?'])
  await start($)
  await w.clock.advance(15_000)
  expect(asks(w)).toEqual(['pace: a-codex-1 asks you: which database? (answer with /pace say a-codex-1 <text>)'])
  await w.clock.advance(60_000)
  expect(asks(w)).toHaveLength(1)
  w.files[BOARD] = asked(['which database?', 'and the port?'])
  await w.clock.advance(15_000)
  expect(asks(w)).toHaveLength(2)
  expect(asks(w)[1]).toContain('2 questions for you')
})

test('the toast does not wait for the session to be idle: a turn under way hears it, and the wake still waits', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  await start($)
  await turnStarts($)
  w.files[BOARD] = asked(['which database?'], 0, true)
  await w.clock.advance(15_000)
  expect(asks(w)).toHaveLength(1)
  await w.clock.advance(60_000)
  expect(asks(w)).toHaveLength(1)
  expect(w.submitted).toEqual([])
  await turnEnds($)
  await w.clock.advance(60_000)
  expect(asks(w)).toHaveLength(1)
  expect(w.submitted).toHaveLength(1)
})

test('a question answered and another asked is toasted again; no board toasts nothing', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  await start($)
  await w.clock.advance(60_000)
  expect(asks(w)).toEqual([])
  w.files[BOARD] = asked(['one?'])
  await w.clock.advance(15_000)
  w.files[BOARD] = asked(['one?'], 1)
  await w.clock.advance(15_000)
  w.files[BOARD] = asked(['one?', 'two?'], 1)
  await w.clock.advance(15_000)
  expect(asks(w)).toHaveLength(2)
  expect(asks(w)[1]).toContain('two?')
})

test('/pace approve and /pace deny go to the Node bin as the person\'s answer, and its answer is what the person is told', async ($, on) => {
  const { starts, w } = worldWithBin(on, said('Denied s1: nothing was started.'))
  w.git.commonDir = COMMON
  await start($)
  await pace($, 'deny s1')
  await pace($, 'approve s2')
  expect(starts).toHaveLength(2)
  expect(starts[0]!.argv[1]).toMatch(/\/bin\/pace-board\.ts$/)
  expect(starts.map(s => JSON.parse(s.stdin!))).toEqual([{ user: { kind: 'deny', spawn: 's1' }, cwd: '/tmp' }, { user: { kind: 'approve', spawn: 's2' }, cwd: '/tmp' }])
  expect(w.toasts).toContain('Denied s1: nothing was started.')
})

/** A board on which a-codex-1 asked to start an agent (s1), still waiting for the person unless it is `state`d otherwise */
function spawnWaiting(state: 'pending' | 'denied' = 'pending') {
  const b = emptyBoard({ root: '/repo', commonDir: COMMON })
  b.agents['a-codex-1'] = { ...agent }
  b.spawns.s1 = { by: 'a-codex-1', use: 'review', task: null, why: 'a second pair of eyes', overrides: { model: null, effort: null }, state, approvedBy: null, agent: null, at: NOW }
  b.rev = 2
  return JSON.stringify(sealed(b))
}
const spawnToasts = (w: ReturnType<typeof world>) => w.toasts.filter(t => t.includes('asks to start an agent'))

test('a spawn waiting for the person is toasted once from the poll, with how to answer it, and not again once it is answered', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  w.files[BOARD] = spawnWaiting()
  await start($)
  await w.clock.advance(15_000)
  expect(spawnToasts(w)).toHaveLength(1)
  expect(spawnToasts(w)[0]).toContain('/pace approve s1')
  await w.clock.advance(60_000)
  expect(spawnToasts(w)).toHaveLength(1)
  w.files[BOARD] = spawnWaiting('denied')
  await w.clock.advance(15_000)
  expect(spawnToasts(w)).toHaveLength(1)
})
