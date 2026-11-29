import { describe, expect, test } from 'claude-code/testing'

import { idle, runner, type Run, type RunEvent, type ToolResult } from '../core/api.ts'
import type { BoardReading } from '../core/run/waits.ts'
import type { Room } from '../core/pacing/throttle.ts'
import { lineCheck, type Check } from '../core/checks.ts'
import { checkEnd, engineRunHost, newHostState, type RunEngine, type RunPorts } from '../core/run/run-host.ts'
import { runContract, tee } from '../testing/run-contract.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planOf } from '../testing/planfixture.ts'
import { readPlan } from '../core/plan/planfile.ts'
import { readRunFile } from '../core/plan/runfile.ts'

const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const PLAN = '- [x] a\n- [ ] b\n- [ ] c'

/** The same three steps as a JSON plan, the first done in its run file */
const JSON_PLAN = { ...planOf({ title: 'Contract', goal: 'ship', doneWhen: ['shipped'], check: 'npm test', steps: ['Read the feed', 'Draw the band', 'Ship it'] }), revisions: [{ at: '2026-11-24', by: 'model' as const, text: 'written' }] }
const JSON_DONE = ['read-the-feed']
const JSON_PLAN_TEXT = planText(JSON_PLAN)
const runText = (ids: string[], rev = 1) => JSON.stringify(seedRun(JSON_PLAN, ids, 1, rev, sha256Hex(JSON_PLAN_TEXT)), null, 2) + '\n'
const jsonFiles = (ids: string[] = JSON_DONE): Record<string, string> => ({ '.pace/plan.json': JSON_PLAN_TEXT, '.pace/run.json': runText(ids) })
const WHO = { session: 's1', host: 'claude', model: 'opus', agent: null }

/** An engine on a fake clock: timers fire as the clock is moved, and what was asked of it is noted */
function fake(files: Record<string, string> = { 'PLAN.md': PLAN }) {
  let now = 1_000_000
  const timers: { at: number; fn: () => void; live: boolean }[] = []
  const log: string[] = []
  const probes: { exitCode: number; stdout: string }[] = []
  const exists = new Set<string>()
  const spawned: { prompt: string; model: string }[] = []
  const eng: RunEngine = {
    now: async () => now,
    after: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return { cancel: () => { t.live = false } } },
    submit: async text => { log.push('submit ' + text.slice(0, 12)) },
    clear: async () => { log.push('clear') },
    toast: t => { log.push('toast ' + t) },
    readFile: async path => files[path] ?? '',
    writeFile: async (path, text) => { files[path] = text },
    exists: async path => exists.has(path),
    run: async argv => { log.push('run ' + argv.join(' ')); return probes.shift() ?? { exitCode: 0, stdout: '' } },
    spawnAgent: async o => { spawned.push(o); return { agentId: 'agent-' + spawned.length } },
  }
  /** Moves the clock, firing what falls due, in order, and letting what each starts settle */
  const advance = async (ms: number) => {
    const end = now + ms
    for (;;) {
      const due = timers.filter(t => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      due.live = false
      now = Math.max(now, due.at)
      due.fn()
      for (let i = 0; i < 8; i++) await Promise.resolve()
    }
    now = end
    for (let i = 0; i < 20; i++) await Promise.resolve()
  }
  return { eng, files, log, probes, exists, spawned, advance, live: () => timers.filter(t => t.live).length }
}

function setup(over: Partial<RunPorts> = {}, files?: Record<string, string>) {
  const f = fake(files)
  const events: RunEvent[] = []
  const answers: ToolResult[] = []
  const saved: Run[] = []
  let current = idle()
  const ports: RunPorts = {
    run: () => current, save: async s => { saved.push(s); current = s }, dispatch: e => { events.push(e) }, answer: r => { answers.push(r) },
    runCheck: async () => ({ ended: 'pass', tail: '' }), fanoutPrompt: (g, s, n) => g + '|' + s + '|' + n, ...over,
  }
  const host = engineRunHost(f.eng, ports)
  return { ...f, host, events, answers, saved, setRun: (r: Run) => { current = r } }
}
const ultraRun = (over: Partial<Run> = {}): Run => ({ ...idle(), mode: 'ultra', plan: 'PLAN.md', phase: 'running', max: 40, ultra: { goal: 'ship', check: 'npm test', phase: 'work', sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0, models: { floor: 'sonnet', ceiling: 'opus' }, gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: true } }, ...over })

describe('Claude Code\'s run host: what fails is told, not lost', () => {
  test('a prompt the engine cannot submit is a toast that says so', async () => {
    const s = setup()
    s.eng.submit = async () => { throw new Error('the session is gone') }
    await s.host.send('Work on it', false)
    await s.advance(0)
    expect(s.log).toEqual(['toast pace: the prompt could not be sent: the session is gone'])
  })

  test('a Check whose end cannot be told to the run is a toast, not a wait that never ends', async () => {
    const s = setup({ runCheck: async () => ({ ended: 'pass', tail: 'ok' }), dispatch: () => { throw new Error('the queue broke') } }, jsonFiles())
    s.setRun(ultraRun({ plan: '.pace/plan.json' }))
    await s.host.check(1)
    await s.advance(0)
    expect(s.log.some(l => l === 'toast pace: the end of a Check could not be told to the run: the queue broke')).toBe(true)
  })
})

