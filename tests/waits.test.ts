import { describe, expect, test } from 'claude-code/testing'

import { clearedBy, describeItem, endsAtMax, probeOf, readProbe, type BoardReading, type WaitItem } from '../core/run/waits.ts'

const proc: WaitItem = { kind: 'process', pid: 4242, max: 600 }
const file: WaitItem = { kind: 'file', path: 'out/build.done', max: 120 }
const pr: WaitItem = { kind: 'pr', pr: 17, max: 7200 }
const checks = (rows: { name: string; bucket: string }[]) => ({ code: 0, stdout: JSON.stringify(rows.map(r => ({ ...r, state: r.bucket.toUpperCase() }))) })

describe('a wait kind\'s probe, as data', () => {
  test('a process is looked for with ps -p, every 15 seconds', () => {
    expect(probeOf(proc)).toEqual({ kind: 'command', command: 'ps', args: ['-p', '4242'], every: 15_000 })
  })

  test('a file is read as there or not, every 15 seconds', () => {
    expect(probeOf(file)).toEqual({ kind: 'file', path: 'out/build.done', every: 15_000 })
  })

  test('a PR\'s checks are read with gh as JSON, every minute, in the repo asked for', () => {
    expect(probeOf(pr)).toEqual({ kind: 'command', command: 'gh', args: ['pr', 'checks', '17', '--json', 'bucket,name,state'], every: 60_000 })
    expect(probeOf({ ...pr, repo: 'acme/pace' })).toEqual({ kind: 'command', command: 'gh', args: ['pr', 'checks', '17', '--repo', 'acme/pace', '--json', 'bucket,name,state'], every: 60_000 })
  })

  test('a time, a task, a subagent and a shell have no probe: an event or the clock clears them', () => {
    for (const item of [{ kind: 'time', max: 300 }, { kind: 'task', task: 't1', max: 300 }, { kind: 'subagent', agent: 'a1', max: 300 }, { kind: 'shell', shell: 'b1', max: 300 }] as const) {
      expect(probeOf(item)).toBe(null)
    }
  })

  test('only a time ends at its maximum without having timed out', () => {
    expect(endsAtMax({ kind: 'time', max: 300 })).toBe(true)
    expect([proc, file, pr].some(endsAtMax)).toBe(false)
  })
})

describe('reading a probe', () => {
  test('ps exits 0 while the process runs and 1 once it is gone; any other exit is unreadable', () => {
    expect(readProbe(proc, { code: 0, stdout: '  PID TTY\n 4242 ?? 0:01 node\n' })).toEqual({ state: 'waiting' })
    expect(readProbe(proc, { code: 1, stdout: '  PID TTY\n' })).toEqual({ state: 'cleared', text: 'process 4242 is gone' })
    expect(readProbe(proc, { code: 127, stdout: '' })).toEqual({ state: 'unreadable', text: 'could not look for process 4242 (ps exited 127)' })
  })

  test('a file clears when it is there', () => {
    expect(readProbe(file, { exists: false })).toEqual({ state: 'waiting' })
    expect(readProbe(file, { exists: true })).toEqual({ state: 'cleared', text: 'out/build.done is there' })
  })

  test('a PR\'s checks wait while any is pending, even when another has failed', () => {
    expect(readProbe(pr, checks([{ name: 'build', bucket: 'pass' }, { name: 'lint', bucket: 'pending' }]))).toEqual({ state: 'waiting' })
    expect(readProbe(pr, checks([{ name: 'build', bucket: 'fail' }, { name: 'lint', bucket: 'pending' }]))).toEqual({ state: 'waiting' })
  })

  test('a PR\'s checks that have all finished clear it, and say what did not pass', () => {
    expect(readProbe(pr, checks([{ name: 'build', bucket: 'pass' }, { name: 'lint', bucket: 'pass' }])))
      .toEqual({ state: 'cleared', text: 'PR #17\'s checks finished: 2 passed' })
    expect(readProbe(pr, checks([{ name: 'build', bucket: 'pass' }, { name: 'lint', bucket: 'fail' }, { name: 'e2e', bucket: 'cancel' }, { name: 'docs', bucket: 'skipping' }])))
      .toEqual({ state: 'cleared', text: 'PR #17\'s checks finished: 1 passed, 2 did not pass (lint, e2e), 1 skipped' })
  })

  test('gh exits 1 when a check failed and 8 while one is pending, with the JSON all the same: the JSON is what is read', () => {
    const rows = [{ name: 'build', bucket: 'fail' }]
    expect(readProbe(pr, { ...checks(rows), code: 1 })).toEqual({ state: 'cleared', text: 'PR #17\'s checks finished: 0 passed, 1 did not pass (build)' })
    expect(readProbe(pr, { ...checks([{ name: 'build', bucket: 'pending' }]), code: 8 })).toEqual({ state: 'waiting' })
  })

  test('a PR with no checks yet waits, and output that is no JSON is unreadable', () => {
    expect(readProbe(pr, checks([]))).toEqual({ state: 'waiting' })
    expect(readProbe(pr, { code: 1, stdout: 'no checks reported on the \'main\' branch' }))
      .toEqual({ state: 'unreadable', text: 'could not read PR #17\'s checks (gh exited 1)' })
  })
})

