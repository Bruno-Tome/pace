// The Node host of a run (adapters/run-host.ts) on a real clock, real files and real processes, in a scratch folder. The host's logic is core/run/run-host.ts's
// (the contract suite runs it in tests/run-host.test.ts); what is checked here is what Node supplies: timers, files, probes, the Check and what a host hands in.
// Run by Node: `node --test adapters/run-host.node-test.ts`.

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { board, idle, runner, type Run, type RunEvent } from '../core/api.ts'
import { lineCheck, type Check } from '../core/checks.ts'
import { checkStart, confinedArgv } from '../core/run/checkrun.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planFiles, planOf } from '../testing/planfixture.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import type { Room } from '../core/pacing/throttle.ts'
import { newHostState } from '../core/run/run-host.ts'
import { boardReading, closeBoard, nodeBoardPort } from './board-port.ts'
import { reapBoard } from './reap.ts'
import { defaultFleet } from '../core/fleet/fleetfile.ts'
import { readBoardStore, updateBoard } from './board-store.ts'
import { nodeEngine, nodeRunCheck, nodeRunHost } from './run-host.ts'

const ROOM: Room = { headroom: 'cruise', gear: null, subagents: null, hold: null, fill: 0.1, cache: null, cold: false, notes: '' }
const scratch = () => mkdtempSync(join(tmpdir(), 'pace-host-'))
const sent: string[] = []
const said: string[] = []
const options = (cwd: string) => ({ cwd, send: async (p: string) => { sent.push(p) }, clear: async () => { sent.push('<clear>') }, say: (t: string) => { said.push(t) } })

describe('the Node engine', () => {
  test('a timer fires once after its time, and a cancelled one never does', async () => {
    const e = nodeEngine(options(scratch()))
    let fired = 0
    e.after(20, () => { fired++ })
    const off = e.after(20, () => { fired += 10 })
    off.cancel()
    await new Promise(r => setTimeout(r, 80))
    expect(fired).toBe(1)
  })
  test('the clock is the real one', async () => {
    const t = await nodeEngine(options(scratch())).now()
    expect(Math.abs(t - Date.now())).toBeLessThan(1000)
  })
  test('files are read, written and looked for in the working folder; a missing one reads as an error and is not there', async () => {
    const dir = scratch()
    const e = nodeEngine(options(dir))
    await e.writeFile('PLAN.md', '- [ ] a')
    expect(readFileSync(join(dir, 'PLAN.md'), 'utf8')).toBe('- [ ] a')
    expect(await e.readFile('PLAN.md')).toBe('- [ ] a')
    expect(await e.exists('PLAN.md')).toBe(true)
    expect(await e.exists('nope.md')).toBe(false)
    let failed = false
    await e.readFile('nope.md').catch(() => { failed = true })
    expect(failed).toBe(true)
  })
  test('a file the engine writes is told to the host that asked, with its full path, once written; a host that asked for nothing is told nothing', async () => {
    const dir = scratch()
    const wrote: [string, string][] = []
    const e = nodeEngine({ ...options(dir), wrote: (p, t) => { wrote.push([p, t]) } })
    await e.writeFile('PLAN.md', '- [ ] a')
    expect(wrote).toEqual([[join(dir, 'PLAN.md'), '- [ ] a']])
    await nodeEngine(options(dir)).writeFile('PLAN.md', '- [ ] b')
    expect(wrote.length).toBe(1)
  })
  test('a command runs with its argv, never a shell: its exit code and output come back, a missing one is 127', async () => {
    const e = nodeEngine(options(scratch()))
    expect(await e.run([process.execPath, '-e', 'console.log("hi"); process.exit(3)'])).toEqual({ exitCode: 3, stdout: 'hi\n' })
    expect((await e.run(['definitely-not-a-command-pace'])).exitCode).toBe(127)
    expect((await e.run([process.execPath, '-e', 'console.log(process.argv[1])', 'a b; c'])).stdout).toBe('a b; c\n')
  })
  test('a prompt, a clear and a toast go where the host says', async () => {
    sent.length = 0; said.length = 0
    const e = nodeEngine(options(scratch()))
    await e.submit('next'); await e.clear(); e.toast('hello')
    expect(sent).toEqual(['next', '<clear>'])
    expect(said).toEqual(['hello'])
  })
  test('hands the board\'s reading to a wait on it, and has none where the host gave none', async () => {
    expect(nodeEngine(options(scratch())).board).toBe(undefined)
    const reading = { me: 'a-pi-1', unread: [], delegated: {}, agents: {}, asks: [] }
    const e = nodeEngine({ ...options(scratch()), board: () => reading })
    expect(await e.board!()).toBe(reading)
  })

  test('hands the step the run asks the fleet for to the host that can, and has none where the host gave none', async () => {
    const asked: string[] = []
    const e = nodeEngine({ ...options(scratch()), assign: async o => { asked.push(o.plan + ' ' + o.id + ' ' + o.use); return { task: 't3' } } })
    expect(await e.assign!({ plan: '.pace/plan.json', id: 'draw', title: 'Draw', brief: 'b', use: 'impl' })).toEqual({ task: 't3' })
    expect(asked).toEqual(['.pace/plan.json draw impl'])
    expect(nodeEngine(options(scratch())).assign).toBe(undefined)
  })
  test('a host that cannot spawn a subagent denies it, so a fan-out starts none and goes on', async () => {
    const r = await nodeEngine(options(scratch())).spawnAgent({ prompt: 'p', description: 'd', model: 'm' })
    expect(typeof r?.deny).toBe('string')
  })
})

