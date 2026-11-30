// The plan sidebar (bin/plan-viewer.ts) on a plan file: the steps are the plan's, and what the run file says is done is ticked; it follows the run file as it changes.
// Run by Node: `node --test bin/plan-viewer.node-test.ts`.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { live } from '../testing/live.ts'
import { planFiles, planOf, runOf } from '../testing/planfixture.ts'

const ROOT = join(import.meta.dirname, '..')
const plan = planOf({ title: 'Contract', goal: 'ship', doneWhen: ['shipped'], check: 'npm test', steps: ['Read the feed.', 'Draw the band.', 'Ship it.'] })
const run = (ids: string[], rev: number) => JSON.stringify(runOf(plan, ids, rev), null, 2) + '\n'

/** A scratch folder with a feed naming the plan file, which the viewer is started on */
function sidebar() {
  const dir = mkdtempSync(join(tmpdir(), 'pace-viewer-'))
  mkdirSync(join(dir, '.pace'))
  for (const [path, text] of Object.entries(planFiles(plan, ['read-the-feed']))) writeFileSync(join(dir, path), text)
  const feed = join(dir, 'feed.json')
  writeFileSync(feed, JSON.stringify({ plan: '.pace/plan.json', path: join(dir, '.pace/plan.json'), auto: null, at: 1 }))
  const v = live(join(ROOT, 'bin/plan-viewer.ts'), { ...process.env } as Record<string, string>, [feed])
  const text = () => v.last().join('\n')
  /** Waits until the frame shows all of these: the lines come in one at a time, so the first frame shows few */
  const shows = (...parts: string[]) => v.until(() => parts.every(p => text().includes(p)))
  return { dir, v, text, shows }
}

describe('the plan sidebar', () => {
  test('draws the steps of a plan file, the first done, with how many are', async () => {
    const s = sidebar()
    try {
      await s.shows('✔  Read the feed.', '○  Draw the band.', '1 of 3 steps done')
      expect(s.text()).toContain('✔  Read the feed.')
      expect(s.text()).toContain('○  Draw the band.')
      expect(s.text()).toContain('1 of 3 steps done')
    } finally { s.v.stop() }
  })

  test('follows the run file: a step it says is done is ticked in the next second', async () => {
    const s = sidebar()
    try {
      await s.shows('✔  Read the feed.', '1 of 3 steps done')
      writeFileSync(join(s.dir, '.pace/run.json'), run(['read-the-feed', 'draw-the-band'], 2))
      await s.shows('✔  Draw the band.', '2 of 3 steps done')
      expect(s.text()).toContain('✔  Draw the band.')
    } finally { s.v.stop() }
  })
})
