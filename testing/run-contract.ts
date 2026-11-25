// The run's scenarios, written once against a host's port (ADR 0027): each host's adapter test calls `runContract` with a way to build its own `Runner`
// on a port that this suite wraps, so what the host does for a step's effects is held to the same account on every host. A scenario feeds events through
// `dispatch` and reads what the port was asked to do, in order, and the run's state.

import { describe, expect, test } from 'claude-code/testing'

import type { Step } from '../core/plan.ts'
import { runEffects, WAIT_KINDS, type RunHost, type Runner, type RunEvent, type WaitItem } from '../core/api.ts'

const T = Date.UTC(2026, 10, 23, 12)
const STEPS: Step[] = [
  { text: 'Read the feed', state: 'done', section: 'A' },
  { text: 'Draw the band', state: 'now', section: 'A' },
  { text: 'Ship it', state: 'next', section: 'A' },
]
const ULTRA = {
  goal: 'ship', check: 'npm test', phase: 'work' as const, models: { floor: 'sonnet', ceiling: 'opus' },
  gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false },
}

/** What a port was asked to do, one line each, in order */
export type Calls = { all: string[]; sends: string[] }

/** A port that notes each call; a host's test tees it with its own */
export function recorder(): { host: RunHost; calls: Calls } {
  const calls: Calls = { all: [], sends: [] }
  const note = (s: string) => { calls.all.push(s) }
  const host: RunHost = {
    store: s => note('store ' + s.phase),
    send: (prompt, clear) => { calls.sends.push(prompt); note('send' + (clear ? ' clear' : '')) },
    recall: () => note('recall'),
    tick: i => note('tick ' + i),
    replan: (why, patch) => note('replan ' + patch.length + ' ' + why),
    answer: r => note('answer ' + (r.ok ? 'ok' : 'refused') + ': ' + r.text),
    arm: (t, at) => note('arm ' + t + ' ' + (at - T)),
    disarm: t => note('disarm ' + t),
    poll: (id, items) => note('poll ' + id + ' ' + items.map(i => i.kind).join()),
    unpoll: id => note('unpoll ' + id),
    check: (r, id) => note('check ' + r + (id === undefined ? '' : ' ' + id)),
    killCheck: () => note('killCheck'),
    fanout: s => note('fanout ' + s.join()),
    toast: t => note('toast ' + t),
  }
  return { host, calls }
}

/** Two ports as one: each call goes to both, the first's own done before the second is told */
export function tee(a: RunHost, b: RunHost): RunHost {
  const both = <K extends keyof RunHost>(k: K) => (async (...args: unknown[]) => {
    await (a[k] as (...x: unknown[]) => unknown)(...args)
    await (b[k] as (...x: unknown[]) => unknown)(...args)
  }) as RunHost[K]
  return { store: both('store'), send: both('send'), recall: both('recall'), tick: both('tick'), replan: both('replan'), answer: both('answer'), arm: both('arm'), disarm: both('disarm'), poll: both('poll'), unpoll: both('unpoll'), check: both('check'), killCheck: both('killCheck'), fanout: both('fanout'), toast: both('toast') }
}

const BASE_START: RunEvent = { at: T, kind: 'start', plan: 'PLAN.md', max: 40, lacks: null }
const PACE_TURN: RunEvent = { at: T, kind: 'turn.start', owner: 'pace' }
const USER_TURN: RunEvent = { at: T, kind: 'turn.start', owner: 'user' }
const END: RunEvent = { at: T, kind: 'turn.end', why: 'answer', running: false }
const call = (c: Extract<RunEvent, { kind: 'tool' }>['call'], extra: { revision?: number; steps?: Step[] } = {}): RunEvent => ({ at: T, kind: 'tool', call: c, steps: STEPS, ...extra })
const waitCall = (items: WaitItem[], any = false) => call({ tool: 'pace_wait', items, any })
/** One item of each kind, with what a probe or an event would say to clear it */
const ITEMS: Record<string, WaitItem> = {
  process: { kind: 'process', pid: 9, max: 600 }, pr: { kind: 'pr', pr: 3, max: 600 }, file: { kind: 'file', path: 'done.txt', max: 600 },
  time: { kind: 'time', max: 60 }, task: { kind: 'task', task: 't1', max: 600 }, subagent: { kind: 'subagent', agent: 'a1', max: 600 }, shell: { kind: 'shell', shell: 'b1', max: 600 },
  message: { kind: 'message', max: 600 }, delegated: { kind: 'delegated', task: 't4', max: 600 }, agent: { kind: 'agent', agent: 'a-codex-2', max: 600 }, spawn: { kind: 'spawn', spawn: 's7', max: 600 },
}

