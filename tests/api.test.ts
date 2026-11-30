import { describe, expect, test } from 'claude-code/testing'
import { actionOf, board, boardtools, BOARD_TOOLS, boardCallOf, isBoardTool, fleetfile, plainText, goesToModel, plansFor, route, runEffects, viewLines, warmStep, type Host, type RunHost, type WarmStepInput, ACTIVITY_WHERE, liveOf } from '../core/api.ts'
import { idle, step, type Effect } from '../core/run.ts'
import type { PaceFeed } from '../core/pacing/host.ts'
import { snapshotOf } from '../core/pacing/model.ts'
import { commandOf } from '../core/command.ts'
import { planOf, planTextOf, runOf } from '../testing/planfixture.ts'

const H = 3600_000
const NOW = Date.UTC(2026, 10, 5, 12)

// Each host as it declares itself: its surfaces in the order it prefers them, and what it can do to its agent
const claude: Host = { name: 'Claude Code', input: 'prompt', surfaces: ['split', 'pane', 'window', 'band', 'status', 'toast'], drives: ['prompt', 'compact', 'clear', 'effort', 'model', 'ping'], cache: true }
const codex: Host = { name: 'Codex', input: 'prompt', surfaces: ['split', 'answer', 'window'], drives: ['prompt'], cache: false, holdUpTo: 9 * 60_000 }
const pi: Host = { name: 'pi', input: 'editor', surfaces: ['overlay', 'split', 'band', 'status', 'toast'], drives: ['prompt', 'compact', 'effort'], cache: true }
const agy: Host = { name: 'Antigravity', input: 'prompt', surfaces: ['window', 'toast'], drives: [], cache: false }
const noTmux = (h: Host): Host => ({ ...h, surfaces: h.surfaces.filter(s => s !== 'split') })

const r = (args: string, h: Host) => route(commandOf(args), h)

describe('views go to the surface the host prefers', () => {
  test('/pace opens the charts on the first surface that shows them', () => {
    expect(r('', claude)).toEqual({ kind: 'open', view: 'pane', surface: 'split' })
    expect(r('', noTmux(claude))).toEqual({ kind: 'open', view: 'pane', surface: 'pane' })
    expect(r('', pi)).toEqual({ kind: 'open', view: 'pane', surface: 'overlay' })
    expect(r('', noTmux(codex))).toEqual({ kind: 'open', view: 'pane', surface: 'answer' })
    expect(r('', agy)).toEqual({ kind: 'open', view: 'pane', surface: 'window' })
  })

  test('the plan opens in a split, else the host\'s own surface', () => {
    expect(r('timeline', pi)).toEqual({ kind: 'open', view: 'plan', surface: 'split', files: [], timeline: true })
    expect(r('plan a.md b.md', noTmux(pi))).toEqual({ kind: 'open', view: 'plan', surface: 'overlay', files: ['a.md', 'b.md'] })
    expect(r('timeline', noTmux(codex))).toEqual({ kind: 'open', view: 'plan', surface: 'answer', files: [], timeline: true })
  })

  test('split, pane and window each ask for their surface, and say so when the host has none', () => {
    expect(r('split', codex)).toEqual({ kind: 'open', view: 'pane', surface: 'split' })
    const split = r('split', noTmux(pi))
    expect(split).toEqual({ kind: 'open', view: 'pane', surface: 'overlay', note: 'Not inside tmux; the charts open here' })
    expect(r('pane', claude)).toEqual({ kind: 'open', view: 'pane', surface: 'pane' })
    expect(r('pane', codex)).toEqual({ kind: 'open', view: 'pane', surface: 'answer' })
    expect(r('window', claude)).toEqual({ kind: 'open', view: 'pane', surface: 'window' })
    expect(r('window', pi)).toEqual({ kind: 'open', view: 'pane', surface: 'overlay', note: 'pi has no window of its own; the charts open here' })
  })

  test('the band is said to be in place where the host shows it, and opens beside the others', () => {
    expect(r('band', pi)).toEqual({ kind: 'say', text: 'The band is above the editor; /pace hide hides it' })
    expect(r('band', claude)).toEqual({ kind: 'say', text: 'The band is above the prompt; /pace hide hides it' })
    expect(r('band', codex)).toEqual({ kind: 'open', view: 'band', surface: 'split' })
    expect(r('band', noTmux(codex))).toEqual({ kind: 'open', view: 'band', surface: 'answer' })
    expect(r('band', agy)).toEqual({ kind: 'open', view: 'band', surface: 'window' })
  })

  test('activity opens in a split, as /pace split does: tmux, else a terminal window, never a pane', () => {
    expect(r('activity', claude)).toEqual({ kind: 'open', view: 'activity', surface: 'split' })
    expect(r('activity', codex)).toEqual({ kind: 'open', view: 'activity', surface: 'split' })
    expect(r('activity', agy)).toEqual({ kind: 'open', view: 'activity', surface: 'window' })
    // pi with neither has nowhere to draw it: it says where it opens
    expect(r('activity', noTmux(pi))).toEqual({ kind: 'say', text: ACTIVITY_WHERE })
  })

  test('the fleet opens as /pace split does on every host: a tmux split, else the pane pace has', () => {
    expect(r('fleet', claude)).toEqual({ kind: 'open', view: 'fleet', surface: 'split' })
    expect(r('fleet', pi)).toEqual({ kind: 'open', view: 'fleet', surface: 'split' })
    expect(r('fleet', codex)).toEqual({ kind: 'open', view: 'fleet', surface: 'split' })
    expect(r('fleet', noTmux(claude))).toEqual({ kind: 'open', view: 'fleet', surface: 'pane' })
    expect(r('fleet', noTmux(pi))).toEqual({ kind: 'open', view: 'fleet', surface: 'overlay' })
  })
})

