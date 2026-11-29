import { expect, test } from 'claude-code/testing'

import { emptyBoard } from '../../core/fleet/board.ts'
import { sealed } from '../../core/plan/seal.ts'
import { planFiles } from '../../testing/planfixture.ts'
import { NOW, world } from './world.ts'

// A message on the board wakes this session, once, when no turn is under way (core/fleet/boardtools.ts wakeOf); a wait on the board reads the same board as this session
const start = ($: any) => $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
const turnStarts = ($: any) => $.turn.start({ turnId: `t${Math.random()}`, prompt: 'go' } as any)
const turnEnds = ($: any) => $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: `t${Math.random()}`, reason: 'answer' } as any)
const COMMON = '/repo/.git'
const BOARD = `${COMMON}/pace/board.json`
const agent = (host: string, session: string, pane: string | null = null) => ({ host, template: null, role: 'main', provider: host, pane, session, worktree: '/repo', branch: 'main', status: 'idle', task: null, parent: null, capabilities: [] as string[], seen: NOW }) as any

/** A board on which this session (claude, session-a, or whatever `me` says) is an agent and a second session wrote the messages */
function boardText(messages: string[], me: { session: string } = { session: 'session-a' }) {
  const b = emptyBoard({ root: '/repo', commonDir: COMMON })
  b.agents['a-claude-1'] = agent('claude', me.session)
  b.agents['a-codex-1'] = agent('codex', 's-x')
  messages.forEach((body, i) => b.messages.push({ id: `m${i + 1}`, at: NOW, from: 'a-codex-1', to: 'all', kind: 'note', body, replyTo: null, task: null, readBy: [] }))
  b.rev = 2
  return JSON.stringify(sealed(b))
}
const gitRuns = (w: ReturnType<typeof world>) => w.runs.filter(r => r[0] === 'git').length

test('a message on the board wakes the idle session once, in the words of the wake and never the message\'s', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  w.files[BOARD] = boardText(['SECRET-WORDS'])
  await start($)
  await w.clock.advance(15_000)
  expect(w.submitted).toEqual(['pace: a message for you is on the board, from a-codex-1: read it with pace_inbox.'])
  await w.clock.advance(60_000)
  expect(w.submitted.length).toBe(1)
  expect(w.submitted.join()).not.toContain('SECRET-WORDS')
  // Another message is not the same unread: a new wake
  w.files[BOARD] = boardText(['SECRET-WORDS', 'more'])
  await w.clock.advance(15_000)
  expect(w.submitted.length).toBe(2)
  expect(w.submitted[1]).toContain('2 messages for you are on the board')
})

test('a turn under way is not woken: the wake comes as the turn ends, once', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  await start($)
  await turnStarts($)
  w.files[BOARD] = boardText(['hello'])
  await w.clock.advance(60_000)
  expect(w.submitted).toEqual([])
  await turnEnds($)
  await w.clock.advance(1)
  expect(w.submitted.length).toBe(1)
  await w.clock.advance(60_000)
  expect(w.submitted.length).toBe(1)
})

test('a caller the board does not know by its session is not woken, and a board that cannot be read wakes nothing', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  w.files[BOARD] = boardText(['hello'], { session: 'someone-else' })
  await start($)
  await w.clock.advance(60_000)
  expect(w.submitted).toEqual([])
  w.files[BOARD] = '{ not json'
  await w.clock.advance(60_000)
  expect(w.submitted).toEqual([])
})

test('outside a git repository the poll costs nothing: git is asked once, no board is read', async ($, on) => {
  const w = world(on)
  await start($)
  await w.clock.advance(15_000)
  const asked = gitRuns(w)
  await w.clock.advance(4 * 60_000)
  expect(w.submitted).toEqual([])
  expect(gitRuns(w)).toBe(asked)
})

test('a session that ends is no longer polled', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  await start($)
  await $.session.end({ reason: 'exit' } as any)
  w.files[BOARD] = boardText(['hello'])
  await w.clock.advance(60_000)
  expect(w.submitted).toEqual([])
})

test('a wait on a message is cleared by one on the board, read as this session', async ($, on) => {
  const w = world(on)
  w.git.commonDir = COMMON
  w.stored.prefs = { band: true, line: true, onboarded: true }
  for (const [p, text] of Object.entries(planFiles({ steps: ['one', 'two'] }, ['one']))) w.files['/tmp/' + p] = text
  await start($)
  await $.command.run({ command: 'pace', args: 'auto .pace/plan.json' } as any)
  await w.clock.advance(1)
  await $.tool.call({ tool: 'mcp__pace__pace_wait', tool_use_id: 'u1', items: [{ kind: 'message', max: 3600 }], any: false } as any)
  await turnEnds($)
  await w.clock.advance(30_000)
  const before = w.submitted.length
  w.files[BOARD] = boardText(['hello'])
  await w.clock.advance(30_000)
  expect(w.submitted.slice(before).some(t => t.includes('waiting on the board'))).toBe(true)
})

test('a session id that is not ready at the first poll is asked again: the session is woken once it is known', async ($, on) => {
  let ready = false
  const w = world(on, {}, undefined, () => { if (!ready) throw new Error('not ready'); return 'session-a' })
  w.git.commonDir = COMMON
  w.files[BOARD] = boardText(['hello'])
  await start($)
  await w.clock.advance(15_000)
  expect(w.submitted).toEqual([])
  ready = true
  await w.clock.advance(15_000)
  expect(w.submitted).toEqual(['pace: a message for you is on the board, from a-codex-1: read it with pace_inbox.'])
})
