// The Codex hook end to end: Codex's stdin in, the session's feed out, in a scratch home. Run by Node:
// `node --test adapters/codex/hook.node-test.ts`; not a *.test.ts, which Claude Code would load and cannot.

import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../../testing/node.ts'
import { board, boardCallOf, type BoardToolCall } from '../../core/api.ts'
import { feedFile, feedOf } from '../../core/pacing/host.ts'
import { callBoard } from '../board-port.ts'
import { readBoardStore, updateBoard } from '../board-store.ts'
import { fleetWith, waitingSpawn } from '../../testing/spawn-waiting.ts'
import { logFile } from '../../core/history/log.ts'
import { fakeTmux } from '../../testing/fake-tmux.ts'
import { shellWords } from '../../testing/shell.ts'
import { readFeeds } from '../log.ts'
import { sha256Hex } from '../../core/pacing/account.ts'
import { planText, seedRun } from '../../core/plan/seed.ts'
import type { Plan } from '../../core/plan/planfile.ts'
import { planOf as planFixture, planFiles } from '../../testing/planfixture.ts'
import { readRunFile } from '../../core/plan/runfile.ts'
import { sealed } from '../../core/plan/seal.ts'
import { hookInput, tokenCount, tokenCountNoInfo } from './fixtures.ts'

/** A plan file of these steps (nothing done), as the plan fixture builds it */
const stepsOf = (titles: string[]) => ({ plan: planFixture({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: titles }), done: [] as string[] })

const SESSION = '01a1aa40-0781-75c2-a5ae-6367b424026e'
const hook = join(import.meta.dirname, 'hook.ts')

/** Runs the hook as Codex would: the event's input on stdin, in a home of the test's own */
function run(home: string, stdin: string, env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [hook], { input: stdin, encoding: 'utf8', env: { PATH: `${join(home, 'bin')}:${process.env.PATH ?? ''}`, HOME: home, ...env } })
}


const prompt = (text: string) => JSON.stringify({ ...JSON.parse(hookInput('UserPromptSubmit', null)), prompt: text })

/** The session's feed as a reader sees it: its quota's history filled in from the log */
const feedIn = (home: string) => readFeeds(home, Date.now()).find(f => f.host === 'codex' && f.session === SESSION)!
/** The feed as written on disk */
const onDisk = (home: string) => feedOf(readFileSync(join(home, feedFile('codex', SESSION)), 'utf8'))!