describe('what drives the agent goes where the host can carry it out', () => {
  test('auto mode runs where the host can send a prompt', () => {
    expect(r('auto', codex)).toEqual({ kind: 'auto', plan: '.pace/plan.json', max: 40 })
    expect(r('auto off', pi)).toEqual({ kind: 'stop', ultra: false, text: 'Auto mode off' })
    expect(r('auto resume', codex)).toEqual({ kind: 'resume' })
    expect(r('auto burst', pi)).toEqual({ kind: 'burst', on: true })
    expect(r('status', pi)).toEqual({ kind: 'status' })
    expect(r('status', codex)).toEqual({ kind: 'status' })
    expect(r('status', agy)).toEqual({ kind: 'say', text: 'Auto mode is not in Antigravity: pace cannot send it a prompt' })
    expect(r('auto ignore fable', pi)).toEqual({ kind: 'ignore', model: 'fable', on: true })
    expect(r('auto ignore fable off', codex)).toEqual({ kind: 'ignore', model: 'fable', on: false })
    expect(r('auto ignore fable', agy)).toEqual({ kind: 'say', text: 'Auto mode is not in Antigravity: pace cannot send it a prompt' })
    expect(r('auto', agy)).toEqual({ kind: 'say', text: 'Auto mode is not in Antigravity: pace cannot send it a prompt' })
  })

  test('ultra pace runs where the host can change the model or its thinking (ADR 0021); its gears climb the host\'s ladder', () => {
    expect(r('ultra PLAN.md 20 mini..sol', pi)).toEqual({ kind: 'ultra', plan: 'PLAN.md', max: 20, turnsGiven: true, floor: 'mini', ceiling: 'sol' })
    expect(r('ultra off', pi)).toEqual({ kind: 'stop', ultra: true, text: 'Ultra pace off' })
  })

  test('ultra pace runs where the host can change the model', () => {
    expect(r('ultra', claude)).toEqual({ kind: 'ultra', plan: '.pace/plan.json', max: 80 })
    expect(r('ultra preview', claude)).toEqual({ kind: 'preview' })
    expect(r('ultra', codex)).toEqual({ kind: 'say', text: 'Ultra pace is not in Codex: it changes the model and the effort turn by turn, and pace cannot change them there' })
    expect(r('ultra off', agy)).toEqual({ kind: 'say', text: 'Ultra pace is not in Antigravity: it changes the model and the effort turn by turn, and pace cannot change them there' })
  })

  test('on pace mode needs a host that can compact or lower the effort', () => {
    expect(r('on', pi)).toEqual({ kind: 'prefs', prefs: { onPace: true }, text: 'On pace mode on: compacts a heavy context while its cache is warm, keeps a large idle cache warm, and lowers the effort while the rate would gas a quota out' })
    expect(r('off', claude)).toEqual({ kind: 'prefs', prefs: { onPace: false }, text: 'On pace mode off' })
    expect(r('on', codex)).toEqual({ kind: 'say', text: 'On pace mode is not in Codex: pace cannot lower its effort or compact it. pace still warns before a quota gasses out' })
  })

  test('warm mode needs a cache the host reports, and pings only where it can', () => {
    expect(r('warm compact', pi)).toEqual({ kind: 'prefs', prefs: { warm: 'compact' }, text: 'Warm mode compact: with under 10 minutes of cache left and the agent idle, compacts (once until your next prompt)' })
    expect(r('warm ping', pi)).toEqual({ kind: 'say', text: 'pi cannot ping its cache: /pace warm compact keeps it warm by compacting' })
    expect(r('warm ping', claude)).toEqual({ kind: 'prefs', prefs: { warm: 'ping' }, text: 'Warm mode ping: with under 10 minutes of cache left and the agent idle, sends one word to keep it warm (once until your next prompt)' })
    expect(r('warm off', codex)).toEqual({ kind: 'say', text: 'Warm mode is not in Codex: it reports no prompt cache' })
  })

  test('warm mode is said to be missing where the host can neither ping nor compact, never sent in a circle', () => {
    const hermes: Host = { name: 'Hermes', input: 'prompt', surfaces: ['answer'], drives: ['prompt'], cache: true }
    const text = 'Warm mode is not in Hermes: pace cannot ping its cache or compact it'
    expect(r('warm ping', hermes)).toEqual({ kind: 'say', text })
    expect(r('warm compact', hermes)).toEqual({ kind: 'say', text })
  })

  test('a mode is set only where the host keeps it: over ACP nothing keeps on pace mode, so it says so', () => {
    const acp: Host = { name: 'this agent', input: 'prompt', surfaces: ['answer'], drives: ['prompt', 'effort'], cache: false, keeps: [] }
    expect(r('on', acp)).toEqual({ kind: 'say', text: 'On pace mode is not in this agent yet: pace keeps no modes there' })
  })

  test('the band and the status line are preferences where the host shows them', () => {
    expect(r('hide', pi)).toEqual({ kind: 'prefs', prefs: { band: false }, text: 'Pace band hidden; /pace show brings it back' })
    expect(r('line off', claude)).toEqual({ kind: 'prefs', prefs: { line: false }, text: 'Pace status line off' })
    expect(r('show', codex)).toEqual({ kind: 'say', text: 'Codex has no band of its own: /pace band opens one beside it' })
    expect(r('line on', agy)).toEqual({ kind: 'say', text: 'Antigravity has no status line pace can write to' })
  })

  test('refresh, close and errors', () => {
    expect(r('refresh', codex)).toEqual({ kind: 'refresh', text: 'Pace figures refreshed' })
    expect(r('close', claude)).toEqual({ kind: 'close' })
    expect(r('close', pi)).toEqual({ kind: 'say', text: 'Close the pace split with q there' })
    expect(r('nonsense', pi).kind).toBe('say')
  })
})