/**
 * The plan a host's files hold for the scenarios, when it has files behind its port: the path the run follows, its kind, which of its three steps are done, and whether the plan file itself was
 * edited (a Markdown plan has its line ticked, a JSON plan is left as it is and its run file says it)
 */
export type PlanFixture = { kind: 'markdown' | 'json'; path: string; ticked(): Promise<number[]>; edited(): Promise<boolean> }

/** Runs the scenarios on a host: `make` builds its runner around the port it is given, the room being what `room` says; `plan`, when the host has files behind the port, lets the scenarios read them */
export function runContract(host: string, make: (port: RunHost) => Runner, plan?: PlanFixture): void {
  const START: RunEvent = plan ? { ...BASE_START, plan: plan.path } as RunEvent : BASE_START
  const scene = async (...events: RunEvent[]) => {
    const { host: port, calls } = recorder()
    const run = make(port)
    for (const e of events) await run.dispatch(e)
    return { run, calls }
  }
  /** The calls since the last mark */
  const since = (calls: Calls, n: number) => calls.all.slice(n)

  describe(host + ': the run\'s contract', () => {
    test('a start stores the run first, says so, and sends the first prompt', async () => {
      const { calls } = await scene(START)
      expect(calls.all.slice(0, 3).map(c => c.split(' ')[0])).toEqual(['store', 'toast', 'send'])
      expect(calls.sends[0]).toContain(plan?.path ?? 'PLAN.md')
    })

    test('a step done is ticked in the plan, answered, and counted', async () => {
      const { run, calls } = await scene(START, PACE_TURN, call({ tool: 'pace_step_done', step: 2, evidence: 'ran it' }))
      expect(calls.all).toContain('tick 1')
      expect(calls.all.some(c => c.startsWith('answer ok: Ticked step 2'))).toBe(true)
      expect(run.state().done).toBe(2)
    })

    if (plan) {
      test('a step done is ticked in the plan the run follows: a ' + plan.kind + ' plan ' + (plan.kind === 'markdown' ? 'has its line ticked' : 'is left as it is, and its run file says the step is done'), async () => {
        await scene(START, PACE_TURN, call({ tool: 'pace_step_done', step: 2, evidence: 'ran it' }))
        // The first of the three steps was done already
        expect(await plan.ticked()).toEqual([0, 1])
        expect(await plan.edited()).toBe(plan.kind === 'markdown')
      })
    }

    test('a replan owes a review, which the next prompt carries', async () => {
      const { calls } = await scene(START, PACE_TURN, call({ tool: 'pace_replan', why: 'a step is missing' }), END)
      expect(calls.sends[calls.sends.length - 1]).toContain('Review the plan')
    })

    test('a replan with a patch is applied before it is answered, asked of the host once with its why and its patch, and still owes the review', async () => {
      const { run, calls } = await scene(START, PACE_TURN, call({ tool: 'pace_replan', why: 'a step is missing', patch: [{ kind: 'add', title: 'Five' }] }))
      expect(calls.all.filter(c => c.startsWith('replan '))).toEqual(['replan 1 a step is missing'])
      expect(calls.all.findIndex(c => c.startsWith('replan '))).toBeLessThan(calls.all.findIndex(c => c.startsWith('answer ')))
      expect(run.state().reviews).toBe(1)
    })

    // A wait on a Check needs one running, which its own scene below sets up
    for (const kind of WAIT_KINDS.filter(k => k !== 'check')) {
      test('a wait on a ' + kind + ' is armed, cleared by one wake, and said once', async () => {
        const { calls } = await scene(START, PACE_TURN, waitCall([ITEMS[kind]!]), END)
        expect(calls.all.some(c => c === 'poll w1 ' + kind)).toBe(true)
        const before = calls.sends.length
        const { run: r2, calls: c2 } = await scene(START, PACE_TURN, waitCall([ITEMS[kind]!]), END, { at: T, kind: 'wait.item', id: 'w1', index: 0, text: kind + ' cleared' })
        expect(c2.sends.length).toBe(before + 1)
        expect(c2.sends[c2.sends.length - 1]).toContain(kind + ' cleared')
        expect(r2.state().wait).toBe(null)
      })

      test('a wait on a ' + kind + ' that reaches its maximum says it timed out', async () => {
        const { calls } = await scene(START, PACE_TURN, waitCall([ITEMS[kind]!]), END, { at: T, kind: 'wait.item', id: 'w1', index: 0, text: kind, timedOut: true })
        expect(calls.sends[calls.sends.length - 1]).toContain('timed out')
      })
    }

    test('a wait on a check is refused while none runs, and with one running is armed and cleared by its end, which says how it ended', async () => {
      const wait = call({ tool: 'pace_wait', items: [{ kind: 'check', max: 600 }], any: false })
      const none = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, wait)
      expect(none.calls.all.some(c => c.startsWith('answer refused') && c.includes('No Check is running'))).toBe(true)
      expect(none.run.state().wait).toBe(null)
      const { run, calls } = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, call({ tool: 'pace_check' }, { revision: 2 }), wait, END)
      expect(calls.all.some(c => c === 'poll w1 check')).toBe(true)
      const before = calls.sends.length
      await run.dispatch({ at: T, kind: 'check.finished', result: 'fail', revision: 2, current: 2, allTicked: false, exit: 1, output: 'FAIL 3' })
      expect(calls.sends.length).toBe(before + 1)
      expect(calls.sends[calls.sends.length - 1]).toContain('the Check goal finished (failed)')
      expect(run.state().wait).toBe(null)
    })

    test('a second wait replaces the first, and a wake from the first is dropped', async () => {
      const { run, calls } = await scene(START, PACE_TURN, waitCall([ITEMS.process!]), waitCall([ITEMS.time!]), END)
      expect(calls.all).toContain('unpoll w1')
      const n = calls.all.length
      await run.dispatch({ at: T, kind: 'wait.item', id: 'w1', index: 0, text: 'late' })
      expect(since(calls, n)).toEqual([])
    })

    test('a block parks the run: no prompt until the user answers, whose turn lifts it', async () => {
      const { run, calls } = await scene(START, PACE_TURN, call({ tool: 'pace_block', task: 't1', why: 'needs you' }), END)
      expect(run.state().phase).toBe('parked')
      const n = calls.sends.length
      await run.dispatch(USER_TURN)
      await run.dispatch(END)
      expect(calls.sends.length).toBe(n + 1)
    })

    test('the Check passing on the plan as it stands ends the run, with the closing report', async () => {
      const { run, calls } = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, call({ tool: 'pace_goal', summary: 's' }, { revision: 2 }), END, { at: T, kind: 'check.finished', result: 'pass', revision: 2, current: 2, allTicked: true })
      expect(calls.all).toContain('check 2')
      expect(run.state().phase).toBe('done')
      expect(calls.sends[calls.sends.length - 1]).toContain('closing report')
    })

    test('the Check failing owes a review with its output; a pass for a plan that changed is run again', async () => {
      const goal = [{ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, call({ tool: 'pace_goal', summary: 's' }, { revision: 2 }), END]
      const failed = await scene(...goal, { at: T, kind: 'check.finished', result: 'fail', revision: 2, current: 2, allTicked: true, output: 'FAIL 3' })
      expect(failed.calls.sends[failed.calls.sends.length - 1]).toContain('FAIL 3')
      const stale = await scene(...goal, { at: T, kind: 'check.finished', result: 'pass', revision: 2, current: 3, allTicked: true })
      expect(stale.calls.all[stale.calls.all.length - 1]).toBe('check 3')
    })

    test('ticking the last step starts the Check with no pace_goal, and the pass ends the run; a fail goes on, a stale pass runs again', async () => {
      const NEARLY: Step[] = STEPS.map((s, i) => (i === 2 ? s : { ...s, state: 'done' as const }))
      const last = (revision: number) => call({ tool: 'pace_step_done', step: 3, evidence: 'x' }, { revision, steps: NEARLY })
      const ticked = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, last(2), END)
      expect(ticked.calls.all).toContain('check 2')
      expect(ticked.calls.all.filter(c => c.startsWith('check')).length).toBe(1)
      await ticked.run.dispatch({ at: T, kind: 'check.finished', result: 'pass', revision: 2, current: 2, allTicked: true })
      expect(ticked.run.state().phase).toBe('done')
      expect(ticked.calls.sends[ticked.calls.sends.length - 1]).toContain('closing report')
      const failed = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, last(2), END, { at: T, kind: 'check.finished', result: 'fail', revision: 2, current: 2, allTicked: true, output: 'FAIL 3' })
      expect(failed.run.state().phase).toBe('running')
      expect(failed.calls.sends[failed.calls.sends.length - 1]).toContain('FAIL 3')
      const stale = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, last(2), END, { at: T, kind: 'check.finished', result: 'pass', revision: 2, current: 3, allTicked: true })
      expect(stale.calls.all[stale.calls.all.length - 1]).toBe('check 3')
      expect(stale.run.state().phase).not.toBe('done')
    })

    test('pace_check starts the Check at once, answers with a run id, and its verdict wakes the session once the turn is over', async () => {
      const { run, calls } = await scene({ ...START, ultra: ULTRA } as RunEvent, PACE_TURN, call({ tool: 'pace_check' }, { revision: 2 }))
      expect(calls.all).toContain('check 2')
      expect(calls.all.some(c => c.startsWith('answer ok') && c.includes('goal-1'))).toBe(true)
      const before = calls.sends.length
      await run.dispatch({ at: T, kind: 'check.finished', result: 'fail', revision: 2, current: 2, allTicked: false, exit: 1, output: 'FAIL 3' })
      expect(calls.sends.length).toBe(before)
      await run.dispatch(END)
      expect(calls.sends.length).toBe(before + 1)
      expect(calls.sends[calls.sends.length - 1]).toContain('The Check goal failed (exit 1)')
      expect(calls.sends[calls.sends.length - 1]).toContain('FAIL 3')
    })

    test('a check effect with an id reaches the host with that id, one with none reaches it with none, and killCheck reaches it', async () => {
      const { host: port, calls } = recorder()
      const run = make(port)
      await run.dispatch({ ...START, ultra: ULTRA } as RunEvent)
      const n = calls.all.length
      await runEffects(run.state(), [{ kind: 'check', revision: 2, id: 'lint' }, { kind: 'check', revision: 2 }, { kind: 'killCheck' }], port)
      expect(since(calls, n)).toEqual(['check 2 lint', 'check 2', 'killCheck'])
    })

    test('a compaction changes nothing: the run resumes from its state', async () => {
      const { run, calls } = await scene(START, PACE_TURN, call({ tool: 'pace_step_done', step: 2, evidence: 'x' }))
      const n = calls.all.length
      await run.dispatch({ at: T, kind: 'compaction' })
      expect(since(calls, n)).toEqual([])
    })

    test('an interrupt pauses the run, and a resume picks it up', async () => {
      const { run, calls } = await scene(START, PACE_TURN, { at: T, kind: 'turn.end', why: 'interrupt', running: false })
      expect(run.state().phase).toBe('paused')
      const n = calls.sends.length
      await run.dispatch({ at: T, kind: 'resume', lacks: null })
      expect(calls.sends.length).toBe(n + 1)
      expect(run.state().phase).toBe('running')
    })

    test('several calls in one turn apply in order, each answered', async () => {
      const { calls } = await scene(START, PACE_TURN, call({ tool: 'pace_step_done', step: 2, evidence: 'x' }), call({ tool: 'pace_room' }), waitCall([ITEMS.time!]))
      const order = calls.all.filter(c => /^(tick|answer|poll)/.test(c)).map(c => c.split(' ')[0])
      expect(order).toEqual(['tick', 'answer', 'answer', 'poll', 'answer'])
    })

    test('a turn that ends with a script still running sends nothing and is no stall', async () => {
      const { run, calls } = await scene(START, PACE_TURN, { at: T, kind: 'turn.end', why: 'answer', running: true })
      expect(calls.sends.length).toBe(1)
      expect(run.state().stalls).toBe(0)
    })

    test('a call with no run on is answered with how to start one', async () => {
      const { calls } = await scene(call({ tool: 'pace_room' }))
      expect(calls.all[0]).toContain('/pace auto')
    })

    test('burst, ignore, stop and resume are the run\'s commands: each says so, and stop takes back what was out', async () => {
      const { run, calls } = await scene(START, { at: T, kind: 'burst', on: true }, { at: T, kind: 'ignore', model: 'fable', on: true })
      expect(run.state().burst).toBe(true)
      expect(run.state().ignore).toEqual(['fable'])
      expect(calls.all.some(c => c.startsWith('toast Burst on'))).toBe(true)
      await run.dispatch({ at: T, kind: 'stop' })
      expect(calls.all).toContain('recall')
      expect(run.state().phase).toBe('idle')
    })

    test('the state is stored before the effects of the event that changed it', async () => {
      const { calls } = await scene(START, PACE_TURN, call({ tool: 'pace_step_done', step: 2, evidence: 'x' }))
      const i = calls.all.lastIndexOf('store running')
      expect(i).toBeGreaterThan(-1)
      expect(calls.all.indexOf('tick 1')).toBeGreaterThan(i)
    })
  })
}