describe('the Codex hook', () => {
  test('keeps in the session\'s feed the permission word Codex tells (default under on-request, bypassPermissions under never), as it changes: the MCP server reads it there', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const told = (word: string) => JSON.stringify({ ...JSON.parse(hookInput('UserPromptSubmit', null)), permission_mode: word })
    expect(run(home, told('bypassPermissions'), { TMUX_PANE: '%4' }).status).toBe(0)
    expect(onDisk(home).permission).toBe('bypassPermissions')
    expect(run(home, told('default'), { TMUX_PANE: '%4' }).status).toBe(0)
    expect(onDisk(home).permission).toBe('default')
  })

  test('writes the session\'s feed from the rollout and the prompt, and says nothing to Codex', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const rollout = join(home, 'rollout.jsonl')
    writeFileSync(rollout, `${tokenCount(Date.now() - 60_000, 12, 40)}\n`)
    const r = run(home, hookInput('UserPromptSubmit', rollout), { TMUX_PANE: '%4' })
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('')
    const feed = feedIn(home)
    expect(feed).toMatchObject({ host: 'codex', provider: 'codex', session: SESSION, cwd: '/work/pace', terminal: '%4' })
    expect(feed.snapshot.prompts.length).toBe(1)
    expect(feed.snapshot.samples.map(s => s.quotas.five_hour!.percent)).toEqual([12])
    expect(feed.context).toEqual({ tokens: 19_011, window: 258_400 })
  })

  test('the feed names the model the rollout says the session runs on', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const rollout = join(home, 'rollout.jsonl')
    const turn = JSON.stringify({ timestamp: new Date(Date.now() - 70_000).toISOString(), type: 'turn_context', payload: { model: 'gpt-6-luna' } })
    writeFileSync(rollout, `${turn}\n${tokenCount(Date.now() - 60_000, 12, 40)}\n`)
    run(home, hookInput('UserPromptSubmit', rollout))
    expect(feedIn(home).model).toBe('gpt-6-luna')
    const bare = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    run(bare, hookInput('SessionStart', null))
    expect(feedIn(bare).model).toBeUndefined()
  })

  test('a terminal id from another tool is no terminal of the feed\'s', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    run(home, hookInput('SessionStart', null), { HC_TERMINAL_ID: 't4' })
    expect(feedIn(home).terminal).toBeUndefined()
  })

  test('writes the history to the session\'s log, a line an event, and its feed slim', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const rollout = join(home, 'rollout.jsonl')
    writeFileSync(rollout, `${tokenCount(Date.now() - 60_000, 12, 40)}\n`)
    run(home, hookInput('UserPromptSubmit', rollout))
    run(home, hookInput('Stop', rollout))
    expect(onDisk(home).snapshot.prompts).toEqual([])
    expect(onDisk(home).snapshot.samples).toEqual([])
    const lines = readFileSync(join(home, logFile('codex', SESSION, Date.now())), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    // The header (naming Codex and the folder), the prompt, the reading and the reply's tokens: each once, though
    // the hook ran twice
    expect(lines.map(l => Object.keys(l).find(k => ['q', 'p', 'r', 'tk'].includes(k)))).toEqual(['q', 'p', 'r', 'tk'])
    expect(lines[0]).toMatchObject({ h: 'codex', c: '/work/pace' })
  })

  test('names the account Codex is signed in with, as a keyed hash of its email, and none signed out', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    run(home, hookInput('SessionStart', null))
    expect(feedIn(home).account).toBeUndefined()
    // An id_token whose payload is {"email":"a@b.co"}
    mkdirSync(join(home, '.codex'), { recursive: true })
    writeFileSync(join(home, '.codex/auth.json'), JSON.stringify({ tokens: { id_token: 'x.eyJlbWFpbCI6ImFAYi5jbyJ9.y' } }))
    run(home, hookInput('SessionStart', null))
    const account = feedIn(home).account!
    expect(account).toMatch(/^[0-9a-f]{16}$/)
    expect(readFileSync(join(home, feedFile('codex', SESSION)), 'utf8')).not.toContain('a@b.co')
  })

  test('reads on from where it left off, a line torn mid-write read once it is whole', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const rollout = join(home, 'rollout.jsonl')
    const later = tokenCountNoInfo(Date.now(), 20, 41)
    writeFileSync(rollout, `${tokenCount(Date.now() - 600_000, 12, 40)}\n${later.slice(0, 30)}`)
    run(home, hookInput('UserPromptSubmit', rollout))
    expect(feedIn(home).snapshot.samples.length).toBe(1)
    appendFileSync(rollout, `${later.slice(30)}\n`)
    run(home, hookInput('Stop', rollout))
    const feed = feedIn(home)
    expect(feed.snapshot.samples.map(s => s.quotas.five_hour!.percent)).toEqual([12, 20])
    expect(feed.snapshot.prompts.length).toBe(1)
  })

  test('input it cannot read leaves no feed and no error', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const r = run(home, 'not json')
    expect(r.status).toBe(0)
    expect(r.stderr).toBe('')
  })

  test('a session with no rollout yet still writes its feed', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    run(home, hookInput('SessionStart', null))
    expect(feedIn(home).snapshot.samples).toEqual([])
  })

  test('/pace band in tmux opens the band in a short split under the session, marked with its session, and stops the prompt before the model', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const tmux = fakeTmux(home)
    const env = { ...tmux.env, TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%4' }
    const r = run(home, prompt('/pace band'), env)
    expect(JSON.parse(r.stdout)).toMatchObject({ decision: 'block', reason: 'Pace opened in a tmux split; q there closes it' })
    const split = tmux.calls().find(c => c[0] === 'split-window')!
    expect(split.slice(0, 5)).toEqual(['split-window', '-v', '-d', '-l', '8'])
    expect(split.at(-1)).toContain('bin/band.ts')
    expect(tmux.panes().map(p => p[1].split(':')[0])).toEqual(['band'])
    expect(feedIn(home).snapshot.prompts).toEqual([])
  })

  test('/pace in tmux opens the charts in a split marked with the session\'s key, finds it again, and opens it anew once it is closed', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const tmux = fakeTmux(home)
    const env = { ...tmux.env, TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%4' }
    const answer = () => JSON.parse(run(home, prompt('/pace'), env).stdout)
    const splits = () => tmux.calls().filter(c => c[0] === 'split-window').length
    expect(answer()).toMatchObject({ decision: 'block', reason: 'Pace opened in a tmux split; q there closes it' })
    expect(tmux.panes()).toEqual([['%20', 'pane:codex']])
    expect(tmux.calls().find(c => c[0] === 'split-window')!.at(-1)).toContain('--harness')
    expect(answer().reason).toBe('Pace is already open in a tmux split')
    expect(splits()).toBe(1)
    expect(tmux.calls().map(c => c.join(' '))).toContain('select-pane -t %20')
    tmux.close('%20')
    expect(answer().reason).toBe('Pace opened in a tmux split; q there closes it')
    expect(tmux.panes()).toEqual([['%21', 'pane:codex']])
  })

  test('/pace band in tmux runs as written when the home holds a quote or a space: the path of the feed is one argument', () => {
    const home = mkdtempSync(join(tmpdir(), "pace it's codex "))
    const tmux = fakeTmux(home)
    const env = { ...tmux.env, TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%4' }
    expect(JSON.parse(run(home, prompt('/pace band'), env).stdout).reason).toBe('Pace opened in a tmux split; q there closes it')
    const words = shellWords(tmux.calls().find(c => c[0] === 'split-window')!.at(-1)!)
    expect(words.length).toBe(3)
    expect(words[1]!.endsWith('bin/band.ts')).toBe(true)
    expect(words[2]!.startsWith(join(home, '.local/state/pace/feeds/codex-'))).toBe(true)
  })

  test('/pace fleet in tmux opens bin/fleet.ts in a split, marked as the fleet, and finds it again', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const tmux = fakeTmux(home)
    const env = { ...tmux.env, TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%4' }
    expect(JSON.parse(run(home, prompt('/pace fleet'), env).stdout).reason).toBe('Pace opened in a tmux split; q there closes it')
    const split = tmux.calls().find(c => c[0] === 'split-window')!
    expect(split.at(-1)).toContain('bin/fleet.ts')
    expect(tmux.panes()).toEqual([['%20', 'panel']])
    expect(JSON.parse(run(home, prompt('/pace fleet'), env).stdout).reason).toBe('Pace is already open in a tmux split')
  })

  test('/pace outside tmux stops the prompt and draws the charts into the answer, opening nothing: a terminal id from another tool is no surface', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const tmux = fakeTmux(home)
    const r = JSON.parse(run(home, prompt('/pace'), { ...tmux.env, HC_TERMINAL_ID: 't4' }).stdout)
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('codex · pace')
    expect(tmux.calls()).toEqual([])
  })

  test('any other prompt goes on to the model, the hook silent', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    expect(run(home, prompt('fix the tests'), { HC_TERMINAL_ID: 't4' }).stdout).toBe('')
  })

  test('the feed carries the other live Codex sessions\' readings and prompts, as Claude\'s shared store does', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const other = { ...feedOfSibling(Date.now()) }
    mkdirSync(join(home, '.local/state/pace/feeds'), { recursive: true })
    writeFileSync(join(home, feedFile('codex', 'other')), JSON.stringify(other))
    run(home, hookInput('Stop', null))
    expect(feedIn(home).snapshot.prompts).toEqual(other.snapshot.prompts)
  })

  test('the feed carries the prompts of a pi session spending Codex\'s quota, and not those of one spending Claude\'s', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
    const now = Date.now()
    const pi = { ...feedOfSibling(now), host: 'pi', session: 'p1', snapshot: { samples: [], prompts: [now - 120_000], cache: null, noCache: true } }
    const claude = { ...feedOfSibling(now), host: 'pi', provider: 'claude', session: 'p2', snapshot: { samples: [], prompts: [now - 30_000], cache: null, noCache: true } }
    mkdirSync(join(home, '.local/state/pace/feeds'), { recursive: true })
    writeFileSync(join(home, feedFile('pi', 'p1')), JSON.stringify(pi))
    writeFileSync(join(home, feedFile('pi', 'p2')), JSON.stringify(claude))
    run(home, hookInput('Stop', null))
    expect(feedIn(home).snapshot.prompts).toEqual([now - 120_000])
  })
})

/** Another Codex session's feed, a prompt a minute ago */
function feedOfSibling(now: number) {
  return {
    version: 1, host: 'codex', provider: 'codex', session: 'other', cwd: '/work/api', at: now,
    snapshot: { samples: [], prompts: [now - 60_000], cache: null, noCache: true },
  }
}

/** A Codex hook's input: the event, with what it carries */
const input = (event: string, extra: object = {}) => JSON.stringify({ ...JSON.parse(hookInput('Stop', null)), hook_event_name: event, ...extra })

/** A scratch home where this session's feed reads 85% of the 5-hour window, resetting in two hours, with `auto` running */
function homeWith(o: { percent?: number; auto?: object } = {}): string {
  const home = mkdtempSync(join(tmpdir(), 'pace-codex-'))
  const now = Date.now()
  mkdirSync(join(home, '.local/state/pace/feeds'), { recursive: true })
  writeFileSync(join(home, feedFile('codex', SESSION)), JSON.stringify({
    version: 1, host: 'codex', provider: 'codex', session: SESSION, cwd: '/work/pace', at: now,
    snapshot: { samples: [{ at: now - 60_000, quotas: { five_hour: { percent: o.percent ?? 20, resetsAt: now + 2 * 3600_000 } } }], prompts: [], cache: null, noCache: true, ...(o.auto ? { auto: o.auto } : {}) },
  }))
  return home
}

const out = (r: { stdout: string }) => (r.stdout ? JSON.parse(r.stdout) : {})