describe('the Check on Node', () => {
  const check = (dir = scratch()) => nodeRunCheck(dir)
  test('a pass, and a failure with the end of its output', async () => {
    expect(await check()(lineCheck('echo fine', 1), 'PLAN.md')).toMatchObject({ ended: 'pass', tail: 'fine' })
    const f = await check()(lineCheck('echo broke; exit 2', 1), 'PLAN.md')
    expect(f).toMatchObject({ ended: 'fail' })
    expect(f.tail).toContain('broke')
  })
  test('one that outlasts its limit is stopped and said to have timed out, with what it printed', async () => {
    const t0 = Date.now()
    const r = await check()(lineCheck('echo started; sleep 30', 0.02), 'PLAN.md')
    expect(r.ended).toBe('timeout')
    expect(r.tail).toContain('took longer than')
    expect(r.tail).toContain('started')
    expect(Date.now() - t0).toBeLessThan(10_000)
  })
  test('one that could not start is told apart from a failure', async () => {
    const r = await check(join(scratch(), 'gone'))(lineCheck('echo hi', 1), 'PLAN.md')
    expect(r.ended).toBe('unstarted')
    expect(r.tail).toContain('could not start')
  })
  test('runs where the plan is, in the host\'s folder', async () => {
    const dir = scratch()
    writeFileSync(join(dir, 'marker.txt'), 'here')
    expect((await check(dir)(lineCheck('cat marker.txt', 1), 'PLAN.md')).tail).toBe('here')
  })
})

/** A folder's plan file and its run file, the steps of these titles, none done */
function putPlan(dir: string, steps: string[]): void {
  mkdirSync(join(dir, '.pace'), { recursive: true })
  for (const [name, text] of Object.entries(planFiles({ steps }))) writeFileSync(join(dir, name), text)
}

describe('several Checks at once on Node', () => {
  test('the goal\'s Check and another of the plan both run for real and end independently, each as its own Check finished', async () => {
    const dir = scratch()
    putPlan(dir, ['a', 'b'])
    const lint: Check = { ...lineCheck('sleep 0.3; echo lint-ran; exit 1', 1), id: 'lint', gate: 'step', when: 'each-step' }
    const run: Run = { ...idle(), mode: 'ultra', plan: '.pace/plan.json', phase: 'running', max: 40, planChecks: [lineCheck('echo goal-ran', 1), lint], ultra: { goal: 'ship', check: 'echo goal-ran', phase: 'work', sinceReview: 0, quietReviews: 0, checkFails: 0, headroomStreak: 0, models: { floor: 'sonnet', ceiling: 'opus' }, gear: { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: true } } }
    const events: RunEvent[] = []
    const st = newHostState()
    const host = nodeRunHost(options(dir), { run: () => run, save: async () => {}, dispatch: e => { events.push(e) }, answer: () => {} }, st)
    await host.check(1)
    await host.check(1, 'lint')
    await st.checkDone
    expect(events.map(e => e.kind)).toEqual(['check.finished', 'check.finished'])
    // The goal's, quick, ends first and has no id; the other ends later, failed, with its id
    expect(events[0]).toMatchObject({ result: 'pass', output: 'goal-ran' })
    expect('check' in events[0]!).toBe(false)
    expect(events[1]).toMatchObject({ check: 'lint', result: 'fail', exit: 1 })
    expect((events[1] as { output?: string }).output).toContain('lint-ran')
  })
})