describe('Claude Code\'s run host: a prompt', () => {
  test('goes out once the hook that asked has returned, not before', async () => {
    const s = setup()
    await s.host.send('Work on it', false)
    expect(s.log).toEqual([])
    await s.advance(0)
    expect(s.log).toEqual(['submit Work on it'])
  })

  test('a newer prompt replaces one still waiting, and a recall takes it back', async () => {
    const s = setup()
    await s.host.send('first', false)
    await s.host.send('second', false)
    await s.advance(0)
    expect(s.log).toEqual(['submit second'])
    await s.host.send('third', false)
    await s.host.recall()
    await s.advance(0)
    expect(s.log).toEqual(['submit second'])
  })

  test('a handoff says so, clears the context, and only then sends', async () => {
    const s = setup()
    await s.host.send('Resume from', true)
    await s.advance(0)
    expect(s.log).toEqual(['toast pace: handing off to a fresh context', 'clear', 'submit Resume from'])
  })

  test('the state is saved as the run, and a toast is the engine\'s', async () => {
    const s = setup()
    await s.host.store(idle())
    s.host.toast('hello')
    expect(s.saved.length).toBe(1)
    expect(s.log).toEqual(['toast hello'])
  })
})

describe('Claude Code\'s run host: the plan', () => {
  test('a step done is ticked in the plan file, as the run\'s plan names it', async () => {
    const s = setup()
    s.setRun({ ...idle(), plan: 'PLAN.md', phase: 'running' })
    await s.host.tick(1)
    expect(s.files['PLAN.md']).toBe('- [x] a\n- [x] b\n- [ ] c')
    await s.host.tick(0)
    expect(s.files['PLAN.md']).toBe('- [x] a\n- [x] b\n- [ ] c')
  })

  test('the answer to a call goes to the hook that is waiting for it', () => {
    const s = setup()
    s.host.answer({ ok: true, text: 'Ticked' })
    expect(s.answers).toEqual([{ ok: true, text: 'Ticked' }])
  })
})

describe('Claude Code\'s run host: timers', () => {
  test('an armed timer comes back as an event when it is due, once', async () => {
    const s = setup()
    await s.host.arm('hold', 1_000_000 + 5000)
    await s.advance(4999)
    expect(s.events).toEqual([])
    await s.advance(1)
    expect(s.events).toEqual([{ at: 1_005_000, kind: 'timer', name: 'hold' }])
    await s.advance(60_000)
    expect(s.events.length).toBe(1)
  })

  test('arming again replaces the timer, and a disarm cancels one or all', async () => {
    const s = setup()
    await s.host.arm('hold', 1_000_000 + 1000)
    await s.host.arm('hold', 1_000_000 + 9000)
    await s.advance(2000)
    expect(s.events).toEqual([])
    await s.host.arm('stall', 1_000_000 + 3000)
    s.host.disarm('stall')
    await s.advance(8000)
    expect(s.events.map(e => e.kind === 'timer' && e.name)).toEqual(['hold'])
    await s.host.arm('retry', 1_000_000 + 20_000)
    s.host.disarm('all')
    await s.advance(60_000)
    expect(s.events.length).toBe(1)
  })
})

describe('Claude Code\'s run host: a wait on the board', () => {
  const reading = (unread: { id: string; from: string | null }[]): BoardReading => ({ me: 'a-claude-1', unread, delegated: {}, agents: {}, asks: [] })

  test('is read through the engine every 15 seconds, and its item is cleared when the board says so', async () => {
    const s = setup()
    const readings: (BoardReading | null)[] = [reading([]), reading([{ id: 'm4', from: 'a-codex-2' }])]
    s.eng.board = async () => readings.shift() ?? null
    s.host.poll('w6', [{ kind: 'message', max: 600 }])
    await s.advance(0)
    expect(s.events).toEqual([])
    await s.advance(15_000)
    expect(s.events).toEqual([{ at: 1_015_000, kind: 'wait.item', id: 'w6', index: 0, text: 'a message from a-codex-2 is waiting on the board' }])
  })

  test('is cleared at once, saying so, when the engine cannot read the board', async () => {
    const s = setup()
    s.host.poll('w7', [{ kind: 'agent', agent: 'a-codex-2', max: 600 }])
    await s.advance(0)
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'wait.item', id: 'w7', index: 0, text: 'could not read the board' }])
  })
})