describe('/pace\'s commands in Codex', () => {
  test('a stored run without the machine state is dropped, and said once as such', () => {
    const r = run(homeWith({ auto: { plan: '.pace/plan.json', turns: 3, max: 40 } }), input('Stop'))
    expect(r.stdout).toContain('older shape')
    expect(r.stdout).toContain('/pace auto or /pace ultra')
  })

  test('a view outside tmux is drawn into the answer: the fleet', () => {
    const r = run(homeWith(), prompt('/pace fleet'))
    expect(out(r).decision).toBe('block')
    expect(out(r).reason).toContain('Codex · ')
  })

  test('/pace pane draws the charts into the answer', () => {
    expect(out(run(homeWith(), prompt('$pace pane'))).reason).toContain('resets in')
  })

  test('/pace ultra says plainly that Codex cannot run it', () => {
    expect(out(run(homeWith(), prompt('/pace ultra .pace/plan.json'))).reason).toContain('Ultra pace is not in Codex')
  })
})

/** A folder with a plan in it, which is where the session runs */
function work(steps = ['one', 'two']): string {
  const dir = mkdtempSync(join(tmpdir(), 'pace-work-'))
  mkdirSync(join(dir, '.pace'))
  for (const [name, text] of Object.entries(planFiles({ steps }))) writeFileSync(join(dir, name), text)
  return dir
}
/** A hook input as Codex sends it from `cwd` */
const at = (stdin: string, cwd: string, more: object = {}) => JSON.stringify({ ...JSON.parse(stdin), cwd, ...more })
const stopAt = (cwd: string, answer: string | null) => at(hookInput('Stop', null), cwd, { last_assistant_message: answer })
const promptAt = (cwd: string, text: string) => at(prompt(text), cwd)
/** The state of the plan file's step `id` in a folder's run.json */
const stepState = (cwd: string, id: string): string => JSON.parse(readFileSync(join(cwd, '.pace/run.json'), 'utf8')).steps[id].state
const mcpDir = (home: string) => join(home, '.local/state/pace/mcp')

/** The agent's calls on pace's MCP server, as Codex starts it: the messages in, the replies out */
function mcpCall(home: string, name: string, args: object): any {
  const lines = [{ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }].map(m => JSON.stringify(m)).join('\n') + '\n'
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '../../bin/pace-mcp.ts')], { input: lines, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: home, PACE_MCP_DIR: mcpDir(home), PACE_MCP_KEY: 'codex' } })
  return JSON.parse(r.stdout.trim().split('\n').at(-1)!).result
}

describe('a run in Codex, on the machine', () => {
  test('a plan that is not there is refused, and no run starts', () => {
    const dir = work()
    const home = homeWith()
    const r = out(run(home, promptAt(dir, '/pace auto .pace/missing.json')))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('.pace/missing.json')
    expect(feedIn(home).snapshot.auto ?? null).toBeNull()
  })

  test('/pace auto starts a run on the plan by its name on disk: the prompt goes on to Codex with the instructions, the tools named', () => {
    const dir = work()
    const home = homeWith()
    const r = out(run(home, promptAt(dir, '/pace auto .pace/plan.json')))
    expect(r.decision).toBeUndefined()
    expect(r.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
    expect(r.hookSpecificOutput.additionalContext).toContain('# Auto mode (pace)')
    expect(r.hookSpecificOutput.additionalContext).toContain('pace_step_done')
    expect(r.hookSpecificOutput.additionalContext).toContain('.pace/plan.json')
    expect(feedIn(home).snapshot.auto).toMatchObject({ plan: '.pace/plan.json', max: 40, run: { phase: 'running' } })
    // The run is shared with the MCP server, which the hook is the one writer of
    expect(JSON.parse(readFileSync(join(mcpDir(home), 'codex.run.json'), 'utf8')).run.plan).toBe('.pace/plan.json')
  })

  test('a turn that ends with the next step to do keeps Codex going with the next prompt', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    const r = out(run(home, stopAt(dir, 'Ticked step 1.')))
    expect(r).toEqual({ decision: 'block', reason: 'Continue with the next unfinished step of .pace/plan.json. The plan\'s git policy: commit after each step, never push.' })
    expect(feedIn(home).snapshot.auto).toMatchObject({ plan: '.pace/plan.json', turns: 2 })
  })

  test('a turn that made no pace call is nudged once, then read as no progress', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(out(run(home, stopAt(dir, 'Thought about it.'))).reason).toContain('Say what you did with a pace tool')
    // Nothing more is sent: the run says it waits
    expect(out(run(home, stopAt(dir, 'Still thinking.'))).decision).toBeUndefined()
  })

  test('the agent\'s tool calls reach the run: a step done is ticked in the plan, and the turn is not nudged', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    const r = mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    expect(r.content[0].text).toContain('Ticked step 1')
    const stopped = out(run(home, stopAt(dir, 'Done with one.')))
    expect(stepState(dir, 'one')).toBe('done')
    expect(stopped.reason).toContain('Continue with the next unfinished step of .pace/plan.json')
  })

  test('a wait that clears within the hook\'s budget wakes the next prompt in the same Stop', () => {
    const dir = work()
    const home = homeWith()
    writeFileSync(join(dir, 'ready.txt'), 'x')
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(mcpCall(home, 'pace_wait', { items: [{ kind: 'file', path: join(dir, 'ready.txt'), max: 60 }] }).isError).toBe(false)
    const r = out(run(home, stopAt(dir, 'Waiting for the build.'), { PACE_HOOK_BUDGET_MS: '4000' }))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('ready.txt is there')
  })

  test('a wait still open when the budget is spent is said at the next turn, once it has cleared', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_wait', { items: [{ kind: 'file', path: join(dir, 'later.txt'), max: 600 }] })
    expect(out(run(home, stopAt(dir, 'Waiting.'), { PACE_HOOK_BUDGET_MS: '500' }))).toEqual({})
    writeFileSync(join(dir, 'later.txt'), 'x')
    const r = out(run(home, promptAt(dir, 'carry on')))
    expect(r.hookSpecificOutput.additionalContext).toContain('later.txt is there')
  })

  test('a plan done ends the run, said in Codex\'s UI', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did one' })
    mcpCall(home, 'pace_step_done', { step: 2, evidence: 'did two' })
    expect(out(run(home, stopAt(dir, 'Both done.'))).systemMessage).toContain('.pace/plan.json')
    expect(feedIn(home).snapshot.auto ?? null).toBeNull()
  })

  test('an answer that ends PACE: DONE does not end the run: no marker is read, and with no pace tool call the Stop is nudged', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    const r = out(run(home, stopAt(dir, 'All finished.\nPACE: DONE')))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('Say what you did with a pace tool')
    expect(feedIn(home).snapshot.auto).toMatchObject({ plan: '.pace/plan.json' })
  })

  test('a quota gassed out for longer than the hook may wait holds the run until /pace auto resume', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    // The quota fills after the run has started (a feed written slim keeps its readings in the log, which this fixture has none of)
    const path = join(home, feedFile('codex', SESSION))
    const feed = JSON.parse(readFileSync(path, 'utf8'))
    feed.snapshot.samples = [{ at: Date.now() - 60_000, quotas: { five_hour: { percent: 100, resetsAt: Date.now() + 2 * 3600_000 } } }]
    writeFileSync(path, JSON.stringify(feed))
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    const r = out(run(home, stopAt(dir, 'Done with one.')))
    expect(r.decision).toBeUndefined()
    expect(r.systemMessage).toContain('/pace auto resume')
  })

  test('/pace auto resume picks a paused run back up with the next prompt, on the plan\'s name on disk', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    run(home, at(hookInput('Stop', null).replace('"Stop"', '"Interrupt"'), dir))
    expect(feedIn(home).snapshot.auto).toMatchObject({ paused: true })
    const r = out(run(home, promptAt(dir, '/pace auto resume')))
    expect(r.hookSpecificOutput.additionalContext).toContain('Continue with the next unfinished step of .pace/plan.json.')
  })

  test('resume says so when the plan has gone, and starts nothing', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    rmSync(join(dir, '.pace/plan.json'))
    const r = out(run(home, promptAt(dir, '/pace auto resume')))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('/pace auto off')
  })

  test('/pace auto ignore <model> sets the run\'s ignored week and says so; off takes it away; with no run it says there is none', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(out(run(home, promptAt(dir, '/pace auto ignore Fable'))).reason).toContain('The run ignores the fable week')
    expect(feedIn(home).snapshot.auto).toMatchObject({ ignore: ['fable'] })
    expect(out(run(home, promptAt(dir, '/pace auto ignore fable off'))).reason).toContain('The run counts the fable week again')
    expect(feedIn(home).snapshot.auto?.ignore).toBeUndefined()
    expect(out(run(homeWith(), promptAt(dir, '/pace auto ignore fable'))).reason).toContain('not running')
  })

  test('/pace status says where the run is, or how to start one, and sends the model nothing', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    const r = out(run(home, promptAt(dir, '/pace status')))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('auto ▶ · turn 1/40 · .pace/plan.json')
    expect(out(run(homeWith(), promptAt(dir, '/pace status'))).reason).toContain('No run under way')
  })

  test('/pace auto off ends it', () => {
    const dir = work()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(out(run(home, promptAt(dir, '/pace auto off'))).reason).toBe('Auto mode off')
    expect(feedIn(home).snapshot.auto ?? null).toBeNull()
  })
})