describe('what clears an item by an event', () => {
  test('a subagent\'s report clears its item, whatever it reports', () => {
    const item: WaitItem = { kind: 'subagent', agent: 'a1', max: 900 }
    expect(clearedBy(item, { kind: 'subagent', agent: 'a1', status: 'failed' })).toBe('subagent a1 reported (failed)')
    expect(clearedBy(item, { kind: 'subagent', agent: 'a1' })).toBe('subagent a1 reported')
    expect(clearedBy(item, { kind: 'subagent', agent: 'a2' })).toBe(null)
  })

  test('a task and a shell clear by their ids, and only by their own kind', () => {
    expect(clearedBy({ kind: 'task', task: 't1', max: 900 }, { kind: 'task', task: 't1' })).toBe('task t1 was answered')
    expect(clearedBy({ kind: 'shell', shell: 'b1', max: 900 }, { kind: 'shell', shell: 'b1' })).toBe('shell b1 finished')
    expect(clearedBy({ kind: 'task', task: 't1', max: 900 }, { kind: 'shell', shell: 't1' })).toBe(null)
  })

  test('a probed item is never cleared by an event', () => {
    expect(clearedBy(proc, { kind: 'task', task: '4242' })).toBe(null)
  })
})

describe('an item in words', () => {
  test('each kind says what it waits on', () => {
    expect(describeItem(proc)).toBe('process 4242')
    expect(describeItem(file)).toBe('out/build.done')
    expect(describeItem(pr)).toBe('PR #17\'s checks')
    expect(describeItem({ ...pr, repo: 'acme/pace' })).toBe('PR #17\'s checks in acme/pace')
    expect(describeItem({ kind: 'time', max: 300 })).toBe('5 min')
    expect(describeItem({ kind: 'task', task: 't1', max: 60 })).toBe('task t1')
    expect(describeItem({ kind: 'subagent', agent: 'a1', max: 60 })).toBe('subagent a1')
    expect(describeItem({ kind: 'shell', shell: 'b1', max: 60 })).toBe('shell b1')
  })
})

describe('a wait on a check, as data', () => {
  const any: WaitItem = { kind: 'check', max: 600 }
  const lint: WaitItem = { kind: 'check', check: 'lint', max: 600 }

  test('is said by the check it waits on, or as the Check when it names none', () => {
    expect(describeItem(any)).toBe('the Check')
    expect(describeItem(lint)).toBe('the Check lint')
  })

  test('has no probe and does not end at its maximum: the run knows when a Check ends', () => {
    expect(probeOf(any)).toBe(null)
    expect(endsAtMax(any)).toBe(false)
  })

  test('is cleared by the end of the check it names, or of any when it names none, saying how it ended', () => {
    expect(clearedBy(any, { kind: 'check', check: 'goal', status: 'passed' })).toBe('the Check goal finished (passed)')
    expect(clearedBy(lint, { kind: 'check', check: 'lint', status: 'failed' })).toBe('the Check lint finished (failed)')
    expect(clearedBy(lint, { kind: 'check', check: 'goal', status: 'passed' })).toBe(null)
    expect(clearedBy(proc, { kind: 'check', check: 'goal', status: 'passed' })).toBe(null)
  })
})

describe('a wait on a spawn', () => {
  const spawn: WaitItem = { kind: 'spawn', spawn: 's7', max: 3600 }
  const reading = (spawns: Record<string, { state: string; agent: string | null }>, over: Partial<BoardReading> = {}): { board: BoardReading } => ({ board: { me: 'a-claude-1', unread: [], delegated: {}, agents: {}, asks: [], spawns, ...over } })

  test('is a read of the board every 15 seconds, said by the spawn, and never ends at its maximum', () => {
    expect(probeOf(spawn)).toEqual({ kind: 'board', every: 15_000 })
    expect(endsAtMax(spawn)).toBe(false)
    expect(describeItem(spawn)).toBe('spawn s7')
  })

  test('clears once the spawn is no longer pending, saying how it ended, and waits while it is', () => {
    expect(readProbe(spawn, reading({ s7: { state: 'pending', agent: null } }))).toEqual({ state: 'waiting' })
    expect(readProbe(spawn, reading({ s7: { state: 'approved', agent: null } }))).toEqual({ state: 'waiting' })
    expect(readProbe(spawn, reading({ s7: { state: 'started', agent: 'a-claude-3' } }))).toEqual({ state: 'cleared', text: 'spawn s7 started a-claude-3' })
    expect(readProbe(spawn, reading({ s7: { state: 'denied', agent: null } }))).toEqual({ state: 'cleared', text: 'spawn s7 was denied' })
    expect(readProbe(spawn, reading({ s7: { state: 'failed', agent: null } }))).toEqual({ state: 'cleared', text: 'spawn s7 failed' })
  })

  test('a spawn that is not on the board clears saying so, and a board that cannot be read is said', () => {
    expect(readProbe(spawn, reading({}))).toEqual({ state: 'cleared', text: 'spawn s7 is not on the board' })
    expect(readProbe(spawn, { board: null })).toEqual({ state: 'unreadable', text: 'could not read the board' })
  })
})