describe('Claude Code\'s run host: a wait\'s probes', () => {
  test('a process is looked for with ps until it is gone, then its item is cleared', async () => {
    const s = setup()
    s.probes.push({ exitCode: 0, stdout: 'alive' }, { exitCode: 1, stdout: '' })
    s.host.poll('w1', [{ kind: 'process', pid: 7, max: 600 }])
    await s.advance(0)
    expect(s.events).toEqual([])
    await s.advance(15_000)
    expect(s.log.filter(l => l === 'run ps -p 7').length).toBe(2)
    expect(s.events).toEqual([{ at: 1_015_000, kind: 'wait.item', id: 'w1', index: 0, text: 'process 7 is gone' }])
  })

  test('a file is looked for, and the items\' positions in the wait are kept', async () => {
    const s = setup()
    s.host.poll('w2', [{ kind: 'file', path: 'done.txt', max: 600 }], [3])
    await s.advance(0)
    expect(s.events).toEqual([])
    s.exists.add('done.txt')
    await s.advance(15_000)
    expect(s.events).toEqual([{ at: 1_015_000, kind: 'wait.item', id: 'w2', index: 3, text: 'done.txt is there' }])
  })

  test('a PR\'s checks are read as gh gives them, every minute', async () => {
    const s = setup()
    s.probes.push({ exitCode: 8, stdout: JSON.stringify([{ name: 'ci', bucket: 'pending' }]) }, { exitCode: 0, stdout: JSON.stringify([{ name: 'ci', bucket: 'pass' }]) })
    s.host.poll('w3', [{ kind: 'pr', pr: 9, max: 3600 }])
    await s.advance(60_000)
    expect(s.events.length).toBe(1)
    expect(s.events[0]).toMatchObject({ kind: 'wait.item', text: 'PR #9\'s checks finished: 1 passed' })
  })

  test('a probe that cannot be read clears the item, saying so, so the run is not left waiting on it', async () => {
    const s = setup()
    s.probes.push({ exitCode: 127, stdout: '' })
    s.host.poll('w4', [{ kind: 'process', pid: 7, max: 600 }])
    await s.advance(0)
    expect(s.events[0]).toMatchObject({ kind: 'wait.item', text: 'could not look for process 7 (ps exited 127)' })
  })

  test('an item that reaches its maximum times out; a time is over instead', async () => {
    const s = setup()
    s.host.poll('w5', [{ kind: 'task', task: 't1', max: 30 }, { kind: 'time', max: 20 }])
    await s.advance(30_000)
    expect(s.events).toEqual([
      { at: 1_020_000, kind: 'wait.item', id: 'w5', index: 1, text: '20 s is up' },
      { at: 1_030_000, kind: 'wait.item', id: 'w5', index: 0, text: 'task t1', timedOut: true },
    ])
  })

  test('a probe still being read when its wait is cleared says nothing when it comes back', async () => {
    const s = setup()
    let answer: (r: { exitCode: number; stdout: string }) => void = () => {}
    s.eng.run = () => new Promise(r => { answer = r })
    s.host.poll('w8', [{ kind: 'process', pid: 7, max: 600 }])
    await s.advance(0)
    s.host.unpoll('w8')
    answer({ exitCode: 1, stdout: '' })
    await s.advance(0)
    expect(s.events).toEqual([])
  })

  test('an unpoll stops every probe and maximum of the wait', async () => {
    const s = setup()
    s.host.poll('w6', [{ kind: 'process', pid: 7, max: 600 }, { kind: 'time', max: 60 }])
    s.host.unpoll('w6')
    await s.advance(700_000)
    expect(s.events).toEqual([])
    expect(s.log.filter(l => l.startsWith('run')).length).toBe(0)
  })

  test('a second poll for the same wait replaces the first', async () => {
    const s = setup()
    s.host.poll('w7', [{ kind: 'time', max: 10 }])
    s.host.poll('w7', [{ kind: 'time', max: 50 }])
    await s.advance(10_000)
    expect(s.events).toEqual([])
    await s.advance(40_000)
    expect(s.events.length).toBe(1)
  })
})

describe('Claude Code\'s run host: a JSON plan', () => {
  const jsonRun = () => ({ ...idle(), plan: '.pace/plan.json', phase: 'running' as const })

  test('a step done is said to be done in run.json, with the evidence and who ticked, and plan.json is left as it was', async () => {
    const s = setup({ who: () => WHO }, jsonFiles())
    s.setRun(jsonRun())
    await s.host.tick(1, 'ran the test')
    expect(s.files['.pace/plan.json']).toBe(JSON_PLAN_TEXT)
    const run = readRunFile(s.files['.pace/run.json']!, JSON_PLAN)
    expect(run.ok).toBe(true)
    if (!run.ok) return
    expect(run.value.rev).toBe(2)
    expect(run.value.steps['draw-the-band']).toEqual({ state: 'done', substeps: {}, attempts: 0, done: { at: 1_000_000, evidence: 'ran the test', commit: null, by: WHO }, assignee: null })
    expect(run.value.steps['ship-it']!.state).toBe('todo')
  })

  test('a sub-step is ticked in run.json by its id, the step is done with its last, and a whole tick with sub-steps left is a toast that says why', async () => {
    const withSubs = structuredClone(JSON_PLAN)
    withSubs.steps[1]!.substeps = [{ id: 'bars', title: 'Bars' }, { id: 'sheen', title: 'Sheen' }]
    const text = planText(withSubs)
    const s = setup({ who: () => WHO }, { '.pace/plan.json': text, '.pace/run.json': JSON.stringify(seedRun(withSubs, JSON_DONE, 1, 1, sha256Hex(text)), null, 2) + '\n' })
    s.setRun(jsonRun())
    const stepOf = () => { const r = readRunFile(s.files['.pace/run.json']!, withSubs); return r.ok ? r.value.steps['draw-the-band']! : null }
    await s.host.tick(1, 'drew the bars', 'bars')
    expect([stepOf()!.state, stepOf()!.substeps]).toEqual(['todo', { bars: 'done', sheen: 'todo' }])
    await s.host.tick(1, 'drew it all')
    expect(s.log.some(l => l.startsWith('toast pace: step 2 was not ticked:') && l.includes('sub-step'))).toBe(true)
    expect(stepOf()!.state).toBe('todo')
    await s.host.tick(1, 'drew the sheen', 'sheen')
    expect([stepOf()!.state, stepOf()!.done?.evidence]).toEqual(['done', 'drew the sheen'])
    expect(s.files['.pace/plan.json']).toBe(text)
  })

  test('with no one to say who ticked it was pace, and with no evidence it says so', async () => {
    const s = setup({}, jsonFiles())
    s.setRun(jsonRun())
    await s.host.tick(2)
    const run = readRunFile(s.files['.pace/run.json']!, JSON_PLAN)
    expect(run.ok && run.value.steps['ship-it']!.done).toEqual({ at: 1_000_000, evidence: 'ticked by pace', commit: null, by: { session: 'run', host: 'pace', model: null, agent: null } })
  })

  test('a tick that cannot be made is a toast that says why, and writes nothing: a run file edited by hand is not built on', async () => {
    const files = jsonFiles()
    files['.pace/run.json'] = JSON.stringify({ ...JSON.parse(files['.pace/run.json']!), turns: 99 }, null, 2)
    const before = { ...files }
    const s = setup({}, files)
    s.setRun(jsonRun())
    await s.host.tick(1, 'ran it')
    expect(s.files).toEqual(before)
    expect(s.log.some(l => l.startsWith('toast pace: step 2 was not ticked: .pace/run.json is refused') && l.includes('edited by hand'))).toBe(true)
  })

  test('the end of the Check says whether every step is done and which revision of the plan it ended on, from the two files', async () => {
    const all = setup({ runCheck: async () => ({ ended: 'pass', tail: 'ok' }) }, jsonFiles(JSON_PLAN.steps.map(x => x.id)))
    all.setRun(ultraRun({ plan: '.pace/plan.json' }))
    await all.host.check(1)
    await all.advance(0)
    expect(all.events[0]).toMatchObject({ kind: 'check.finished', result: 'pass', revision: 1, current: 1, allTicked: true })
    const some = setup({ runCheck: async () => ({ ended: 'pass', tail: 'ok' }) }, jsonFiles())
    some.setRun(ultraRun({ plan: '.pace/plan.json' }))
    await some.host.check(1)
    await some.advance(0)
    expect(some.events[0]).toMatchObject({ kind: 'check.finished', allTicked: false })
  })
})