describe('warnings in Codex', () => {
  test('are said in Codex\'s UI once per window', () => {
    const home = homeWith({ percent: 85 })
    expect(out(run(home, input('Stop'))).systemMessage).toContain('85% used')
    expect(out(run(home, input('Stop'))).systemMessage).toBeUndefined()
  })
})

describe('a run in Codex, on a plan file', () => {
  /** A folder with a plan file (two steps) and its run file, which is where the session runs */
  function workJson(): { dir: string; plan: Plan; text: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pace-work-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return { dir, plan, text }
  }
  const runFileOf = (dir: string, plan: Plan) => {
    const r = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), plan)
    if (!r.ok) throw new Error('run.json is refused')
    return r.value
  }

  test('the MCP server is given the plan file\'s steps, so the agent\'s step done is understood', () => {
    const { dir } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(JSON.parse(readFileSync(join(mcpDir(home), 'codex.run.json'), 'utf8')).steps.map((s: { text: string }) => s.text)).toEqual(['Read the feed.', 'Draw the band.'])
    expect(mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' }).content[0].text).toContain('Ticked step 1')
  })

  test('a step done is ticked in run.json with its evidence and Codex as the host, plan.json is left byte for byte, and the turn goes on to the next step', () => {
    const { dir, plan, text } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(runFileOf(dir, plan)).toMatchObject({ phase: 'running', mode: 'auto' })
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    const stopped = out(run(home, stopAt(dir, 'Done with one.')))
    expect(readFileSync(join(dir, '.pace/plan.json'), 'utf8')).toBe(text)
    const kept = runFileOf(dir, plan)
    expect(kept.steps['read-the-feed']).toMatchObject({ state: 'done', done: { evidence: 'did it', by: { host: 'codex' } } })
    expect(kept.steps['draw-the-band']!.state).toBe('todo')
    expect(stopped.reason).toContain('Continue with the next unfinished step of .pace/plan.json')
    expect(JSON.parse(readFileSync(join(mcpDir(home), 'codex.run.json'), 'utf8')).steps.map((s: { state: string }) => s.state)).toEqual(['done', 'next'])
  })
})

describe('sub-steps, in Codex', () => {
  test('a sub-step done is ticked in run.json by the Stop that carries it, the step with its last; plan.json is left byte for byte', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-sub-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const withSubs = structuredClone(plan)
    withSubs.steps[0]!.substeps = [{ id: 'a', title: 'Part A' }, { id: 'b', title: 'Part B' }]
    const text = planText(withSubs)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(withSubs, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const stepOf = () => {
      const r = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), withSubs)
      if (!r.ok) throw new Error('run.json is refused')
      return r.value.steps['read-the-feed']!
    }
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_step_done', { step: 1, substep: 'a', evidence: 'did a' })
    run(home, stopAt(dir, 'Done with a.'))
    expect([stepOf().state, stepOf().substeps]).toEqual(['todo', { a: 'done', b: 'todo' }])
    mcpCall(home, 'pace_step_done', { step: 1, substep: 'b', evidence: 'did b' })
    run(home, stopAt(dir, 'Done with b.'))
    expect(stepOf()).toMatchObject({ state: 'done', substeps: { a: 'done', b: 'done' }, done: { evidence: 'did b', by: { host: 'codex' } } })
    expect(readFileSync(join(dir, '.pace/plan.json'), 'utf8')).toBe(text)
  })
})

describe('a plan file whose models are Codex\'s own ids, in Codex', () => {
  test('/pace auto starts a run on it: Codex ranks no model, and the first prompt goes on', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-own-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const own = structuredClone(plan)
    own.run.models = { floor: 'gpt-5.4-mini', main: 'gpt-5.6-sol', ceiling: 'gpt-5.6-sol' }
    const text = planText(own)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(own, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const started = JSON.stringify(out(run(homeWith(), promptAt(dir, '/pace auto .pace/plan.json'))))
    expect(started).toContain('Work through the plan in .pace/plan.json')
    expect(started).not.toContain('$.run.models')
  })
})

describe('a patch to a plan file, in Codex', () => {
  /** A folder with a plan file (two steps) and its run file */
  function workJson(): { dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pace-patch-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return { dir }
  }

  test('a replan with a patch is applied to the plan file and the run file at the Stop that carries it, and the review that follows says what came of it', () => {
    const { dir } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })
    const stopped = out(run(home, stopAt(dir, 'Noted.')))
    const next = JSON.parse(readFileSync(join(dir, '.pace/plan.json'), 'utf8'))
    expect(next.steps.map((s: { id: string }) => s.id)).toEqual(['read-the-feed', 'draw-the-band', 'ship-it'])
    expect(next.revisions.length).toBe(1)
    const kept = JSON.parse(readFileSync(join(dir, '.pace/run.json'), 'utf8'))
    expect(Object.keys(kept.steps)).toEqual(['read-the-feed', 'draw-the-band', 'ship-it'])
    expect(kept.plan.revision).toBe(1)
    expect(stopped.reason).toContain('Your patch was applied: added ship-it')
  })

  test('a patch that is refused changes neither file, and the review says to send it again', () => {
    const { dir } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    const planBefore = readFileSync(join(dir, '.pace/plan.json'), 'utf8')
    const stepsBefore = JSON.parse(readFileSync(join(dir, '.pace/run.json'), 'utf8')).steps
    mcpCall(home, 'pace_replan', { why: 'a step is wrong', patch: [{ kind: 'remove', id: 'no-such-step' }] })
    const stopped = out(run(home, stopAt(dir, 'Noted.')))
    // The run file is kept on each event (its turns and phase move), what a patch would change is the plan and the steps
    expect(readFileSync(join(dir, '.pace/plan.json'), 'utf8')).toBe(planBefore)
    expect(JSON.parse(readFileSync(join(dir, '.pace/run.json'), 'utf8')).steps).toEqual(stepsBefore)
    expect(stopped.reason).toContain('Send it again, corrected')
  })
})

