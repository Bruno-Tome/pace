import { expect, test } from 'claude-code/testing'

import { POWERS, sheenAt } from '../../hooks/band-client.tsx'

/** The cells the sheen lights over one sweep's frames, for a bar `width` cells wide */
const swept = (width: number, power: (typeof POWERS)[keyof typeof POWERS]) => {
  const lit = new Set<number>()
  for (let f = 0; f < 400; f++) {
    const [from, to] = sheenAt(f, width, power)
    for (let c = Math.max(0, from); c <= Math.min(width - 1, to); c++) lit.add(c)
  }
  return lit
}

test('the sheen crosses the whole bar, to its last cell, however wide the bar and whatever the gear', () => {
  for (const width of [12, 48, 90]) {
    for (const [name, power] of Object.entries(POWERS)) {
      const lit = swept(width, power)
      expect(`${name} ${width}: ${lit.has(0)} ${lit.has(width - 1)} ${lit.size}`).toBe(`${name} ${width}: true true ${width}`)
    }
  }
})

/** Frames at which a sweep starts on a 48-cell bar, in the first 400 */
const sweepStarts = (power: (typeof POWERS)[keyof typeof POWERS]) => {
  const at: number[] = []
  for (let f = 12; f < 400; f++) if (sheenAt(f, 48, power)[1] === 0) at.push(f)
  return at
}

// Calm used to repeat its sheen every few seconds, which kept the band's clock running in every session forever: it
// now plays once (the band is still after it, hooks/band-client.tsx), and only ultra pace's gears go round and round.
test('calm plays its sheen once; cruise and push come round, push more often', () => {
  expect(sweepStarts(POWERS.calm).length).toBe(1)
  expect(sweepStarts(POWERS.ease).length).toBe(1)
  const cruise = sweepStarts(POWERS.cruise)
  const push = sweepStarts(POWERS.push)
  expect(cruise.length).toBeGreaterThan(1)
  expect(push[1]! - push[0]!).toBeLessThan(cruise[1]! - cruise[0]!)
})