describe('keeping a cache warm, as far as the host can', () => {
  const MIN = 60_000
  // 55 minutes into an hour's cache: under ten minutes left
  const cached = (tokens: number) => ({ at: NOW - 55 * MIN, tokens, window: 272_000, ttl: '1h' as const })
  const input = (tokens: number, over: Partial<WarmStepInput> & Pick<WarmStepInput, 'prefs'>): WarmStepInput => {
    const cache = cached(tokens)
    return { cache, snap: snapshotOf({ samples: [], prompts: [], cache }, NOW), now: NOW, working: false, actions: 0, lastFor: null, ...over }
  }

  test('compacts with under ten minutes of cache left and the agent idle, in warm mode compact or on pace mode on a large context', () => {
    expect(warmStep(input(100_000, { prefs: { onPace: false, warm: 'compact' } }), pi)).toBe('compact')
    expect(warmStep(input(100_000, { prefs: { onPace: true, warm: 'off' } }), pi)).toBe('compact')
  })

  test('pings a small context where the host can, and does nothing where it cannot', () => {
    expect(warmStep(input(60_000, { prefs: { onPace: true, warm: 'off' } }), claude)).toBe('ping')
    expect(warmStep(input(60_000, { prefs: { onPace: true, warm: 'off' } }), pi)).toBeNull()
  })

  test('does nothing with warm mode off, while the agent works, or once already for this reply', () => {
    expect(warmStep(input(100_000, { prefs: { onPace: false, warm: 'off' } }), pi)).toBeNull()
    expect(warmStep(input(100_000, { prefs: { onPace: false, warm: 'compact' }, working: true }), pi)).toBeNull()
    expect(warmStep(input(100_000, { prefs: { onPace: false, warm: 'compact' }, lastFor: NOW - 55 * MIN }), pi)).toBeNull()
  })
})

