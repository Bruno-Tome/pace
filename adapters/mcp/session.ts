// What pace-mcp knows of who calls it: its environment, read as the session its board calls are made as. The host's adapter sets PACE_HOST, PACE_PROVIDER, PACE_SESSION and
// PACE_CWD where it knows them (bin/pace-acp.ts does); a config a person wrote (Codex, Hermes) names only PACE_MCP_KEY, so the host comes from the key and the rest from defaults.
// The pane is TMUX_PANE, which the agent's process hands to the server it starts.

import type { PaceFeed } from '../../core/host.ts'
import { hookModeOf, hostModeOf } from '../../core/spawn.ts'
import type { At } from './server.ts'

/**
 * The environment without a value that is a reference no one expanded. Hermes expands `${VAR}` in an entry's env, and where the variable is unset it hands the server the text itself:
 * a `TMUX` that reads `${TMUX}` would make the server think it is inside a tmux, and ask one by that name. Only a value that is one whole reference counts.
 */
export function liveEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v === undefined || !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v)))
}

/** The session a pace-mcp process serves and the folder it is in, from its environment (empty values count as unset) */
export function atOf(given: Readonly<Record<string, string | undefined>>, cwd: string, feed?: Pick<PaceFeed, 'permission'> | null): At {
  const env = liveEnv(given)
  const key = env.PACE_MCP_KEY || ''
  const host = env.PACE_HOST || (key === 'codex' || key === 'hermes' ? key : key.startsWith('acp-') ? 'acp' : 'mcp')
  // What the host's hook told of the session (the feed of the Codex in this pane) is the harness's mode, and when there is a word of it that word is all there is: one pace does not know is no mode, and
  // not the typed one. Where there is none, PACE_PERMISSION is the word a person typed in the entry (Codex's approval policy), which hostModeOf reads where it means a mode; unset or meaningless, the mode is not told.
  // The session is not taken from the feed: the board matches a caller by its session before its pane, and a Codex restarted in the same pane would be a second agent beside the first
  const mode = host === 'codex' && feed?.permission ? hookModeOf(host, feed.permission) : hostModeOf(host, env.PACE_PERMISSION || undefined)
  return { session: { host, provider: env.PACE_PROVIDER || host, session: env.PACE_SESSION || null, pane: env.TMUX_PANE || null }, cwd: env.PACE_CWD || cwd, ...(mode === 'unknown' ? {} : { mode }) }
}