describe('a wait on the board', () => {
  const message: WaitItem = { kind: 'message', max: 600 }
  const fromAgent: WaitItem = { kind: 'message', from: 'a-codex-2', max: 600 }
  const delegated: WaitItem = { kind: 'delegated', task: 't4', max: 3600 }
  const agent: WaitItem = { kind: 'agent', agent: 'a-codex-2', max: 3600 }
  const board = (over: Partial<BoardReading> = {}): { board: BoardReading } => ({ board: { me: 'a-claude-1', unread: [], delegated: {}, agents: {}, asks: [], ...over } })

  test('is a read of the board, every 15 seconds, for each of the three kinds', () => {
    for (const item of [message, fromAgent, delegated, agent]) expect(probeOf(item)).toEqual({ kind: 'board', every: 15_000 })
    expect([message, fromAgent, delegated, agent].some(endsAtMax)).toBe(false)
  })

  test('a message clears when one is unread for the waiter, from anyone or from the agent named, and a waiter not on the board waits', () => {
    expect(readProbe(message, board())).toEqual({ state: 'waiting' })
    const unread = [{ id: 'm5', from: 'a-codex-2' }, { id: 'm6', from: null }, { id: 'm7', from: 'a-pi-3' }]
    expect(readProbe(message, board({ unread: [unread[0]!] }))).toEqual({ state: 'cleared', text: 'a message from a-codex-2 is waiting on the board' })
    expect(readProbe(message, board({ unread }))).toEqual({ state: 'cleared', text: '3 messages are waiting on the board (from a-codex-2, the user, a-pi-3)' })
    expect(readProbe(fromAgent, board({ unread: [unread[1]!, unread[2]!] }))).toEqual({ state: 'waiting' })
    expect(readProbe(fromAgent, board({ unread }))).toEqual({ state: 'cleared', text: 'a message from a-codex-2 is waiting on the board' })
    expect(readProbe(message, board({ me: null, unread }))).toEqual({ state: 'waiting' })
  })

  test('a delegated task stays waiting when the waiter is not on the board: it cannot know whose tasks they are', () => {
    expect(readProbe(delegated, board({ me: null, delegated: {} }))).toEqual({ state: 'waiting' })
    expect(readProbe(delegated, board({ me: null, delegated: { t9: 'done' } }))).toEqual({ state: 'waiting' })
  })

  test('a delegated task clears when it has ended or waits for review, and not before; a task that is not the waiter\'s clears saying so', () => {
    for (const state of ['open', 'claimed', 'running']) expect(readProbe(delegated, board({ delegated: { t4: state } }))).toEqual({ state: 'waiting' })
    for (const state of ['done', 'failed', 'cancelled']) expect(readProbe(delegated, board({ delegated: { t4: state } }))).toEqual({ state: 'cleared', text: 'task t4 is ' + state })
    expect(readProbe(delegated, board({ delegated: { t4: 'review' } }))).toEqual({ state: 'cleared', text: 'task t4 is in review: its result waits for you' })
    expect(readProbe(delegated, board({ delegated: { t9: 'done' } }))).toEqual({ state: 'cleared', text: 'task t4 is not a task you delegated' })
  })

  test('an agent clears when it is idle, blocked or gone, and waits while it works; one that is not on the board clears saying so', () => {
    expect(readProbe(agent, board({ agents: { 'a-codex-2': 'working' } }))).toEqual({ state: 'waiting' })
    for (const status of ['idle', 'blocked', 'gone']) expect(readProbe(agent, board({ agents: { 'a-codex-2': status } }))).toEqual({ state: 'cleared', text: 'a-codex-2 is ' + status })
    expect(readProbe(agent, board())).toEqual({ state: 'cleared', text: 'a-codex-2 is not on the board' })
  })

  test('a board that cannot be read is said, so that the run is not left waiting on it', () => {
    for (const item of [message, delegated, agent]) expect(readProbe(item, { board: null })).toEqual({ state: 'unreadable', text: 'could not read the board' })
  })

  test('are in words: what the wait is on', () => {
    expect(describeItem(message)).toBe('a message')
    expect(describeItem(fromAgent)).toBe('a message from a-codex-2')
    expect(describeItem(delegated)).toBe('task t4 you delegated')
    expect(describeItem(agent)).toBe('agent a-codex-2')
  })
})
