import { expect, test } from 'claude-code/testing'

import { accountId } from '../../core/pacing/account.ts'
import { feedOf } from '../../core/pacing/host.ts'
import { logFile, logText } from '../../core/history/log.ts'
import { NOW, paceSnapshot, pricedReply, READER, reply, world } from './world.ts'

const FEED = '/home/u/.local/state/pace/feeds/claude-session-a.json'
const LOG = `/home/u/${logFile('claude', 'session-a', NOW)}`

test('the session writes its feed for the band beside other hosts and the fleet: written aside, then moved into place', async ($, on) => {
  const { files, runs } = world(on)
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  // A reply that left 250k tokens in a 1M window
  await reply($, 250_000)
  const feed = feedOf(files[`${FEED}.tmp`] ?? '')!
  expect(feed).toMatchObject({ version: 1, host: 'claude', provider: 'claude', session: 'session-a', cwd: '/work/pace', at: NOW })
  // Written slim: its history is in its log
  expect(feed.snapshot.samples).toEqual([])
  expect(feed.snapshot.prompts).toEqual([])
  expect(feed.context).toEqual({ tokens: 250_000, window: 1_000_000 })
  expect(feed.terminal).toBeUndefined()
  expect(runs.some(r => r[0] === '/bin/mv' && r[1] === `${FEED}.tmp` && r[2] === FEED)).toBe(true)
})

test('the session\'s prompts, readings and costs go to its log, a line an event, each once', async ($, on) => {
  const { files } = world(on)
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  await pricedReply($, 100_000, 0.5)
  await pricedReply($, 120_000, 0.625)
  const lines = (files[LOG] ?? '').trim().split('\n').map(l => JSON.parse(l))
  expect(lines[0]).toMatchObject({ q: 'claude', s: 'session-a' })
  expect(lines.filter(l => l.p === 1).map(l => l.at)).toEqual([NOW])
  expect(lines.filter(l => l.r).length).toBeGreaterThan(0)
  // Each cost once, as the shared spend records it: the first reply sets where the session's cost starts, the
  // second adds what it cost
  expect(lines.filter(l => l.usd != null).map(l => l.usd)).toEqual([0.125])
})

