import { mock } from 'claude-code/testing'

export const NOW = Date.UTC(2026, 9, 17, 12, 0, 0)
export const H = 3600_000
export const iso = (ms: number) => new Date(ms).toISOString()

// 5-hour: 60% used with 60% of the window gone; the Fable week comes from the usage endpoint
export const LIMITS = [
  { kind: 'five_hour', percentUsed: 60, resetsAt: iso(NOW + 2 * H) },
  { kind: 'seven_day', percentUsed: 30, resetsAt: iso(NOW + 3 * 24 * H) },
]
export const USAGE = {
  limits: [
    { kind: 'session', percent: 60, resets_at: iso(NOW + 2 * H) },
    { kind: 'weekly_scoped', percent: 68, resets_at: iso(NOW + 3 * 24 * H), scope: { model: { display_name: 'Fable' } } },
  ],
}

export function world(on: any, env: Record<string, string> = {}, usage: unknown = USAGE, sessionId: string | (() => string) = 'session-a') {
  const clock = mock.clock(on, { now: NOW })
  const stored: Record<string, unknown> = {}
  const status: (string | undefined)[] = []
  // The session's folder holds the roadmap auto mode works through unless a test says otherwise: a plan that is not there is refused
  const files: Record<string, string> = { '/tmp/ROADMAP.md': '- [ ] a step' }
  on('store.get', (_$: unknown, e: { key: string }) => ({ value: stored[e.key] }))
  on('store.set', (_$: unknown, e: { key: string; value: unknown }) => { stored[e.key] = e.value; return { value: undefined } })
  on('store.delete', (_$: unknown, e: { key: string }) => { delete stored[e.key]; return { value: undefined } })
  on('store.keys', () => ({ value: Object.keys(stored) }))
  on('session.id', () => ({ value: typeof sessionId === 'function' ? sessionId() : sessionId }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { window: 200000 }, rateLimits: LIMITS } }))
  on('session.start', (_$: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.end', () => ({ sessionId: 's' }) as any)
  const submitted: string[] = []
  on('prompt.submit', (_$: unknown, e: { text: string }) => { submitted.push(e.text); return e })
  on('session.measure', (_$: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('classic.PostModelSwitch', () => ({}) as any)
  on('classic.Stop', () => ({}) as any)
  on('session.authorize', () => ({ value: { kind: 'bearer', handle: 'h' } }))
  let fetches = 0
  on('http.fetch', () => (fetches++, { value: { ok: true, status: 200, text: JSON.stringify(usage), headers: {} } }))
  on('env.get', (_$: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/u' : env[e.name] }))
  on('fs.write', (_$: unknown, e: { path: string; text: string }) => { files[e.path] = e.text; return { value: undefined } })
  on('fs.exists', (_$: unknown, e: { path: string }) => ({ value: e.path in files }))
  on('fs.read', (_$: unknown, e: { path: string }) => ({ value: files[e.path] ?? '' }))
  // A folder's entries: the files written under it, one level down
  on('fs.list', (_$: unknown, e: { path: string }) => {
    const prefix = e.path.endsWith('/') ? e.path : `${e.path}/`
    return { value: [...new Set(Object.keys(files).filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length).split('/')[0]!))].map(name => ({ name, kind: 'file' })) }
  })
  const registered: any[] = []
  on('command.register', (_$: unknown, e: { name: string }) => { registered.push(e); return { value: { command: e.name } } })
  const runs: string[][] = []
  /**
   * What a command spawned through `sh -c` (ultra pace's goal check) does: how long it takes in fake time (it prints a
   * dot a minute, where leaving the loop stops it), what it prints and how it ends; or why it cannot start. `stopped`:
   * the loop was left before its end, which kills a real child. `by`: what one command does instead, by its text (the last of its argv)
   */
  const shell = { exitCode: 0, stdout: '', stderr: '', takes: 0, cannotStart: '', stopped: false, by: {} as Record<string, Partial<{ exitCode: number; stdout: string; stderr: string; takes: number }>> }
  /** What `git rev-parse --git-common-dir` answers: none, outside git */
  const git = { commonDir: '', branch: 'main' }
  /** Programs that fail when run: tmux missing, say */
  const failing = new Set<string>()
  /** Milliseconds the clock moves while tmux opens a split: real time, in which timers fire */
  const slow = { split: 0 }
  /** The panes tmux lists, each with the `@pace_view` it carries: made by `split-window` (%7, %8, …), marked by `set-option`, gone by `kill-pane` or a test deleting one */
  const panes = new Map<string, string>()
  let nextPane = 7
  /** What the probes of a wait read: ps's exit code (0 while the process runs, 1 once it is gone), and gh's exit and JSON */
  const probe = { ps: 0, gh: { code: 0, stdout: '[]' } }
  /** What tmux answers: the pane a split made (when it is asked to print it), the listing, whether a pane is there */
  const tmux = (argv: string[]) => {
    const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
    const target = argv[argv.indexOf('-t') + 1] ?? ''
    switch (argv[1]) {
      case 'split-window': {
        const id = `%${nextPane++}`
        panes.set(id, '')
        return ok(argv.includes('-P') ? `${id}\n` : '')
      }
      case 'set-option':
        if (panes.has(target) && argv.at(-2) === '@pace_view') panes.set(target, argv.at(-1)!)
        return ok()
      case 'list-panes': return ok([...panes].map(([id, view]) => [id, '/tmp', '', '', view, '@1', 'main', '0'].join('\t')).join('\n'))
      case 'display-message': return panes.has(target) ? ok(`${target}\n`) : { exitCode: 1, stdout: '', stderr: "can't find pane" }
      case 'kill-pane': panes.delete(target); return ok()
      default: return ok()
    }
  }
  on('process.run', async (_$: unknown, e: { argv: string[] }) => {
    runs.push(e.argv)
    if (e.argv[0] === 'ps') return { value: { exitCode: probe.ps, stdout: '', stderr: '' } }
    if (e.argv[0] === 'gh') return { value: { exitCode: probe.gh.code, stdout: probe.gh.stdout, stderr: '' } }
    if (failing.has(e.argv[0]!)) return { value: { exitCode: 1, stdout: '', stderr: 'not found' } }
    if (e.argv[1] === 'split-window' && slow.split) await clock.advance(slow.split)
    // The branch checked out: what `git symbolic-ref --short HEAD` answers in a repository
    if (e.argv[0] === 'git' && e.argv.includes('symbolic-ref')) return { value: git.commonDir ? { exitCode: 0, stdout: `${git.branch}\n`, stderr: '' } : { exitCode: 128, stdout: '', stderr: 'not a git repository' } }
    if (e.argv[0] === 'git') return { value: git.commonDir ? { exitCode: 0, stdout: `${git.commonDir}\n`, stderr: '' } : { exitCode: 128, stdout: '', stderr: 'not a git repository' } }
    if (e.argv[0] === 'tmux') return { value: tmux(e.argv) }
    return { value: { exitCode: 0, stdout: e.argv[0] === '/usr/bin/which' ? '/opt/node/bin/node\n' : '', stderr: '' } }
  })
  on('process.spawn', async function* (_$: unknown, e: { argv: string[] }) {
    runs.push(e.argv)
    if (e.argv[0] !== 'sh') return { value: { code: 0, signal: null } }
    // A child that cannot start rejects the caller's first pull: a hook denies the call with the reason
    if (shell.cannotStart) return { deny: shell.cannotStart }
    const own = { ...shell, ...shell.by[e.argv.at(-1) ?? ''] }
    let finished = false
    try {
      for (let left = own.takes; left > 0; left -= 60_000) {
        await clock.sleep(Math.min(left, 60_000))
        yield { stream: 'stdout' as const, text: '.' }
      }
      if (own.stdout) yield { stream: 'stdout' as const, text: own.stdout }
      if (own.stderr) yield { stream: 'stderr' as const, text: own.stderr }
      finished = true
      return { value: { code: own.exitCode, signal: null } }
    } finally {
      if (!finished) shell.stopped = true
    }
  })
  const spawns: { prompt: string; description?: string; model?: string }[] = []
  on('agent.spawn', (_$: unknown, e: { prompt: string; description?: string; model?: string }) => {
    spawns.push(e)
    return { model: e.model ?? 'm', agentId: `agent-${spawns.length}` }
  })
  const registeredTools: any[] = []
  on('tool.register', (_$: unknown, e: any) => { registeredTools.push(e); return { value: { tool: `mcp__pace__${e.name}` } } })
  const commands: string[] = []
  on('command.run', { command: 'compact' }, () => { commands.push('compact'); return { text: '' } as any })
  on('command.run', { command: 'clear' }, () => { commands.push('clear'); return { text: '' } as any })
  const notices: string[] = []
  on('ui.notify', (_$: unknown, e: { text: string }) => { notices.push(e.text); return { value: { isSent: true, channel: 'terminal_bell' } } })
  on('turn.start', (_$: unknown, e: unknown) => e as any)
  on('turn.complete', (_$: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' }] }) as any)
  const forks: string[] = []
  on('model.fork', (_$: unknown, e: { prompt: string }) => {
    forks.push(e.prompt)
    return { value: { isAnswered: true, text: 'ok', usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 180_000, cache_creation_input_tokens: 0 } } } as any
  })
  const toasts: string[] = []
  on('ui.toast', (_$: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('ui.status', (_$: unknown, e: { text: string | undefined }) => { status.push(e.text); return { value: undefined } })
  const opens: any[] = []
  on('ui.open', (_$: unknown, e: unknown) => { opens.push(e); return { value: { isPlaced: true } } })
  on('ui.close', () => ({ value: undefined }))
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Box', props: { key: 'native' }, children: [] }) as any)
  return { probe, registeredTools, stored, status, clock, files, opens, runs, failing, shell, git, slow, panes, spawns, commands, forks, toasts, registered, notices, submitted, fetches: () => fetches }
}

/** Every string in a drawn tree, joined: what the terminal shows, without the styling */
export const textOf = (n: any): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf(n.children ?? []) : '')

/** Another plugin that reads `$.pace.snapshot()`, as a mod listing pace under `dependencies` does */
export const READER = {
  name: 'reader',
  register: (on: any) => {
    on('command.run', { command: 'probe' }, async ($: any) => ({ text: JSON.stringify(await $.pace.snapshot()) }))
  },
}
export const paceSnapshot = async (engine: any) => JSON.parse((await engine.command.run({ command: 'probe', args: '' })).text)

export const BAND = { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, scroll: {} }

/** A reply landing: the context it left and the session's rate limits */
export const reply = ($: any, tokens: number) =>
  $.session.measure({ context: { tokens, window: 1_000_000, percent: Math.round(tokens / 10_000) }, rateLimits: LIMITS, changed: ['context'] } as any)

/**
 * A model switch that reports a 5-minute prompt cache. Its timers cross a twelfth of the fake minutes an hour's do, so a
 * test that only needs the cache to near its end (warm mode, a cold cache) runs the clock 4 minutes, not 51: the work of
 * a fake minute is real CPU, and a test that crosses an hour's worth runs past the engine's 5 s limit on a busy machine.
 * The hour's own thresholds are in tests/cache.test.ts.
 */
export const shortCache = ($: any) =>
  $.classic.PostModelSwitch({ from_model: 'a', to_model: 'b', requested_model: null, source: 'command', context_tokens: 0, prompt_cache_warm: true, cache_ttl: '5m', estimated_cache_write_usd: 1, pricing: 'catalog' } as any)

/** A reply that also says what the session has cost so far */
export const pricedReply = ($: any, tokens: number, usd: number) =>
  $.session.measure({ context: { tokens, window: 1_000_000, percent: Math.round(tokens / 10_000) }, rateLimits: LIMITS, cost: { usd }, changed: ['context', 'cost'] } as any)