describe('a Check as data on Node', () => {
  const check = (dir = scratch()) => nodeRunCheck(dir)
  const data = (over: Partial<Check>): Check => ({ ...lineCheck('true', 1), ...over })
  const FILE = '.pace/plan.json'

  test('an argv runs with no shell: a word with quotes, a space, a dollar sign and a semicolon arrives as one word', async () => {
    const word = 'it\'s "x" $HOME; echo gone'
    const r = await check()(data({ command: { argv: ['node', '-e', 'process.stdout.write(process.argv[1])', word] } }), FILE)
    expect(r).toMatchObject({ ended: 'pass', tail: word, exit: 0 })
  })

  test('runs in the folder it names inside the worktree, and is not started when that folder leaves it', async () => {
    const dir = scratch()
    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', 'm.txt'), 'in sub')
    expect((await check(dir)(data({ command: { shell: 'cat m.txt' }, cwd: 'sub' }), FILE)).tail).toBe('in sub')
    const outside = join(scratch(), 'ran')
    const refused = await check(dir)(data({ command: { shell: `touch ${outside}` }, cwd: '..' }), FILE)
    expect(refused.ended).toBe('unstarted')
    expect(refused.tail).toContain('leaves the worktree')
    expect(existsSync(outside)).toBe(false)
  })

  test('runs in the folder it is given instead of the host\'s when it is given one, which is where a task\'s worktree is: its folder is confined inside that one', async () => {
    const host = scratch(), tree = scratch()
    mkdirSync(join(tree, 'sub'))
    writeFileSync(join(tree, 'here.txt'), 'in the task\'s worktree')
    writeFileSync(join(tree, 'sub', 'm.txt'), 'in its sub')
    expect((await check(host)(data({ command: { shell: 'cat here.txt' } }), FILE, tree)).tail).toBe('in the task\'s worktree')
    expect((await check(host)(data({ command: { shell: 'cat m.txt' }, cwd: 'sub' }), FILE, tree)).tail).toBe('in its sub')
    const outside = join(scratch(), 'ran')
    const refused = await check(host)(data({ command: { shell: `touch ${outside}` }, cwd: '..' }), FILE, tree)
    expect(refused.ended).toBe('unstarted')
    expect(existsSync(outside)).toBe(false)
    // and with none it is the host's, as it was
    writeFileSync(join(host, 'here.txt'), 'in the host\'s')
    expect((await check(host)(data({ command: { shell: 'cat here.txt' } }), FILE)).tail).toBe('in the host\'s')
  })

  test('judges by its own rule: the exit it names, and a word its output must hold', async () => {
    expect(await check()(data({ command: { shell: 'echo 3 failed' }, pass: { exit: 0, contains: '0 failed' } }), FILE)).toMatchObject({ ended: 'fail', exit: 0 })
    expect(await check()(data({ command: { shell: 'echo 0 failed' }, pass: { exit: 0, contains: '0 failed' } }), FILE)).toMatchObject({ ended: 'pass' })
    expect(await check()(data({ command: { shell: 'exit 3' }, pass: { exit: 3, contains: null } }), FILE)).toMatchObject({ ended: 'pass', exit: 3 })
    expect(await check()(data({ command: { shell: 'exit 0' }, pass: { exit: 3, contains: null } }), FILE)).toMatchObject({ ended: 'fail', exit: 0 })
  })

  test('sees only the environment it lists, with the basics: a variable of the host that it does not list is not there', async () => {
    process.env.PACE_TEST_SECRET = 's3cret'
    process.env.PACE_TEST_LISTED = 'seen'
    try {
      const line = { shell: 'echo "[$PACE_TEST_SECRET][$PACE_TEST_LISTED]"' }
      expect((await check()(data({ command: line, env: ['PACE_TEST_LISTED'] }), FILE)).tail).toBe('[][seen]')
      // The `Check:` line of a Markdown plan keeps the whole environment, as it always did
      expect((await check()(data({ command: line, env: ['PACE_TEST_LISTED'] }), 'PLAN.md')).tail).toBe('[s3cret][seen]')
      // A name that is not a variable's is not started: it would have been part of a script
      expect((await check()(data({ env: ['A;rm -rf /'] }), FILE)).ended).toBe('unstarted')
    } finally {
      delete process.env.PACE_TEST_SECRET
      delete process.env.PACE_TEST_LISTED
    }
  })

  test('the argv for a host that cannot clear its environment, run by sh, gives the command the same: the listed names and the basics, and never the command as script text', () => {
    process.env.PACE_TEST_SECRET = 's3cret'
    process.env.PACE_TEST_LISTED = 'seen'
    try {
      const c = data({ command: { shell: 'echo "[$PACE_TEST_SECRET][$PACE_TEST_LISTED][$HOME]"' }, env: ['PACE_TEST_LISTED'] })
      const start = checkStart(c, scratch())
      if (!start.ok) throw new Error(start.why)
      const argv = confinedArgv(start.env, start.argv)
      const r = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
      expect(r.stdout).toBe(`[][seen][${process.env.HOME}]\n`)
      const odd = confinedArgv(start.env, ['node', '-e', 'process.stdout.write(process.argv[1])', '$(echo injected) "quoted" it\'s'])
      expect(spawnSync(odd[0]!, odd.slice(1), { encoding: 'utf8' }).stdout).toBe('$(echo injected) "quoted" it\'s')
    } finally {
      delete process.env.PACE_TEST_SECRET
      delete process.env.PACE_TEST_LISTED
    }
  })
})