describe('the plan state\'s ticks, in Codex', () => {
  test('are what the run counts from: the run file\'s own count, which is not the steps done once a step was reopened or dropped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-ticks-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    const { sum: _sum, ...seed } = seedRun(plan, done, 1, 1, sha256Hex(text))
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(sealed({ ...seed, ticks: 5 }), null, 2) + '\n')
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    // The file the MCP server answers from says the plan state's count (the steps done alone, none, would say none), so the events it queues carry it and the run counts from it
    expect(JSON.parse(readFileSync(join(mcpDir(home), 'codex.run.json'), 'utf8')).ticks).toBe(5)
    expect(mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' }).content[0].text).toContain('Ticked step 1')
    run(home, stopAt(dir, 'Done with one.'))
    expect(JSON.parse(readFileSync(join(mcpDir(home), 'codex.run.json'), 'utf8')).ticks).toBe(6)
  })
})

describe('a plan file that breaks mid-run, in Codex', () => {
  function brokenJson(): string {
    const dir = mkdtempSync(join(tmpdir(), 'pace-broken-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return dir
  }
  const breakPlan = (dir: string) => writeFileSync(join(dir, '.pace/plan.json'), readFileSync(join(dir, '.pace/plan.json'), 'utf8').replace('"v": 1', '"v": 2'))

  test('is said at the prompt that meets it, once, with its paths, and a step done after it is answered with why where it used to say the plan has no steps', () => {
    const dir = brokenJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    run(home, stopAt(dir, 'Setup.'))
    // A person's edit between two turns is accepted, so the plan that breaks here is the plan the run goes on with
    breakPlan(dir)
    const first = JSON.stringify(out(run(home, promptAt(dir, 'carry on'))))
    expect(first).toContain('.pace/plan.json is refused')
    expect(first).toContain('$.v')
    const answer = mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    expect(answer.isError).toBe(true)
    expect(answer.content[0].text).toContain('.pace/plan.json is refused')
    expect(JSON.stringify(out(run(home, stopAt(dir, 'Still going.'))))).not.toContain('.pace/plan.json is refused')
  })
})

describe('a run file that is refused, in Codex', () => {
  /** A plan file whose run file is then hand-edited into something the reader refuses */
  function refusedJson(): string {
    const dir = mkdtempSync(join(tmpdir(), 'pace-work-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return dir
  }
  const spoil = (dir: string) => writeFileSync(join(dir, '.pace/run.json'), '{ hand edited, not JSON')
  const said = (r: { stdout: string }) => JSON.stringify(out(r))
  const refusal = /run\.json|run file/

  test('the command that starts the run shows a run file that cannot be kept, and the Stops after it do not repeat it', () => {
    const dir = refusedJson()
    const home = homeWith()
    chmodSync(join(dir, '.pace'), 0o555)
    try {
      const r = run(home, promptAt(dir, '/pace auto .pace/plan.json'))
      expect(said(r)).toMatch(refusal)
      expect(said(run(home, stopAt(dir, 'Done with one.')))).not.toMatch(refusal)
    } finally { chmodSync(join(dir, '.pace'), 0o755) }
  })

  test('a refusal met at a Stop is shown once, the next Stops do not repeat it', () => {
    const dir = refusedJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    spoil(dir)
    const first = said(run(home, stopAt(dir, 'Done with one.')))
    const second = said(run(home, stopAt(dir, 'Still going.')))
    expect(first).toMatch(refusal)
    expect(second).not.toMatch(refusal)
  })

  test('a refusal met at a prompt of the person\'s is shown, and not again at the Stop after it', () => {
    const dir = refusedJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    spoil(dir)
    const prompted = said(run(home, promptAt(dir, 'carry on')))
    const stopped = said(run(home, stopAt(dir, 'Done with one.')))
    expect(prompted).toMatch(refusal)
    expect(stopped).not.toMatch(refusal)
  })

  test('a refusal met at an Interrupt is shown', () => {
    const dir = refusedJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    spoil(dir)
    expect(said(run(home, at(input('Interrupt'), dir)))).toMatch(refusal)
  })

  test('a Stop that sends the next prompt shows the refusal beside it', () => {
    const dir = refusedJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    spoil(dir)
    const r = out(run(home, stopAt(dir, 'Done with one.')))
    expect(r.decision).toBe('block')
    expect(r.systemMessage).toMatch(refusal)
  })
})

describe('a plan file changed during a turn, in Codex', () => {
  /** A folder with a plan file (two steps) and its run file */
  function workJson(): { dir: string; text: string; file: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pace-guard-'))
    const { plan, done } = stepsOf(['Read the feed.', 'Draw the band.'])
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return { dir, text, file: join(dir, '.pace/plan.json') }
  }
  const edited = (text: string) => text.replace('Read the feed.', 'Read the feed twice.')
  const saidOf = (r: { systemMessage?: string }) => r.systemMessage ?? ''

  test('a rewrite of the plan file between a prompt and its Stop is put back byte for byte, the edit kept beside it, said, and owed a review', () => {
    const { dir, text, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    writeFileSync(file, edited(text))
    const stopped = out(run(home, stopAt(dir, 'Done.')))
    expect(readFileSync(file, 'utf8')).toBe(text)
    expect(readFileSync(file + '.rejected', 'utf8')).toBe(edited(text))
    expect(saidOf(stopped)).toContain('.pace/plan.json was edited during the turn and pace put it back')
    // The review it owes is the Stop's next prompt: the turn's edit is work, not a stall to nudge
    expect(stopped.reason).toContain('Review the plan in .pace/plan.json')
    expect(stopped.reason).toContain('was edited during the turn')
  })

  test('a replan queued in the turn is applied by the Stop and is not put back', () => {
    const { dir, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })
    const stopped = out(run(home, stopAt(dir, 'Noted.')))
    expect(JSON.parse(readFileSync(file, 'utf8')).steps.map((s: { id: string }) => s.id)).toEqual(['read-the-feed', 'draw-the-band', 'ship-it'])
    expect(existsSync(file + '.rejected')).toBe(false)
    expect(JSON.stringify(stopped)).not.toContain('was edited during the turn')
  })

  test('a replan queued after a shell rewrote the plan is refused: the Stop puts the rewrite back, and the patch is not kept as pace\'s own', () => {
    const { dir, text, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    writeFileSync(file, edited(text))
    mcpCall(home, 'pace_replan', { why: 'a step is missing', patch: [{ kind: 'add', title: 'Ship it' }] })
    out(run(home, stopAt(dir, 'Noted.')))
    expect(readFileSync(file, 'utf8')).toBe(text)
    expect(readFileSync(file + '.rejected', 'utf8')).toBe(edited(text))
    expect(JSON.parse(readFileSync(file, 'utf8')).steps.map((s: { id: string }) => s.id)).toEqual(['read-the-feed', 'draw-the-band'])
  })

  test('a person\'s edit between two turns is accepted: the next prompt takes it as the baseline', () => {
    const { dir, text, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    run(home, stopAt(dir, 'One.'))
    writeFileSync(file, edited(text))
    run(home, promptAt(dir, 'carry on'))
    const stopped = out(run(home, stopAt(dir, 'Two.')))
    expect(readFileSync(file, 'utf8')).toBe(edited(text))
    expect(existsSync(file + '.rejected')).toBe(false)
    expect(JSON.stringify(stopped)).not.toContain('was edited during the turn')
  })

  test('a Stop with no baseline file does nothing about the plan and does not fail', () => {
    const { dir, text, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    for (const f of readdirSync(join(home, '.local/state/pace/codex')).filter(n => n.endsWith('.plan-base.json'))) rmSync(join(home, '.local/state/pace/codex', f))
    writeFileSync(file, edited(text))
    const r = run(home, stopAt(dir, 'Done.'))
    expect(r.status).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(edited(text))
    expect(existsSync(file + '.rejected')).toBe(false)
  })

  test('a baseline that cannot be read is no baseline: the Stop does nothing about the plan', () => {
    const { dir, text, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    for (const f of readdirSync(join(home, '.local/state/pace/codex')).filter(n => n.endsWith('.plan-base.json'))) writeFileSync(join(home, '.local/state/pace/codex', f), '{not json')
    writeFileSync(file, edited(text))
    const r = run(home, stopAt(dir, 'Done.'))
    expect(r.status).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(edited(text))
  })

  test('a turn that goes on from a Stop with no prompt of a person\'s is guarded as well: the edit made in it is put back', () => {
    const { dir, text, file } = workJson()
    const home = homeWith()
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(out(run(home, stopAt(dir, 'One.'))).decision).toBe('block')
    writeFileSync(file, edited(text))
    const stopped = out(run(home, stopAt(dir, 'Two.')))
    expect(readFileSync(file, 'utf8')).toBe(text)
    expect(readFileSync(file + '.rejected', 'utf8')).toBe(edited(text))
    expect(saidOf(stopped)).toContain('was edited during the turn')
  })
})

/** A scratch git repo with a plan in it, where the session runs and the board is */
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
/** Codex as the MCP server registers it on the board: its host, no session id, no pane outside tmux */
const CODEX = { host: 'codex', provider: 'codex', session: null, pane: null }
const FROM_PI = { host: 'pi', provider: 'pi', session: 'p-1', pane: null }
const WAKE = 'pace: a message for you is on the board, from a-pi-2: read it with pace_inbox.'
/** Codex on the board (a-codex-1) and a message to it from a second session (a-pi-2) */
async function messaged(dir: string, body = 'secret words'): Promise<void> {
  await callBoard(boardCall('pace_say', { to: 'all', body: 'register me' }), CODEX, dir, Date.now())
  await callBoard(boardCall('pace_say', { to: 'a-codex-1', body, kind: 'question' }), FROM_PI, dir, Date.now())
}

describe('the board in Codex', () => {
  test('a Stop tells the session of a message by blocking with the wake text, once, and never with its words; a new message is told again; no run is needed', async () => {
    const dir = repoWork()
    const home = homeWith()
    await messaged(dir)
    const r = run(home, stopAt(dir, 'Done.'))
    expect(out(r)).toEqual({ decision: 'block', reason: WAKE })
    expect(r.stdout).not.toContain('secret')
    expect(out(run(home, stopAt(dir, 'Done again.')))).toEqual({})
    await callBoard(boardCall('pace_say', { to: 'a-codex-1', body: 'and again' }), FROM_PI, dir, Date.now())
    // The first is still unread: the board says there are two, which is news
    expect(out(run(home, stopAt(dir, 'Done.'))).reason).toContain('2 messages')
  })

  test('a prompt of the person\'s carries what is unread as context, once, and the Stop after it does not tell it again', async () => {
    const dir = repoWork()
    const home = homeWith()
    await messaged(dir)
    const r = out(run(home, promptAt(dir, 'carry on')))
    expect(r.hookSpecificOutput).toEqual({ hookEventName: 'UserPromptSubmit', additionalContext: WAKE })
    expect(out(run(home, promptAt(dir, 'carry on')))).toEqual({})
    expect(out(run(home, stopAt(dir, 'Done.')))).toEqual({})
  })

  test('a wait on a message is cleared by one from a second session, at the Stop, before the wake text', async () => {
    const dir = repoWork()
    const home = homeWith()
    await callBoard(boardCall('pace_say', { to: 'all', body: 'register me' }), CODEX, dir, Date.now())
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    expect(mcpCall(home, 'pace_wait', { items: [{ kind: 'message', max: 60 }] }).isError).toBe(false)
    await callBoard(boardCall('pace_say', { to: 'a-codex-1', body: 'ping' }), FROM_PI, dir, Date.now())
    const r = out(run(home, stopAt(dir, 'Waiting.'), { PACE_HOOK_BUDGET_MS: '4000' }))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('a message from a-pi-2')
  })

  test('a folder outside any repo, or a message for another agent, tells the session nothing', async () => {
    const home = homeWith()
    expect(out(run(home, stopAt(work(), 'Done.')))).toEqual({})
    const dir = repoWork()
    await callBoard(boardCall('pace_say', { to: 'all', body: 'register me' }), CODEX, dir, Date.now())
    await callBoard(boardCall('pace_say', { to: 'a-pi-2', body: 'not for codex' }), FROM_PI, dir, Date.now())
    expect(out(run(home, stopAt(dir, 'Done.')))).toEqual({})
  })
})

describe('the person on the board from Codex', () => {
  const asking = async (dir: string, body = 'which door?') => {
    await callBoard(boardCall('pace_say', { to: 'all', body: 'register me' }), CODEX, dir, Date.now())
    await callBoard(boardCall('pace_say', { to: 'user', body, kind: 'question' }), CODEX, dir, Date.now())
  }
  const inboxOf = async (dir: string) => JSON.stringify(await callBoard(boardCall('pace_inbox', {}), CODEX, dir, Date.now()))

  test('/pace say to an agent is on the board from nobody, and the answer says so', async () => {
    const dir = repoWork()
    const home = homeWith()
    await callBoard(boardCall('pace_say', { to: 'all', body: 'register me' }), CODEX, dir, Date.now())
    const r = out(run(home, promptAt(dir, '/pace say a-codex-1 take the left door')))
    expect(r.decision).toBe('block')
    expect(r.reason).toContain('Said to a-codex-1')
    expect(await inboxOf(dir)).toContain('take the left door')
  })

  test('/pace say to an agent that asked is its answer', async () => {
    const dir = repoWork()
    const home = homeWith()
    await asking(dir)
    expect(out(run(home, promptAt(dir, '/pace say a-codex-1 the left one'))).reason).toContain("Answered a-codex-1's question")
  })

  test('/pace task is on the board; a refusal says the board\'s words and writes nothing', async () => {
    const dir = repoWork()
    const home = homeWith()
    await callBoard(boardCall('pace_say', { to: 'all', body: 'register me' }), CODEX, dir, Date.now())
    expect(out(run(home, promptAt(dir, '/pace task a-codex-1 build the thing'))).reason).toContain('Handed')
    expect(await inboxOf(dir)).toContain('build the thing')
    const bare = work()
    const r = out(run(home, promptAt(bare, '/pace say a-codex-1 hello')))
    expect(r.decision).toBe('block')
    expect(r.reason).not.toContain('not in Codex yet')
    expect(r.reason).not.toContain('Said to')
    expect(existsSync(join(bare, '.git'))).toBe(false)
  })

  test('a question an agent asked is toasted once, and again for a new one, at a prompt and at a Stop', async () => {
    const dir = repoWork()
    const home = homeWith()
    await asking(dir)
    expect(out(run(home, promptAt(dir, 'carry on'))).systemMessage).toContain('asks you: which door?')
    expect(out(run(home, stopAt(dir, 'Done.'))).systemMessage).toBeUndefined()
    await callBoard(boardCall('pace_say', { to: 'user', body: 'and the window?', kind: 'question' }), CODEX, dir, Date.now())
    expect(out(run(home, stopAt(dir, 'Done.'))).systemMessage).toContain('2 questions for you')
    expect(out(run(home, promptAt(dir, 'again'))).systemMessage).toBeUndefined()
  })
})

describe('the person approves a spawn from Codex', () => {
  test('a spawn waiting for the person is toasted once', async () => {
    const dir = repoWork(), home = homeWith()
    const id = await waitingSpawn(dir, home)
    expect(out(run(home, promptAt(dir, 'carry on'))).systemMessage).toContain(id)
    expect(out(run(home, stopAt(dir, 'Done.'))).systemMessage).toBeUndefined()
  })

  test('/pace deny is the person\'s answer: nothing is started, and the toast does not come back', async () => {
    const dir = repoWork(), home = homeWith()
    const id = await waitingSpawn(dir, home)
    expect(out(run(home, promptAt(dir, `/pace deny ${id}`))).reason).toContain(`Denied ${id}: nothing was started.`)
    expect(out(run(home, promptAt(dir, 'carry on'))).systemMessage).toBeUndefined()
  })

  test('/pace approve asks the fleet again: a limit reached since the request denies it, saying why', async () => {
    const dir = repoWork(), home = homeWith()
    const id = await waitingSpawn(dir, home)
    fleetWith(home, 1)
    expect(out(run(home, promptAt(dir, `/pace approve ${id}`))).reason).toContain(`Denied ${id}: not started, the fleet is at its most: 1 agent.`)
  })
})

describe('a plan step that goes to the fleet, in Codex', () => {
  test('the Stop after the step before it delegates the step on the board and leaves the agent it needs waiting for the person; the run waits on the fleet and does not send the model on to the step', async () => {
    const home = homeWith()
    fleetWith(home, 8)
    const dir = repoWork()
    const { plan, done } = stepsOf(['One.', 'Two.'])
    const mine = structuredClone(plan)
    mine.steps[1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    mine.steps[1]!.substeps = [{ id: 'bars', title: 'the bars' }, { id: 'legend', title: 'the legend' }]
    const text = planText(mine)
    mkdirSync(join(dir, '.pace'), { recursive: true })
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    // The run waits on the spawn for the person: the hook waits it out for its budget, then leaves it for the next hook
    const stopped = out(run(home, stopAt(dir, 'Done with one.'), { PACE_HOOK_BUDGET_MS: '1500' }))
    const view = await callBoard(boardCall('pace_board', {}), { host: 'claude', provider: 'claude', session: 's-9', pane: '%2' }, dir, Date.now(), { home })
    expect(view.text).toContain('Two.')
    expect(view.text).toContain('review')
    expect(stopped.reason ?? '').not.toContain('Continue with the next unfinished step')
    // The task is the step's, from Codex, for the role of the template, with what the agent is told; and the run, which the answer put on a wait for that task (a spawn that waits for the person cancels it when it is denied), keeps it
    const board = readBoardStore(dir)
    if (board.state !== 'ok') throw new Error('the board is ' + board.state)
    const [taskId, task] = Object.entries(board.value.tasks)[0]!
    expect(task).toMatchObject({ title: 'Two.', from: 'a-codex-1', role: 'reviewer', step: { plan: '.pace/plan.json', id: 'two' } })
    expect(task!.brief).toContain('- the bars\n- the legend')
    expect(task!.brief).toContain('This is step two of the plan .pace/plan.json')
    const kept = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), mine)
    if (!kept.ok) throw new Error('run.json is refused')
    expect(kept.value.fleet).toMatchObject({ id: 'two', asked: true, answered: true, task: taskId })
    expect(kept.value.waits[0]!.items[0]).toMatchObject({ kind: 'delegated', task: taskId })
  })

  test('a first step that is the fleet\'s is delegated on the board by the `/pace auto` that starts the run, which does not send the model on to it', async () => {
    const home = homeWith()
    fleetWith(home, 8)
    const dir = repoWork()
    const { plan, done } = stepsOf(['One.', 'Two.'])
    const mine = structuredClone(plan)
    mine.steps[0]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    const text = planText(mine)
    mkdirSync(join(dir, '.pace'), { recursive: true })
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const started = out(run(home, promptAt(dir, '/pace auto .pace/plan.json')))
    // The live trial: the start sent the first prompt on to the model, which did the step itself in its first turn
    expect(started.reason ?? '').not.toContain('Start with its first unfinished step')
    const board = readBoardStore(dir)
    if (board.state !== 'ok') throw new Error('the board is ' + board.state)
    const [taskId, task] = Object.entries(board.value.tasks)[0]!
    expect(task).toMatchObject({ title: 'One.', from: 'a-codex-1', role: 'reviewer', step: { plan: '.pace/plan.json', id: 'one' } })
    const kept = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), mine)
    if (!kept.ok) throw new Error('run.json is refused')
    expect(kept.value.fleet).toMatchObject({ id: 'one', asked: true, answered: true, task: taskId })
  })
})

describe('a plan step for the fleet follows the policy Codex runs under, in Codex', () => {
  const stepStopped = (word: string) => {
    const home = homeWith()
    fleetWith(home, 8)
    const tmux = fakeTmux(home)
    const env = { ...tmux.env, TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%4', PACE_HOOK_BUDGET_MS: '1500' }
    const dir = repoWork()
    const { plan, done } = stepsOf(['One.', 'Two.'])
    const mine = structuredClone(plan)
    mine.steps[1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    const text = planText(mine)
    mkdirSync(join(dir, '.pace'), { recursive: true })
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    run(home, at(prompt('/pace auto .pace/plan.json'), dir, { permission_mode: word }), env)
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did it' })
    run(home, at(hookInput('Stop', null), dir, { last_assistant_message: 'Done with one.', permission_mode: word }), env)
    const board = readBoardStore(dir)
    if (board.state !== 'ok') throw new Error('the board is ' + board.state)
    return { started: tmux.calls().some(c => c[0] === 'new-window'), spawns: Object.values(board.value.spawns).map(s => s.state) }
  }

  test('under bypassPermissions (Codex on never) the agent is started; under default (on-request) the spawn waits for the person', () => {
    const auto = stepStopped('bypassPermissions')
    expect(auto.started).toBe(true)
    expect(auto.spawns).not.toContain('pending')
    const ask = stepStopped('default')
    expect(ask.started).toBe(false)
    expect(ask.spawns).toEqual(['pending'])
  })
})

describe('a check of the plan, in Codex, which runs no check as data', () => {
  test('the check a tick asks for is ended as unstarted, with why: the run records it, shows none running, and the model is told', () => {
    const home = homeWith()
    const dir = repoWork()
    const { plan, done } = stepsOf(['One.', 'Two.'])
    const mine = structuredClone(plan)
    mine.checks.push({ id: 'each', command: { shell: 'true' }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'each-step', retries: 0 } as never)
    const text = planText(mine)
    mkdirSync(join(dir, '.pace'), { recursive: true })
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    run(home, promptAt(dir, '/pace auto .pace/plan.json'))
    mcpCall(home, 'pace_step_done', { step: 1, evidence: 'did one' })
    const stopped = out(run(home, stopAt(dir, 'Done with one.'), { PACE_HOOK_BUDGET_MS: '1500' }))
    const kept = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), mine)
    if (!kept.ok) throw new Error('run.json is refused')
    expect(kept.value.checks?.each?.last?.result).toBe('unstarted')
    expect(kept.value.checks?.each?.running ?? null).toBe(null)
    expect(JSON.stringify(stopped)).toContain('Codex runs no check as data')
    // on the plan as it stands (the run's current revision), not one that changed while it ran
    expect(JSON.stringify(stopped)).not.toContain('changed while it ran')
  })
})

describe('a step for the fleet that comes back, in Codex', () => {
  /** A repo with the plan file (the second step the fleet's, checked by "tests": the marker is in the worktree the agent works in) and a linked worktree for the agent */
  function checkedWork(): { dir: string; tree: string; home: string; mine: Plan } {
    const home = homeWith()
    fleetWith(home, 8)
    const dir = repoWork()
    const tree = join(mkdtempSync(join(tmpdir(), 'pace-tree-')), 'tree')
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'feat', tree], { cwd: dir })
    // a third step, so that the run goes on after the second and says what became of it
    const { plan, done } = stepsOf(['One.', 'Two.', 'Three.'])
    const mine = structuredClone(plan)
    mine.steps[1]!.agent = { where: 'fleet', use: 'review', type: null, model: null, effort: null, host: null } as never
    mine.steps[1]!.verify = 'tests'
    mine.checks.push({ id: 'tests', command: { shell: 'test -f marker.txt' }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 } as never)
    const text = planText(mine)
    mkdirSync(join(dir, '.pace'), { recursive: true })
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(mine, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    return { dir, tree, home, mine }
  }
  /** The run is at the step: asked, and waiting on the task the board made for it. The Stop waits its budget out, then leaves the wait to the next hook */
  function waiting(w: ReturnType<typeof checkedWork>): string {
    run(w.home, promptAt(w.dir, '/pace auto .pace/plan.json'))
    mcpCall(w.home, 'pace_step_done', { step: 1, evidence: 'did it' })
    run(w.home, stopAt(w.dir, 'Done with one.'), { PACE_HOOK_BUDGET_MS: '1000' })
    const board = readBoardStore(w.dir)
    if (board.state !== 'ok') throw new Error('the board is ' + board.state)
    return Object.keys(board.value.tasks)[0]!
  }
  /** An agent of the fleet (a reviewer, from Claude Code) in its own worktree takes the task and reports it in `state` */
  function agentReports(w: ReturnType<typeof checkedWork>, task: string, state: 'review' | 'failed'): void {
    const at = Date.now()
    const up = (change: Parameters<typeof updateBoard>[1]) => { const r = updateBoard(w.dir, change); if (!r.ok) throw new Error(r.error) }
    up(b => board.heartbeat(b, { at, agent: 'a-claude-3', info: { host: 'claude', template: 'review', role: 'reviewer', provider: 'claude', pane: null, session: 's-9', worktree: w.tree, branch: 'feat', capabilities: [], parent: null } }))
    up(b => board.claim(b, { at, agent: 'a-claude-3', task }))
    up(b => board.report(b, { at, agent: 'a-claude-3', task, state, result: { summary: 'wired the store', evidence: 'ran it', commit: null, artifacts: [] } }))
  }
  const stepOf = (w: ReturnType<typeof checkedWork>) => {
    const r = readRunFile(readFileSync(join(w.dir, '.pace/run.json'), 'utf8'), w.mine)
    if (!r.ok) throw new Error('run.json is refused')
    return r.value.steps['two']!
  }

  test('the task back, the next hook runs the step\'s check in the worktree the agent is in, and a pass ticks the step as that agent, with the check and its report as the evidence, and goes on', () => {
    const w = checkedWork()
    const task = waiting(w)
    expect(stepOf(w).state).toBe('todo')
    agentReports(w, task, 'review')
    writeFileSync(join(w.tree, 'marker.txt'), 'here')
    const said = JSON.stringify(out(run(w.home, promptAt(w.dir, 'carry on'))))
    expect(stepOf(w)).toMatchObject({ state: 'done', done: { by: { host: 'claude', agent: 'a-claude-3' } } })
    expect(stepOf(w).done!.evidence).toBe(`the check tests passed in the worktree of task ${task}; a-claude-3 reported: wired the store`)
    expect(said).toContain('its check tests passed')
    // the task is closed on the board by the session that delegated it, so the agent is free to be closed
    const board = readBoardStore(w.dir)
    expect(board.state === 'ok' && board.value.tasks[task]!.state).toBe('done')
  })

  test('a check that fails there ticks nothing, and the session is told which agent has the step and what failed', () => {
    const w = checkedWork()
    const task = waiting(w)
    agentReports(w, task, 'review')
    // the marker is in the repo's own folder, not in the agent's worktree: the check looks where the task was done
    writeFileSync(join(w.dir, 'marker.txt'), 'here')
    const said = JSON.stringify(out(run(w.home, promptAt(w.dir, 'carry on'))))
    expect(stepOf(w).state).toBe('todo')
    expect(said).toContain('was handed to a-claude-3')
    expect(said).toContain('its check tests failed')
    // and the task stays in review: the session may send it back
    const board = readBoardStore(w.dir)
    expect(board.state === 'ok' && board.value.tasks[task]!.state).toBe('review')
  })

  test('a task that failed is not checked: the session is told it could not be', () => {
    const w = checkedWork()
    const task = waiting(w)
    agentReports(w, task, 'failed')
    writeFileSync(join(w.tree, 'marker.txt'), 'here')
    const said = JSON.stringify(out(run(w.home, promptAt(w.dir, 'carry on'))))
    expect(stepOf(w).state).toBe('todo')
    expect(said).toContain(`task ${task} is failed, not back for review`)
  })
})
