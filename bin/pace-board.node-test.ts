// The board's tool for Claude Code, as the engine starts it (bin/pace-board.ts): one JSON call on stdin, one JSON answer on stdout, in a scratch repo. Run by Node: `node --test bin/pace-board.node-test.ts`.

import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { fakeTmux } from '../testing/fake-tmux.ts'
import { fleetWith } from '../testing/spawn-waiting.ts'
import { board } from '../core/api.ts'
import { readBoardStore, updateBoard } from '../adapters/board-store.ts'

const BIN = join(import.meta.dirname, 'pace-board.ts')
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-bin-')))
  git(root, 'init', '-q', '-b', 'trunk')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
  return root
}
const who = (session: string | null) => ({ host: 'claude', provider: 'claude', session, pane: null })

/** Runs the bin as the engine does, `stdin` on its input, and answers its exit code and what it printed */
function run(stdin: string, env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [BIN], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...env } })
    setTimeout(() => child.kill(), 15_000).unref()
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.on('close', code => resolve({ code, out }))
    child.stdin.end(stdin)
  })
}
const ask = async (cwd: string, session: string, name: string, input: object = {}, more: object = {}, env: Record<string, string> = {}) => {
  const r = await run(JSON.stringify({ name, input, who: who(session), cwd, ...more }), env)
  return { code: r.code, answer: JSON.parse(r.out.trim()) as { ok: boolean; text: string } }
}

describe('pace-board looks at the machine as the engine does', () => {
  test('inside tmux, an agent whose pane has gone is gone by the next call: the bin asks tmux, and reads the answer', async () => {
    const root = repo()
    const tmux = fakeTmux()
    tmux.seed('%1')
    const env = { ...tmux.env, TMUX: 'fake,1,0' }
    await ask(root, 'sess-a', 'pace_say', { to: 'all', body: 'register me' }, { who: { host: 'claude', provider: 'claude', session: 'sess-a', pane: '%9' } }, env)
    const r = await ask(root, 'sess-b', 'pace_say', { to: 'all', body: 'hello' }, { who: { host: 'claude', provider: 'claude', session: 'sess-b', pane: '%1' } }, env)
    expect(r.answer.ok).toBe(true)
    expect(tmux.calls().some(c => c[0] === 'list-panes')).toBe(true)
  })

  test('outside tmux there is no server to ask: tmux is not run, and no agent is concluded gone from a pane', async () => {
    const root = repo()
    const tmux = fakeTmux()
    const env = { ...tmux.env, TMUX: '' }
    await ask(root, 'sess-a', 'pace_say', { to: 'all', body: 'register me' }, { who: { host: 'claude', provider: 'claude', session: 'sess-a', pane: '%9' } }, env)
    await ask(root, 'sess-b', 'pace_say', { to: 'all', body: 'hello' }, { who: { host: 'claude', provider: 'claude', session: 'sess-b', pane: '%1' } }, env)
    expect(tmux.calls()).toEqual([])
    const files = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim()
    expect(JSON.parse(readFileSync(join(root, files, 'pace', 'board.json'), 'utf8')).agents['a-claude-1'].status).toBe('idle')
  })

  test('the board it leaves says the agent is gone', async () => {
    const root = repo()
    const tmux = fakeTmux()
    tmux.seed('%1')
    const env = { ...tmux.env, TMUX: 'fake,1,0' }
    await ask(root, 'sess-a', 'pace_say', { to: 'all', body: 'register me' }, { who: { host: 'claude', provider: 'claude', session: 'sess-a', pane: '%9' } }, env)
    await ask(root, 'sess-b', 'pace_say', { to: 'all', body: 'hello' }, { who: { host: 'claude', provider: 'claude', session: 'sess-b', pane: '%1' } }, env)
    const files = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim()
    const text = readFileSync(join(root, files, 'pace', 'board.json'), 'utf8')
    expect(JSON.parse(text).agents['a-claude-1'].status).toBe('gone')
    expect(JSON.parse(text).agents['a-claude-2'].status).toBe('idle')
  })
})

