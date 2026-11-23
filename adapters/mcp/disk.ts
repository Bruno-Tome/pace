// The files of the MCP server's folder on disk (adapters/mcp/state.ts's `Files` port), for the Node processes that share a run with bin/pace-mcp.ts.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type { Files } from './state.ts'

export const diskFiles: Files = {
  read: p => { try { return readFileSync(p, 'utf8') } catch { return undefined } },
  write: (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t) },
  append: (p, t) => { mkdirSync(dirname(p), { recursive: true }); appendFileSync(p, t) },
}
