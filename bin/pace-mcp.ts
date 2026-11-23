#!/usr/bin/env node
// pace's tools as an MCP server on stdio, for the hosts that cannot register tools themselves (ACP agents, Codex, Hermes). `pace-mcp` takes its session
// from PACE_MCP_KEY and its folder from PACE_MCP_DIR (default ~/.local/state/pace/mcp); the host's process keeps the run file there and reads what this
// server queues (adapters/mcp/state.ts). Nothing is written but that inbox, and nothing leaves the machine.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

import { handle } from '../adapters/mcp/server.ts'
import type { Files } from '../adapters/mcp/state.ts'

const dir = process.env.PACE_MCP_DIR || join(homedir(), '.local/state/pace/mcp')
const key = process.env.PACE_MCP_KEY || 'default'

const files: Files = {
  read: p => { try { return readFileSync(p, 'utf8') } catch { return undefined } },
  write: (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t) },
  append: (p, t) => { mkdirSync(dirname(p), { recursive: true }); appendFileSync(p, t) },
}

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return
  const out = handle(files, dir, key, line, Date.now())
  if (out) process.stdout.write(JSON.stringify(out) + '\n')
})
