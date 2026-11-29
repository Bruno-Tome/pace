// A Markdown plan becomes a plan file, and a plan file becomes Markdown again (ADR 0030): the steps with their markers, their groups and what is ticked, the goal with its check, the rules,
// the never-answer topics and the revisions. What the plan file has no place for is listed, never dropped, and converting what was rendered gives the same plan.

import { describe, expect, test } from 'claude-code/testing'

import { lineCheck } from '../core/checks.ts'
import { convertMarkdown, convertProblems, doneSteps, planText, renderMarkdown, renderRoadmap, roadmapIsCurrent, seedRun } from '../core/plan/planconvert.ts'
import { planProblems, readPlan } from '../core/plan/planfile.ts'
import { readRunFile } from '../core/plan/runfile.ts'
import { sha256Hex } from '../core/pacing/account.ts'

const TOY = `# Toy roadmap

## Goal
Ship it.

Done when:
- it builds
- it is documented

Check: sh scripts/check.sh
Check timeout: 20m
Reviewers: code-reviewer, \`security-auditor\`
Never auto-answer: pricing and licence

## Rules for this run
- Never push.
- Commit after each green step.

## Steps

### A. First group
- [x] **Write the ADR.** No code.
      A second line of the step.
- [ ] **Add the test.** *(review)*
- [ ] **Bump plugin.json** (parallel)
- [ ] **Move Unreleased** (parallel)

### B. Second group
- [ ] **Try it live** *(you)*.
      In a scratch repo.

## Later
- Something for a release.

## Revisions
- 2026-11-24 · the plan written
- 2026-11-25 · a step added: why
`;

describe('converting a Markdown plan', () => {
  const { plan, done, unconverted } = convertMarkdown(TOY)

  test('takes the title, the goal with its Done when lines and its reviewers, and the check as a goal check that runs on the last step', () => {
    expect(plan.title).toBe('Toy roadmap')
    expect(plan.goal).toEqual({ text: 'Ship it.', doneWhen: ['it builds', 'it is documented'], reviewers: ['code-reviewer', 'security-auditor'] })
    expect(plan.checks).toEqual([lineCheck('sh scripts/check.sh', 20)])
  })

  test('takes the rules, the topics never answered, the later list and the revisions, each revision by the model since the Markdown does not say', () => {
    expect(plan.rules).toEqual(['Never push.', 'Commit after each green step.'])
    expect(plan.neverAnswer).toEqual(['pricing', 'licence'])
    expect(plan.later).toEqual(['Something for a release.'])
    expect(plan.revisions).toEqual([{ at: '2026-11-24', by: 'model', text: 'the plan written' }, { at: '2026-11-25', by: 'model', text: 'a step added: why' }])
  })

  test('makes a step of each outermost checklist item: an id from its title, its detail from the lines under it, its section as a tag', () => {
    expect(plan.steps.map(s => s.id)).toEqual(['write-the-adr', 'add-the-test', 'bump-plugin-json', 'move-unreleased', 'try-it-live'])
    expect(plan.steps.map(s => s.title)).toEqual(['Write the ADR.', 'Add the test.', 'Bump plugin.json', 'Move Unreleased', 'Try it live.'])
    expect(plan.steps[0]!.detail).toBe('No code.\nA second line of the step.')
    expect(plan.steps.map(s => s.tags)).toEqual([['A. First group'], ['A. First group'], ['A. First group'], ['A. First group'], ['B. Second group']])
  })

  test('reads *(you)* as a step for the user, *(review)* as a review, and consecutive (parallel) steps as one group', () => {
    expect(plan.steps.map(s => s.owner)).toEqual(['model', 'model', 'model', 'model', 'user'])
    expect(plan.steps.map(s => s.kind)).toEqual(['work', 'review', 'work', 'work', 'work'])
    expect(plan.steps.map(s => s.parallel)).toEqual([null, null, 'g1', 'g1', null])
  })

  test('says which steps were ticked, and lists nothing as unconverted when the plan has a place for every line', () => {
    expect(done).toEqual(['write-the-adr'])
    expect(unconverted).toEqual([])
  })

  test('makes a plan the plan file accepts: its schema and its rules', () => {
    const read = readPlan(planText(plan))
    expect(read.ok ? read.value : read.problems).toEqual(plan)
    expect(planProblems(plan)).toEqual([])
  })
})

