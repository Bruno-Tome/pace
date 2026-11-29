// The hosts as data (the audit's refactor): what differs between Claude Code, Codex, pi, ACP, Hermes and Antigravity is a row of this table, so no
// file compares a host's kind or provider to a word and a new host is a row, not a branch in six files (testing/hosts.node-test.ts holds that). Pure.
// Each row is only what pace asks of a host: how its permission setting reads (ADR 0031), what an argv for it carries to run without asking or to be held to
// asking, whether it can be started with a first prompt and how its gear goes on the command line, and a few facts the adapters used to test by name.

import type { PaceProvider } from './host.ts'

/** How the harness the requester runs in answers a request for an agent: `auto` approves, `ask` asks the person, `unknown` (a host that cannot say) asks */
export type HostMode = 'auto' | 'ask' | 'unknown'

type Flag = { text: string; value: string }

/** The value a flag has in an argv, as `--flag value` or `--flag=value`, with the words it was written in */
function flagValue(argv: readonly string[], names: readonly string[]): Flag | null {
  for (const [i, a] of argv.entries()) {
    for (const n of names) {
      if (a === n && argv[i + 1] !== undefined) return { text: a + ' ' + argv[i + 1], value: argv[i + 1]! }
      if (a.startsWith(n + '=')) return { text: a, value: a.slice(n.length + 1) }
    }
  }
  return null
}

