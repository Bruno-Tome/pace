// The Node host of a run (adapters/run-host.ts) on a real clock, real files and real processes, in a scratch folder. The host's logic is core/run-host.ts's
// (the contract suite runs it in tests/run-host.test.ts); what is checked here is what Node supplies: timers, files, probes, the Check and what a host hands in.
// Run by Node: `node --test adapters/run-host.node-test.ts`.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { sha256Hex } from '../core/account.ts'
import { idle, runner } from '../core/api.ts'
import { convertMarkdown, planText, seedRun } from '../core/planconvert.ts'
import { readRunFile } from '../core/runfile.ts'
import type { Room } from '../core/throttle.ts'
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
  test('a host that cannot spawn a subagent denies it, so a fan-out starts none and goes on', async () => {
    const r = await nodeEngine(options(scratch())).spawnAgent({ prompt: 'p', description: 'd', model: 'm' })
    expect(typeof r?.deny).toBe('string')
  })
})

describe('the Check on Node', () => {
  const check = (dir = scratch()) => nodeRunCheck(dir)
  test('a pass, and a failure with the end of its output', async () => {
    expect(await check()('echo fine', 'PLAN.md', 1)).toMatchObject({ ended: 'pass', tail: 'fine' })
    const f = await check()('echo broke; exit 2', 'PLAN.md', 1)
    expect(f).toMatchObject({ ended: 'fail' })
    expect(f.tail).toContain('broke')
  })
  test('one that outlasts its limit is stopped and said to have timed out, with what it printed', async () => {
    const t0 = Date.now()
    const r = await check()('echo started; sleep 30', 'PLAN.md', 0.02)
    expect(r.ended).toBe('timeout')
    expect(r.tail).toContain('took longer than')
    expect(r.tail).toContain('started')
    expect(Date.now() - t0).toBeLessThan(10_000)
  })
  test('one that could not start is told apart from a failure', async () => {
    const r = await check(join(scratch(), 'gone'))('echo hi', 'PLAN.md', 1)
    expect(r.ended).toBe('unstarted')
    expect(r.tail).toContain('could not start')
  })
  test('runs where the plan is, in the host\'s folder', async () => {
    const dir = scratch()
    writeFileSync(join(dir, 'marker.txt'), 'here')
    expect((await check(dir)('cat marker.txt', 'PLAN.md', 1)).tail).toBe('here')
  })
})

describe('a run on the Node host', () => {
  test('a start sends its first prompt through the host, after the run is stored', async () => {
    sent.length = 0; said.length = 0
    const dir = scratch()
    writeFileSync(join(dir, 'PLAN.md'), '- [ ] a\n- [ ] b')
    const stored: string[] = []
    let run = idle()
    const host = nodeRunHost(options(dir), { run: () => run, save: async r => { run = r; stored.push(r.phase) }, dispatch: e => { void r.dispatch(e) }, answer: () => {} })
    const r = runner(host, () => ROOM, idle())
    await r.dispatch({ at: Date.now(), kind: 'start', plan: 'PLAN.md', max: 5, lacks: null })
    await new Promise(res => setTimeout(res, 50))
    expect(stored[0]).toBe('running')
    expect(sent.length).toBe(1)
    expect(sent[0]).toContain('PLAN.md')
    // a step done is ticked in the file on disk
    await r.dispatch({ at: Date.now(), kind: 'turn.start', owner: 'pace' })
    await r.dispatch({ at: Date.now(), kind: 'tool', call: { tool: 'pace_step_done', step: 1, evidence: 'x' }, steps: [{ text: 'a', state: 'now', section: '' }, { text: 'b', state: 'next', section: '' }] })
    expect(readFileSync(join(dir, 'PLAN.md'), 'utf8')).toContain('- [x] a')
  })
})

describe('a run on the Node host, on a JSON plan', () => {
  test('the run is kept in run.json on disk, a step done is said to be done in it, with its evidence, and plan.json is left byte for byte; the .prev holds the file before', async () => {
    sent.length = 0; said.length = 0
    const dir = scratch()
    const { plan, done } = convertMarkdown('# P\n\n## Goal\nship\n\nDone when:\n- shipped\n\n## Steps\n- [x] **Read the feed.**\n- [ ] **Draw the band.**\n- [ ] **Ship it.**\n')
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
    expect(now.ok && [now.value.rev, now.value.steps['draw-the-band']!.state, now.value.steps['draw-the-band']!.done?.evidence, now.value.steps['draw-the-band']!.done?.by.host]).toEqual([3, 'done', 'ran it', 'pi'])
    // The start kept the run (rev 2), and the tick made rev 3: the .prev is the file the tick replaced
    const before = readRunFile(readFileSync(join(dir, '.pace/run.json.prev'), 'utf8'), plan)
    expect(before.ok && [before.value.rev, before.value.phase, before.value.mode, before.value.steps['draw-the-band']!.state]).toEqual([2, 'running', 'auto', 'todo'])
    expect(now.ok && [now.value.phase, now.value.mode, now.value.max]).toEqual(['running', 'auto', 5])
    expect(first).not.toBe(readFileSync(join(dir, '.pace/run.json.prev'), 'utf8'))
    // Nothing else was left in the folder: no temp file from the write
    expect(readdirSync(join(dir, '.pace')).sort()).toEqual(['plan.json', 'run.json', 'run.json.prev'])
  })
})