describe('the shapes the real plans have', () => {
  const ONE = (body: string) => convertMarkdown(`# T\n\n## Goal\nG.\n\nDone when:\n- one\n\n${body}`)

  test('a Done when line that wraps is one criterion, and a line after the list that is a setting is not part of it', () => {
    const { plan } = convertMarkdown('# T\n\n## Goal\nG.\n\nDone when:\n- first, which\n  goes on here\n- second\n\nNever auto-answer: pricing\nCheck: true\n')
    expect(plan.goal.doneWhen).toEqual(['first, which goes on here', 'second'])
    expect(plan.neverAnswer).toEqual(['pricing'])
  })

  test('a marker before the final period belongs to the step and the period to its title: **Title** *(you)*. prose', () => {
    const { plan } = ONE('## Steps\n- [ ] **Try it** *(you)*. Do it by hand.\n- [ ] **Look** *(review)*.\n      More.\n')
    expect(plan.steps.map(s => [s.title, s.owner, s.kind, s.detail])).toEqual([['Try it.', 'user', 'work', 'Do it by hand.'], ['Look.', 'model', 'review', 'More.']])
  })

  test('the lines of a fenced code block under a step keep their indentation, as the prose around it does not, and it comes back from the rendering the same', () => {
    const { plan, done, unconverted } = ONE('## Steps\n- [ ] **Code**\n      Say it:\n  ```py\n  def f():\n      return 1\n  ```\n      Then more.\n')
    expect(plan.steps[0]!.detail).toBe('Say it:\n```py\ndef f():\n    return 1\n```\nThen more.')
    expect(unconverted).toEqual([])
    expect(convertMarkdown(renderMarkdown(plan, done)).plan.steps[0]!.detail).toBe(plan.steps[0]!.detail)
  })

  test('a marker is the author\'s only where plans write one, emphasised or bare at the end of the title: (you) or (review) among the words of a title is those words', () => {
    const { plan } = ONE('## Steps\n- [ ] Ask (you) later\n- [ ] Say it to (review) boards\n- [ ] Read this (you)\n- [ ] Look again *(review)* then\n')
    expect(plan.steps.map(s => [s.title, s.owner, s.kind])).toEqual([['Ask (you) later', 'model', 'work'], ['Say it to (review) boards', 'model', 'work'], ['Read this', 'user', 'work'], ['Look again then', 'model', 'review']])
  })

  test('a bold-only first line has all its prose under it, whatever the indent of each wrapped line, and a note in italics that is no marker stays in the detail', () => {
    const { plan } = ONE('## Steps\n- [ ] **Do the thing.**\n      First line.\n  wrapped less.\n  wrapped again.\n- [ ] **Other.** *(split from the host steps, 2026-11-23)* then prose\n')
    expect(plan.steps[0]!.detail).toBe('First line.\nwrapped less.\nwrapped again.')
    expect(plan.steps[1]!.owner).toBe('model')
    expect(plan.steps[1]!.detail).toBe('*(split from the host steps, 2026-11-23)* then prose')
  })

  test('a title keeps its code marks and a step line with no bold is its own title; a title seen again takes -2 for its id', () => {
    const { plan } = ONE('## Steps\n- [ ] **The `checkOf` step.**\n- [ ] Bump plugin.json\n- [ ] **Bump plugin.json**\n')
    expect(plan.steps.map(s => s.title)).toEqual(['The `checkOf` step.', 'Bump plugin.json', 'Bump plugin.json'])
    expect(plan.steps.map(s => s.id)).toEqual(['the-checkof-step', 'bump-plugin-json', 'bump-plugin-json-2'])
  })

  test('a plan with no revisions has none, and a log that is not called Revisions is listed, not taken', () => {
    const { plan, unconverted } = ONE('## Steps\n- [ ] **A.**\n\n## Log\n- 2026-11-24 · it was written\n')
    expect(plan.revisions).toEqual([])
    expect(unconverted.map(u => [u.line, u.text])).toEqual([[13, '- 2026-11-24 · it was written']])
  })

  test('a revision with no date, and prose that has no place, are listed with their line and why', () => {
    const { plan, unconverted } = convertMarkdown('# T\n\nA paragraph above the goal.\n\n## Goal\nG.\n\nDone when:\n- one\n\n## Steps\n- [ ] **A.**\n\n## Revisions\n- turn 7 · added a step\n- 2026-11-24 · a real one\n')
    expect(plan.revisions).toEqual([{ at: '2026-11-24', by: 'model', text: 'a real one' }])
    expect(unconverted.map(u => [u.line, u.text])).toEqual([[3, 'A paragraph above the goal.'], [15, 'turn 7 · added a step']])
    expect(unconverted.every(u => u.why.length > 0)).toBe(true)
  })

  test('a Check timeout with a note after it is read, and the note is listed', () => {
    const { plan, unconverted } = convertMarkdown('# T\n\n## Goal\nG.\n\nDone when:\n- one\n\nCheck: true\nCheck timeout: 10m (the Check runs in about 3 minutes)\n\n## Steps\n- [ ] **A.**\n')
    expect(plan.checks[0]!.timeoutMinutes).toBe(10)
    expect(unconverted.map(u => [u.line, u.text])).toEqual([[10, '(the Check runs in about 3 minutes)']])
  })

  test('a plan with no goal gets its title for a goal and says so, and is an auto plan; one with a goal and a check is an ultra plan', () => {
    const none = convertMarkdown('# Checklist\n\n## Steps\n- [ ] **A.**\n')
    expect(none.plan.goal.text).toBe('Checklist')
    expect(none.plan.run.mode).toBe('auto')
    expect(none.unconverted.map(u => u.line)).toEqual([null])
    expect(convertMarkdown(TOY).plan.run.mode).toBe('ultra')
  })

  test('steps under a plain Steps heading have no tag, and the groups are the headings the steps sit under', () => {
    const { plan } = ONE('## Steps\n- [ ] **A.**\n\n### Group two\n- [ ] **B.**\n')
    expect(plan.steps.map(s => s.tags)).toEqual([[], ['Group two']])
  })
})

