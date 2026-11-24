// A time budget for a step of the load check. Node-only (it reads the clock): a *.node-test.ts imports it.

/** Runs a step once to warm it, then `runs` times; throws, naming it, when its median passes `limitMs`; answers the median in ms */
export function withinBudget(what: string, limitMs: number, step: () => void, runs = 3): number {
  step()
  const times = Array.from({ length: runs }, () => {
    const start = performance.now()
    step()
    return performance.now() - start
  }).sort((a, b) => a - b)
  const median = times[Math.floor(runs / 2)]!
  if (median > limitMs) throw new Error(`${what}: ${Math.round(median)} ms, over its budget ${limitMs} ms`)
  return median
}