describe('a run on the Node host', () => {
  test('a start sends its first prompt through the host, after the run is stored', async () => {
    sent.length = 0; said.length = 0
    const dir = scratch()
    putPlan(dir, ['a', 'b'])
    const stored: string[] = []
    let run = idle()
    const host = nodeRunHost(options(dir), { run: () => run, save: async r => { run = r; stored.push(r.phase) }, dispatch: e => { void r.dispatch(e) }, answer: () => {} })
    const r = runner(host, () => ROOM, idle())
    await r.dispatch({ at: Date.now(), kind: 'start', plan: '.pace/plan.json', max: 5, lacks: null })
    await new Promise(res => setTimeout(res, 50))
    expect(stored[0]).toBe('running')
    expect(sent.length).toBe(1)
    expect(sent[0]).toContain('.pace/plan.json')
    // a step done is ticked in the run file on disk
    await r.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'pace' })
    await r.dispatch({ at: Date.now(), kind: 'tool', call: { tool: 'pace_step_done', step: 1, evidence: 'x' }, steps: [{ text: 'a', state: 'now', section: '' }, { text: 'b', state: 'next', section: '' }] })
    expect(JSON.parse(readFileSync(join(dir, '.pace/run.json'), 'utf8')).steps.a.state).toBe('done')
  })
})

describe('a run on the Node host, on a JSON plan', () => {
  test('the run is kept in run.json on disk, a step done is said to be done in it, with its evidence, and plan.json is left byte for byte; the .prev holds the file before', async () => {
    sent.length = 0; said.length = 0
    const dir = scratch()
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['Read the feed.', 'Draw the band.', 'Ship it.'] })
    const done = ['read-the-feed']
    const text = planText(plan)
    const first = JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n'
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), first)
    let run = idle()
    const host = nodeRunHost(options(dir), { run: () => run, save: async r => { run = r }, dispatch: e => { void r.dispatch(e) }, answer: () => {}, who: () => ({ session: 's1', host: 'pi', model: null, agent: null }) })
    const r = runner(host, () => ROOM, idle())
    await r.dispatch({ at: Date.now(), kind: 'start', plan: '.pace/plan.json', max: 5, lacks: null })
    await r.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'pace' })
    const steps = [{ text: 'Read the feed.', state: 'done' as const, section: null }, { text: 'Draw the band.', state: 'next' as const, section: null }, { text: 'Ship it.', state: 'next' as const, section: null }]
    await r.dispatch({ at: Date.now(), kind: 'tool', call: { tool: 'pace_step_done', step: 2, evidence: 'ran it' }, steps })
    expect(readFileSync(join(dir, '.pace/plan.json'), 'utf8')).toBe(text)
    const now = readRunFile(readFileSync(join(dir, '.pace/run.json'), 'utf8'), plan)
    expect(now.ok && [now.value.rev, now.value.steps['draw-the-band']!.state, now.value.steps['draw-the-band']!.done?.evidence, now.value.steps['draw-the-band']!.done?.by.host]).toEqual([4, 'done', 'ran it', 'pi'])
    // The start kept the run (rev 2), the step's call kept what the run saw of the plan (rev 3), and the tick made rev 4: the .prev is the file the tick replaced
    const before = readRunFile(readFileSync(join(dir, '.pace/run.json.prev'), 'utf8'), plan)
    expect(before.ok && [before.value.rev, before.value.phase, before.value.mode, before.value.steps['draw-the-band']!.state]).toEqual([3, 'running', 'auto', 'todo'])
    expect(now.ok && [now.value.phase, now.value.mode, now.value.max]).toEqual(['running', 'auto', 5])
    expect(first).not.toBe(readFileSync(join(dir, '.pace/run.json.prev'), 'utf8'))
    // Nothing else was left in the folder: no temp file from the write
    expect(readdirSync(join(dir, '.pace')).sort()).toEqual(['plan.json', 'run.json', 'run.json.prev'])
  })
})

