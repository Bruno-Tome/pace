import { describe, expect, test } from 'claude-code/testing'

import type { PaceAuto } from '../types'
import { NOT_A_PLAN_FILE, NO_PLAN_FILE } from '../core/paths.ts'
import { drive, type DriverCtx } from '../core/run/driver.ts'
import { planFiles } from '../testing/planfixture.ts'

// A plan is the plan file, .pace/plan.json, and nothing else: a Markdown plan is refused at every start with one message, by the one command bus every host goes through

const MD = 'A roadmap written as Markdown: one, two.\n'
const FILE = '.pace/plan.json'

function ctx(files: Record<string, string>, more: Partial<DriverCtx> = {}): DriverCtx {
  return { cwd: '/w', now: 1000, stored: null, model: 'opus', list: async dir => {
      const under = dir === '/w' ? '' : dir.startsWith('/w/') ? dir.slice('/w/'.length) + '/' : null
      return under === null ? [] : [...new Set(Object.keys(files).filter(k => k.startsWith(under)).map(k => k.slice(under.length).split('/')[0]!))]
    }, read: async p => files[p.replace('/w/', '')] ?? '', ...more }
}
const stored = (plan: string): PaceAuto => ({ plan, turns: 1, max: 40 })

describe('a Markdown plan is refused', () => {
  for (const mode of ['auto', 'ultra'] as const) {
    test(`/pace ${mode} on a Markdown file says where a plan lives and starts nothing, whether or not the file is there`, async () => {
      for (const name of ['PLAN.md', 'roadmap.md', 'docs/plan.md']) {
        const r = (await drive({ kind: mode, plan: name, max: 40 }, ctx({ ...planFiles({ steps: ['one'], mode: 'ultra' }), [name]: MD })))!
        expect(r.events).toEqual([])
        expect(r.say).toBe(NOT_A_PLAN_FILE)
      }
    })
  }

  test('/pace resume of a run stored on a Markdown plan is refused with the same message, in either mode', async () => {
    for (const run of [stored('PLAN.md'), { ...stored('PLAN.md'), ultra: {} as never }]) {
      const r = (await drive({ kind: 'resume' }, ctx({ 'PLAN.md': MD }, { stored: run })))!
      expect(r.events).toEqual([])
      expect(r.say).toContain(NOT_A_PLAN_FILE)
    }
  })

  test('/pace auto with no name runs the plan file; with none it says to write one, and does not read a Markdown roadmap', async () => {
    const some = (await drive({ kind: 'auto', plan: 'ROADMAP.md', max: 40 }, ctx(planFiles({ steps: ['one', 'two'] }))))!
    expect(some.events).toMatchObject([{ kind: 'start', plan: FILE }])
    const none = (await drive({ kind: 'auto', plan: 'ROADMAP.md', max: 40 }, ctx({ 'ROADMAP.md': MD })))!
    expect(none.events).toEqual([])
    expect(none.say).toBe(NO_PLAN_FILE)
  })

  test('a plan file is started by its name as before', async () => {
    const r = (await drive({ kind: 'auto', plan: FILE, max: 40 }, ctx(planFiles({ steps: ['one'] }))))!
    expect(r.events).toMatchObject([{ kind: 'start', plan: FILE }])
  })

  test('the message names the plan file, the skill that teaches it, and that a Markdown plan is not read', () => {
    expect(NOT_A_PLAN_FILE).toContain(FILE)
    expect(NOT_A_PLAN_FILE).toContain('Markdown')
    expect(NOT_A_PLAN_FILE).toContain('pace-plans')
    expect(NO_PLAN_FILE).toContain(FILE)
  })
})
