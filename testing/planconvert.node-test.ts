// The three real Markdown plans of the repo through the converter (core/plan/planconvert.ts): each becomes a plan the plan file accepts with the steps the Markdown run sees, comes back
// from its own Markdown rendering as the same plan, starts a run file the plan accepts, and loses no line without saying so. Run by Node: `node --test testing/planconvert.node-test.ts`.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'
import { convertMarkdown, planText, renderMarkdown, seedRun } from '../core/plan/planconvert.ts'
import { stepsOf } from '../core/plan.ts'
import { planProblems, readPlan } from '../core/plan/planfile.ts'
import { readRunFile } from '../core/plan/runfile.ts'

const ROOT = join(import.meta.dirname, '..')
/** The plans of the repo: ROADMAP.md and this run's plan are tracked; PLAN-1.0.md is the release plan, which may not be in a copy of the repo */
const PLANS = ['ROADMAP.md', 'PLAN-1.0.md', 'PLAN-DATA.md'].filter(f => existsSync(join(ROOT, f)))
const textOf = (file: string) => readFileSync(join(ROOT, file), 'utf8')

/** The words of a text that are four characters or more, lower case: enough to tell a line that was dropped from one that was kept */
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._/-]{3,}/gu) ?? []).map(w => w.replace(/[._/-]+$/, ''))
/** The line a rendered ROADMAP.md opens with, saying where it comes from: it is no step of the plan */
const GENERATED = /^<!--.*generated from .*-->\s*$/
const KEYS = /^\s*(check timeout|check|reviewers|never auto-answer|done when):?\s*/i

describe('the plans of the repo', () => {
  test('are ROADMAP.md and this run\'s plan at least', () => {
    // ROADMAP.md was the audit refactor's plan; it is archived under .agents/ now that the plan file is the only plan
    expect(PLANS).toContain('PLAN-DATA.md')
  })

  for (const file of PLANS) {
    const markdown = textOf(file)
    const { plan, done, unconverted } = convertMarkdown(markdown)

    describe(file, () => {
      test('becomes a plan the plan file accepts, with the steps the Markdown run sees and the ticks it sees', () => {
        const read = readPlan(planText(plan))
        expect(read.ok ? read.value : read.problems).toEqual(plan)
        expect(planProblems(plan)).toEqual([])
        const seen = stepsOf(markdown, false)
        expect(plan.steps.length).toBe(seen.length)
        expect(done.length).toBe(seen.filter(s => s.state === 'done').length)
        expect(plan.steps.filter(s => s.parallel).length).toBe(seen.filter(s => s.parallel).length)
      })

      test('comes back from its own rendering as the same plan, the same ticks and the same text', () => {
        const text = renderMarkdown(plan, done)
        const again = convertMarkdown(text)
        expect(again.plan).toEqual(plan)
        expect(again.done).toEqual(done)
        expect(renderMarkdown(again.plan, again.done)).toBe(text)
      })

      test('starts a run file the plan accepts, with the ticked steps done', () => {
        const seed = seedRun(plan, done, 1_000)
        expect(readRunFile(JSON.stringify(seed), plan).ok).toBe(true)
        expect(Object.entries(seed.steps).filter(([, s]) => s.state === 'done').map(([id]) => id)).toEqual(done)
      })

      test('loses no line without saying so: its words are in the plan or in what is listed', () => {
        // A line break is the two characters \n in JSON text: turned back into a space, or it would glue itself to the next word
        const kept = new Set(words(`${JSON.stringify(plan).replace(/\\n/g, ' ')} ${unconverted.map(u => u.text).join(' ')}`))
        const lost = markdown.split('\n')
          .map((line, i) => ({ line: i + 1, text: line.replace(KEYS, '') }))
          .filter(l => l.text.trim() && !/^#{1,6}\s/.test(l.text) && !GENERATED.test(l.text))
          .map(l => ({ line: l.line, missing: words(l.text).filter(w => !kept.has(w)) }))
          .filter(l => l.missing.length > 0)
        expect(lost.slice(0, 5)).toEqual([])
      })

      test('lists what it leaves out with a line, a text and a why', () => {
        for (const u of unconverted) expect([u.text.length > 0 || u.line === null, u.why.length > 0]).toEqual([true, true])
      })
    })
  }

  test('the archived 1.0 roadmap is 87 steps, all ticked, with its 100 dated revisions, and no group is parallel', () => {
    const { plan, done } = convertMarkdown(textOf('.agents/roadmap-1.0.md'))
    expect([plan.steps.length, done.length, plan.revisions.length]).toEqual([87, 87, 100])
    expect(plan.steps.some(s => s.parallel)).toBe(false)
  })
})