test('under tmux the feed names the pane the session runs in', async ($, on) => {
  const { files } = world(on, { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%5' })
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  expect(feedOf(files[`${FEED}.tmp`] ?? '')!.terminal).toBe('%5')
})

test('the feed names the model the session runs on, once the band knows it', async ($, on) => {
  const { files } = world(on)
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.classic.PostModelSwitch({ from_model: 'claude-opus-5-5', to_model: 'claude-fable-5-1', requested_model: null, source: 'command', context_tokens: 0, prompt_cache_warm: true, cache_ttl: '1h', estimated_cost_usd: 0 } as any)
  await $.prompt.submit({ text: 'p' } as any)
  expect(feedOf(files[`${FEED}.tmp`] ?? '')!.model).toBe('claude-fable-5-1')
})

test('a terminal id from another tool, or a pane that is not one, is no terminal of the feed\'s', async ($, on) => {
  const { files } = world(on, { HC_TERMINAL_ID: 't5', TMUX_PANE: 'not-a-pane' })
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  expect(feedOf(files[`${FEED}.tmp`] ?? '')!.terminal).toBeUndefined()
})

test('the feed names the account Claude Code is signed in with, as a keyed hash of its email, and none signed out', async ($, on) => {
  const { files } = world(on)
  files['/home/u/.claude.json'] = JSON.stringify({ oauthAccount: { emailAddress: 'A@b.co' } })
  files['/home/u/.local/state/pace/key'] = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  const text = files[`${FEED}.tmp`] ?? ''
  // The id core/pacing/account.ts gives a@b.co under that key: the same in every harness
  expect(feedOf(text)!.account).toBe(accountId('a@b.co', '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'))
  expect(text).not.toContain('a@b.co')
  expect(files['/home/u/.local/state/pace/accounts.json']).toContain(feedOf(text)!.account!)
})

test('pace makes its key on first use when there is none', async ($, on) => {
  const { files } = world(on)
  files['/home/u/.claude.json'] = JSON.stringify({ oauthAccount: { emailAddress: 'a@b.co' } })
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  expect(files['/home/u/.local/state/pace/key']).toMatch(/^[0-9a-f]{64}$/)
  expect(feedOf(files[`${FEED}.tmp`] ?? '')!.account).toMatch(/^[0-9a-f]{16}$/)
})

test('the band counts the prompts other harnesses send on the same Claude account: the quota is shared', { plugins: [READER] }, async ($, on) => {
  const { files } = world(on)
  const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
  files['/home/u/.claude.json'] = JSON.stringify({ oauthAccount: { emailAddress: 'a@b.co' } })
  files['/home/u/.local/state/pace/key'] = KEY
  // A pi session on the same Claude account prompted a minute ago; one on another account two minutes ago. Their
  // feeds are slim, their prompts in their logs
  const pi = (session: string, account: string) => JSON.stringify({ version: 1, host: 'pi', provider: 'claude', account, session, cwd: '/w', at: NOW, snapshot: { samples: [], prompts: [], cache: null } })
  const log = (session: string, account: string, at: number) => logText({ provider: 'claude', account, session }, [{ at, prompt: true }], null).text
  files['/home/u/.local/state/pace/feeds/pi-p1.json'] = pi('p1', accountId('a@b.co', KEY))
  files['/home/u/.local/state/pace/feeds/pi-p2.json'] = pi('p2', accountId('c@d.co', KEY))
  files[`/home/u/${logFile('pi', 'p1', NOW)}`] = log('p1', accountId('a@b.co', KEY), NOW - 60_000)
  files[`/home/u/${logFile('pi', 'p2', NOW)}`] = log('p2', accountId('c@d.co', KEY), NOW - 120_000)
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  // Its own prompt and pi's on the same account, in the last half hour: four an hour
  expect((await paceSnapshot($)).quotas[0].rate.promptsPerHour).toBe(4)
})

test('a turn\'s tokens go to the log with the model that answered, a subagent\'s too, under a header naming Claude Code and its folder', async ($, on) => {
  const { files } = world(on)
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  const usage = (model: string, input: number) => ({ model, input_tokens: input, output_tokens: 300, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 2_000 })
  await $.turn.complete({ answer: 'Done.', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer', usage: usage('claude-opus-4-6', 1_000) } as any)
  await $.turn.complete({ answer: 'Bumped.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer', agentId: 'agent-1', usage: usage('claude-haiku-4-5', 50) } as any)
  const lines = (files[LOG] ?? '').trim().split('\n').map(l => JSON.parse(l))
  expect(lines[0]).toMatchObject({ h: 'claude', c: '/work/pace' })
  expect(lines.filter(l => l.tk).map(l => [l.m, l.tk])).toEqual([
    ['claude-opus-4-6', [1_000, 300, 90_000, 2_000, 0]],
    ['claude-haiku-4-5', [50, 300, 90_000, 2_000, 0]],
  ])
})

test('pruning keeps a day past nine as its checkpoint, with its activity, and deletes only its raw lines', async ($, on) => {
  const { files, runs } = world(on)
  const old = Date.UTC(2026, 8, 30, 9)
  const day = `/home/u/.local/state/pace/log/2026-09-30`
  files[`${day}/codex-c1.jsonl`] = logText({ provider: 'codex', session: 'c1', host: 'codex' }, [{ at: old, usd: 2 }], null).text
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  const cp = JSON.parse(files[`${day}/checkpoint.json.tmp`] ?? '{}')
  expect(cp.activity.map((r: { usd: number }) => r.usd)).toEqual([2])
  const rm = runs.filter(r => r[0] === '/bin/rm').flat()
  expect(rm).toContain(`${day}/codex-c1.jsonl`)
  expect(rm).not.toContain(day)
})

test('the log\'s header names the repo the session\'s folder belongs to, a worktree\'s its repo, as git says', async ($, on) => {
  const { files, git } = world(on)
  git.commonDir = '/Users/me/work/webapp/.git'
  await $.session.start({ cwd: '/Users/me/.orchestrator/worktrees/31908816', surface: 'terminal', isInteractive: true } as any)
  await $.prompt.submit({ text: 'p' } as any)
  expect(JSON.parse((files[LOG] ?? '').split('\n')[0]!)).toMatchObject({ c: '/Users/me/.orchestrator/worktrees/31908816', r: 'webapp' })
})

test('a session\'s own limits, unchanged since it last said them, are not a new reading: an idle session repeats its last reply\'s', async ($, on) => {
  const { files, clock } = world(on)
  await $.session.start({ cwd: '/work/pace', surface: 'terminal', isInteractive: true } as any)
  const limits = [{ kind: 'five_hour', percentUsed: 7, resetsAt: new Date(NOW + 2 * 3600_000).toISOString() }]
  await $.session.measure({ context: { window: 1_000_000 }, rateLimits: limits, changed: ['rateLimits'] } as any)
  await clock.advance(5 * 60_000)
  await $.session.measure({ context: { window: 1_000_000 }, rateLimits: limits, changed: ['context'] } as any)
  const sevens = (files[LOG] ?? '').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.r?.five_hour?.percent === 7)
  expect(sevens.length).toBe(1)
})