describe('Claude Code\'s run host: a patch to a JSON plan', () => {
  const jsonRun = () => ({ ...idle(), plan: '.pace/plan.json', phase: 'running' as const })
  const planOf = (files: Record<string, string>) => { const r = readPlan(files['.pace/plan.json']!); if (!r.ok) throw new Error(JSON.stringify(r.problems)); return r.value }

  test('is applied to the plan file and then the run file, and the host says what came of it as an event the review carries', async () => {
    const s = setup({}, jsonFiles())
    s.setRun(jsonRun())
    await s.host.replan('a step is missing', [{ kind: 'add', title: 'Five' }, { kind: 'remove', id: 'ship-it' }])
    const plan = planOf(s.files)
    expect(plan.steps.map(x => x.id)).toEqual(['read-the-feed', 'draw-the-band', 'five'])
    expect(plan.revisions.length).toBe(JSON_PLAN.revisions.length + 1)
    const run = readRunFile(s.files['.pace/run.json']!, plan)
    expect(run.ok && [run.value.rev, run.value.steps['read-the-feed']!.state, Object.keys(run.value.steps)]).toEqual([2, 'done', ['read-the-feed', 'draw-the-band', 'five']])
    await s.advance(0)
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'plan.patched', ok: true, revision: 2, summary: 'added five, dropped ship-it' }])
  })

  test('that is refused changes no file, says why in a toast and in the event: a step that is done is never changed', async () => {
    const files = jsonFiles()
    const before = { ...files }
    const s = setup({}, files)
    s.setRun(jsonRun())
    await s.host.replan('a step is wrong', [{ kind: 'edit', id: 'read-the-feed', title: 'Read it' }])
    expect(s.files).toEqual(before)
    await s.advance(0)
    expect(s.events.length).toBe(1)
    expect(s.events[0]).toMatchObject({ kind: 'plan.patched', ok: false })
    expect(JSON.stringify(s.events[0])).toContain('$[0].id is a step that is done')
    expect(s.log.some(l => l.startsWith('toast pace: the plan was not patched: ') && l.includes('a step that is done'))).toBe(true)
  })

  test('is refused when the host\'s baseline for the turn is not the plan on disk: the shell\'s rewrite is not adopted, no file changes, and the event says it was changed outside pace_replan', async () => {
    const files = jsonFiles()
    const before = { ...files }
    const s = setup({ baseline: () => 'the plan as the turn began' }, files)
    s.setRun(jsonRun())
    await s.host.replan('a step is missing', [{ kind: 'add', title: 'Five' }])
    expect(s.files).toEqual(before)
    await s.advance(0)
    expect(s.events[0]).toMatchObject({ kind: 'plan.patched', ok: false })
    expect(JSON.stringify(s.events[0])).toContain('outside pace_replan')
  })

  test('on a Markdown plan is refused with a word that says so, and the plan is left as it was', async () => {
    const s = setup({}, { 'PLAN.md': PLAN })
    s.setRun({ ...idle(), plan: 'PLAN.md', phase: 'running' as const })
    await s.host.replan('a step is missing', [{ kind: 'add', title: 'Five' }])
    expect(s.files['PLAN.md']).toBe(PLAN)
    await s.advance(0)
    expect(JSON.stringify(s.events[0])).toContain('Markdown plan')
  })
})