describe('rendering a plan, and converting what was rendered', () => {
  const first = convertMarkdown(TOY)
  const text = renderMarkdown(first.plan, first.done)

  test('writes the goal block, the rules, the steps under their groups with their marks, the later list and the revisions, and ticks the steps done', () => {
    expect(text).toContain('# Toy roadmap\n\n## Goal\nShip it.\n\nDone when:\n- it builds\n- it is documented\n\nCheck: sh scripts/check.sh\nCheck timeout: 20m\nReviewers: code-reviewer, security-auditor\nNever auto-answer: pricing, licence')
    expect(text).toContain('- [x] **Write the ADR.**\n      No code.\n      A second line of the step.')
    expect(text).toContain('- [ ] **Add the test.** *(review)*')
    expect(text).toContain('- [ ] **Bump plugin.json** (parallel)\n- [ ] **Move Unreleased** (parallel)')
    expect(text).toContain('- [ ] **Try it live.** *(you)*\n      In a scratch repo.')
    expect(text).toContain('### B. Second group')
    expect(text).toContain('## Later\n- Something for a release.')
    expect(text).toContain('## Revisions\n- 2026-11-24 · the plan written\n- 2026-11-25 · a step added: why')
  })

  test('gives back the same plan and the same ticks, and the same text again', () => {
    const second = convertMarkdown(text)
    expect(second.plan).toEqual(first.plan)
    expect(second.done).toEqual(first.done)
    expect(second.unconverted).toEqual([])
    expect(renderMarkdown(second.plan, second.done)).toBe(text)
  })
})

