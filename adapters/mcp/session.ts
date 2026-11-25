// What pace-mcp knows of who calls it: its environment, read as the session its board calls are made as. The host's adapter sets PACE_HOST, PACE_PROVIDER, PACE_SESSION and
// PACE_CWD where it knows them (bin/pace-acp.ts does); a config a person wrote (Codex, Hermes) names only PACE_MCP_KEY, so the host comes from the key and the rest from defaults.
// The pane is TMUX_PANE, which the agent's process hands to the server it starts.

import { hostModeOf } from '../../core/spawn.ts'
import type { At } from './server.ts'

/** The session a pace-mcp process serves and the folder it is in, from its environment (empty values count as unset) */
export function atOf(env: Readonly<Record<string, string | undefined>>, cwd: string): At {
  const key = env.PACE_MCP_KEY || ''
  const host = env.PACE_HOST || (key === 'codex' || key === 'hermes' ? key : key.startsWith('acp-') ? 'acp' : 'mcp')
  // PACE_PERMISSION is the host's own setting (Codex's approval policy), which hostModeOf reads where it means a mode; unset or meaningless, the mode is not told
  const mode = hostModeOf(host, env.PACE_PERMISSION || undefined)
  return { session: { host, provider: env.PACE_PROVIDER || host, session: env.PACE_SESSION || null, pane: env.TMUX_PANE || null }, cwd: env.PACE_CWD || cwd, ...(mode === 'unknown' ? {} : { mode }) }
}