describe('Claude Code\'s run host: the run is kept in run.json', () => {
  const jsonRun = (over: Partial<Run> = {}): Run => ({ ...idle(), plan: '.pace/plan.json', phase: 'running' as const, turns: 3, max: 50, ...over })
  const runFile = (s: { files: Record<string, string> }) => { const r = readRunFile(s.files['.pace/run.json']!, JSON_PLAN); if (!r.ok) throw new Error(JSON.stringify(r.problems)); return r.value }

  test('a run stored on a plan file is written to its run file; one that has not changed writes nothing; a tick keeps its place in it', async () => {
    const s = setup({ who: () => WHO }, jsonFiles())
    s.setRun(jsonRun())
    await s.host.store(jsonRun())
    expect([runFile(s).rev, runFile(s).phase, runFile(s).turns, runFile(s).steps['read-the-feed']!.state]).toEqual([2, 'running', 3, 'done'])
    const before = s.files['.pace/run.json']
    await s.host.store(jsonRun())
    expect(s.files['.pace/run.json']).toBe(before)
    await s.host.tick(1, 'ran it')
    await s.host.store(jsonRun({ turns: 4 }))
    const now = runFile(s)
    expect([now.rev, now.turns, now.steps['draw-the-band']!.state, now.ticks]).toEqual([4, 4, 'done', 2])
  })

  test('a run that ends with its last tick is kept as done: the store before the tick is not the file\'s to write, and says nothing; the tick brings the file up to it', async () => {
    const s = setup({ who: () => WHO }, jsonFiles(['read-the-feed', 'draw-the-band']))
    s.setRun(jsonRun({ mode: 'auto' }))
    await s.host.store(jsonRun({ mode: 'auto', phase: 'done' }))
    expect(s.log.filter(l => l.startsWith('toast'))).toEqual([])
    expect(runFile(s).phase).toBe('idle')
    await s.host.tick(2, 'ran it')
    expect(s.log.filter(l => l.startsWith('toast'))).toEqual([])
    expect([runFile(s).phase, runFile(s).steps['ship-it']!.state]).toEqual(['done', 'done'])
  })

  test('a run that is stopped is kept as idle', async () => {
    const s = setup({}, jsonFiles())
    s.setRun(jsonRun())
    await s.host.store(jsonRun())
    await s.host.store(idle())
    expect(runFile(s).phase).toBe('idle')
  })

  test('a run that cannot be kept (its file was edited by hand) is said once, with the file and why, and goes on in memory', async () => {
    const files = jsonFiles()
    files['.pace/run.json'] = JSON.stringify({ ...JSON.parse(files['.pace/run.json']!), turns: 99 }, null, 2)
    const before = files['.pace/run.json']
    const s = setup({}, files)
    s.setRun(jsonRun())
    await s.host.store(jsonRun())
    await s.host.store(jsonRun({ turns: 4 }))
    expect(s.files['.pace/run.json']).toBe(before)
    const told = s.log.filter(l => l.startsWith('toast pace: the run is not kept in .pace/run.json: .pace/run.json is refused'))
    expect(told.length).toBe(1)
    expect(s.saved.map(r => r.turns)).toEqual([3, 4])
  })

  test('a run on a Markdown plan is kept in no file', async () => {
    const s = setup()
    s.setRun({ ...idle(), plan: 'PLAN.md', phase: 'running' })
    await s.host.store({ ...idle(), plan: 'PLAN.md', phase: 'running' })
    expect(Object.keys(s.files)).toEqual(['PLAN.md'])
  })
})

describe('Claude Code\'s run host: the Check', () => {
  const at = (n: number) => 'plan\n## Revisions\n' + '- r\n'.repeat(n)
  test('it runs the captured command and comes back as the Check finished, on the plan as it stands', async () => {
    const ran: string[] = []
    const s = setup({ runCheck: async (c, plan) => { ran.push(('shell' in c.command ? c.command.shell : '') + '|' + plan + '|' + c.timeoutMinutes + '|' + c.id); return { ended: 'pass', tail: 'all passed' } } }, { 'PLAN.md': '- [x] a\n- [x] b\n' + at(2) })
    s.setRun(ultraRun())
    await s.host.check(1)
    await s.advance(0)
    expect(ran).toEqual(['npm test|PLAN.md|10|goal'])
    expect(s.events[0]).toMatchObject({ kind: 'check.finished', result: 'pass', revision: 1, current: 2, allTicked: true, output: 'all passed' })
  })

  test('a failure, a timeout and a Check that could not start are told apart; unticked steps are not all ticked', async () => {
    for (const ended of ['fail', 'timeout', 'unstarted'] as const) {
      const s = setup({ runCheck: async () => ({ ended, tail: 'why' }) })
      s.setRun(ultraRun())
      await s.host.check(1)
      await s.advance(0)
      expect(s.events[0]).toMatchObject({ result: ended, allTicked: false, output: 'why' })
    }
  })

  test('a Check killed, or replaced, says nothing when it finishes', async () => {
    let finish: (r: { ended: 'pass'; tail: string }) => void = () => {}
    const s = setup({ runCheck: () => new Promise(r => { finish = r }) })
    s.setRun(ultraRun())
    await s.host.check(1)
    s.host.killCheck()
    finish({ ended: 'pass', tail: '' })
    await s.advance(0)
    expect(s.events).toEqual([])
  })

  describe('several at once', () => {
    const planChecks = (): Check[] => [
      { ...lineCheck('lint', 1), id: 'lint', gate: 'step', when: 'each-step' },
      { ...lineCheck('types', 1), id: 'types', gate: 'none', when: 'review' },
    ]
    const withChecks = (run: Run = ultraRun()): Run => ({ ...run, planChecks: [lineCheck('npm test', 10), ...planChecks()] })
    /** A runCheck whose end each test settles by hand, by the command it was given */
    const held = () => {
      const ends = new Map<string, (r: { ended: 'pass' | 'fail'; tail: string }) => void>()
      const started: string[] = []
      const runCheck: RunPorts['runCheck'] = (c) => new Promise(res => { const k = 'shell' in c.command ? c.command.shell : ''; started.push(k); ends.set(k, res) })
      return { ends, started, runCheck }
    }

    test('two Checks with different ids run at once and each comes back as its own Check finished: the goal\'s with no id', async () => {
      const h = held()
      const s = setup({ runCheck: h.runCheck })
      s.setRun(withChecks())
      await s.host.check(1)
      await s.host.check(1, 'lint')
      expect(h.started).toEqual(['npm test', 'lint'])
      h.ends.get('lint')!({ ended: 'fail', tail: 'lint broke' })
      await s.advance(0)
      expect(s.events.length).toBe(1)
      expect(s.events[0]).toMatchObject({ kind: 'check.finished', check: 'lint', result: 'fail', output: 'lint broke' })
      h.ends.get('npm test')!({ ended: 'pass', tail: 'ok' })
      await s.advance(0)
      expect(s.events.length).toBe(2)
      expect(s.events[1]).toMatchObject({ kind: 'check.finished', result: 'pass', output: 'ok' })
      expect('check' in s.events[1]!).toBe(false)
    })

    test('a second check() for the same id replaces the first, whose result says nothing; another id is left alone', async () => {
      const ends: ((r: { ended: 'pass' | 'fail'; tail: string }) => void)[] = []
      const s = setup({ runCheck: () => new Promise(res => { ends.push(res) }) })
      s.setRun(withChecks())
      await s.host.check(1, 'lint')
      await s.host.check(1, 'types')
      await s.host.check(2, 'lint')
      ends[0]!({ ended: 'pass', tail: 'old lint' })
      await s.advance(0)
      expect(s.events).toEqual([])
      ends[1]!({ ended: 'pass', tail: 'types' })
      ends[2]!({ ended: 'fail', tail: 'new lint' })
      await s.advance(0)
      expect(s.events.map(e => [(e as { check?: string }).check, (e as { revision: number }).revision]).sort()).toEqual([['lint', 2], ['types', 1]])
    })

    test('killCheck() silences every Check in flight', async () => {
      const ends: ((r: { ended: 'pass'; tail: string }) => void)[] = []
      const s = setup({ runCheck: () => new Promise(res => { ends.push(res) }) })
      s.setRun(withChecks())
      await s.host.check(1)
      await s.host.check(1, 'lint')
      await s.host.check(1, 'types')
      s.host.killCheck()
      ends.forEach(f => f({ ended: 'pass', tail: '' }))
      await s.advance(0)
      expect(s.events).toEqual([])
    })

    test('a Check started after killCheck() is heard', async () => {
      const ends: ((r: { ended: 'pass'; tail: string }) => void)[] = []
      const s = setup({ runCheck: () => new Promise(res => { ends.push(res) }) })
      s.setRun(withChecks())
      await s.host.check(1, 'lint')
      s.host.killCheck()
      await s.host.check(2, 'lint')
      ends.forEach(f => f({ ended: 'pass', tail: 'again' }))
      await s.advance(0)
      expect(s.events.length).toBe(1)
      expect(s.events[0]).toMatchObject({ check: 'lint', revision: 2 })
    })

    test('checkDone covers every Check in flight: it settles when the last has ended and its end was told to the run', async () => {
      const h = held()
      const st = newHostState()
      const f = fake()
      const events: RunEvent[] = []
      let current: Run = withChecks()
      const host = engineRunHost(f.eng, { run: () => current, save: async r => { current = r }, dispatch: e => { events.push(e) }, answer: () => {}, runCheck: h.runCheck, fanoutPrompt: () => '' }, st)
      await host.check(1)
      await host.check(1, 'lint')
      let settled = false
      void st.checkDone!.then(() => { settled = true })
      h.ends.get('lint')!({ ended: 'pass', tail: '' })
      await f.advance(0)
      expect(events.length).toBe(1)
      expect(settled).toBe(false)
      h.ends.get('npm test')!({ ended: 'pass', tail: '' })
      await f.advance(0)
      expect(events.length).toBe(2)
      expect(settled).toBe(true)
    })

    test('a check for an id the run does not have starts nothing', async () => {
      const h = held()
      const s = setup({ runCheck: h.runCheck })
      s.setRun(withChecks())
      await s.host.check(1, 'nope')
      await s.advance(0)
      expect(h.started).toEqual([])
      expect(s.events).toEqual([])
    })
  })

  test('a run with no Check has nothing to run', async () => {
    const s = setup()
    s.setRun(ultraRun({ ultra: { ...ultraRun().ultra!, check: null } }))
    await s.host.check(1)
    await s.advance(0)
    expect(s.events).toEqual([])
  })
})

