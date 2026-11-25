// The MCP server's board tools, in a scratch repo: the thirteen tools listed, a board call answered with no run on, a refusal that names the field, one session's
// write read by another's, and the environment of pace-mcp read as a session. `node --test adapters/mcp/board.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../../testing/node.ts'
import { BOARD_TOOLS, TOOLS } from '../../core/api.ts'
import { callBoard } from '../board-port.ts'
import { serve } from './server.ts'
import { atOf, liveEnv } from './session.ts'
import type { Files } from './state.ts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-mcpboard-')))
  git(root, 'init', '-q', '-b', 'trunk')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x')
  return root
}
// No run file anywhere: the files port holds nothing
const none: Files = { read: () => undefined, write: () => {}, append: () => {} }
const rpc = async (at: ReturnType<typeof atOf>, method: string, params?: unknown) => (await serve(none, '/mcp', 'k', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), 1_000_000, at, (c, s, d, n, mode) => callBoard(c, s, d, n, mode ? { mode } : {})))!
const call = async (at: ReturnType<typeof atOf>, name: string, args: unknown): Promise<{ text: string; isError: boolean }> => {
  const r: any = (await rpc(at, 'tools/call', { name, arguments: args })).result
  return { text: r.content[0].text, isError: r.isError }
}

describe('the MCP server and the board', () => {
  test('lists the seven tools and the board\'s seven', async () => {
    const r: any = (await rpc(atOf({}, '/x'), 'tools/list')).result
    expect(r.tools.map((t: any) => t.name)).toEqual([...TOOLS, ...BOARD_TOOLS].map(t => t.name))
    expect(r.tools.length).toBe(14)
  })

  test('a board call with no run file is answered on the board of the repo', async () => {
    const root = repo()
    const at = atOf({ PACE_HOST: 'codex', PACE_SESSION: 's-a' }, root)
    const r = await call(at, 'pace_say', { to: 'all', body: 'hello board' })
    expect(r.isError).toBe(false)
    expect(r.text).not.toContain('No pace run')
    expect((await call(at, 'pace_board', {})).text).toContain('codex')
  })

  test('pace_spawn is answered from the fleet, as on every Node host: a host with no spawn side would say it cannot start agents', async () => {
    const at = atOf({ PACE_HOST: 'codex', PACE_SESSION: 's-a' }, repo())
    const r = await call(at, 'pace_spawn', { use: 'no-such-template-xyz', why: 'x' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('no template no-such-template-xyz')
    expect(r.text).not.toContain('cannot start agents')
  })

  test('a call that fails its schema is refused with the field', async () => {
    const r = await call(atOf({}, repo()), 'pace_say', { to: 'all' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('body')
  })

  test('what session A writes session B reads through pace_inbox', async () => {
    const root = repo()
    const a = atOf({ PACE_HOST: 'codex', PACE_SESSION: 'sess-a' }, root)
    const b = atOf({ PACE_HOST: 'hermes', PACE_SESSION: 'sess-b' }, root)
    await call(b, 'pace_inbox', {})
    expect((await call(a, 'pace_say', { to: 'all', body: 'the schema moved' })).isError).toBe(false)
    expect((await call(b, 'pace_inbox', {})).text).toContain('the schema moved')
  })
})

describe('the environment of pace-mcp as a session', () => {
  test('is its host, provider, session, pane and folder', () => {
    expect(atOf({ PACE_HOST: 'codex', PACE_PROVIDER: 'openai', PACE_SESSION: 's1', TMUX_PANE: '%3', PACE_CWD: '/work' }, '/srv')).toEqual({ session: { host: 'codex', provider: 'openai', session: 's1', pane: '%3' }, cwd: '/work' })
  })

  test('carries the mode of the harness where the host names its own setting and it means one (PACE_PERMISSION)', () => {
    expect(atOf({ PACE_MCP_KEY: 'codex', PACE_PERMISSION: 'never' }, '/srv').mode).toBe('auto')
    expect(atOf({ PACE_MCP_KEY: 'codex', PACE_PERMISSION: 'on-request' }, '/srv').mode).toBe('ask')
    expect('mode' in atOf({ PACE_MCP_KEY: 'codex' }, '/srv')).toBe(false)
    expect('mode' in atOf({ PACE_MCP_KEY: 'hermes', PACE_PERMISSION: 'auto' }, '/srv')).toBe(false)
  })

  test('a value that is an unexpanded reference, as Hermes passes one when the variable is unset, is as if it were not set', () => {
    // Hermes writes TMUX_PANE: "${TMUX_PANE}" in its entry, and outside tmux the server is handed the text itself
    expect(atOf({ PACE_MCP_KEY: 'hermes', TMUX_PANE: '${TMUX_PANE}' }, '/srv').session.pane).toBeNull()
    expect(atOf({ PACE_MCP_KEY: 'hermes', TMUX_PANE: '%4' }, '/srv').session.pane).toBe('%4')
    expect(liveEnv({ TMUX: '${TMUX}', TMUX_PANE: '%4', A: 'a${B}', C: '${C}x', D: '' })).toEqual({ TMUX_PANE: '%4', A: 'a${B}', C: '${C}x', D: '' })
  })

  test('the harness\'s mode of a Codex is what its hook told (its feed), over the word typed in the entry, and the entry\'s word where there is none', () => {
    // Codex starts the server with no word of its policy: the entry\'s PACE_PERMISSION is typed by a person, and the hook\'s payload says what the policy is
    const entry = (word: string) => ({ PACE_MCP_KEY: 'codex', PACE_PERMISSION: word })
    expect(atOf(entry('never'), '/srv', { permission: 'default' }).mode).toBe('ask')
    expect(atOf(entry('on-request'), '/srv', { permission: 'bypassPermissions' }).mode).toBe('auto')
    expect(atOf(entry('never'), '/srv', null).mode).toBe('auto')
    expect(atOf(entry('on-request'), '/srv', {}).mode).toBe('ask')
    // A word pace does not know is not a mode, and is not the typed word either: the person is asked
    expect('mode' in atOf(entry('never'), '/srv', { permission: 'something-new' })).toBe(false)
    // Another host\'s feed says nothing of this one
    expect(atOf({ PACE_MCP_KEY: 'hermes', PACE_PERMISSION: 'never' }, '/srv', { permission: 'bypassPermissions' }).mode).toBeUndefined()
  })

  test('the session is not taken from the feed: the board matches a caller by its session before its pane, and a Codex restarted in the same pane would be a second agent', () => {
    expect(atOf({ PACE_MCP_KEY: 'codex', TMUX_PANE: '%3' }, '/srv', { permission: 'default' }).session).toEqual({ host: 'codex', provider: 'codex', session: null, pane: '%3' })
  })

  test('defaults: the host from the key, the provider from the host, no session, no pane, the server\'s folder', () => {
    expect(atOf({ PACE_MCP_KEY: 'codex' }, '/srv')).toEqual({ session: { host: 'codex', provider: 'codex', session: null, pane: null }, cwd: '/srv' })
    expect(atOf({ PACE_MCP_KEY: 'hermes' }, '/srv').session.host).toBe('hermes')
    expect(atOf({ PACE_MCP_KEY: 'acp-1234' }, '/srv').session.host).toBe('acp')
    expect(atOf({}, '/srv').session.host).toBe('mcp')
    expect(atOf({ PACE_HOST: 'antigravity' }, '/srv').session.provider).toBe('antigravity')
    expect(atOf({ PACE_SESSION: '', PACE_CWD: '', TMUX_PANE: '' }, '/srv')).toEqual({ session: { host: 'mcp', provider: 'mcp', session: null, pane: null }, cwd: '/srv' })
  })
})