describe('a step for the fleet that comes back, on the Node host', () => {
  /** A repo with a plan file whose second step is the fleet's and checked by "tests", a linked worktree for an agent, and the board with the step's task taken and reported in review by it */
  function fleetRepo(reported: 'review' | 'failed' = 'review') {
    const dir = realpathSync(scratch())
    for (const a of [['init', '-q', '-b', 'trunk'], ['commit', '-q', '--allow-empty', '-m', 'x']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...a], { cwd: dir, stdio: 'ignore' })
    const tree = join(realpathSync(scratch()), 'tree')
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'feat', tree], { cwd: dir })
    const plan = planOf({ title: 'P', goal: 'ship', doneWhen: ['shipped'], steps: ['Read the feed.', 'Draw the band.', 'Ship it.'] })
    const done = ['read-the-feed']
    plan.steps[1]!.agent = { where: 'fleet', use: 'impl', type: null, model: null, effort: null, host: null } as never
    plan.steps[1]!.verify = 'tests'
    plan.checks.push({ id: 'tests', command: { argv: ['node', '-e', 'process.exit(require("fs").existsSync("marker.txt") ? 0 : 3)'] }, cwd: null, timeoutMinutes: 1, env: [], pass: { exit: 0, contains: null }, gate: 'step', when: 'manual', retries: 0 } as never)
    const text = planText(plan)
    mkdirSync(join(dir, '.pace'))
    writeFileSync(join(dir, '.pace/plan.json'), text)
    writeFileSync(join(dir, '.pace/run.json'), JSON.stringify(seedRun(plan, done, 1, 1, sha256Hex(text)), null, 2) + '\n')
    const at = Date.now()
    const up = (change: Parameters<typeof updateBoard>[1]) => { const r = updateBoard(dir, change); if (!r.ok) throw new Error(r.error) }
    const info = (role: string, worktree: string, session: string) => ({ host: 'pi', template: null, role, provider: 'pi', pane: null, session, worktree, branch: null, capabilities: [], parent: null })
    up(b => board.heartbeat(b, { at, agent: 'a-pi-1', info: info('main', dir, 's-main') }))
    up(b => board.delegate(b, { at, from: 'a-pi-1', title: 'Draw the band.', brief: 'b', role: 'implementer', step: { plan: '.pace/plan.json', id: 'draw-the-band' } }))
    const task = Object.keys(readBoardStore(dir).state === 'ok' ? (readBoardStore(dir) as { value: board.Board }).value.tasks : {})[0]!
    // an agent a spawn started (it has a template and a pane), which the reaping may close once its task is done
    up(b => board.heartbeat(b, { at, agent: 'a-pi-2', info: { ...info('implementer', tree, 'p-1'), template: 'impl', pane: '%5' } }))
    up(b => board.claim(b, { at, agent: 'a-pi-2', task }))
    up(b => board.report(b, { at, agent: 'a-pi-2', task, state: reported, result: { summary: 'drew it', evidence: 'ran it', commit: null, artifacts: [] } }))
    return { dir, tree, plan, task }
  }
  const MAIN = { host: 'pi', provider: 'pi', session: 's-main', pane: null }
  /** The run at the step, the fleet's answer the task, which is back already */
  async function reachTask(r: ReturnType<typeof fleetRepo>) {
    sent.length = 0; said.length = 0
    let run = idle()
    const dispatched: RunEvent[] = []
    const host = nodeRunHost({ ...options(r.dir), board: () => boardReading(MAIN, r.dir), assign: async () => ({ task: r.task }), close: o => closeBoard(o.task, MAIN, r.dir) }, { run: () => run, save: async x => { run = x }, dispatch: e => { dispatched.push(e); void rn.dispatch(e) }, answer: () => {}, who: () => ({ session: 's-main', host: 'pi', model: null, agent: null }) })
    const rn = runner(host, () => ROOM, idle())
    await rn.dispatch({ at: Date.now(), kind: 'start', plan: '.pace/plan.json', max: 9, lacks: null, checks: r.plan.checks as never })
    await rn.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'pace' })
    const steps = [{ text: 'Read the feed.', state: 'done' as const, section: null }, { text: 'Draw the band.', state: 'next' as const, section: null, id: 'draw-the-band', agent: { where: 'fleet' as const, use: 'impl' }, verify: 'tests' }, { text: 'Ship it.', state: 'next' as const, section: null }]
    await rn.dispatch({ at: Date.now(), kind: 'turn.end', why: 'answer', running: false, progressed: true, steps, revision: 1 })
    // The task is in review on the board already: the host's first look at the wait clears it, the check runs, and what it says comes back as the run's next event
    for (let t = 0; t < 100 && !dispatched.some(e => e.kind === 'verified'); t++) await new Promise(res => setTimeout(res, 50))
    await new Promise(res => setTimeout(res, 300))
    expect(dispatched.map(e => e.kind)).toEqual(['assigned', 'wait.item', 'verified'])
    return { rn, dispatched }
  }
  const stepOf = (r: ReturnType<typeof fleetRepo>) => { const f = readRunFile(readFileSync(join(r.dir, '.pace/run.json'), 'utf8'), r.plan); if (!f.ok) throw new Error('refused'); return f.value.steps['draw-the-band']! }

  test('the check runs in the worktree of the agent that reported the task, as a real process, and a pass ticks the step as that agent and goes on to the next', async () => {
    const r = fleetRepo()
    writeFileSync(join(r.tree, 'marker.txt'), 'here')
    const { rn, dispatched } = await reachTask(r)
    expect(dispatched.find(e => e.kind === 'verified')).toMatchObject({ result: 'pass', by: { agent: 'a-pi-2', host: 'pi' }, summary: 'drew it' })
    // the task is closed on the board as done, by the session that delegated it, so the agent is free to be closed
    const loaded = readBoardStore(r.dir)
    expect(loaded.state === 'ok' && loaded.value.tasks[r.task]!.state).toBe('done')
    expect(stepOf(r)).toMatchObject({ state: 'done', done: { by: { host: 'pi', agent: 'a-pi-2' } } })
    expect(stepOf(r).done!.evidence).toBe(`the check tests passed in the worktree of task ${r.task}; a-pi-2 reported: drew it`)
    expect(rn.state().fleet).toBeUndefined()
    expect(sent.at(-1)).toContain('came back from a-pi-2')
  })

  /** The reaping with a fake tmux that lists the agent's pane, a fleet that closes an agent when its task is done: what it closes */
  async function reaped(dir: string): Promise<string[]> {
    const closed: string[] = []
    const port = { panes: () => ['%5', '/tmp', 'pi', '', '', '@1', 'main', '0'].join('\t') + '\n', closePane: (p: string) => { closed.push(p) }, dirty: () => false, removeWorktree: () => ({ ok: true as const }) }
    const fleet = defaultFleet()
    fleet.reap = { idleMinutes: null, onDone: 'close' }
    await reapBoard({ board: nodeBoardPort(dir), port, fleet, repoRoot: dir, now: Date.now() })
    return closed
  }

  test('with its task done the agent is free to be closed by the reaping, which a task left in review would have kept it from', async () => {
    const r = fleetRepo()
    expect(await reaped(r.dir)).toEqual([])
    writeFileSync(join(r.tree, 'marker.txt'), 'here')
    await reachTask(r)
    expect(await reaped(r.dir)).toEqual(['%5'])
  })

  test('where the agent\'s worktree has no marker the check fails there, though the repo\'s own folder has one: nothing is ticked and the session is told', async () => {
    const r = fleetRepo()
    writeFileSync(join(r.dir, 'marker.txt'), 'in the repo, not in the worktree')
    const { rn } = await reachTask(r)
    expect(stepOf(r).state).toBe('todo')
    // a check that failed leaves the task in review: the session may send it back
    const loaded = readBoardStore(r.dir)
    expect(loaded.state === 'ok' && loaded.value.tasks[r.task]!.state).toBe('review')
    expect(rn.state().fleet).toMatchObject({ verified: 'fail' })
    expect(await reaped(r.dir)).toEqual([])
    expect(sent.at(-1)).toContain('its check tests failed')
  })
})