describe('Claude Code\'s run host: a fan-out', () => {
  test('each step goes to a subagent on the gear\'s model, and the ids come back as one event', async () => {
    const s = setup()
    s.setRun(ultraRun())
    await s.host.fanout(['Left', 'Right'])
    await s.advance(0)
    expect(s.spawned.map(x => x.prompt)).toEqual(['ship|Left|1', 'ship|Right|2'])
    expect(s.spawned[0]!.model).toBe('sonnet')
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'agents', ids: ['agent-1', 'agent-2'], started: ['Left', 'Right'] }])
  })

  test('a subagent that was denied or did not start is left out', async () => {
    const s = setup()
    s.setRun(ultraRun())
    s.eng.spawnAgent = async () => ({ deny: 'no' })
    await s.host.fanout(['Left'])
    await s.advance(0)
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'agents', ids: [], started: [] }])
    s.eng.spawnAgent = async () => ({ deny: 'no', agentId: 'agent-x' })
    await s.host.fanout(['Left'])
    await s.advance(0)
    expect((s.events[1] as { ids: string[] }).ids).toEqual([])
  })

  test('a subagent that started but came back with no id (a remote one) is out all the same: the check-in covers it', async () => {
    const s = setup()
    s.setRun(ultraRun())
    s.eng.spawnAgent = async () => ({})
    await s.host.fanout(['Left', 'Right'])
    await s.advance(0)
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'agents', ids: [], started: ['Left', 'Right'] }])
  })
})

// The contract, on this host's own port: the machine, the runner and Claude Code's effects together, on a Markdown plan and on a JSON plan
for (const kind of ['markdown', 'json'] as const) {
  let s: ReturnType<typeof setup>
  const first = kind === 'markdown' ? { 'PLAN.md': PLAN } : jsonFiles()
  const path = kind === 'markdown' ? 'PLAN.md' : '.pace/plan.json'
  runContract('Claude Code on a ' + kind + ' plan', port => {
    s = setup({}, { ...first })
    let r: ReturnType<typeof runner>
    const host = engineRunHost(s.eng, { run: () => r.state(), save: async () => {}, dispatch: e => { void r.dispatch(e) }, answer: () => {}, runCheck: () => new Promise(() => {}), fanoutPrompt: () => '' })
    r = runner(tee(host, port), () => ROOM, idle())
    return r
  }, {
    kind, path,
    ticked: async () => {
      if (kind === 'markdown') return s.files['PLAN.md']!.split('\n').flatMap((l, i) => (l.startsWith('- [x]') ? [i] : []))
      const run = readRunFile(s.files['.pace/run.json']!, JSON_PLAN)
      return run.ok ? JSON_PLAN.steps.flatMap((x, i) => (run.value.steps[x.id]?.state === 'done' ? [i] : [])) : []
    },
    edited: async () => s.files[path] !== first[path as keyof typeof first],
  })
}