describe('a view drawn for a surface that shows text', () => {
  const feed: PaceFeed = {
    version: 1, host: 'codex', provider: 'codex', session: 'c1', cwd: '/w', at: NOW,
    snapshot: { samples: [{ at: NOW, quotas: { five_hour: { percent: 40, resetsAt: NOW + 2 * H } } }], prompts: [NOW], cache: null, noCache: true },
  }
  const base = { feed, others: [], plans: [], now: NOW, cols: 90 }

  test('the charts and the band lead with the session, then its quotas', () => {
    const pane = plainText(viewLines('pane', base))
    expect(pane).toContain('5h')
    expect(pane).toContain('40%')
    expect(plainText(viewLines('band', base))).toContain('40%')
  })

  test('the fleet sets every live feed\'s provider side by side', () => {
    const claude: PaceFeed = { ...feed, host: 'claude', provider: 'claude', session: 'k1' }
    const text = plainText(viewLines('fleet', { ...base, others: [claude] }))
    expect(text).toContain('Codex')
    expect(text).toContain('Claude')
  })

  test('the plan shows each plan named with its steps', () => {
    const text = plainText(viewLines('plan', { ...base, plans: [{ plan: '.pace/plan.json', text: planTextOf({ steps: ['one', 'two'] }), run: JSON.stringify(runOf(planOf({ steps: ['one', 'two'] }), ['one'])) }] }))
    expect(text).toContain('.pace/plan.json')
    expect(text).toContain('two')
  })

  test('the plans a timeline shows: those named, else auto mode\'s, else the plan file', () => {
    expect(plansFor(feed, ['a.md'])).toEqual(['a.md'])
    expect(plansFor({ ...feed, snapshot: { ...feed.snapshot, auto: { plan: 'P.md', turns: 1, max: 40 } } }, [])).toEqual(['P.md'])
    expect(plansFor(feed, [])).toEqual(['.pace/plan.json'])
  })
})

describe('a view drawn live in a terminal', () => {
  test('activity is bin/activity.ts; the charts, the band and the fleet are bin/band.ts on the session\'s feed', () => {
    expect(liveOf('activity', '/h/f.json')).toEqual({ bin: 'bin/activity.ts', args: [] })
    // A harness's pane: every live session of it, by its provider and its account
    expect(liveOf('pane', '/h/f.json', { provider: 'codex' })).toEqual({ bin: 'bin/band.ts', args: ['--harness', 'codex'] })
    expect(liveOf('pane', '/h/f.json', { provider: 'codex', account: '1233abcd' })).toEqual({ bin: 'bin/band.ts', args: ['--harness', 'codex', '--account', '1233abcd'] })
    expect(liveOf('band', '/h/f.json')).toEqual({ bin: 'bin/band.ts', args: ['/h/f.json'] })
    expect(liveOf('fleet', '/h/f.json')).toEqual({ bin: 'bin/fleet.ts', args: [] })
  })

  test('the charts are a harness\'s: with no harness named there are none to draw, in the types and when run', () => {
    let refused = ''
    try {
      // @ts-expect-error a pane is drawn for a harness
      liveOf('pane', '/h/f.json')
    } catch (error) {
      refused = (error as Error).message
    }
    expect(refused).toMatch(/harness/)
  })
})

