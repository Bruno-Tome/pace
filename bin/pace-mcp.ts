#!/usr/bin/env node
// pace's tools as an MCP server on stdio, for the hosts that cannot register tools themselves (ACP agents, Codex, Hermes). `pace-mcp` takes its session
// from PACE_MCP_KEY and its folder from PACE_MCP_DIR (default ~/.local/state/pace/mcp); the host's process keeps the run file there and reads what this
// server queues (adapters/mcp/state.ts). Nothing is written but that inbox, and nothing leaves the machine.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

import { callBoard } from '../adapters/board-port.ts'
import { nodeReapPort } from '../adapters/reap.ts'
import { serve } from '../adapters/mcp/server.ts'
import { feedOfPane } from '../adapters/log.ts'
import { atOf, liveEnv } from '../adapters/mcp/session.ts'
import { diskFiles as files } from '../adapters/mcp/disk.ts'
import { feedHasPane } from '../core/api.ts'

// A reference the host did not expand (Hermes hands the text `${TMUX}` over where the variable is unset) is not a value: the tmux this server runs, and the reaping that asks one, read process.env
const live = liveEnv(process.env)
for (const k of Object.keys(process.env)) if (!(k in live)) delete process.env[k]

const dir = process.env.PACE_MCP_DIR || join(homedir(), '.local/state/pace/mcp')
const key = process.env.PACE_MCP_KEY || 'default'
// Who calls: the environment, and for a Codex what its hook keeps in the feed of its pane (the policy it runs under, which Codex does not hand the server), looked at each call: it changes with /approvals
const atNow = () => {
  const here = atOf(process.env, process.cwd())
  const pane = feedHasPane(here.session.host) ? here.session.pane : null
  return pane ? atOf(process.env, process.cwd(), feedOfPane(homedir(), 'codex', pane, Date.now())) : here
}

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return
  void serve(files, dir, key, line, Date.now(), atNow(), (call, who, cwd, now, mode) => callBoard(call, who, cwd, now, { ...(mode ? { mode } : {}), reap: nodeReapPort() })).then(out => { if (out) process.stdout.write(JSON.stringify(out) + '\n') })
})