describe('how a Check ended, in words', () => {
  test('a pass and a failure carry the end of the output, forty lines at most', () => {
    const out = Array.from({ length: 60 }, (_x, i) => 'line ' + i).join('\n') + '\n'
    const pass = checkEnd({ code: 0 }, out, 10)
    expect(pass).toMatchObject({ ok: true, ended: 'pass' })
    expect(pass.tail.split('\n').length).toBe(40)
    expect(pass.tail.endsWith('line 59')).toBe(true)
    // The result carries the exit too, which a wake for a Check the model asked for says
    expect(checkEnd({ code: 1 }, 'boom', 10)).toEqual({ ok: false, ended: 'fail', exit: 1, tail: 'boom' })
  })
  test('a timeout says how long the limit was, and what the output was so far', () => {
    const r = checkEnd({ code: null, timedOut: true }, 'half done', 20)
    expect(r).toMatchObject({ ok: false, ended: 'timeout' })
    expect(r.tail).toContain('took longer than 20 minutes')
    expect(r.tail).toContain('half done')
    expect(checkEnd({ code: null, timedOut: true }, '', 20).tail).not.toContain('so far')
  })
  test('a Check that could not start says why, and is not a failure of the code', () => {
    const r = checkEnd({ code: null, error: 'spawn sh ENOENT' }, '', 10)
    expect(r).toMatchObject({ ok: false, ended: 'unstarted' })
    expect(r.tail).toContain('could not start: spawn sh ENOENT')
  })
})


describe('Claude Code\'s run host: a plan step that goes to the fleet', () => {
  const STEP = { plan: '.pace/plan.json', id: JSON_PLAN.steps[1]!.id, title: JSON_PLAN.steps[1]!.title, use: 'impl' }
  const ask = (s: ReturnType<typeof setup>) => s.host.assign!(STEP.plan, STEP.id, STEP.title, STEP.use)

  test('the engine is asked for the step with a brief made of the plan\'s step, and what it answers is told to the run as one event', async () => {
    const s = setup({}, jsonFiles())
    const asked: { id: string; title: string; brief: string; use: string; plan: string }[] = []
    s.eng.assign = async o => { asked.push(o); return { task: 't4' } }
    await ask(s)
    await s.advance(0)
    expect(asked.map(a => [a.plan, a.id, a.title, a.use])).toEqual([[STEP.plan, STEP.id, STEP.title, 'impl']])
    expect(asked[0]!.brief).toContain(STEP.title)
    expect(asked[0]!.brief).toContain('pace_report')
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'assigned', id: STEP.id, task: 't4' }])
  })

  test('a task with the spawn that waits for the person, and a refusal, come back as they are', async () => {
    const s = setup({}, jsonFiles())
    s.eng.assign = async () => ({ task: 't4', spawn: 's2' })
    await ask(s)
    s.eng.assign = async () => ({ refused: 'the fleet is at its most: 4 agents' })
    await ask(s)
    await s.advance(0)
    expect(s.events).toEqual([
      { at: 1_000_000, kind: 'assigned', id: STEP.id, task: 't4', spawn: 's2' },
      { at: 1_000_000, kind: 'assigned', id: STEP.id, refused: 'the fleet is at its most: 4 agents' },
    ])
  })

  test('an engine that throws is a refusal with its words; an engine with no way to ask leaves the run to ask again', async () => {
    const s = setup({}, jsonFiles())
    s.eng.assign = async () => { throw new Error('the board is not there') }
    await ask(s)
    await s.advance(0)
    expect(s.events).toEqual([{ at: 1_000_000, kind: 'assigned', id: STEP.id, refused: 'the board is not there' }])
    const bare = setup({}, jsonFiles())
    await ask(bare)
    await bare.advance(0)
    expect(bare.events).toEqual([])
  })
})

