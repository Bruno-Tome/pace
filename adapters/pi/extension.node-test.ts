// The pi extension end to end: pi's events in, the session's feed and the band out, in a scratch home. pi is faked
// by what the extension uses of it. Run by Node: `node --test adapters/pi/extension.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock } from 'node:test'

import { describe, expect, test } from '../../testing/node.ts'
import { feedFile, feedOf } from '../../core/pacing/host.ts'
import { logFile } from '../../core/history/log.ts'
import { fakeTmux } from '../../testing/fake-tmux.ts'
import { shellWords } from '../../testing/shell.ts'
import { sha256Hex } from '../../core/pacing/account.ts'
import { planText, seedRun } from '../../core/plan/planconvert.ts'
import { planFiles, planOf } from '../../testing/planfixture.ts'
import { readRunFile } from '../../core/plan/runfile.ts'
import { sealed } from '../../core/plan/seal.ts'
import { board, boardCallOf, type BoardToolCall } from '../../core/api.ts'
import { callBoard } from '../board-port.ts'
import { readBoardStore, updateBoard } from '../board-store.ts'
import { readFeeds } from '../log.ts'
import { fleetWith, waitingSpawn } from '../../testing/spawn-waiting.ts'
import extension from './extension.ts'

type Handler = (event: unknown, ctx: unknown) => unknown

const PATH = process.env.PATH

/** A pi of the test's own: its handlers, and what the extension drew in its widget and its footer */
function fakePi(o: { oauth?: boolean; provider?: string; cwd?: string } = {}) {
  const handlers = new Map<string, Handler[]>()
  const drawn = { widget: undefined as string[] | undefined, status: undefined as string | undefined, notes: [] as string[], overlay: undefined as string[] | undefined, redraw: (() => []) as () => string[], compacted: 0, sent: [] as string[], models: [] as string[], thinking: [] as string[] }
  // The models pi offers on the sign-in: ChatGPT's two
  const models = [{ provider: 'openai', id: 'gpt-5.6-sol' }, { provider: 'openai', id: 'gpt-5.4-mini' }, { provider: 'anthropic', id: 'claude-opus-5-5' }, { provider: 'anthropic', id: 'claude-sonnet-5-5' }, { provider: 'anthropic', id: 'claude-haiku-5-5' }]
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => unknown }>()
  const tools = new Map<string, { description: string; parameters: unknown; execute: (id: string, params: unknown) => Promise<{ content: { text: string }[] }> }>()
  const ctx = {
    cwd: o.cwd ?? '/work/pace', hasUI: true,
    model: { provider: o.provider ?? 'openai', id: 'gpt-5.6-sol' },
    modelRegistry: { isUsingOAuth: () => o.oauth ?? true, getAvailable: () => models, find: (provider: string, id: string) => models.find(m => m.provider === provider && m.id === id) },
    sessionManager: { getSessionId: () => 'p1' },
    getContextUsage: () => ({ tokens: 9_000, contextWindow: 272_000, percent: 3.3 }),
    compact: () => { drawn.compacted += 1 },
    isIdle: () => true,
    ui: {
      setWidget: (_key: string, lines: string[] | undefined) => { drawn.widget = lines },
      setStatus: (_key: string, text: string | undefined) => { drawn.status = text },
      notify: (text: string) => { drawn.notes.push(text) },
      custom: async (factory: (tui: unknown, theme: unknown, kb: unknown, done: () => void) => { render(width: number): string[] }) => {
        const component = factory({ requestRender: () => {} }, {}, {}, () => {})
        drawn.overlay = component.render(100)
        drawn.redraw = () => (drawn.overlay = component.render(100))
      },
    },
  }
  const pi = {
    on: (name: string, h: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), h]),
    registerCommand: (name: string, c: { handler: (args: string, ctx: unknown) => unknown }) => commands.set(name, c),
    registerTool: (t: { name: string; description: string; parameters: unknown; execute: (id: string, params: unknown) => Promise<{ content: { text: string }[] }> }) => tools.set(t.name, t),
    sendUserMessage: (text: string) => { drawn.sent.push(text) },
    getThinkingLevel: () => 'medium',
    setThinkingLevel: (level: string) => { drawn.thinking.push(level) },
    setModel: async (m: { id: string }) => { drawn.models.push(m.id); ctx.model = { provider: 'openai', id: m.id }; return true },
  }
  // A prompt of the run's goes out a tick after the command's hook returns, as Claude Code's does
  const pace = async (args: string) => { await commands.get('pace')!.handler(args, ctx); await new Promise(r => setTimeout(r, 20)) }
  const fire = async (name: string, event: object = {}) => {
    let out: unknown
    for (const h of handlers.get(name) ?? []) out = (await h({ type: name, ...event }, ctx)) ?? out
    return out
  }
  // What the extension uses of pi, not pi's whole type
  return { pi: pi as unknown as Parameters<typeof extension>[0], fire, drawn, pace, tools }
}

/** A scratch home; with `codex`, a live Codex session's feed in it: the 5-hour window 40% used, a prompt five minutes ago */
function home(codex = false, folder = 'pace-pi-'): string {
  const dir = mkdtempSync(join(tmpdir(), folder))
  const now = Date.now()
  mkdirSync(join(dir, '.local/state/pace/feeds'), { recursive: true })
  if (codex) writeFileSync(join(dir, feedFile('codex', 'c1')), JSON.stringify({
    version: 1, host: 'codex', provider: 'codex', session: 'c1', cwd: '/work/api', at: now,
    snapshot: { samples: [{ at: now - 60_000, quotas: { five_hour: { percent: 40, resetsAt: now + 2 * 3600_000 } } }], prompts: [now - 300_000], cache: null, noCache: true },
  }))
  process.env.HOME = dir
  // Outside tmux, whatever runs the tests: /pace must never reach the real apps
  delete process.env.HC_TERMINAL_ID
  delete process.env.TMUX
  delete process.env.TMUX_PANE
  return dir
}

/** A reply as pi ends it: what it cost, or the error that stopped it */
const reply = (o: { usd?: number; error?: string; cacheRead?: number; text?: string; aborted?: boolean }) => ({
  message: {
    role: 'assistant', content: [{ type: 'text', text: o.text ?? 'Done.' }],
    usage: { input: 500, cacheRead: o.cacheRead ?? 0, cacheWrite: 0, cost: { total: o.usd ?? 0 } },
    stopReason: o.aborted ? 'aborted' : o.error ? 'error' : 'stop', ...(o.error ? { errorMessage: o.error } : {}),
  },
})

/** ChatGPT's answer once a subscription's usage limit is reached, as pi reports it */
const LIMIT = 'Codex error: {"type":"usage_limit_reached","code":"subscription_sharing_usage_limit_exceeded"}'

/** The session's feed as a reader sees it: its quota's history filled in from the log */
const feedIn = (dir: string) => readFeeds(dir, Date.now()).find(f => f.host === 'pi' && f.session === 'p1')!

