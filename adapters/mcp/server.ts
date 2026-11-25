// The MCP server's protocol (bin/pace-mcp.ts runs it on stdio): JSON-RPC 2.0 lines, `initialize`, `tools/list` and `tools/call` over the seven tools of
// core/tools.ts and the board's seven (a board call goes through `serve`), written out here rather than taken from an SDK, as adapters/acp/ writes ACP. A call is read by `callOf`, answered by stepping the run the
// host last stored (adapters/mcp/state.ts) and queued for the host's runner, which carries out what the step asks. Pure over its ports: it runs everywhere.

import type { HostMode } from '../../core/spawn.ts'
import { BOARD_TOOLS, boardCallOf, callOf, isBoardTool, NO_RUN, step, TOOLS, type BoardToolCall, type RunEvent, type ToolResult } from '../../core/api.ts'
import { enqueue, seenRun, type Files } from './state.ts'

export type Rpc = { jsonrpc: '2.0'; id?: number | string | null; method?: string; params?: any; result?: unknown; error?: { code: number; message: string } }

export const MCP_VERSION = '2025-03-26'

const reply = (id: Rpc['id'], result: unknown): Rpc => ({ jsonrpc: '2.0', id: id ?? null, result })
const fail = (id: Rpc['id'], code: number, message: string): Rpc => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
const asContent = (r: ToolResult) => ({ content: [{ type: 'text', text: r.text }], isError: !r.ok })

/** What a tool call answers, and queues for the host when it moved the run */
export function callTool(files: Files, dir: string, key: string, name: string, input: unknown, now: number): ToolResult {
  const c = callOf(name, input ?? {})
  if ('result' in c) return c.result
  const seen = seenRun(files, dir, key)
  if (!seen) return NO_RUN
  const event: RunEvent = { at: now, kind: 'tool', call: c.call, steps: seen.steps, ...(seen.ticks !== undefined ? { ticks: seen.ticks } : {}), ...(seen.refused ? { refused: seen.refused } : {}) }
  const out = step(seen.run, event, seen.room)
  enqueue(files, dir, key, event)
  const answer = out.effects.find(e => e.kind === 'answer')
  return answer && answer.kind === 'answer' ? answer.result : { ok: true, text: 'Done.' }
}

/** Who calls a board tool: its host and provider, its session id (none for a host that names none) and its tmux pane (none outside tmux) */
export type Session = { host: string; provider: string; session: string | null; pane: string | null }

/** Who calls and from where, as the board needs it (adapters/mcp/session.ts reads it from the environment) */
export type At = { session: Session; cwd: string; mode?: HostMode }

/** What answers a board call for a session in a folder: on a Node host, adapters/board-port.ts's callBoard, given by the bin so that this module stays free of Node and its tests run in the engine too */
export type BoardCall = (call: BoardToolCall, session: Session, cwd: string, now: number, mode?: HostMode) => Promise<ToolResult>

/** One message in, the reply out (none for a notification): a board call is answered on the repo's board before any run file is looked for, since a board works with no run on; the rest is `handle` */
export async function serve(files: Files, dir: string, key: string, line: string, now: number, at: At, board: BoardCall): Promise<Rpc | undefined> {
  let m: Rpc | undefined
  try { m = JSON.parse(line) as Rpc } catch { /* handle answers the parse error */ }
  const name = m?.method === 'tools/call' ? m.params?.name : undefined
  if (m?.id === undefined || typeof name !== 'string' || !isBoardTool(name)) return handle(files, dir, key, line, now)
  const c = boardCallOf(name, m.params.arguments ?? {})
  return reply(m.id, asContent('result' in c ? c.result : await board(c.call, at.session, at.cwd, now, at.mode)))
}

/** One message in, the reply out (none for a notification) */
export function handle(files: Files, dir: string, key: string, line: string, now: number): Rpc | undefined {
  let m: Rpc
  try { m = JSON.parse(line) as Rpc } catch { return fail(null, -32700, 'Parse error') }
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') return m && m.id !== undefined && (m.result !== undefined || m.error) ? undefined : fail(m?.id, -32600, 'Invalid request')
  const isCall = m.id !== undefined
  switch (m.method) {
    case 'initialize': return reply(m.id, { protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'pace', version: '1' } })
    case 'ping': return isCall ? reply(m.id, {}) : undefined
    case 'tools/list': return reply(m.id, { tools: [...TOOLS, ...BOARD_TOOLS].map(t => ({ name: t.name, description: t.description, inputSchema: t.input })) })
    case 'tools/call': {
      if (typeof m.params?.name !== 'string') return fail(m.id, -32602, 'tools/call needs a name')
      return reply(m.id, asContent(callTool(files, dir, key, m.params.name, m.params.arguments, now)))
    }
    default: return isCall ? fail(m.id, -32601, 'Method not found: ' + m.method) : undefined
  }
}