describe('Claude Code\'s run host: the check of a step for the fleet', () => {
  const TESTS: Check = { id: 'tests', command: { argv: ['npm', 'test'] }, cwd: null, timeoutMinutes: 10, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 }
  const reading = (over: Partial<BoardReading> = {}): BoardReading => ({ me: 'a-claude-1', unread: [], delegated: { t7: 'review' }, tasks: { t7: { state: 'review', to: 'a-codex-2', host: 'codex', worktree: '/w/codex', summary: 'wired the store' } }, agents: {}, asks: [], ...over })
  const fleetRun = (over: Partial<Run> = {}): Run => ({ ...idle(), plan: '.pace/plan.json', phase: 'waiting', planChecks: [TESTS], fleet: { step: 'Draw the band', id: 'draw-the-band', use: 'impl', verify: 'tests', asked: true, answered: true, task: 't7', verifying: true }, ...over })
  const verify = (s: ReturnType<typeof setup>, check = 'tests') => s.host.verify!('.pace/plan.json', 'draw-the-band', check, 't7')

  test('runs the step\'s check in the worktree of the task, and says how it ended with who reported it, what they said, and the plan as it stands', async () => {
    const ran: string[] = []
    const s = setup({ runCheck: async (c, plan, at) => { ran.push(c.id + '|' + plan + '|' + at); return { ended: 'pass', tail: 'all passed', exit: 0 } } }, jsonFiles())
    s.eng.board = async () => reading()
    s.setRun(fleetRun())
    await verify(s)
    await s.advance(0)
    expect(ran).toEqual(['tests|.pace/plan.json|/w/codex'])
    expect(s.events[0]).toMatchObject({ kind: 'verified', id: 'draw-the-band', result: 'pass', by: { agent: 'a-codex-2', host: 'codex' }, summary: 'wired the store', output: 'all passed', exit: 0, revision: 1, ticks: 1 })
    expect((s.events[0] as Extract<RunEvent, { kind: 'verified' }>).steps.map(x => x.state)).toEqual(['done', 'next', 'next'])
  })

  test('a failure, a timeout and a check that could not start are told apart, with the output', async () => {
    for (const ended of ['fail', 'timeout', 'unstarted'] as const) {
      const s = setup({ runCheck: async () => ({ ended, tail: 'why', exit: 1 }) }, jsonFiles())
      s.eng.board = async () => reading()
      s.setRun(fleetRun())
      await verify(s)
      await s.advance(0)
      expect(s.events[0]).toMatchObject({ kind: 'verified', result: ended, output: 'why', by: { agent: 'a-codex-2' } })
    }
  })

  test('a task that is not back to be checked, a board that cannot be read or is not there, and a check the plan lacks come back as unstarted, saying why, and no check is run', async () => {
    let runs = 0
    const cases: [string, (s: ReturnType<typeof setup>) => void, string][] = [
      ['a failed task', s => { s.eng.board = async () => reading({ tasks: { t7: { state: 'failed', to: 'a-codex-2', host: 'codex', worktree: '/w/codex', summary: 'x' } } }) }, 'task t7 is failed, not back for review'],
      ['no board reading', s => { s.eng.board = async () => null }, 'the board could not be read'],
      ['no way to read the board', s => { delete s.eng.board }, 'this host cannot read the board'],
    ]
    for (const [name, arrange, why] of cases) {
      const s = setup({ runCheck: async () => { runs++; return { ended: 'pass', tail: '' } } }, jsonFiles())
      arrange(s)
      s.setRun(fleetRun())
      await verify(s)
      await s.advance(0)
      expect([name, s.events[0]]).toMatchObject([name, { kind: 'verified', id: 'draw-the-band', result: 'unstarted', why }])
    }
    const lacking = setup({ runCheck: async () => { runs++; return { ended: 'pass', tail: '' } } }, jsonFiles())
    lacking.eng.board = async () => reading()
    lacking.setRun(fleetRun({ planChecks: [] }))
    await verify(lacking)
    await lacking.advance(0)
    expect(lacking.events[0]).toMatchObject({ kind: 'verified', result: 'unstarted', why: 'the plan has no check tests' })
    expect(runs).toBe(0)
  })

  test('a pass closes the step\'s task on the board, once the check is over: the host is asked to, and a check that did not pass leaves it in review', async () => {
    const closed: string[] = []
    const s = setup({ runCheck: async () => ({ ended: 'pass', tail: 'ok', exit: 0 }) }, jsonFiles())
    s.eng.board = async () => reading()
    s.eng.close = async o => { closed.push(o.task); return { ok: true } }
    s.setRun(fleetRun())
    await verify(s)
    await s.advance(0)
    expect(closed).toEqual(['t7'])
    expect(s.events[0]).toMatchObject({ kind: 'verified', result: 'pass' })
    expect('closeFailed' in s.events[0]!).toBe(false)
    for (const ended of ['fail', 'timeout', 'unstarted'] as const) {
      const f = setup({ runCheck: async () => ({ ended, tail: 'why' }) }, jsonFiles())
      f.eng.board = async () => reading()
      f.eng.close = async o => { closed.push('wrongly ' + o.task); return { ok: true } }
      f.setRun(fleetRun())
      await verify(f)
      await f.advance(0)
    }
    expect(closed).toEqual(['t7'])
  })

  test('a task that cannot be closed is said in the pass, with why, and the step is ticked all the same; a host with no way to close says nothing', async () => {
    const cases: [RunEngine['close'], string][] = [[async () => ({ ok: false, why: 'a-claude-1 was not the one' }), 'a-claude-1 was not the one'], [async () => { throw new Error('the board is locked') }, 'the board is locked']]
    for (const [close, why] of cases) {
      const s = setup({ runCheck: async () => ({ ended: 'pass', tail: '' }) }, jsonFiles())
      s.eng.board = async () => reading()
      s.eng.close = close
      s.setRun(fleetRun())
      await verify(s)
      await s.advance(0)
      expect(s.events[0]).toMatchObject({ kind: 'verified', result: 'pass', closeFailed: why })
    }
    const bare = setup({ runCheck: async () => ({ ended: 'pass', tail: '' }) }, jsonFiles())
    bare.eng.board = async () => reading()
    bare.setRun(fleetRun())
    await verify(bare)
    await bare.advance(0)
    expect('closeFailed' in bare.events[0]!).toBe(false)
  })

  test('a check that throws is a check that could not start, with its words', async () => {
    const s = setup({ runCheck: async () => { throw new Error('no such folder') } }, jsonFiles())
    s.eng.board = async () => reading()
    s.setRun(fleetRun())
    await verify(s)
    await s.advance(0)
    expect(s.events[0]).toMatchObject({ kind: 'verified', result: 'unstarted', why: 'the check could not be run: no such folder' })
  })

  test('a tick by an agent is kept in run.json as the agent that did it: its host and id, with the session that checked it', async () => {
    const s = setup({ who: () => WHO }, jsonFiles())
    s.setRun({ ...idle(), plan: '.pace/plan.json', phase: 'running' })
    await s.host.tick(1, 'the check tests passed', undefined, { agent: 'a-codex-2', host: 'codex' })
    const run = readRunFile(s.files['.pace/run.json']!, JSON_PLAN)
    if (!run.ok) throw new Error('refused')
    expect(run.value.steps['draw-the-band']!.done).toEqual({ at: 1_000_000, evidence: 'the check tests passed', commit: null, by: { session: 's1', host: 'codex', model: null, agent: 'a-codex-2' } })
  })
})