describe('the run file a converted plan starts with', () => {
  const { plan, done } = convertMarkdown(TOY)
  const seed = seedRun(plan, done, 1_000)

  test('has the ticked steps done, with the evidence that they were ticked in the Markdown plan, and the others todo', () => {
    expect(Object.entries(seed.steps).map(([id, s]) => [id, s.state])).toEqual([['write-the-adr', 'done'], ['add-the-test', 'todo'], ['bump-plugin-json', 'todo'], ['move-unreleased', 'todo'], ['try-it-live', 'todo']])
    expect(seed.steps['write-the-adr']!.done).toEqual({ at: 1_000, evidence: 'ticked in the Markdown plan', commit: null, by: { session: 'markdown-plan', host: 'pace', model: null, agent: null } })
    expect(seed.phase).toBe('idle')
  })

  test('names the plan file by its hash and revision, and is a file the plan accepts', () => {
    expect(seed.plan).toEqual({ path: '.pace/plan.json', sha256: sha256Hex(planText(plan)), revision: 2 })
    expect(readRunFile(JSON.stringify(seed), plan).ok).toBe(true)
  })
})

describe('the roadmap rendered from the plan and the run', () => {
  const { plan } = convertMarkdown(TOY)
  const run = (ids: string[]) => seedRun(plan, ids, 1)

  test('doneSteps are the steps the run says are done, in the plan\'s order', () => {
    expect(doneSteps(plan, run(['move-unreleased', 'write-the-adr']))).toEqual(['write-the-adr', 'move-unreleased'])
    expect(doneSteps(plan, run([]))).toEqual([])
  })

  test('a roadmap says it is generated and from which files, then is the plan as Markdown with the ticks', () => {
    const text = renderRoadmap(plan, ['write-the-adr'])
    expect(text.startsWith('<!-- ')).toBe(true)
    const banner = text.slice(0, text.indexOf('-->'))
    expect(banner).toContain('generated')
    expect(banner).toContain('.pace/plan.json')
    expect(banner).toContain('.pace/run.json')
    expect(banner).toContain('edit the plan')
    expect(text).toContain(renderMarkdown(plan, ['write-the-adr']))
  })

  test('converting a roadmap gives the plan and the ticks back, and the banner is not a line left over', () => {
    const back = convertMarkdown(renderRoadmap(plan, ['write-the-adr']))
    expect(back.plan).toEqual(plan)
    expect(back.done).toEqual(['write-the-adr'])
    expect(back.unconverted).toEqual([])
  })

  test('is current when its text is what the plan and the run render, and not when a step or a tick differs', () => {
    const done = ['write-the-adr']
    const text = renderRoadmap(plan, done)
    expect(roadmapIsCurrent(text, plan, run(done))).toBe(true)
    expect(roadmapIsCurrent(text.replace('Add the test.', 'Add a test.'), plan, run(done))).toBe(false)
    expect(roadmapIsCurrent(text, plan, run(['write-the-adr', 'add-the-test']))).toBe(false)
    expect(roadmapIsCurrent(text + 'a line added by hand\n', plan, run(done))).toBe(false)
  })

  test('with no run the ticks are not known: a roadmap with any ticks is current while the rest of it is the plan\'s, and not when the rest is not', () => {
    const text = renderRoadmap(plan, ['write-the-adr', 'add-the-test'])
    expect(roadmapIsCurrent(text, plan, null)).toBe(true)
    expect(roadmapIsCurrent(renderRoadmap(plan, []), plan, null)).toBe(true)
    expect(roadmapIsCurrent(text.replace('Add the test.', 'Add a test.'), plan, null)).toBe(false)
  })
})

describe('what keeps a Markdown plan from converting', () => {
  test('nothing, for a plan that converts to a valid plan and comes back from its rendering equal', () => {
    expect(convertProblems(TOY)).toEqual([])
  })

  test('the schema\'s path, for a plan with no step', () => {
    const problems = convertProblems('# T\n\n## Goal\nG.\n\nDone when:\n- one\n')
    expect(problems.length).toBe(1)
    expect(problems[0]).toContain('$.steps')
  })
})

test('a comment on a line of its own is not content: it is not listed as left out', () => {
  expect(convertMarkdown('<!-- a note for the generator -->\n# T\n\n## Goal\nG.\n\nDone when:\n- one\n\n## Steps\n- [ ] **A.**\n').unconverted).toEqual([])
})