describe('pace-board', () => {
  test('pace_spawn is answered with the fleet\'s words, not as a host that cannot start agents', async () => {
    const root = repo()
    const r = await ask(root, 'sess-1', 'pace_spawn', { use: 'nope', why: 'x' })
    expect(r.answer.ok).toBe(false)
    expect(r.answer.text).toContain('no template nope')
  })

  describe('a pace_spawn whose call carries no mode of its harness (Claude Code\'s tool call carries none)', () => {
    // The session's transcript says it: Claude Code keeps it under ~/.claude/projects/<the folder>/<session>.jsonl, with the mode on the entries
    const spawnFrom = async (mode: string | null, over: { session?: string } = {}) => {
      const root = repo()
      const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-home-')))
      fleetWith(home, 8)
      if (mode !== null) {
        const dir = join(home, '.claude/projects', root.replace(/[^A-Za-z0-9]/g, '-'))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'sess-a.jsonl'), JSON.stringify({ type: 'permission-mode', permissionMode: mode, sessionId: 'sess-a' }) + '\n' + JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [] } }) + '\n')
      }
      const tmux = fakeTmux()
      const r = await ask(root, over.session ?? 'sess-a', 'pace_spawn', { use: 'review', why: 'a second pair of eyes' }, {}, { HOME: home, ...tmux.env, TMUX: 'fake,1,0' })
      return { r, started: tmux.calls().some(c => c[0] === 'new-window') }
    }

    test('under auto the agent is started, as it is for a harness that says so; under bypassPermissions too', async () => {
      for (const mode of ['auto', 'bypassPermissions']) {
        const { r, started } = await spawnFrom(mode)
        expect(r.answer.ok).toBe(true)
        expect(r.answer.text).toContain('Started')
        expect(started).toBe(true)
      }
    })

    test('under a mode that asks (acceptEdits, default, plan), with no transcript, or for a session that has none, it waits for the person and nothing is started', async () => {
      for (const mode of ['acceptEdits', 'default', 'plan', null]) {
        const { r, started } = await spawnFrom(mode)
        expect(r.answer.text).toContain('waits for the user')
        expect(started).toBe(false)
      }
      const other = await spawnFrom('auto', { session: 'sess-b' })
      expect(other.r.answer.text).toContain('waits for the user')
      expect(other.started).toBe(false)
    })
  })

  test('a mode the engine gives that is not one pace knows is refused', async () => {
    const r = await ask(repo(), 'sess-1', 'pace_say', { to: 'all', body: 'x' }, { mode: 'yolo' })
    expect(r.code).toBe(1)
    expect(r.answer.text).toContain('mode')
  })

  test('a say is on the board, and a second session\'s inbox and board see it', async () => {
    const root = repo()
    const said = await ask(root, 'sess-1', 'pace_say', { to: 'all', body: 'hello from claude' })
    expect(said.code).toBe(0)
    expect(said.answer.ok).toBe(true)
    const board = await ask(root, 'sess-2', 'pace_board')
    expect(board.answer.ok).toBe(true)
    expect(board.answer.text).toContain('hello from claude')
    expect((await ask(root, 'sess-2', 'pace_inbox')).answer.text).toContain('hello from claude')
  })

  test('prints one line of JSON, and the call is registered for the session that made it', async () => {
    const root = repo()
    const r = await run(JSON.stringify({ name: 'pace_say', input: { to: 'all', body: 'hi' }, who: who('sess-9'), cwd: root }))
    expect(r.out.trim().split('\n').length).toBe(1)
    expect((await ask(root, 'sess-9', 'pace_board')).answer.text).toContain('You are a-claude-1')  })

  test('refuses what is no JSON, what lacks a call, a name that is no board tool and input the schema refuses, saying nothing was changed', async () => {
    const root = repo()
    for (const bad of ['not json', '{}', JSON.stringify({ name: 'pace_room', input: {}, who: who('s'), cwd: root }), JSON.stringify({ name: 'pace_say', input: { to: 'all' }, who: who('s'), cwd: root }), JSON.stringify({ name: 'pace_board', input: {}, who: who('s') })]) {
      const r = await run(bad)
      expect(r.code).toBe(1)
      const a = JSON.parse(r.out)
      expect(a.ok).toBe(false)
      expect(a.text).toContain('Nothing was changed')
    }
  })

  test('refuses a subagent\'s call, which the main conversation speaks for', async () => {
    const root = repo()
    const r = await ask(root, 's1', 'pace_say', { to: 'all', body: 'x' }, { agentId: 'agent-1' })
    expect(r.answer.ok).toBe(false)
    expect(r.answer.text).toContain('subagent')
    expect((await ask(root, 's1', 'pace_board')).answer.text).not.toContain('"x"')
  })

  test('answers a folder in no repo with a refusal that says nothing was changed', async () => {
    const r = await ask(realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-none-'))), 's1', 'pace_say', { to: 'all', body: 'x' })
    expect(r.answer.ok).toBe(false)
    expect(r.answer.text).toContain('Nothing was changed')
  })

  // The person's own words (/pace say, /pace task): not an agent's call, so the board has them from nobody
  const tell = async (cwd: string, kind: string, to: string, body: string) => {
    const r = await run(JSON.stringify({ user: { kind, to, body }, cwd }))
    return { code: r.code, answer: JSON.parse(r.out.trim()) as { ok: boolean; text: string } }
  }

  test('the person\'s approval or denial of a spawn reaches the board: one that is none is said so, and what is not a spawn id is refused', async () => {
    const root = repo()
    await ask(root, 'sess-1', 'pace_say', { to: 'all', body: 'registering' })
    for (const kind of ['approve', 'deny']) {
      const r = await run(JSON.stringify({ user: { kind, spawn: 'nope' }, cwd: root }))
      expect(r.code).toBe(0)
      expect(JSON.parse(r.out.trim())).toEqual({ ok: false, text: 'pace: no spawn nope' })
    }
  })

  test('the person\'s say to an agent is on the board from nobody, and the answer says so', async () => {
    const root = repo()
    await ask(root, 'sess-1', 'pace_say', { to: 'all', body: 'registering' })
    const r = await tell(root, 'tell', 'a-claude-1', 'use the cache')
    expect(r.code).toBe(0)
    expect(r.answer.ok).toBe(true)
    expect(r.answer.text).toContain('Said to a-claude-1')
    const inbox = (await ask(root, 'sess-1', 'pace_inbox')).answer.text
    expect(inbox).toContain('use the cache')
    expect(inbox).not.toMatch(/from a-claude-1[^\n]*use the cache/)
  })

  test('a say to an agent that asked is its answer', async () => {
    const root = repo()
    await ask(root, 'sess-1', 'pace_say', { to: 'user', body: 'which database?' })
    const r = await tell(root, 'tell', 'a-claude-1', 'postgres')
    expect(r.answer.ok).toBe(true)
    expect(r.answer.text).toContain("Answered a-claude-1's question")
  })

  test('a task of the person\'s is on the board', async () => {
    const root = repo()
    await ask(root, 'sess-1', 'pace_say', { to: 'all', body: 'registering' })
    const r = await tell(root, 'assign', 'a-claude-1', 'write the docs\nwith examples')
    expect(r.answer.ok).toBe(true)
    expect(r.answer.text).toContain('Handed')
    expect((await ask(root, 'sess-1', 'pace_board')).answer.text).toContain('write the docs')
  })

  test('a refusal is the board\'s words and nothing is written; a folder in no repo and a call that is not the person\'s are refused too', async () => {
    const root = repo()
    await ask(root, 'sess-1', 'pace_say', { to: 'all', body: 'registering' })
    const r = await tell(root, 'tell', 'a-nobody-9', 'hello')
    expect(r.answer.ok).toBe(false)
    expect(r.answer.text.length).toBeGreaterThan(0)
    expect((await ask(root, 'sess-1', 'pace_board')).answer.text).not.toContain('hello')
    const none = await tell(realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-none-'))), 'tell', 'all', 'x')
    expect(none.answer.ok).toBe(false)
    for (const bad of [{ kind: 'approve' }, { kind: 'deny', spawn: 3 }, { kind: 'tell', to: 'all' }, { kind: 'dance', to: 'all', body: 'x' }, { kind: 'tell', to: 3, body: 'x' }]) {
      const b = await run(JSON.stringify({ user: bad, cwd: root }))
      expect(b.code).toBe(1)
      expect(JSON.parse(b.out).text).toContain('Nothing was changed')
    }
  })
})


