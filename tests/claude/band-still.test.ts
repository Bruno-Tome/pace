import { expect, test } from 'claude-code/testing'

import * as client from '../../hooks/band-client.tsx'
import { BAND, world } from './world.ts'

// The band's client module (hooks/band-client.tsx) is called by the engine's drawing thread: on its props, after
// setState and on each tick of its frame clock. A band that is still must make no tick at all: it was called every
// 80 ms in every session, forever (750 calls a minute), and the engine unmounts a call that runs past a second.

const FRAME = 80
const Band = client.default as unknown as (props: unknown, surface: unknown) => unknown
const bar = (t: string, more: object = {}) => ({ t, bar: true, ...more })
/** One row: a 16-cell bar and its figure */
const lines = (figure: string, more: object = {}) => [[{ t: '5h ' }, bar('██████'), bar('░░░░░░░░░░', { dim: true }), { t: ` ${figure}`, ...more }]]
const CALM = { lines: lines('38%') }

/** The engine's side of a surface module, as little as the band uses: its state, its frame clock, and the redraw after setState */
function mount(first: { lines: object[][]; ultra?: string }) {
  let state: unknown
  let dirty = false
  const timers = new Set<{ fn: () => void }>()
  const count = { calls: 0, ticks: 0, started: 0 }
  let props = first
  ;(globalThis as any).h = (type: unknown, p: unknown, ...children: unknown[]) => ({ type, props: p, children })
  const surface = {
    elements: { Box: 'Box', Text: 'Text' },
    get state() { return state },
    setState: (next: unknown) => { state = next; dirty = true },
    every: (_ms: number, fn: () => void) => {
      const t = { fn }
      timers.add(t)
      count.started++
      return () => { timers.delete(t) }
    },
  }
  let tree: unknown
  /** The engine calls the module, then once more for each setState: three in a row with no tick between is a render loop that unmounts it */
  const render = (sinceTick = 0) => {
    count.calls++
    dirty = false
    tree = Band(props, surface)
    if (dirty) {
      if (sinceTick >= 2) throw new Error('render loop: three setStates with no tick, key, pointer or props between')
      render(sinceTick + 1)
    }
  }
  render()
  return {
    count,
    live: () => timers.size,
    tree: () => JSON.stringify(tree),
    /** The frame clock moves `n` frames: each live timer fires, then a redraw if it set state */
    frames: (n: number) => {
      for (let i = 0; i < n; i++) {
        // A firing timer may clear itself: the loop runs over a copy
        // oxlint-disable-next-line unicorn/no-useless-spread
        for (const t of [...timers]) { count.ticks++; t.fn() }
        if (dirty) render(0)
      }
    },
    /** New props, as the hooks module's redraw hands them */
    props: (next: { lines: object[][]; ultra?: string }) => { props = next; render(0) },
    reset: () => { count.calls = 0; count.ticks = 0; count.started = 0 },
  }
}

test('the rule: the fill growing, a sheen crossing, a pulse or an ultra gear move the band; a settled calm band does not', () => {
  const { moves, settledAt } = client as any
  const settled = settledAt(CALM.lines)
  // The fill takes GROW frames, the sheen then crosses the 16-cell bar and its tail, once
  expect(moves(0, CALM.lines)).toBe(true)
  expect(moves(settled - 1, CALM.lines)).toBe(true)
  expect(moves(settled, CALM.lines)).toBe(false)
  expect(moves(100_000, CALM.lines)).toBe(false)
  // A too-fast warning pulses for as long as it is up
  expect(moves(100_000, lines('too fast', { pulse: true }))).toBe(true)
  // Cruise and push keep their animation while ultra pace runs; ease is calm
  expect(moves(100_000, CALM.lines, 'cruise')).toBe(true)
  expect(moves(100_000, CALM.lines, 'push')).toBe(true)
  expect(moves(100_000, CALM.lines, 'ease')).toBe(false)
  // A row with no bar has no fill to grow and no sheen to cross
  expect(moves(0, [[{ t: 'auto · step 3 of 9' }]])).toBe(false)
})

test('a band that has settled makes no call on the frame clock: a minute of it costs nothing', () => {
  const m = mount(CALM)
  m.frames(100)
  m.reset()
  // 750 frames of 80 ms, a minute: it ticked and was called on each of them
  m.frames(750)
  expect(m.count).toEqual({ calls: 0, ticks: 0, started: 0 })
  expect(m.live()).toBe(0)
})

test('the clock is started once, at mount, and a redraw with the same figures starts nothing', () => {
  const m = mount(CALM)
  expect(m.count.started).toBe(1)
  m.frames(100)
  m.reset()
  m.props({ lines: lines('38%') })
  m.frames(100)
  expect(m.count).toEqual({ calls: 1, ticks: 0, started: 0 })
})

test('new figures play the sheen once more, then the band is still again', () => {
  const m = mount(CALM)
  m.frames(100)
  const still = m.tree()
  m.reset()
  m.props({ lines: lines('39%') })
  expect(m.count.started).toBe(1)
  const seen = new Set<string>()
  for (let i = 0; i < 60; i++) { m.frames(1); seen.add(m.tree()) }
  // The sheen crossed (the bar looked different on the way) and has gone
  expect(seen.size).toBeGreaterThan(2)
  expect(m.live()).toBe(0)
  const ticks = m.count.ticks
  m.frames(750)
  expect(m.count.ticks).toBe(ticks)
  expect(still).not.toBe(m.tree())
})

test('a pulsing warning and an ultra gear keep the clock; ease does not', () => {
  for (const [name, props, running] of [
    ['pulse', { lines: lines('too fast', { pulse: true }) }, true],
    ['cruise', { lines: lines('38%'), ultra: 'cruise' }, true],
    ['push', { lines: lines('38%'), ultra: 'push' }, true],
    ['ease', { lines: lines('38%'), ultra: 'ease' }, false],
  ] as const) {
    const m = mount(props)
    m.frames(300)
    m.reset()
    m.frames(100)
    expect(`${name} ${m.count.ticks}`).toBe(`${name} ${running ? 100 : 0}`)
  }
})

test('a pulse that is cleared lets the band settle', () => {
  const m = mount({ lines: lines('too fast', { pulse: true }) })
  m.frames(300)
  expect(m.live()).toBe(1)
  m.props(CALM)
  m.frames(100)
  m.reset()
  m.frames(100)
  expect(m.count.ticks).toBe(0)
})

test('in the engine a calm band is drawn the same on every frame once its fill and sheen are done', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
  const ui = await $.ui.mount({ plugin: 'pace', surface: 'terminal', component: 'AbovePrompt', props: BAND as any })
  // The fill and the sheen over a wide bar take 12 + 50 frames; a calm sheen would come round again within 28 more
  await ui.advance(70 * FRAME)
  const after = new Set<string>([JSON.stringify(await ui.drawn({ in: 'pace-band' }))])
  // Two more looks, 35 frames apart: a repeating sheen (a cycle of 78 frames over a wide bar) would be on the bar in one
  for (let i = 0; i < 2; i++) { await ui.advance(35 * FRAME); after.add(JSON.stringify(await ui.drawn({ in: 'pace-band' }))) }
  expect(after.size).toBe(1)
})
