// The plan sidebar (bin/plan-viewer.ts) on a plan file: the steps are the plan's, and what the run file says is done is ticked, as a Markdown plan has its own ticks; it follows the run file as it
// changes. Run by Node: `node --test bin/plan-viewer.node-test.ts`.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { live } from '../testing/live.ts'
import { sha256Hex } from '../core/pacing/account.ts'
import { planText, seedRun } from '../core/plan/planconvert.ts'
import { planOf } from '../testing/planfixture.ts'

const ROOT = join(import.meta.dirname, '..')
/** The same plan as Markdown, which the sidebar still reads where a feed names one */
const MARKDOWN = '# Contract\n\n## Goal\nship\n\nDone when:\n- shipped\n\nCheck: npm test\n\n## Steps\n- [x] **Read the feed.**\n- [ ] **Draw the band.**\n- [ ] **Ship it.**\n'
const plan = planOf({ title: 'Contract', goal: 'ship', doneWhen: ['shipped'], check: 'npm test', steps: ['Read the feed.', 'Draw the band.', 'Ship it.'] })
const PLAN_TEXT = planText(plan)
const run = (ids: string[], rev: number) => JSON.stringify(seedRun(plan, ids, 1, rev, sha256Hex(PLAN_TEXT)), null, 2) + '\n'

/** A scratch folder with a feed naming the plan, which the viewer is started on */
function sidebar(kind: 'markdown' | 'json') {
  const dir = mkdtempSync(join(tmpdir(), 'pace-viewer-'))
  mkdirSync(join(dir, '.pace'))
  const path = kind === 'json' ? join(dir, '.pace/plan.json') : join(dir, 'PLAN.md')
  writeFileSync(path, kind === 'json' ? PLAN_TEXT : MARKDOWN)
  if (kind === 'json') writeFileSync(join(dir, '.pace/run.json'), run(['read-the-feed'], 1))
  const feed = join(dir, 'feed.json')
  writeFileSync(feed, JSON.stringify({ plan: kind === 'json' ? '.pace/plan.json' : 'PLAN.md', path, auto: null, at: 1 }))
  const v = live(join(ROOT, 'bin/plan-viewer.ts'), { ...process.env } as Record<string, string>, [feed])
  const text = () => v.last().join('\n')
  /** Waits until the frame shows all of these: the lines come in one at a time, so the first frame shows few */
  const shows = (...parts: string[]) => v.until(() => parts.every(p => text().includes(p)))
  return { dir, v, text, shows }
}

describe('the plan sidebar', () => {
  for (const kind of ['markdown', 'json'] as const) {
    test('draws the steps of a ' + kind + ' plan, the first done, with how many are', async () => {
      const s = sidebar(kind)
      try {
        await s.shows('✔  Read the feed.', '○  Draw the band.', '1 of 3 steps done')
        expect(s.text()).toContain('✔  Read the feed.')
        expect(s.text()).toContain('○  Draw the band.')
        expect(s.text()).toContain('1 of 3 steps done')
      } finally { s.v.stop() }
    })
  }

  test('follows the run file: a step it says is done is ticked in the next second', async () => {
    const s = sidebar('json')
    try {
      await s.shows('✔  Read the feed.', '1 of 3 steps done')
      writeFileSync(join(s.dir, '.pace/run.json'), run(['read-the-feed', 'draw-the-band'], 2))
      await s.shows('✔  Draw the band.', '2 of 3 steps done')
      expect(s.text()).toContain('✔  Draw the band.')
    } finally { s.v.stop() }
  })
})