describe('pace-board asks the fleet for a plan step', () => {
  const step = { plan: '.pace/plan.json', id: 'draw', title: 'Draw the band', brief: 'Draw it.', use: 'review' }
  const asked = async (cwd: string, home: string, assign: object, more: object = {}, env: Record<string, string> = {}) => {
    const r = await run(JSON.stringify({ assign, who: who('sess-a'), cwd, ...more }), { HOME: home, ...env })
    return { code: r.code, answer: JSON.parse(r.out.trim()) as { ok: boolean; text: string; assigned?: Record<string, string> } }
  }

  test('a harness that cannot say its mode asks the person: the step is a task on the board, the spawn is the answer, and nothing is started', async () => {
    const root = repo()
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-home-')))
    fleetWith(home, 8)
    const r = await asked(root, home, step)
    expect(r.code).toBe(0)
    expect(r.answer.ok).toBe(true)
    expect(Object.keys(r.answer.assigned!)).toEqual(['task', 'spawn'])
    expect((await ask(root, 'sess-a', 'pace_board', {}, {}, { HOME: home })).answer.text).toContain('Draw the band')
  })

  test('a template the fleet does not have is refused in the answer, with the reason, and nothing is left on the board', async () => {
    const root = repo()
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-home-')))
    fleetWith(home, 8)
    const r = await asked(root, home, { ...step, use: 'nope' })
    expect(r.answer.ok).toBe(false)
    expect(r.answer.assigned!.refused).toContain('nope')
    expect((await ask(root, 'sess-a', 'pace_board', {}, {}, { HOME: home })).answer.text).not.toContain('Draw the band')
  })

  test('a harness whose mode the engine gives is asked as it says: under auto the agent is started (in a window) and the answer is the task; an unknown mode is refused with nothing changed', async () => {
    const root = repo()
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-home-')))
    fleetWith(home, 8)
    const tmux = fakeTmux()
    const auto = await asked(root, home, step, { mode: 'auto' }, tmux.env)
    expect(auto.answer.ok).toBe(true)
    expect(Object.keys(auto.answer.assigned!)).toEqual(['task'])
    expect(tmux.calls().some(c => c[0] === 'new-window')).toBe(true)
    const bad = await run(JSON.stringify({ assign: step, who: who('sess-a'), cwd: repo(), mode: 'yolo' }), { HOME: home })
    expect(bad.code).toBe(1)
    expect(JSON.parse(bad.out).text).toContain('mode')
  })

  describe('a plan step from Claude Code, whose call carries no mode: its session\'s transcript says it', () => {
    const stepFrom = async (mode: string | null) => {
      const root = repo()
      const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-home-')))
      fleetWith(home, 8)
      if (mode !== null) {
        const dir = join(home, '.claude/projects', root.replace(/[^A-Za-z0-9]/g, '-'))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'sess-a.jsonl'), JSON.stringify({ type: 'permission-mode', permissionMode: mode, sessionId: 'sess-a' }) + '\n')
      }
      const tmux = fakeTmux()
      const r = await asked(root, home, step, {}, tmux.env)
      return { r, started: tmux.calls().some(c => c[0] === 'new-window') }
    }

    test('under auto or bypassPermissions the agent is started and the answer is the task', async () => {
      for (const mode of ['auto', 'bypassPermissions']) {
        const { r, started } = await stepFrom(mode)
        expect(r.answer.ok).toBe(true)
        expect(Object.keys(r.answer.assigned!)).toEqual(['task'])
        expect(started).toBe(true)
      }
    })

    test('under a mode that asks, or with no transcript, the spawn waits for the person and nothing is started', async () => {
      for (const mode of ['acceptEdits', 'default', 'plan', null]) {
        const { r, started } = await stepFrom(mode)
        expect(Object.keys(r.answer.assigned!)).toEqual(['task', 'spawn'])
        expect(started).toBe(false)
      }
    })
  })

  test('a step that lacks its parts, or a caller who is not named, is refused with exit 1 and nothing changed', async () => {
    const root = repo()
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-home-')))
    for (const bad of [{ ...step, brief: 3 }, { plan: 'p', id: 'x' }, 'no']) {
      const b = await run(JSON.stringify({ assign: bad, who: who('sess-a'), cwd: root }), { HOME: home })
      expect(b.code).toBe(1)
      expect(JSON.parse(b.out).text).toContain('Nothing was changed')
    }
    const c = await run(JSON.stringify({ assign: step, cwd: root }), { HOME: home })
    expect(c.code).toBe(1)
  })
})