/** Codex's approval policy set as a config value: `-c approval_policy="never"`, a TOML literal `'never'`, `--config=approval_policy=never` or `-capproval_policy=never` */
function codexPolicy(argv: readonly string[]): Flag | null {
  for (const [i, a] of argv.entries()) {
    const text = a === '-c' || a === '--config' ? (argv[i + 1] === undefined ? undefined : a + ' ' + argv[i + 1]) : a
    const v = a === '-c' || a === '--config' ? argv[i + 1] : a.startsWith('--config=') ? a.slice(9) : a.startsWith('-c') ? a.slice(2) : undefined
    const m = v === undefined ? null : /^approval_policy\s*=\s*(.*?)\s*$/.exec(v)
    if (m && text !== undefined) return { text, value: m[1]!.replace(/^(["'])(.*)\1$/, '$2') }
  }
  return null
}

/** Claude Code's permission mode: `bypassPermissions` and `auto` run without asking, the rest ask */
const claudeMode = (s: string | undefined): HostMode =>
  s === 'bypassPermissions' || s === 'auto' ? 'auto' : s === 'default' || s === 'acceptEdits' || s === 'plan' || s === 'dontAsk' ? 'ask' : 'unknown'

export type HostRow = {
  /** The mode of the harness from the host's own setting; a setting not known is `unknown` */
  mode(setting: string | undefined): HostMode
  /** The mode from what the host's hook says of the session (a feed's `permission`), where it says it in words of its own; none: the hook says nothing of it */
  hookMode?(word: string | undefined): HostMode
  /** What in the host's argv runs the agent without asking: a flag that skips the prompts, or a mode that does (settled against the hosts' documentation and the live trial, ADR 0031) */
  loosening(argv: readonly string[]): string | null
  /** The flags that hold an agent to asking, when the argv does not already say how it asks; null for a host that has no way to */
  askFlags(argv: readonly string[]): string[] | null
  /** Whether an agent can be started with its first prompt as the last element of the argv */
  firstPrompt: boolean
  /** The flags that set the model and the effort of a started agent (an effort the host has no flag for is left out) */
  gear(model: string | null, effort: string | null): string[]
  /** Whether the host is a provider of quota and a feed's host names it (a feed's host is a provider's name for these) */
  provider: boolean
  /** Whether Claude's ladder (its light and mid models for subagents, and the push level) is the one the provider climbs */
  subLadder?: true
  /** Whether the host's feed carries the tmux pane its session runs in */
  feedPane?: true
  /** Whether the host's permission mode can be read from its session's transcript where its hook said none */
  transcriptMode?: true
  /** Whether its server needs a CSRF token made for it */
  csrfToken?: true
  /** What its agent is called in what pace says, where it has a name of its own */
  agentName?: string
}

const none = { loosening: () => null, askFlags: () => null } as const

export const HOSTS: Record<string, HostRow> = {
  claude: {
    mode: claudeMode,
    loosening: argv => {
      const skip = ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions'].find(f => argv.includes(f))
      if (skip) return skip
      const mode = flagValue(argv, ['--permission-mode'])
      return mode && ['bypassPermissions', 'auto', 'acceptEdits'].includes(mode.value) ? mode.text : null
    },
    askFlags: argv => (flagValue(argv, ['--permission-mode']) ? [] : ['--permission-mode', 'default']),
    firstPrompt: true,
    gear: (model, effort) => [...(model !== null ? ['--model', model] : []), ...(effort !== null ? ['--effort', effort] : [])],
    provider: true, subLadder: true, transcriptMode: true,
  },
  codex: {
    mode: s => (s === 'never' ? 'auto' : s === 'untrusted' || s === 'on-request' || s === 'on-failure' ? 'ask' : 'unknown'),
    // Codex's hook puts its policy in the payload as `permission_mode` in Claude Code's words (`default` under on-request, `bypassPermissions` under never, seen in a live trial)
    hookMode: claudeMode,
    loosening: argv => {
      const skip = ['--dangerously-bypass-approvals-and-sandbox', '--yolo', '--full-auto'].find(f => argv.includes(f))
      if (skip) return skip
      const policy = flagValue(argv, ['-a', '--ask-for-approval']) ?? codexPolicy(argv)
      return policy && policy.value === 'never' ? policy.text : null
    },
    askFlags: argv => (flagValue(argv, ['-a', '--ask-for-approval']) ?? codexPolicy(argv) ? [] : ['--ask-for-approval', 'on-request']),
    firstPrompt: true,
    gear: (model, effort) => [...(model !== null ? ['-m', model] : []), ...(effort !== null ? ['-c', 'model_reasoning_effort="' + effort + '"'] : [])],
    provider: true, feedPane: true,
  },
  pi: { mode: () => 'unknown', ...none, firstPrompt: true, gear: model => (model !== null ? ['--model', model] : []), provider: false },
  acp: { mode: () => 'unknown', ...none, firstPrompt: false, gear: model => (model !== null ? ['--model', model] : []), provider: false },
  hermes: { mode: () => 'unknown', ...none, firstPrompt: false, gear: model => (model !== null ? ['--model', model] : []), provider: false },
  antigravity: { mode: () => 'unknown', ...none, firstPrompt: false, gear: model => (model !== null ? ['--model', model] : []), provider: true, csrfToken: true, agentName: 'Antigravity' },
}

/** The mode of the harness as its host says it from its own setting (Claude Code's permission mode, Codex's approval policy); a host with none to read, and a setting not known, is `unknown`, which asks the person */
export const hostModeOf = (host: string, setting: string | undefined): HostMode => HOSTS[host]?.mode(setting) ?? 'unknown'

/** The mode as the host's hook says it of the session (a feed's `permission`), which is more than the word a person typed in a config; a host whose hook says nothing of it, and a word not known, is `unknown`, which asks */
export const hookModeOf = (host: string, word: string | undefined): HostMode => HOSTS[host]?.hookMode?.(word) ?? 'unknown'

/** The mode of a session's harness: what its hook said where the host's hook says it in words, else the host's own setting */
export const modeOfSession = (host: string, hookWord: string | undefined, setting: string | undefined): HostMode =>
  hookWord && HOSTS[host]?.hookMode ? hookModeOf(host, hookWord) : hostModeOf(host, setting)

/** Whether a feed is the host's own: the one the host's adapters read for its sessions */
export const ownsFeed = (host: string, feed: { host: string }): boolean => feed.host === host

/** The provider a feed's host names, or none for a host that is no provider of quota */
export const providerOfHost = (host: string): PaceProvider | null => (HOSTS[host]?.provider ? (host as PaceProvider) : null)

/** What the host's own argv carries that runs without asking; and the flags that hold it to asking (null: it has no way) */
export const loosening = (host: string, argv: readonly string[]): string | null => HOSTS[host]?.loosening(argv) ?? null
export const askFlags = (host: string, argv: readonly string[]): string[] | null => HOSTS[host]?.askFlags(argv) ?? null

/** Whether a provider climbs Claude's ladder of subagent models and push level */
export const hasSubLadder = (provider: string): boolean => HOSTS[provider]?.subLadder === true
/** Whether a host's feed carries its tmux pane */
export const feedHasPane = (host: string): boolean => HOSTS[host]?.feedPane === true
/** Whether a host's mode can be read from its session's transcript */
export const readsTranscriptMode = (host: string): boolean => HOSTS[host]?.transcriptMode === true
/** Whether a provider's server needs a CSRF token made for it */
export const needsCsrfToken = (provider: string): boolean => HOSTS[provider]?.csrfToken === true
/** What a host's agent is called in what pace says */
export const agentNameOf = (host: string): string => HOSTS[host]?.agentName ?? `this ${host} agent`