describe('a step\'s effects, carried out through the host\'s port', () => {
  /** A port that notes each call, in order */
  const fake = () => {
    const calls: string[] = []
    const host: RunHost = {
      store: s => { calls.push('store ' + s.phase) },
      send: (prompt, clear) => { calls.push('send ' + (clear ? 'clear ' : '') + prompt.slice(0, 8)) },
      recall: () => { calls.push('recall') },
      tick: i => { calls.push('tick ' + i) },
      replan: (why, patch) => { calls.push('replan ' + patch.length + ' ' + why) },
      answer: r => { calls.push('answer ' + r.ok) },
      arm: (t, at) => { calls.push('arm ' + t + ' ' + at) },
      disarm: t => { calls.push('disarm ' + t) },
      poll: id => { calls.push('poll ' + id) },
      unpoll: id => { calls.push('unpoll ' + id) },
      check: r => { calls.push('check ' + r) },
      killCheck: () => { calls.push('killCheck') },
      fanout: s => { calls.push('fanout ' + s.join()) },
      assign: (plan, id, title, use) => { calls.push('assign ' + plan + ' ' + id + ' ' + title + ' ' + use) },
      verify: (plan, id, check, task) => { calls.push('verify ' + plan + ' ' + id + ' ' + check + ' ' + task) },
      toast: t => { calls.push('toast ' + t.slice(0, 8)) },
    }
    return { calls, host }
  }
  const room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' } as const

  test('the state is stored before the first effect, and the effects then run in the order the step gave', async () => {
    const { state, effects } = step(idle(), { at: NOW, kind: 'start', plan: 'PLAN.md', max: 10, lacks: null }, room)
    const { calls, host } = fake()
    await runEffects(state, effects, host)
    expect(calls).toEqual(['store running', 'toast Auto mod', 'send Work thr'])
  })

  test('each kind of effect goes to its own method of the port', async () => {
    const effects: Effect[] = [
      { kind: 'send', prompt: 'prompt!!', clear: true }, { kind: 'recall' }, { kind: 'tick', index: 3 }, { kind: 'answer', result: { ok: false, text: 'x' } },
      { kind: 'arm', timer: 'hold', at: 5 }, { kind: 'disarm', timer: 'all' }, { kind: 'poll', id: 'w1', items: [] }, { kind: 'unpoll', id: 'w1' },
      { kind: 'check', revision: 2 }, { kind: 'killCheck' }, { kind: 'fanout', steps: ['a', 'b'] }, { kind: 'assign', plan: 'PLAN.md', id: 'build', title: 'Build it', use: 'impl' }, { kind: 'verify', plan: 'PLAN.md', id: 'build', check: 'tests', task: 't7' }, { kind: 'toast', text: 'toasted!' },
    ]
    const { calls, host } = fake()
    await runEffects(idle(), effects, host)
    expect(calls).toEqual(['send clear prompt!!', 'recall', 'tick 3', 'answer false', 'arm hold 5', 'disarm all', 'poll w1', 'unpoll w1', 'check 2', 'killCheck', 'fanout a,b', 'assign PLAN.md build Build it impl', 'verify PLAN.md build tests t7', 'toast toasted!'])
  })

  test('a host that cannot hand a step to the fleet has no assign, and the effect is nothing to it', async () => {
    const { calls, host } = fake()
    const { assign: _, ...without } = host
    await runEffects(idle(), [{ kind: 'assign', plan: 'PLAN.md', id: 'build', title: 'Build it', use: 'impl' }, { kind: 'toast', text: 'after' }], without)
    expect(calls).toEqual(['toast after'])
  })

  test('a host that cannot run the check of a step has no verify, and the effect is nothing to it', async () => {
    const { calls, host } = fake()
    const { verify: _, ...without } = host
    await runEffects(idle(), [{ kind: 'verify', plan: 'PLAN.md', id: 'build', check: 'tests', task: 't7' }, { kind: 'toast', text: 'after' }], without)
    expect(calls).toEqual(['toast after'])
  })

  test('a tick by an agent goes to the port with who it was, after its sub-step; one by no one has no fourth argument', async () => {
    const seen: unknown[][] = []
    const host: RunHost = { ...fake().host, tick: (...a: unknown[]) => { seen.push(a) } } as RunHost
    await runEffects(idle(), [{ kind: 'tick', index: 1, evidence: 'ok', by: { agent: 'a-codex-2', host: 'codex' } }, { kind: 'tick', index: 2, evidence: 'ok' }], host)
    expect(seen).toEqual([[1, 'ok', undefined, { agent: 'a-codex-2', host: 'codex' }], [2, 'ok']])
  })

  test('a tick goes to the port with the evidence it carries, and with none when it has none', async () => {
    const seen: unknown[] = []
    const host: RunHost = { ...fake().host, tick: (i, evidence) => { seen.push([i, evidence]) } }
    await runEffects(idle(), [{ kind: 'tick', index: 3, evidence: 'ran it' }, { kind: 'tick', index: 4 }], host)
    expect(seen).toEqual([[3, 'ran it'], [4, undefined]])
  })

  test('the API reaches the fleet file and the board by module: the schemas, the strict readers, the merge and the transitions', async () => {
    expect([typeof fleetfile.mergeFleet, typeof fleetfile.readFleet, typeof fleetfile.readRepoFleet, typeof fleetfile.Fleet, typeof fleetfile.RepoFleet]).toEqual(['function', 'function', 'function', 'object', 'object'])
    expect([typeof board.say, typeof board.claim, typeof board.requestSpawn, typeof board.readBoard, typeof board.Board, typeof board.emptyBoard]).toEqual(['function', 'function', 'function', 'function', 'object', 'function'])
  })

  test('a say and a task of the person\'s are the same action on every host: the words and who they are for', () => {
    for (const h of [claude, codex, pi, agy]) {
      expect(route({ kind: 'say', to: 'a-codex-2', body: 'hello' }, h)).toEqual({ kind: 'tell', to: 'a-codex-2', body: 'hello' })
      expect(route({ kind: 'task', to: 'implementer', body: 'do it' }, h)).toEqual({ kind: 'assign', to: 'implementer', body: 'do it' })
    }
  })

  test('an approval and a denial of a spawn are the same action on every host: the spawn they answer', () => {
    for (const h of [claude, codex, pi, agy]) {
      expect(route({ kind: 'approve', spawn: 's1' }, h)).toEqual({ kind: 'approve', spawn: 's1' })
      expect(route({ kind: 'deny', spawn: 's1' }, h)).toEqual({ kind: 'deny', spawn: 's1' })
    }
  })

  test('the API reaches the board\'s tools: their list, how a call is read, and what carries it out on a board', () => {
    expect([typeof boardtools.boardTool, typeof boardtools.secretIn, typeof boardtools.BOARD_PROTOCOL]).toEqual(['function', 'function', 'string'])
    expect([BOARD_TOOLS.length, typeof boardCallOf, typeof isBoardTool]).toEqual([7, 'function', 'function'])
  })

  test('a tick that names a sub-step passes it as the third argument, and one that does not passes none', async () => {
    const seen: unknown[][] = []
    const host: RunHost = { ...fake().host, tick: (...a) => { seen.push(a) } }
    await runEffects(idle(), [{ kind: 'tick', index: 1, evidence: 'x', substep: 'bars' }, { kind: 'tick', index: 2, evidence: 'y' }], host)
    expect(seen).toEqual([[1, 'x', 'bars'], [2, 'y']])
  })

  test('a port that is asynchronous is awaited, so a later effect never starts before an earlier one is done', async () => {
    const log: string[] = []
    const slow: RunHost = { ...fake().host, send: async () => { await Promise.resolve(); await Promise.resolve(); log.push('sent') }, toast: () => { log.push('toasted') } }
    await runEffects(idle(), [{ kind: 'send', prompt: 'p' }, { kind: 'toast', text: 't' }], slow)
    expect(log).toEqual(['sent', 'toasted'])
  })

  test('a state with no change stores nothing: only an effect list that starts with store stores', async () => {
    const { calls, host } = fake()
    await runEffects(idle(), [{ kind: 'toast', text: 'only a toast' }], host)
    expect(calls).toEqual(['toast only a t'])
  })
})

