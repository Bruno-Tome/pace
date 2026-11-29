// tmux in one place: every command pace runs in it, built as an argument list (never a shell string, so nothing typed into it is read as shell), the pane
// listing's format and its parse, a pane's `@brnt_agent` option as an agent's status, and the quoting for the one command line tmux itself hands to a shell.
// Pure: a host runs the commands, so a test reads them on made-up values and nothing here touches a session. See ADR 0026 in .agents/decisions/.

import type { PaceFeed } from '../pacing/host.ts'
import type { AgentStatus } from '../view.ts'

/** The pane a session runs in, as tmux says it (`$TMUX_PANE`: `%` and a number); none outside tmux, and none for a value that is not a pane, which another tool's terminal id is not */
/** The tmux server a process runs under: the socket path of `$TMUX` (`/tmp/tmux-501/default,1234,0`); undefined outside tmux, and for a value that is an unexpanded reference */
export const serverOfEnv = (value: string | undefined): string | undefined => { const socket = value?.split(',')[0]; return socket && socket.startsWith('/') ? socket : undefined }
export const paneOfEnv = (value: string | undefined): string | undefined => (value && /^%\d+$/.test(value) ? value : undefined)

/** What `list-panes -F` is asked for, tab-separated: the pane, its folder and title, the options an agent and pace set on it, its window and session, and whether its program ended */
export const PANE_FORMAT = ['#{pane_id}', '#{pane_current_path}', '#{pane_title}', '#{@brnt_agent}', '#{@pace_view}', '#{window_id}', '#{session_name}', '#{pane_dead}'].join('\t')

/** A pane as listed. `dead`: its program ended and tmux kept the pane (`remain-on-exit`): no agent runs in it and no view is open there */
export type Pane = { id: string; cwd: string; title: string; agent: string; view: string; window: string; session: string; dead: boolean }

export const listPanesCommand = (): string[] => ['tmux', 'list-panes', '-a', '-F', PANE_FORMAT]

/** The panes in `list-panes`'s output, each once: a window linked into two sessions lists its panes twice; a line that names no pane is skipped */
export function parsePanes(stdout: string): Pane[] {
  const seen = new Set<string>()
  const out: Pane[] = []
  for (const l of stdout.split('\n')) {
    const [id = '', cwd = '', title = '', agent = '', view = '', window = '', session = '', dead = ''] = l.split('\t')
    if (!id.startsWith('%') || seen.has(id)) continue
    seen.add(id)
    out.push({ id, cwd, title, agent, view, window, session, dead: dead === '1' })
  }
  return out
}

/** A split of the pane it is run in (or `beside`): `right` is side by side, `down` one above the other; `print` answers with the new pane's id */
export function splitCommand(o: { direction: 'right' | 'down'; run: string; size?: string; beside?: string; detached?: boolean; print?: boolean }): string[] {
  return [
    'tmux', 'split-window', o.direction === 'right' ? '-h' : '-v', ...(o.detached ? ['-d'] : []), ...(o.size ? ['-l', o.size] : []),
    ...(o.beside ? ['-t', o.beside] : []), ...(o.print ? ['-P', '-F', '#{pane_id}'] : []), o.run,
  ]
}

/** A new window, named, in a folder, running a program with its arguments as arguments of its own: what is handed to the program is never a shell's to read */
export function windowCommand(o: { name: string; cwd: string; argv: readonly string[]; detached?: boolean; print?: boolean; session?: string }): string[] {
  return ['tmux', 'new-window', ...(o.detached ? ['-d'] : []), ...(o.session ? ['-t', o.session + ':'] : []), '-n', o.name, '-c', o.cwd, ...(o.print ? ['-P', '-F', '#{pane_id}'] : []), ...o.argv]
}

export const setOptionCommand = (pane: string, name: string, value: string): string[] => ['tmux', 'set-option', '-p', '-t', pane, name, value]

/** Focusing a pane: its window selected, the pane in it, and the client brought there */
export const focusCommands = (pane: string): string[][] => [
  ['tmux', 'select-window', '-t', pane],
  ['tmux', 'select-pane', '-t', pane],
  ['tmux', 'switch-client', '-t', pane],
]

/** The pane option a view's pane carries: the key of what it shows (`splitKeyOf` in core/view/viewspec.ts), so the next /pace finds it */
export const VIEW_OPTION = '@pace_view'

/** The pane already showing the view with `key`: the first live one listed whose `@pace_view` is that key; none where no pane is, and none for an empty key */
export const viewPaneOf = (panes: readonly Pane[], key: string): Pane | undefined => (key ? panes.find(p => !p.dead && p.view === key) : undefined)

/** Succeeds while the pane is there */
export const paneExistsCommand = (pane: string): string[] => ['tmux', 'display-message', '-p', '-t', pane, '#{pane_id}']
export const killPaneCommand = (pane: string): string[] => ['tmux', 'kill-pane', '-t', pane]

/** A word for a shell, single-quoted: nothing in it is read as shell */
export const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** A word for a shell as plainly as it can be written: bare when nothing in it is special, quoted when something is */
export const shellWord = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : shellQuote(s))

/** The command line tmux hands its shell (a split's `run`), every word quoted */
export const commandLine = (argv: readonly string[]): string => argv.map(shellQuote).join(' ')

const STATES: readonly AgentStatus[] = ['working', 'blocked', 'done', 'idle']

/**
 * What an agent says of itself in its pane's `@brnt_agent` option: `key=value` pairs joined by `:` (`state=done:app=claude-code:pid=2408:host=…`). The state, the
 * app and the pid are read; any other key, a state pace does not draw, a pid that is no number and a word with no `=` are ignored, and the host is never kept.
 */
export function agentOptionOf(value: string): { state?: AgentStatus; app?: string; pid?: number } {
  const out: { state?: AgentStatus; app?: string; pid?: number } = {}
  for (const pair of value.split(':')) {
    const at = pair.indexOf('=')
    if (at <= 0) continue
    const key = pair.slice(0, at)
    const v = pair.slice(at + 1)
    if (key === 'state' && STATES.includes(v as AgentStatus)) out.state = v as AgentStatus
    else if (key === 'app' && v) out.app = v
    else if (key === 'pid' && /^\d+$/.test(v)) out.pid = Number(v)
  }
  return out
}

/** How long after its last prompt or reply an agent is still taken to be working, when only its feed says */
const WORKING_FOR = 2 * 60_000

/**
 * An agent's status: what its pane says, else what its own feed implies (the newest of the pane's feeds): working while a prompt or a reply is under two
 * minutes old, idle after. None where the pane says nothing and no feed is the pane's.
 */
export function agentStatusOf(pane: Pane, feeds: readonly PaceFeed[], now: number): AgentStatus | undefined {
  const said = agentOptionOf(pane.agent).state
  if (said) return said
  const feed = feeds.filter(f => f.terminal === pane.id).reduce<PaceFeed | undefined>((a, b) => (a && a.at >= b.at ? a : b), undefined)
  if (!feed) return undefined
  const last = Math.max(0, ...feed.snapshot.prompts, ...(feed.snapshot.spend ?? []).map(s => s.t))
  return last > 0 && now - last < WORKING_FOR ? 'working' : 'idle'
}