describe('the pi extension', () => {
  test('stands alone: writes the session\'s feed with its prompts, its spend and its context', async () => {
    const dir = home()
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await fire('input', { text: 'fix the tests', source: 'interactive' })
    await fire('message_end', reply({ usd: 3.2 }))
    const feed = feedIn(dir)
    expect(feed).toMatchObject({ host: 'pi', provider: 'codex', session: 'p1', cwd: '/work/pace', context: { tokens: 9_000, window: 272_000 } })
    expect(feed.snapshot.prompts.length).toBe(1)
    expect(feed.snapshot.spend!.reduce((n, x) => n + x.usd, 0)).toBe(3.2)
    expect(feed.snapshot.samples).toEqual([])
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('writes its prompts and spend to the session\'s log, a line an event, and its feed slim', async () => {
    const dir = home()
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('input', { text: 'fix the tests', source: 'interactive' })
    await fire('message_end', reply({ usd: 3.2 }))
    const disk = feedOf(readFileSync(join(dir, feedFile('pi', 'p1')), 'utf8'))!
    expect(disk.snapshot.prompts).toEqual([])
    expect(disk.snapshot.spend).toBe(undefined)
    const lines = readFileSync(join(dir, logFile('pi', 'p1', Date.now())), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    // The header, the prompt, the reply's cost and its tokens
    expect(lines.map(l => l.p ?? l.usd ?? (l.q ? 'q' : l.tk ? 'tk' : null))).toEqual(['q', 1, 3.2, 'tk'])
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a reply\'s tokens go to the log with the model that answered, under a header naming pi and its folder', async () => {
    const dir = home()
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('input', { text: 'fix the tests', source: 'interactive' })
    await fire('message_end', reply({ usd: 0.5, cacheRead: 9_000 }))
    const lines = readFileSync(join(dir, logFile('pi', 'p1', Date.now())), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(lines[0]).toMatchObject({ h: 'pi', c: '/work/pace' })
    const tk = lines.find(l => l.tk)
    expect(tk.tk).toEqual([500, 0, 9_000, 0, 0])
    expect(typeof tk.m).toBe('string')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('before it knows what a window holds, the band shows the spend; the footer too', async () => {
    home()
    const { pi, fire, drawn } = fakePi()
    extension(pi)
    await fire('input', { text: 'fix the tests', source: 'interactive' })
    await fire('message_end', reply({ usd: 3.2 }))
    expect(drawn.widget!.join('\n')).toContain('$3.20 spent')
    expect(drawn.status).toContain('5h $3.20')
    await fire('session_shutdown', { reason: 'quit' })
    expect(drawn.widget).toBeUndefined()
  })

  test('a usage limit reached teaches it what the window holds, for every pi session after', async () => {
    const dir = home()
    const { pi, fire, drawn } = fakePi()
    extension(pi)
    await fire('input', { text: 'fix the tests', source: 'interactive' })
    await fire('message_end', reply({ usd: 8 }))
    await fire('message_end', reply({ error: LIMIT }))
    expect(JSON.parse(readFileSync(join(dir, '.local/state/pace/pi/codex.json'), 'utf8')).five_hour).toMatchObject({ usd: 8, source: 'limit' })
    expect(drawn.widget!.join('\n')).toContain('~100%')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('on ChatGPT, whose token names no email, joins the one account Codex is signed in with here', async () => {
    const dir = home()
    const now = Date.now()
    writeFileSync(join(dir, feedFile('codex', 'c1')), JSON.stringify({
      version: 1, host: 'codex', provider: 'codex', account: 'aaaa000011112222', session: 'c1', cwd: '/work/api', at: now,
      snapshot: { samples: [], prompts: [], cache: null, noCache: true },
    }))
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    expect(feedIn(dir).account).toBe('aaaa000011112222')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('with two ChatGPT accounts here and none of its own, borrows neither one\'s readings', async () => {
    const dir = home()
    const now = Date.now()
    for (const [session, account, percent] of [['c1', 'aaaa000011112222', 40], ['h1', 'bbbb000011112222', 0]] as const) {
      writeFileSync(join(dir, feedFile('codex', session)), JSON.stringify({
        version: 1, host: 'codex', provider: 'codex', account, session, cwd: '/work/api', at: now,
        snapshot: { samples: [{ at: now - 60_000, quotas: { five_hour: { percent, resetsAt: now + 7200_000 } } }], prompts: [], cache: null, noCache: true },
      }))
    }
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    expect(feedIn(dir).account).toBeUndefined()
    expect(feedIn(dir).snapshot.samples).toEqual([])
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('takes a live Codex session\'s real reading over its own estimate', async () => {
    const dir = home(true)
    const { pi, fire, drawn } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    expect(feedIn(dir).snapshot.samples.map(x => x.quotas.five_hour!.percent)).toEqual([40])
    expect(drawn.status).toContain('40%')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace hide hides the band for every pi session, and /pace show brings it back', async () => {
    const dir = home()
    const { pi, fire, drawn, pace } = fakePi()
    extension(pi)
    await fire('message_end', reply({ usd: 3.2 }))
    await pace('hide')
    expect(drawn.widget).toBeUndefined()
    expect(drawn.notes).toEqual(['Pace band hidden; /pace show brings it back'])
    expect(JSON.parse(readFileSync(join(dir, '.local/state/pace/pi/prefs.json'), 'utf8'))).toMatchObject({ band: false })
    await fire('agent_settled')
    expect(drawn.widget).toBeUndefined()
    await pace('show')
    expect(drawn.widget!.join('\n')).toContain('$3.20 spent')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace outside tmux opens the charts over pi; what it cannot read, it says in a notification', async () => {
    home(true)
    const { pi, fire, drawn, pace } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await pace('')
    expect(drawn.overlay!.join('\n')).toContain('40%')
    await pace('faster')
    expect(drawn.notes.at(-1)).toContain('Unknown argument "faster"')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace split in tmux opens the charts in a split marked with the session\'s key, finds it again, and opens it anew once it is closed', async () => {
    home(true)
    const tmux = fakeTmux()
    Object.assign(process.env, tmux.env, { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%9' })
    try {
      const { pi, fire, drawn, pace } = fakePi()
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      await fire('input', { source: 'interactive' })
      const splits = () => tmux.calls().filter(c => c[0] === 'split-window').length
      await pace('split')
      expect(drawn.notes.at(-1)).toBe('Pace view opened in a tmux split; q there closes it')
      expect(tmux.panes()).toEqual([['%20', 'pane:codex']])
      expect(tmux.calls().find(c => c[0] === 'split-window')!.at(-1)).toContain("'--harness' 'codex'")
      await pace('split')
      expect(drawn.notes.at(-1)).toBe('Pace view is already open in a tmux split')
      expect(splits()).toBe(1)
      expect(tmux.calls().map(c => c.join(' '))).toContain('select-pane -t %20')
      tmux.close('%20')
      await pace('split')
      expect(tmux.panes()).toEqual([['%21', 'pane:codex']])
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      process.env.PATH = PATH
      delete process.env.FAKE_TMUX_DIR
      delete process.env.TMUX
      delete process.env.TMUX_PANE
    }
  })

  test('/pace fleet in tmux opens bin/fleet.ts in a split marked as the fleet', async () => {
    home(true)
    const tmux = fakeTmux()
    Object.assign(process.env, tmux.env, { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%9' })
    try {
      const { pi, fire, pace } = fakePi()
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      await fire('input', { source: 'interactive' })
      await pace('fleet')
      expect(tmux.calls().find(c => c[0] === 'split-window')!.at(-1)).toContain('bin/fleet.ts')
      expect(tmux.panes()).toEqual([['%20', 'panel']])
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      process.env.PATH = PATH
      delete process.env.FAKE_TMUX_DIR
      delete process.env.TMUX
      delete process.env.TMUX_PANE
    }
  })

  test('the feed names the model the session runs on', async () => {
    const dir = home()
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await fire('input', { source: 'interactive' })
    expect(feedIn(dir).model).toBe('gpt-5.6-sol')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('under tmux the feed names the pane the session runs in; a terminal id from another tool is none', async () => {
    const dir = home()
    process.env.TMUX_PANE = '%9'
    process.env.HC_TERMINAL_ID = 't9'
    try {
      const { pi, fire } = fakePi()
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      await fire('input', { source: 'interactive' })
      expect(feedIn(dir).terminal).toBe('%9')
      delete process.env.TMUX_PANE
      await fire('input', { source: 'interactive' })
      expect(feedIn(dir).terminal).toBeUndefined()
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      delete process.env.TMUX_PANE
      delete process.env.HC_TERMINAL_ID
    }
  })

  test('a terminal id from another tool is no surface: /pace draws the charts over pi, and says nothing of a split or a window', async () => {
    home(true)
    const { pi, fire, drawn, pace } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    process.env.HC_TERMINAL_ID = 't9'
    try {
      await pace('pane')
    } finally {
      delete process.env.HC_TERMINAL_ID
    }
    expect(drawn.overlay!.join('\n')).toContain('40%')
    expect(drawn.notes.filter(n => /split|window|opened/i.test(n))).toEqual([])
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace plan in tmux runs as written when the home holds a quote or a space: the path of the plan feed is one argument', async () => {
    const dir = home(true, "pace it's pi ")
    putPlan(dir, { steps: ['one'] })
    const tmux = fakeTmux()
    Object.assign(process.env, tmux.env, { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%9' })
    try {
      const { pi, fire, pace } = fakePi({ cwd: dir })
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      await fire('input', { source: 'interactive' })
      await pace('plan .pace/plan.json')
      const words = shellWords(tmux.calls().find(c => c[0] === 'split-window')!.at(-1)!)
      expect(words.length).toBe(3)
      expect(words[1]!.endsWith('bin/plan-viewer.ts')).toBe(true)
      expect(words[2]!.includes("pace it's pi ") && words[2]!.endsWith('.plan.json')).toBe(true)
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      process.env.PATH = PATH
      delete process.env.FAKE_TMUX_DIR
      delete process.env.TMUX
      delete process.env.TMUX_PANE
    }
  })

  test('a reply that read the cache starts its hour: the cache is in the feed', async () => {
    const dir = home()
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('message_end', reply({ usd: 0.1, cacheRead: 11_500 }))
    expect(feedIn(dir).snapshot.cache).toMatchObject({ tokens: 12_000, window: 272_000, ttl: '1h' })
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('on pace mode compacts a heavy context once its run settles, while its cache is warm', async () => {
    const dir = home()
    mkdirSync(join(dir, '.local/state/pace/pi'), { recursive: true })
    writeFileSync(join(dir, '.local/state/pace/pi/prefs.json'), JSON.stringify({ onPace: true }))
    const { pi, fire, drawn } = fakePi()
    extension(pi)
    // 200k of a 272k window: heavy
    await fire('message_end', reply({ usd: 0.5, cacheRead: 199_500 }))
    await fire('agent_settled')
    expect(drawn.compacted).toBe(1)
    expect(drawn.notes).toContain('pace: compacting a heavy context while its cache is warm')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('says a warning once per window, as Claude Code does', async () => {
    const dir = home(true)
    // The Codex session's 5-hour window at 85%
    const path = join(dir, feedFile('codex', 'c1'))
    writeFileSync(path, readFileSync(path, 'utf8').replace('"percent":40', '"percent":85'))
    const { pi, fire, drawn } = fakePi()
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await fire('agent_settled')
    expect(drawn.notes.filter(n => n.includes('85% used')).length).toBe(1)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a prompt pi sends for an extension is not one of the user\'s', async () => {
    const dir = home()
    const { pi, fire } = fakePi()
    extension(pi)
    await fire('input', { text: 'continue', source: 'extension' })
    expect(feedIn(dir).snapshot.prompts.length).toBe(0)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('on an API key there is no quota to pace: no feed, and nothing drawn', async () => {
    const dir = home()
    const { pi, fire, drawn } = fakePi({ oauth: false })
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    expect(existsSync(join(dir, feedFile('pi', 'p1')))).toBe(false)
    expect(drawn.widget).toBeUndefined()
    await fire('session_shutdown', { reason: 'quit' })
  })
})

/** A plan file in a folder (.pace/plan.json and its run file), `done` of its steps ticked */
function putPlan(dir: string, spec: Parameters<typeof planFiles>[0], done: string[] = []): void {
  mkdirSync(join(dir, '.pace'), { recursive: true })
  for (const [p, text] of Object.entries(planFiles(spec, done))) writeFileSync(join(dir, p), text)
}

/** A folder with a plan in it, which is where pi runs */
function work(plan: Parameters<typeof putPlan>[1] = { steps: ['one', 'two'] }): string {
  const dir = mkdtempSync(join(tmpdir(), 'pace-work-'))
  putPlan(dir, plan)
  return dir
}
const GOAL = { goal: 'Ship it.', doneWhen: ['ok'], check: 'true', mode: 'ultra' as const, steps: ['one', 'two'] }
/** The message a promise rejects with, or '' when it does not */
const failure = (p: Promise<unknown>): Promise<string> => p.then(() => '', e => String(e instanceof Error ? e.message : e))
/** Waits until what a test expects is there, up to a second */
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 10)) }
const settle = async (fire: (n: string, e?: object) => Promise<unknown>, r: object) => { await fire('message_end', r); await fire('agent_settled'); await new Promise(res => setTimeout(res, 20)) }

describe('auto mode in pi', () => {
  test('/pace auto starts a run on the plan by its name on disk: its first prompt sent, the instructions in the system prompt', async () => {
    const dir = home()
    const cwd = work()
    const { pi, fire, drawn, pace } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    expect(drawn.sent.length).toBe(1)
    expect(drawn.sent[0]).toContain('.pace/plan.json')
    expect(drawn.notes).toContain('Auto mode on: .pace/plan.json')
    expect(feedIn(dir).snapshot.auto).toMatchObject({ plan: '.pace/plan.json', max: 40, run: { phase: 'running' } })
    const r = (await fire('before_agent_start', { systemPrompt: 'You are pi.' })) as { systemPrompt: string }
    expect(r.systemPrompt).toContain('You are pi.')
    expect(r.systemPrompt).toContain('# Auto mode (pace)')
    expect(r.systemPrompt).toContain('pace_step_done')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a plan that is not there is refused, and no run starts', async () => {
    const dir = home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto ROADMAP')
    expect(drawn.sent).toEqual([])
    expect(drawn.notes.at(-1)).toContain('ROADMAP')
    expect(feedIn(dir)?.snapshot.auto ?? null).toBeNull()
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('after each run it sends the next prompt, until the plan is done', async () => {
    const dir = home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await settle(fire, reply({ text: 'Ticked step 1.\nPACE: NEXT' }))
    expect(drawn.sent.at(-1)).toBe('Continue with the next unfinished step of .pace/plan.json. The plan\'s git policy: commit after each step, never push.')
    expect(feedIn(dir).snapshot.auto).toMatchObject({ turns: 2 })
    await settle(fire, reply({ text: 'PACE: DONE' }))
    expect(drawn.notes.some(n => n.includes('Plan done: .pace/plan.json'))).toBe(true)
    expect(feedIn(dir).snapshot.auto ?? null).toBeNull()
    expect(drawn.sent.length).toBe(2)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a turn that made no pace call is nudged once', async () => {
    home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await settle(fire, reply({ text: 'Thought about it.' }))
    expect(drawn.sent.at(-1)).toContain('Say what you did with a pace tool')
    const n = drawn.sent.length
    await settle(fire, reply({ text: 'Still thinking.' }))
    expect(drawn.sent.length).toBe(n)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('the thirteen tools (the seven and the board\'s six) are registered from the contract; a call ticks the plan and is answered, a bad one or one with no run is an error', async () => {
    home()
    const cwd = work()
    const { pi, fire, tools, pace } = fakePi({ cwd })
    extension(pi)
    expect([...tools.keys()]).toEqual(['pace_step_done', 'pace_replan', 'pace_room', 'pace_wait', 'pace_block', 'pace_goal', 'pace_check', 'pace_say', 'pace_inbox', 'pace_delegate', 'pace_claim', 'pace_report', 'pace_board', 'pace_spawn'])
    for (const t of tools.values()) expect(t.description.length).toBeGreaterThan(80)
    expect(await failure(tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'x' }))).toContain('No pace run is on')
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    const r = await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    expect(r.content[0]!.text).toContain('Ticked step 1')
    expect(JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8')).steps.one.state).toBe('done')
    expect(await failure(tools.get('pace_step_done')!.execute('2', { step: 1 }))).toContain('evidence is required')
    // The machine's own refusal is an error too, and changes nothing
    expect(await failure(tools.get('pace_step_done')!.execute('3', { step: 9, evidence: 'x' }))).toContain('no step 9')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a board tool is answered on the repo\'s board with no run on, as pi and its session; a call that fails its schema is an error', async () => {
    home()
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-pi-board-')))
    for (const a of [['init', '-q', '-b', 'trunk'], ['commit', '-q', '--allow-empty', '-m', 'x']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...a], { cwd: root, stdio: 'ignore' })
    const { pi, fire, tools } = fakePi({ cwd: root })
    extension(pi)
    await fire('input', { source: 'extension' })
    const said = await tools.get('pace_say')!.execute('1', { to: 'all', body: 'from pi' })
    expect(said.content[0]!.text).not.toContain('No pace run')
    const board = (await tools.get('pace_board')!.execute('2', {})).content[0]!.text
    expect(board).toContain('pi')
    expect(JSON.stringify(readBoardStore(root))).toContain('"session":"p1"')
    expect(await failure(tools.get('pace_say')!.execute('3', { to: 'all' }))).toContain('body')
    // pace_spawn is answered from the fleet (pi gives the board's spawn side): a host with none would say it cannot start agents
    const spawn = await failure(tools.get('pace_spawn')!.execute('4', { use: 'no-such-template-xyz', why: 'x' }))
    expect(spawn).toContain('no template no-such-template-xyz')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a turn that called a tool is not nudged: the next prompt goes on', async () => {
    home()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'ok' })
    await settle(fire, reply({ text: 'Done with one.' }))
    expect(drawn.sent.at(-1)).toBe('Continue with the next unfinished step of .pace/plan.json. The plan\'s git policy: commit after each step, never push.')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('an interrupted run pauses until /pace auto resume', async () => {
    const dir = home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await settle(fire, reply({ aborted: true }))
    expect(feedIn(dir).snapshot.auto).toMatchObject({ paused: true })
    await pace('auto resume')
    expect(feedIn(dir).snapshot.auto).toMatchObject({ plan: '.pace/plan.json' })
    expect(feedIn(dir).snapshot.auto!.paused).toBeUndefined()
    expect(drawn.sent.at(-1)).toBe('Continue with the next unfinished step of .pace/plan.json. The plan\'s git policy: commit after each step, never push.')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace ultra on a plan with a goal starts its plan turn, with ultra pace\'s instructions in the system prompt', async () => {
    const dir = home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work(GOAL) })
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await pace('ultra .pace/plan.json 10')
    expect(drawn.notes.some(n => n.startsWith('Ultra pace on: .pace/plan.json (Check: true)'))).toBe(true)
    expect(feedIn(dir).snapshot.auto).toMatchObject({ plan: '.pace/plan.json', max: 10, ultra: { phase: 'plan' } })
    expect(drawn.sent.length).toBe(1)
    const r = (await fire('before_agent_start', { systemPrompt: 'You are pi.' })) as { systemPrompt: string }
    expect(r.systemPrompt).toContain('# Ultra pace (pace)')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace ultra on a plan with no goal says what it needs', async () => {
    home()
    // A Markdown plan: only it can lack a goal
    const cwd = mkdtempSync(join(tmpdir(), 'pace-work-'))
    writeFileSync(join(cwd, 'PLAN.md'), '- [ ] one\n- [ ] two\n')
    const { pi, fire, drawn, pace } = fakePi({ cwd })
    extension(pi)
    await pace('ultra PLAN.md')
    expect(drawn.notes.at(-1)).toContain('## Goal')
    expect(drawn.sent).toEqual([])
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace auto burst is taken and said, and refused with no run', async () => {
    home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto burst')
    expect(drawn.notes.at(-1)).toContain('not running')
    await pace('auto .pace/plan.json')
    await pace('auto burst')
    expect(drawn.notes.at(-1)).toContain('Burst on')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a quota gassed out holds the run, saying until when', async () => {
    const dir = home(true)
    const path = join(dir, feedFile('codex', 'c1'))
    writeFileSync(path, readFileSync(path, 'utf8').replace('"percent":40', '"percent":100'))
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await settle(fire, reply({ text: 'PACE: NEXT' }))
    expect(drawn.sent.length).toBe(1)
    expect(drawn.notes.some(n => n.includes('Auto mode holding until'))).toBe(true)
    expect(feedIn(dir).snapshot.auto!.heldUntil).toBeGreaterThan(Date.now())
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace auto ignore <model> keeps the run from holding for that model\'s week; off brings the hold back', async () => {
    const dir = home(true)
    const path = join(dir, feedFile('codex', 'c1'))
    const now = Date.now()
    const codex = JSON.parse(readFileSync(path, 'utf8'))
    // The window has room; the model's own week is gassed out
    codex.snapshot.samples = [{ at: now - 60_000, quotas: { five_hour: { percent: 40, resetsAt: now + 2 * 3600_000 }, seven_day_gpt: { percent: 100, resetsAt: now + 3 * 86400_000 } } }]
    writeFileSync(path, JSON.stringify(codex))
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await pace('auto ignore gpt')
    expect(feedIn(dir).snapshot.auto).toMatchObject({ ignore: ['gpt'] })
    expect(drawn.notes.at(-1)).toBe('The run ignores the gpt week: auto mode and ultra pace decide without it. /pace auto ignore gpt off puts it back')
    await settle(fire, reply({ text: 'PACE: NEXT' }))
    // The start and the next step: no hold
    expect(drawn.sent.length).toBe(2)
    expect(feedIn(dir).snapshot.auto!.heldUntil).toBeUndefined()
    await pace('auto ignore gpt off')
    expect(feedIn(dir).snapshot.auto!.ignore).toBeUndefined()
    await settle(fire, reply({ text: 'PACE: NEXT' }))
    expect(feedIn(dir).snapshot.auto!.heldUntil).toBeGreaterThan(Date.now())
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace status says where the run is, and how to start one when there is none', async () => {
    home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('status')
    expect(drawn.notes.at(-1)).toContain('No run under way. /pace auto [plan file] [turns] starts auto mode')
    await pace('auto .pace/plan.json')
    await pace('status')
    expect(drawn.notes.at(-1)).toContain('Auto mode ▶ .pace/plan.json')
    expect(drawn.sent.length).toBe(1)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace auto off ends the run', async () => {
    const dir = home()
    const { pi, fire, drawn, pace } = fakePi({ cwd: work() })
    extension(pi)
    await pace('auto .pace/plan.json')
    await pace('auto off')
    expect(feedIn(dir).snapshot.auto ?? null).toBeNull()
    expect(drawn.notes.at(-1)).toBe('Auto mode off')
    await fire('session_shutdown', { reason: 'quit' })
  })
})

describe('the plan\'s timeline in pi', () => {
  test('/pace plan draws the plan\'s steps over pi', async () => {
    const dir = home()
    putPlan(dir, { steps: ['Read the feed', 'Draw the band'] }, ['read-the-feed'])
    const { pi, fire, drawn, pace } = fakePi({ cwd: dir })
    extension(pi)
    await pace('plan .pace/plan.json')
    const text = drawn.overlay!.join('\n').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    expect(text).toContain('Read the feed')
    expect(text).toContain('Draw the band')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a Markdown plan overlay follows an edit of the plan made after it opened, when it is drawn again', async () => {
    const dir = home()
    writeFileSync(join(dir, 'PLAN.md'), '# Plan\n\n- [ ] Read the feed\n- [ ] Draw the band\n')
    const { pi, fire, drawn, pace } = fakePi({ cwd: dir })
    extension(pi)
    await pace('plan PLAN.md')
    await until(() => !!drawn.overlay)
    writeFileSync(join(dir, 'PLAN.md'), '# Plan\n\n- [ ] Read the feed\n- [ ] Draw the band\n- [ ] Added later\n')
    expect(drawn.redraw().join('\n').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')).toContain('Added later')
    await fire('session_shutdown', { reason: 'quit' })
  })
})
/** A folder with a plan file and its run file */
function planFolder() {
  const cwd = mkdtempSync(join(tmpdir(), 'pace-planfile-'))
  const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.'] }), done: string[] = []
  const mine = plan
  const text = planText(mine)
  mkdirSync(join(cwd, '.pace'), { recursive: true })
  writeFileSync(join(cwd, '.pace/plan.json'), text)
  writeFileSync(join(cwd, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
  return { cwd, text, plan: mine }
}

describe('a plan file whose models are pi\'s own ids, in pi', () => {
  /** A folder with a plan file whose run names the models pi offers, and its run file */
  function ownFolder() {
    const cwd = mkdtempSync(join(tmpdir(), 'pace-planfile-own-'))
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.'] }), done: string[] = []
    const own = structuredClone(plan)
    own.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
    const text = planText(own)
    mkdirSync(join(cwd, '.pace'), { recursive: true })
    writeFileSync(join(cwd, '.pace/plan.json'), text)
    writeFileSync(join(cwd, '.pace/run.json'), JSON.stringify(seedRun(own, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return { cwd, plan: own }
  }

  test('/pace auto and /pace ultra start on it: pi ranks no model, and a step done is ticked in run.json', async () => {
    home()
    const { cwd, plan } = ownFolder()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    expect(drawn.notes.some(n => n.includes('Auto mode on: .pace/plan.json'))).toBe(true)
    await fire('input', { source: 'extension' })
    expect((await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })).content[0]!.text).toContain('Ticked step 1')
    const now = readRunFile(readFileSync(join(cwd, '.pace/run.json'), 'utf8'), plan)
    expect(now.ok && now.value.steps['one']!.state).toBe('done')
    await pace('auto off')
    await pace('ultra .pace/plan.json')
    expect(drawn.notes.some(n => n.includes('Ultra pace on: .pace/plan.json'))).toBe(true)
    await fire('session_shutdown', { reason: 'quit' })
  })
})

describe('a plan file in pi', () => {
  test('/pace auto on .pace/plan.json: a step ticked by the tool lands in run.json, and plan.json is not written', async () => {
    home()
    const { cwd, text, plan } = planFolder()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    expect(drawn.sent.length).toBe(1)
    expect(drawn.notes.some(n => n.includes('Auto mode on: .pace/plan.json'))).toBe(true)
    await fire('input', { source: 'extension' })
    const r = await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    expect(r.content[0]!.text).toContain('Ticked step 1')
    expect(readFileSync(join(cwd, '.pace/plan.json'), 'utf8')).toBe(text)
    const now = readRunFile(readFileSync(join(cwd, '.pace/run.json'), 'utf8'), plan)
    expect(now.ok && [now.value.steps['one']!.state, now.value.steps['one']!.done?.evidence, now.value.steps['one']!.done?.by.host, now.value.steps['two']!.state]).toEqual(['done', 'did it', 'pi', 'todo'])
    expect(readdirSync(join(cwd, '.pace')).sort()).toEqual(['plan.json', 'run.json', 'run.json.prev'])
    await settle(fire, reply({ text: 'Done with one.' }))
    expect(drawn.sent.at(-1)).toContain('.pace/plan.json')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('pace_replan with a patch edits plan.json and run.json at once, answers that it is applied, and the review it owes says what came of it', async () => {
    home()
    const { cwd } = planFolder()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    const r = await tools.get('pace_replan')!.execute('1', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Three' }] })
    expect(r.content[0]!.text).toContain('applied at once')
    const next = JSON.parse(readFileSync(join(cwd, '.pace/plan.json'), 'utf8'))
    expect(next.steps.map((s: { id: string }) => s.id)).toEqual(['one', 'two', 'three'])
    expect(next.revisions.length).toBe(1)
    const kept = JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8'))
    expect(Object.keys(kept.steps)).toEqual(['one', 'two', 'three'])
    await settle(fire, reply({ text: 'Noted.' }))
    expect(drawn.sent.at(-1)).toContain('Your patch was applied: added three')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('the plan state\'s ticks are what the run counts from: the run file\'s own count, which is not the steps done once a step was reopened or dropped', async () => {
    home()
    const { cwd } = planFolder()
    const { sum: _sum, ...seed } = JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8'))
    writeFileSync(join(cwd, '.pace/run.json'), JSON.stringify(sealed({ ...seed, ticks: 5 }), null, 2) + '\n')
    const { pi, fire, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    const r = await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    expect(r.content[0]!.text).toContain('Ticked step 1')
    // five before, and this one: the steps done alone (none before) would say one
    const seen = () => JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8')).seen?.ticks
    for (let t = 0; t < 100 && seen() !== 6; t++) await new Promise(res => setTimeout(res, 20))
    expect(seen()).toBe(6)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a plan file that breaks mid-run is refused by name: pace_step_done answers with its paths, and nothing is ticked', async () => {
    home()
    const { cwd, text } = planFolder()
    const { pi, fire, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    writeFileSync(join(cwd, '.pace/plan.json'), text.replace('"maxTurns"', '"maxTurnz"'))
    const before = readFileSync(join(cwd, '.pace/run.json'), 'utf8')
    let error = ''
    try { await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' }) } catch (e) { error = String(e) }
    expect(error).toContain('.pace/plan.json is refused')
    expect(readFileSync(join(cwd, '.pace/run.json'), 'utf8')).toBe(before)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a plan file that is not valid is refused with the path of what is wrong, and no run starts', async () => {
    home()
    const { cwd, text } = planFolder()
    writeFileSync(join(cwd, '.pace/plan.json'), text.replace('"maxTurns"', '"maxTurnz"'))
    const { pi, fire, drawn, pace } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    expect(drawn.sent).toEqual([])
    expect(drawn.notes.at(-1)).toContain('$.run')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a run file edited by hand is said and not written over', async () => {
    home()
    const { cwd } = planFolder()
    writeFileSync(join(cwd, '.pace/run.json'), '{"edited": true}\n')
    const { pi, fire, drawn, pace } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    expect(drawn.sent).toEqual([])
    expect(drawn.notes.at(-1)).toContain('run.json')
    expect(readFileSync(join(cwd, '.pace/run.json'), 'utf8')).toBe('{"edited": true}\n')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace plan draws the steps of a plan file', async () => {
    home()
    const { cwd } = planFolder()
    const { pi, fire, drawn, pace } = fakePi({ cwd })
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await pace('plan .pace/plan.json')
    await until(() => !!drawn.overlay)
    expect((drawn.overlay ?? []).join('\n')).toContain('Two.')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a run file edited by hand mid-run is named in the answer of a tool call, not read as every step todo', async () => {
    home()
    const { cwd } = planFolder()
    const { pi, fire, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    writeFileSync(join(cwd, '.pace/run.json'), '{"edited": true}\n')
    writeFileSync(join(cwd, '.pace/run.json.prev'), '{"edited": true}\n')
    const said = await failure(tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' }))
    expect(said).toContain('run.json')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('the tick is by the session id pi gives, in run.json', async () => {
    home()
    const { cwd, plan } = planFolder()
    const { pi, fire, pace, tools } = fakePi({ cwd })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    const now = readRunFile(readFileSync(join(cwd, '.pace/run.json'), 'utf8'), plan)
    expect(now.ok && now.value.steps['one']!.done?.by.session).toBe('p1')
    await fire('session_shutdown', { reason: 'quit' })
  })
})

describe('a plan file guarded in pi', () => {
  const PLAN = '.pace/plan.json'
  const started = async () => {
    home()
    const f = planFolder()
    const p = fakePi({ cwd: f.cwd })
    extension(p.pi)
    await p.pace('auto ' + PLAN)
    return { ...f, ...p }
  }

  test('a write or an edit that names the plan file is blocked before it runs, with pace_replan as the way; any other call is let through', async () => {
    const { cwd, fire } = await started()
    const w = await fire('tool_call', { toolName: 'write', input: { path: PLAN, content: '{}' } }) as { block: boolean; reason: string }
    expect(w.block).toBe(true)
    expect(w.reason).toContain('pace_replan')
    const e = await fire('tool_call', { toolName: 'edit', input: { path: join(cwd, PLAN), edits: [] } }) as { block: boolean; reason: string }
    expect(e.block).toBe(true)
    expect(e.reason).toContain('pace_replan')
    expect(await fire('tool_call', { toolName: 'write', input: { path: 'src/a.ts', content: '' } })).toBeUndefined()
    expect(await fire('tool_call', { toolName: 'read', input: { path: PLAN } })).toBeUndefined()
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('with no run, a paused run or a Markdown plan, a call that names the file is let through', async () => {
    home()
    const f = planFolder()
    const a = fakePi({ cwd: f.cwd })
    extension(a.pi)
    expect(await a.fire('tool_call', { toolName: 'write', input: { path: PLAN } })).toBeUndefined()
    await a.pace('auto ' + PLAN)
    await settle(a.fire, reply({ aborted: true }))
    expect(await a.fire('tool_call', { toolName: 'write', input: { path: PLAN } })).toBeUndefined()
    await a.fire('session_shutdown', { reason: 'quit' })
    // A Markdown plan, which the guard is not for
    const mdDir = mkdtempSync(join(tmpdir(), 'pace-work-'))
    writeFileSync(join(mdDir, 'PLAN.md'), '- [ ] one\n- [ ] two\n')
    const md = fakePi({ cwd: mdDir })
    extension(md.pi)
    await md.pace('auto PLAN.md')
    expect(await md.fire('tool_call', { toolName: 'write', input: { path: 'PLAN.md' } })).toBeUndefined()
    await md.fire('session_shutdown', { reason: 'quit' })
  })

  test('a shell rewrite of plan.json in a turn is put back byte for byte, kept in plan.json.rejected, notified, and the review owed says so', async () => {
    const { cwd, text, fire, drawn, tools } = await started()
    await fire('input', { source: 'extension' })
    // A step ticked by the tool makes the turn progress, so the review is what comes next
    await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    const edited = text + ' '
    writeFileSync(join(cwd, PLAN), edited)
    await settle(fire, reply({ text: 'Done.' }))
    await until(() => drawn.sent.length > 1)
    expect(readFileSync(join(cwd, PLAN), 'utf8')).toBe(text)
    expect(readFileSync(join(cwd, PLAN + '.rejected'), 'utf8')).toBe(edited)
    expect(drawn.notes.some(n => n.includes('pace put it back'))).toBe(true)
    expect(drawn.sent.at(-1)).toContain('Review the plan')
    expect(drawn.sent.at(-1)).toContain('pace_replan')
    expect(drawn.sent.at(-1)).toContain('pace put it back')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a pace_replan applied in the turn is pace\'s own write: it is not put back', async () => {
    const { cwd, fire, drawn, tools } = await started()
    await fire('input', { source: 'extension' })
    await tools.get('pace_replan')!.execute('1', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Three' }] })
    const after = readFileSync(join(cwd, PLAN), 'utf8')
    await settle(fire, reply({ text: 'Noted.' }))
    expect(readFileSync(join(cwd, PLAN), 'utf8')).toBe(after)
    expect(existsSync(join(cwd, PLAN + '.rejected'))).toBe(false)
    expect(drawn.notes.some(n => n.includes('pace put it back'))).toBe(false)
    expect(drawn.sent.at(-1)).not.toContain('pace put it back')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a person\'s edit before the turn is the plan the turn begins with: it is kept', async () => {
    const { cwd, text, fire, drawn } = await started()
    const mine = text + ' '
    writeFileSync(join(cwd, PLAN), mine)
    await fire('input', { source: 'interactive' })
    await settle(fire, reply({ text: 'Done.' }))
    expect(readFileSync(join(cwd, PLAN), 'utf8')).toBe(mine)
    expect(existsSync(join(cwd, PLAN + '.rejected'))).toBe(false)
    expect(drawn.notes.some(n => n.includes('pace put it back'))).toBe(false)
    await fire('session_shutdown', { reason: 'quit' })
  })
})

/** A scratch git repo with a plan in it, where pi runs and the board is */
function repoWork(): string {
  const root = realpathSync(work())
  for (const a of [['init', '-q', '-b', 'trunk'], ['add', '.'], ['commit', '-q', '-m', 'x']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...a], { cwd: root, stdio: 'ignore' })
  return root
}
const boardCall = (name: string, input: unknown): BoardToolCall => {
  const r = boardCallOf(name, input)
  if (!('call' in r)) throw new Error(r.result.text)
  return r.call
}
/** A second session on the board: Codex, writing to pi's agent (the first on the board: a-pi-1) */
const FROM_CODEX = { host: 'codex', provider: 'codex', session: 'c-1', pane: null }
const WAKE = 'pace: a message for you is on the board, from a-codex-2: read it with pace_inbox.'

describe('the board wakes pi', () => {
  test('a message wakes the idle session once, with the wake text and never the words, not while a turn is under way, and not again for the same message', async () => {
    home()
    const root = repoWork()
    mock.timers.enable({ apis: ['setInterval'] })
    try {
      const { pi, fire, drawn, tools } = fakePi({ cwd: root })
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      await tools.get('pace_say')!.execute('1', { to: 'all', body: 'register me' })
      await fire('before_agent_start', { systemPrompt: 'p' })
      await callBoard(boardCall('pace_say', { to: 'a-pi-1', body: 'secret words', kind: 'question' }), FROM_CODEX, root, Date.now())
      mock.timers.tick(15_000)
      await new Promise(r => setTimeout(r, 50))
      expect(drawn.sent).toEqual([])
      await fire('agent_settled')
      await new Promise(r => setTimeout(r, 50))
      expect(drawn.sent).toEqual([WAKE])
      expect(drawn.sent.join()).not.toContain('secret')
      mock.timers.tick(15_000)
      await fire('before_agent_start', { systemPrompt: 'p' })
      await fire('agent_settled')
      await new Promise(r => setTimeout(r, 50))
      expect(drawn.sent).toEqual([WAKE])
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      mock.timers.reset()
    }
  })

  test('a wait on a message is cleared by one from a second session', async () => {
    home()
    const root = repoWork()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd: root })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    await tools.get('pace_say')!.execute('1', { to: 'all', body: 'register me' })
    await tools.get('pace_wait')!.execute('2', { items: [{ kind: 'message', max: 600 }] })
    await callBoard(boardCall('pace_say', { to: 'a-pi-1', body: 'ping' }), FROM_CODEX, root, Date.now())
    const before = drawn.sent.length
    await settle(fire, reply({ text: 'Waiting.' }))
    await until(() => drawn.sent.length > before)
    expect(drawn.sent.slice(before).join('\n')).toContain('a message from a-codex-2')
    await fire('session_shutdown', { reason: 'quit' })
  })
})

describe('the person on the board from pi', () => {
  const inbox = async (tools: Map<string, any>) => JSON.stringify(await tools.get('pace_inbox')!.execute('9', {}))

  test('/pace say to an agent is on the board from nobody, and the answer says so', async () => {
    home()
    const root = repoWork()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd: root })
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await tools.get('pace_say')!.execute('1', { to: 'all', body: 'register me' })
    await pace('say a-pi-1 take the left door')
    expect(drawn.notes.at(-1)).toContain('Said to a-pi-1')
    expect(await inbox(tools)).toContain('take the left door')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace say to an agent that asked is its answer', async () => {
    home()
    const root = repoWork()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd: root })
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await tools.get('pace_say')!.execute('1', { to: 'all', body: 'register me' })
    await tools.get('pace_say')!.execute('2', { to: 'user', body: 'which door?', kind: 'question' })
    await pace('say a-pi-1 the left one')
    expect(drawn.notes.at(-1)).toContain("Answered a-pi-1's question")
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace task is on the board, and a refusal says the board\'s words and writes nothing', async () => {
    home()
    const root = repoWork()
    const { pi, fire, drawn, pace, tools } = fakePi({ cwd: root })
    extension(pi)
    await fire('session_start', { reason: 'startup' })
    await tools.get('pace_say')!.execute('1', { to: 'all', body: 'register me' })
    await pace('task a-pi-1 build the thing')
    expect(drawn.notes.at(-1)).toContain('Handed')
    expect(await inbox(tools)).toContain('build the thing')
    const bad = repoWork()
    const other = fakePi({ cwd: bad })
    extension(other.pi)
    await other.fire('session_start', { reason: 'startup' })
    await other.pace('say a-nobody-9 hello')
    expect(other.drawn.notes.at(-1)).not.toContain('Said to')
    expect(other.drawn.notes.at(-1)).not.toContain('not in pi yet')
    await other.fire('session_shutdown', { reason: 'quit' })
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a question an agent asked is toasted once, and again for a new one, busy or idle', async () => {
    home()
    const root = repoWork()
    mock.timers.enable({ apis: ['setInterval'] })
    try {
      const { pi, fire, drawn, tools } = fakePi({ cwd: root })
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      await tools.get('pace_say')!.execute('1', { to: 'all', body: 'register me' })
      await fire('before_agent_start', { systemPrompt: 'p' })
      await tools.get('pace_say')!.execute('2', { to: 'user', body: 'which door?', kind: 'question' })
      const asked = () => drawn.notes.filter(n => /asks you|questions for you/.test(n)).length
      mock.timers.tick(15_000)
      await new Promise(r => setTimeout(r, 50))
      expect(asked()).toBe(1)
      mock.timers.tick(15_000)
      await new Promise(r => setTimeout(r, 50))
      expect(asked()).toBe(1)
      await tools.get('pace_say')!.execute('3', { to: 'user', body: 'and the window?', kind: 'question' })
      mock.timers.tick(15_000)
      await new Promise(r => setTimeout(r, 50))
      expect(asked()).toBe(2)
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      mock.timers.reset()
    }
  })
})

describe('the person approves a spawn from pi', () => {
  const tick = async () => { mock.timers.tick(15_000); await new Promise(r => setTimeout(r, 50)) }

  test('a spawn waiting for the person is toasted once from the poll', async () => {
    const h = home()
    const root = repoWork()
    mock.timers.enable({ apis: ['setInterval'] })
    try {
      const { pi, fire, drawn } = fakePi({ cwd: root })
      extension(pi)
      await fire('session_start', { reason: 'startup' })
      const id = await waitingSpawn(root, h)
      const told = () => drawn.notes.filter(n => n.includes(id)).length
      await tick()
      expect(told()).toBe(1)
      await tick()
      expect(told()).toBe(1)
      await fire('session_shutdown', { reason: 'quit' })
    } finally {
      mock.timers.reset()
    }
  })

  test('/pace deny is the person\'s answer: nothing is started, and the answer says so', async () => {
    const h = home()
    const root = repoWork()
    const { pi, fire, drawn, pace } = fakePi({ cwd: root })
    extension(pi)
    const id = await waitingSpawn(root, h)
    await pace(`deny ${id}`)
    expect(drawn.notes.join('\n')).toContain(`Denied ${id}: nothing was started.`)
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace approve asks the fleet again: a limit reached since the request denies it, saying why', async () => {
    const h = home()
    const root = repoWork()
    const { pi, fire, drawn, pace } = fakePi({ cwd: root })
    extension(pi)
    const id = await waitingSpawn(root, h)
    fleetWith(h, 1)
    await pace(`approve ${id}`)
    expect(drawn.notes.join('\n')).toContain(`Denied ${id}: not started, the fleet is at its most: 1 agent.`)
    await fire('session_shutdown', { reason: 'quit' })
  })
})


describe('a plan step that goes to the fleet, in pi', () => {
  test('/pace auto on a plan whose step is the fleet\'s: the step is delegated on the board and the agent it needs waits for the person, who is not asked by the model', async () => {
    const h = home()
    fleetWith(h, 8)
    const root = repoWork()
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.'] }), done: string[] = []
    const mine = structuredClone(plan)
    mine.steps[1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    const text = planText(mine)
    mkdirSync(join(root, '.pace'), { recursive: true })
    writeFileSync(join(root, '.pace/plan.json'), text)
    writeFileSync(join(root, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const { pi, fire, pace, tools } = fakePi({ cwd: root })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    await settle(fire, reply({ text: 'Done with one.' }))
    await new Promise(r => setTimeout(r, 100))
    const view = await callBoard(boardCall('pace_board', {}), { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, root, Date.now(), { home: h })
    expect(view.text).toContain('Two.')
    expect(view.text).toContain('review')
    await pace('auto off')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('/pace auto on a plan whose first step is the fleet\'s delegates it on the board at the start, with no turn of the model', async () => {
    const h = home()
    fleetWith(h, 8)
    const root = repoWork()
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.'] }), done: string[] = []
    const mine = structuredClone(plan)
    mine.steps[0]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    const text = planText(mine)
    mkdirSync(join(root, '.pace'), { recursive: true })
    writeFileSync(join(root, '.pace/plan.json'), text)
    writeFileSync(join(root, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const { pi, fire, pace } = fakePi({ cwd: root })
    extension(pi)
    await pace('auto .pace/plan.json')
    await new Promise(r => setTimeout(r, 200))
    // The live trial: the start sent the first prompt and the model did the step itself, so nothing was delegated
    const view = await callBoard(boardCall('pace_board', {}), { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, root, Date.now(), { home: h })
    expect(view.text).toContain('One.')
    expect(view.text).toContain('review')
    await pace('auto off')
    await fire('session_shutdown', { reason: 'quit' })
  })

  test('a fleet step whose agent reported and whose check passes in its worktree is ticked as that agent and the board\'s task is closed as done', async () => {
    const h = home()
    fleetWith(h, 8)
    const root = repoWork()
    const tree = join(mkdtempSync(join(tmpdir(), 'pace-tree-')), 'tree')
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'feat', tree], { cwd: root })
    writeFileSync(join(tree, 'marker.txt'), 'x')
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['One.', 'Two.', 'Three.'] }), done: string[] = []
    const mine = structuredClone(plan)
    mine.steps[1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    mine.steps[1]!.verify = 'tests'
    mine.checks.push({ id: 'tests', command: { shell: 'test -f marker.txt' }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 } as never)
    const text = planText(mine)
    mkdirSync(join(root, '.pace'), { recursive: true })
    writeFileSync(join(root, '.pace/plan.json'), text)
    writeFileSync(join(root, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const { pi, fire, pace, tools } = fakePi({ cwd: root })
    extension(pi)
    await pace('auto .pace/plan.json')
    await fire('input', { source: 'extension' })
    await tools.get('pace_step_done')!.execute('1', { step: 1, evidence: 'did it' })
    await settle(fire, reply({ text: 'Done with one.' }))
    await new Promise(r => setTimeout(r, 100))
    const read = () => { const s = readBoardStore(root); if (s.state !== 'ok') throw new Error('the board is ' + s.state); return s.value }
    const task = Object.keys(read().tasks)[0]!
    const at = Date.now()
    const up = (change: Parameters<typeof updateBoard>[1]) => { const r = updateBoard(root, change); if (!r.ok) throw new Error(r.error) }
    up(b => board.heartbeat(b, { at, agent: 'a-claude-3', info: { host: 'claude', template: 'review', role: 'reviewer', provider: 'claude', pane: null, session: 's-9', worktree: tree, branch: 'feat', capabilities: [], parent: null } }))
    up(b => board.claim(b, { at, agent: 'a-claude-3', task }))
    up(b => board.report(b, { at, agent: 'a-claude-3', task, state: 'review', result: { summary: 'wired the store', evidence: 'ran it', commit: null, artifacts: [] } }))
    const stepTwo = () => {
      const r = readRunFile(readFileSync(join(root, '.pace/run.json'), 'utf8'), mine)
      if (!r.ok) throw new Error('run.json is refused')
      return r.value.steps['two']!
    }
    const until = Date.now() + 30_000
    while (stepTwo().state !== 'done' && Date.now() < until) await new Promise(r => setTimeout(r, 150))
    const two = stepTwo()
    expect(two.state).toBe('done')
    expect(two.done?.by).toMatchObject({ host: 'claude', agent: 'a-claude-3' })
    expect(two.done?.evidence).toBe(`the check tests passed in the worktree of task ${task}; a-claude-3 reported: wired the store`)
    expect(read().tasks[task]!.state).toBe('done')
    await pace('auto off')
    await fire('session_shutdown', { reason: 'quit' })
  })
})