describe('a /pace command as a host forwards it', () => {
  const HOST = { name: 'Claude Code', input: 'prompt', surfaces: ['pane', 'window', 'band', 'status', 'toast'], drives: ['prompt', 'compact', 'clear', 'effort', 'model', 'ping'], cache: true } as const

  test('actionOf is the raw text parsed and routed on the host', () => {
    expect(actionOf('auto ROADMAP.md 5', HOST)).toEqual(route(commandOf('auto ROADMAP.md 5'), HOST))
    expect(actionOf('auto off', HOST)).toMatchObject({ kind: 'stop', ultra: false })
    expect(actionOf('status', HOST)).toMatchObject({ kind: 'status' })
  })

  test('a timeline says it is one, where a plan says its files, so a host need not read the command again', () => {
    expect(actionOf('timeline', HOST)).toMatchObject({ kind: 'open', view: 'plan', timeline: true })
    const plan = actionOf('plan a.json b.json', HOST)
    expect(plan).toMatchObject({ kind: 'open', view: 'plan', files: ['a.json', 'b.json'] })
    expect((plan as { timeline?: true }).timeline).toBeUndefined()
  })

  test('only auto mode\'s start and resume go on to the model after pace has answered', () => {
    expect(['auto ROADMAP.md', 'auto resume', 'status', 'auto off', 'ultra ROADMAP.md', 'band', 'auto burst'].map(goesToModel)).toEqual([true, true, false, false, false, false, false])
  })
})
