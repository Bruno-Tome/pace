// The MCP server's protocol (bin/pace-mcp.ts runs it on stdio): JSON-RPC 2.0 lines, `initialize`, `tools/list` and `tools/call` over the seven tools of
// core/tools.ts, written out here rather than taken from an SDK, as adapters/acp/ writes ACP. A call is read by `callOf`, answered by stepping the run the
// host last stored (adapters/mcp/state.ts) and queued for the host's runner, which carries out what the step asks. Pure over its ports: it runs everywhere.

import { callOf, NO_RUN, step, TOOLS, type RunEvent, type ToolResult } from '../../core/api.ts'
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

/** One message in, the reply out (none for a notification) */
export function handle(files: Files, dir: string, key: string, line: string, now: number): Rpc | undefined {
  let m: Rpc
  try { m = JSON.parse(line) as Rpc } catch { return fail(null, -32700, 'Parse error') }
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') return m && m.id !== undefined && (m.result !== undefined || m.error) ? undefined : fail(m?.id, -32600, 'Invalid request')
  const isCall = m.id !== undefined
  switch (m.method) {
    case 'initialize': return reply(m.id, { protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'pace', version: '1' } })
    case 'ping': return isCall ? reply(m.id, {}) : undefined
    case 'tools/list': return reply(m.id, { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.input })) })
    case 'tools/call': {
      if (typeof m.params?.name !== 'string') return fail(m.id, -32602, 'tools/call needs a name')
      return reply(m.id, asContent(callTool(files, dir, key, m.params.name, m.params.arguments, now)))
    }
    default: return isCall ? fail(m.id, -32601, 'Method not found: ' + m.method) : undefined
  }
}