describe('pace-board closes the task of a step', () => {
  /** The board of a repo with the task of a step delegated by sess-a, held by another agent, reported in review */
  function reported(): { root: string; task: string } {
    const root = repo()
    const at = Date.now()
    const up = (change: Parameters<typeof updateBoard>[1]) => { const r = updateBoard(root, change); if (!r.ok) throw new Error(r.error) }
    const info = (role: string, session: string) => ({ host: 'claude', template: null, role, provider: 'claude', pane: null, session, worktree: root, branch: null, capabilities: [], parent: null })
    up(b => board.heartbeat(b, { at, agent: 'a-claude-1', info: info('main', 'sess-a') }))
    up(b => board.delegate(b, { at, from: 'a-claude-1', title: 'Draw the band', brief: 'b', role: 'implementer', step: { plan: '.pace/plan.json', id: 'draw' } }))
    const loaded = readBoardStore(root)
    if (loaded.state !== 'ok') throw new Error('the board is ' + loaded.state)
    const task = Object.keys(loaded.value.tasks)[0]!
    up(b => board.heartbeat(b, { at, agent: 'a-claude-2', info: info('implementer', 'sess-b') }))
    up(b => board.claim(b, { at, agent: 'a-claude-2', task }))
    up(b => board.report(b, { at, agent: 'a-claude-2', task, state: 'review', result: { summary: 'drew it', evidence: 'ran it', commit: null, artifacts: [] } }))
    return { root, task }
  }
  const closed = async (cwd: string, close: object, who = 'sess-a') => {
    const r = await run(JSON.stringify({ close, who: { host: 'claude', provider: 'claude', session: who, pane: null }, cwd }))
    return { code: r.code, answer: JSON.parse(r.out.trim()) as { ok: boolean; text: string } }
  }

  test('the session that delegated it closes the task as done: the answer says so, and the board has it', async () => {
    const { root, task } = reported()
    const r = await closed(root, { task })
    expect(r.code).toBe(0)
    expect(r.answer).toEqual({ ok: true, text: 'The task ' + task + ' is done.' })
    const loaded = readBoardStore(root)
    expect(loaded.state === 'ok' && loaded.value.tasks[task]!.state).toBe('done')
  })

  test('another session is refused in the answer, with the reason, and the task stays in review; a call that lacks its task or who is refused with exit 1', async () => {
    const { root, task } = reported()
    const r = await closed(root, { task }, 'sess-b')
    expect(r.answer.ok).toBe(false)
    expect(r.answer.text).toContain('could not be closed')
    const loaded = readBoardStore(root)
    expect(loaded.state === 'ok' && loaded.value.tasks[task]!.state).toBe('review')
    for (const bad of [{}, { task: 3 }, 'no']) {
      const b = await run(JSON.stringify({ close: bad, who: { host: 'claude', provider: 'claude', session: 'sess-a', pane: null }, cwd: root }))
      expect(b.code).toBe(1)
    }
    const nobody = await run(JSON.stringify({ close: { task }, cwd: root }))
    expect(nobody.code).toBe(1)
    expect(JSON.parse(nobody.out).text).toContain('lacks its folder or who closes')
  })
})
