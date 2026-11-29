// A Markdown plan becomes a plan file, and a plan file becomes Markdown again (ADR 0030). The steps are the plan's outermost checklist items, as `stepsOf` reads them: a title, the lines under it as its
// detail, `*(you)*` for a step the user does, `*(review)*` for a review, consecutive `(parallel)` steps as one group, the heading it sits under as its tag, and what is ticked as the steps done. What the
// plan file has no place for is listed, never dropped, and converting what was rendered gives the same plan. Pure; times in ms.

import { sha256Hex } from '../pacing/account.ts'
import { DEFAULT_HOST } from '../pacing/hosts.ts'
import { AUTO_TURNS, ULTRA_TURNS } from '../command.ts'
import { checksOf, goalOf, neverAutoAnswerOf } from '../plan.ts'
import { PLAN_FILE, RUN_FILE } from '../paths.ts'
import { planProblems, readPlan, type Plan, type PlanStep } from './planfile.ts'
import { idle } from '../run.ts'
import { toRunFile, type RunFile } from './runfile.ts'

/** A line of the Markdown the plan file has no place for: its line (1-based, null when it is about the whole plan), its text and why it was left out */
export type Unconverted = { line: number | null; text: string; why: string }

/** What a Markdown plan comes to: the plan file, the ids of the steps that were ticked, and what could not be converted */
export type Conversion = { plan: Plan; done: string[]; unconverted: Unconverted[] }

const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+?)\s*$/
const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+(.+?)\s*$/
const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/
const PARALLEL = /\s*\(parallel\)\s*$/i
// A marker is emphasised (*(you)*) or bare at the end of the title: (you) among the words of a title is those words
const YOU = /\s*(?:[*_]\(you\)[*_]|\(you\)\s*$)/i
const REVIEW = /\s*(?:[*_]\(review\)[*_]|\(review\)\s*$)/i
const DAY = /\d{4}-\d{2}-\d{2}/

/** A text without the marks that would show as marks: emphasis, code and strikethrough */
const plain = (t: string) => t.replace(/(\*\*|__|~~|`)/g, '')

/** An id from a title: lower case, runs of anything but letters and digits as one dash, at most 48 characters, never empty */
function slug(title: string): string {
  const s = plain(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 48).replace(/-+$/, '')
  return s || 'step'
}

/** The id a title takes among the ids `taken`: its slug, or the slug with -2, -3, and so on once it is seen, kept inside 48 characters */
export function idFor(title: string, taken: ReadonlySet<string>): string {
  const base = slug(title)
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base.slice(0, 48 - String(n).length - 1).replace(/-+$/, '')}-${n}`
  return id
}

/** The ids of a list of titles, each unique */
function uniqueIds(titles: readonly string[]): string[] {
  const seen = new Set<string>()
  return titles.map(title => {
    const id = idFor(title, seen)
    seen.add(id)
    return id
  })
}

type Section = 'goal' | 'rules' | 'later' | 'decisions' | 'revisions' | 'steps'
const sectionOf = (heading: string): Section => {
  const h = plain(heading).trim().toLowerCase()
  if (h === 'goal') return 'goal'
  if (h === 'revisions') return 'revisions'
  if (/^rules\b/.test(h)) return 'rules'
  if (/^later\b/.test(h)) return 'later'
  if (/^decisions\b/.test(h)) return 'decisions'
  return 'steps'
}

/** The reviewers, the Check and its timeout: what the Markdown run reads from the goal block */
const policyFor = (mode: 'auto' | 'ultra'): Plan['run'] => ({
  mode,
  maxTurns: mode === 'ultra' ? ULTRA_TURNS : AUTO_TURNS,
  finish: 'pace',
  subagents: { allowed: true, max: 3, model: 'sonnet' },
  models: { floor: 'sonnet', main: 'opus', ceiling: 'opus' },
  effort: { floor: 'medium', ceiling: 'high' },
  reviewEvery: 5,
  checkFailLimit: 3,
  burst: false,
  ignoreWeeks: [],
  git: { commit: 'per-step', push: 'never' },
  hosts: [DEFAULT_HOST],
})

type Item = { at: number; indent: number; done: boolean; raw: string; section: string | null; end: number }

/** The plan's text from the checklist item at `at` to just before the next line that is not under it, trailing blank lines left out, and the least indent of what is under it */
function underItem(lines: readonly string[], at: number, indent: number): { end: number; body: string[] } {
  let last = at
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim()) continue
    if (HEADING.test(line) || indentOf(line) <= indent) break
    last = i
  }
  const body = lines.slice(at + 1, last + 1)
  const margin = Math.min(...body.filter(l => l.trim()).map(indentOf))
  // Prose is as its author wrapped it, trimmed; a fenced code block keeps its own indentation, which is its meaning
  let fence: string | null = null
  return {
    end: last + 1,
    body: body.map(l => {
      if (!l.trim()) return ''
      const x = expandTabs(l)
      const mark = /^\s*(`{3,}|~{3,})/.exec(x)?.[1] ?? null
      const inside = fence !== null
      if (mark && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === null ? mark : null
      return inside || mark || BULLET.test(x) ? x.slice(Math.min(margin, indentOf(x))).replace(/\s+$/, '') : x.trim()
    }),
  }
}

/** A line with the tabs in its indent as two spaces each, as `indentOf` counts them */
const expandTabs = (line: string): string => {
  const lead = /^\s*/.exec(line)![0]
  return lead.replace(/\t/g, '  ') + line.slice(lead.length)
}

const indentOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, '  ').length

/** A Markdown plan as a plan file, with the steps ticked in it and every line that has no place in the file */
export function convertMarkdown(markdown: string): Conversion {
  const lines = markdown.split('\n').map(l => l.replace(/\r$/, ''))
  const used = Array.from({ length: lines.length }, () => false)
  const unconverted: Unconverted[] = []

  // The title and each line's section
  let title = ''
  const sections: (string | null)[] = []
  const kinds: (Section | null)[] = []
  let heading: string | null = null
  let kind: Section | null = null
  lines.forEach((line, i) => {
    const h = HEADING.exec(line)
    if (h) {
      used[i] = true
      heading = h[1]!.trim()
      kind = sectionOf(heading)
      if (!title && /^#\s/.test(line)) title = heading
    }
    sections.push(heading)
    kinds.push(kind)
  })

  // The steps: the outermost checklist items outside the goal and the revisions
  const items: Item[] = []
  lines.forEach((line, i) => {
    if (kinds[i] === 'goal' || kinds[i] === 'revisions' || HEADING.test(line)) return
    const m = ITEM.exec(line)
    if (m) items.push({ at: i, indent: m[1]!.replace(/\t/g, '  ').length, done: m[2] !== ' ', raw: m[3]!, section: sections[i]!, end: i + 1 })
  })
  const top = Math.min(...items.map(i => i.indent))
  const stepItems = items.filter(i => i.indent === top)

  const proto = stepItems.map(item => {
    let raw = item.raw
    const parallel = PARALLEL.test(raw)
    raw = raw.replace(PARALLEL, '')
    const you = YOU.test(raw)
    const review = REVIEW.test(raw)
    raw = raw.replace(YOU, '').replace(REVIEW, '').trim()
    const bold = /^\*\*(.+?)\*\*(.*)$/.exec(raw)
    let stepTitle: string
    let rest: string
    if (bold) {
      stepTitle = bold[1]!.trim()
      rest = bold[2]!.trim()
      // Punctuation that followed the title, with a marker between them, is the title's
      const stop = /^([.:;,!?]+)(?:\s+(.*))?$/s.exec(rest)
      if (stop) { stepTitle += stop[1]; rest = (stop[2] ?? '').trim() }
    } else { stepTitle = raw; rest = '' }
    stepTitle = stepTitle.replace(/\*\*/g, '').trim() || plain(raw).trim() || 'step'
    const under = underItem(lines, item.at, item.indent)
    for (let j = item.at; j < under.end; j++) used[j] = true
    const detail = [...(rest ? [rest] : []), ...under.body].join('\n').replace(/^\n+|\n+$/g, '')
    return { item, title: stepTitle, detail, parallel, you, review }
  })
  const ids = uniqueIds(proto.map(p => p.title))
  let group = 0
  let previousParallel = false
  const steps: PlanStep[] = proto.map((p, i) => {
    if (p.parallel && !previousParallel) group++
    previousParallel = p.parallel
    const tag = p.item.section && plain(p.item.section).toLowerCase() !== 'steps' ? [p.item.section] : []
    return {
      id: ids[i]!, title: p.title, detail: p.detail, owner: p.you ? 'user' : 'model', kind: p.review ? 'review' : 'work', needs: [],
      parallel: p.parallel ? `g${group}` : null, substeps: [], agent: null, verify: null, tags: tag,
    }
  })
  const done = proto.flatMap((p, i) => (p.item.done ? [ids[i]!] : []))

  // The goal block, read here for its text and its Done when lines (a bullet's continuation lines belong to the bullet), and by the Markdown run's own readers for the check and the reviewers
  const goal = goalOf(markdown)
  const text: string[] = []
  const doneWhen: string[] = []
  let inCriteria = false
  lines.forEach((line, i) => {
    if (kinds[i] !== 'goal' || HEADING.test(line)) return
    used[i] = true
    if (!line.trim()) return
    if (/^\s*(check timeout|reviewers|check|never auto-answer):/i.test(line)) {
      const t = /^\s*check timeout:\s*\d+(?:\.\d+)?\s*(?:h|hours?|m|mins?|minutes?|s|secs?|seconds?)?\b(.*)$/i.exec(line)
      const note = t?.[1]?.trim()
      if (note) unconverted.push({ line: i + 1, text: note, why: 'the note after the time has no place in the plan file' })
      return
    }
    if (/^\s*done when:?\s*$/i.test(line)) { inCriteria = true; return }
    const b = BULLET.exec(line)
    if (inCriteria && b && indentOf(line) <= 1) doneWhen.push(b[2]!)
    else if (inCriteria && doneWhen.length && indentOf(line) > 1) doneWhen[doneWhen.length - 1] += ` ${line.trim()}`
    else text.push(line.trim())
  })
  const checks = checksOf(markdown)
  const hasGoal = goal !== null
  const mode = hasGoal && checks.length ? 'ultra' : 'auto'
  if (!hasGoal) unconverted.push({ line: null, text: '', why: 'the plan has no ## Goal: its title stands for the goal, and every step ticked for its Done when line' })

  // Bullets of the sections that are lists: the rules, the later list, the decisions and the revisions
  const listed = (section: Section): { line: number; text: string; heading: string }[] => {
    const out: { line: number; text: string; heading: string }[] = []
    let current: { line: number; text: string; heading: string; indent: number } | null = null
    lines.forEach((line, i) => {
      if (kinds[i] !== section) { current = null; return }
      if (HEADING.test(line)) { current = null; return }
      if (!line.trim()) return
      const b = BULLET.exec(line)
      if (b && !ITEM.test(line) && (!current || indentOf(line) <= current.indent)) {
        used[i] = true
        current = { line: i + 1, text: b[2]!, heading: sections[i]!, indent: indentOf(line) }
        out.push(current)
      } else if (current && indentOf(line) > current.indent) {
        used[i] = true
        current.text += ` ${line.trim()}`
      }
    })
    return out
  }
  const rules = listed('rules').map(r => r.text)
  const later = listed('later').map(r => r.text)
  const decisions = listed('decisions').flatMap(d => {
    const at = DAY.exec(d.heading)?.[0]
    if (at) return [{ at, text: d.text }]
    unconverted.push({ line: d.line, text: d.text, why: 'a decision with no date in its heading has no place in the plan file' })
    return []
  })
  const revisions = listed('revisions').flatMap(r => {
    const m = /^(\d{4}-\d{2}-\d{2})\s*(?:[·:–—-]\s*)?(.*)$/.exec(r.text)
    if (m && m[2]) return [{ at: m[1]!, by: 'model' as const, text: m[2] }]
    unconverted.push({ line: r.line, text: r.text, why: 'a revision with no date has no place in the plan file' })
    return []
  })

  // What is left over: the never-answer line is taken wherever it stands, and the rest is listed in blocks
  lines.forEach((line, i) => { if (/^\s*never auto-answer:/i.test(line)) used[i] = true })
  let block: { line: number; text: string[] } | null = null
  const flush = () => { if (block) unconverted.push({ line: block.line, text: block.text.join(' '), why: 'has no place in the plan file' }); block = null }
  lines.forEach((line, i) => {
    if (!used[i] && line.trim() && !/^\s*<!--.*-->\s*$/.test(line)) { if (!block) block = { line: i + 1, text: [] }; block.text.push(line.trim()) } else flush()
  })
  flush()
  unconverted.sort((a, b) => (a.line ?? 0) - (b.line ?? 0))

  const plan: Plan = {
    v: 1,
    title: title || 'Plan',
    goal: { text: text.join(' ') || title || 'Plan', doneWhen: doneWhen.length ? doneWhen : ['every step is ticked'], reviewers: goal?.reviewers ?? [] },
    checks: checks.map(c => c),
    run: policyFor(mode),
    rules,
    neverAnswer: neverAutoAnswerOf(markdown),
    steps,
    later,
    decisions,
    revisions,
  }
  return { plan, done, unconverted }
}

/** The text of a plan file: two-space JSON and a newline, which is what the run file's `plan.sha256` is the hash of */
export function planText(plan: Plan): string {
  return `${JSON.stringify(plan, null, 2)}\n`
}

/** The plan as Markdown: the goal block, the rules, the steps under their tags, then the later list, the decisions and the revisions; the steps in `done` ticked */
export function renderMarkdown(plan: Plan, done: readonly string[] = []): string {
  const out: string[] = [`# ${plan.title}`, '', '## Goal', plan.goal.text, '', 'Done when:', ...plan.goal.doneWhen.map(c => `- ${c}`), '']
  const check = plan.checks.find(c => c.gate === 'goal' && c.when === 'last-step' && 'shell' in c.command)
  if (check && 'shell' in check.command) out.push(`Check: ${check.command.shell}`, `Check timeout: ${check.timeoutMinutes}m`)
  if (plan.goal.reviewers.length) out.push(`Reviewers: ${plan.goal.reviewers.join(', ')}`)
  if (plan.neverAnswer.length) out.push(`Never auto-answer: ${plan.neverAnswer.join(', ')}`)
  out.push('')
  if (plan.rules.length) out.push('## Rules for this run', ...plan.rules.map(r => `- ${r}`), '')
  const finished = new Set(done)
  let tag: string | null | undefined
  for (const step of plan.steps) {
    const own = step.tags[0] ?? null
    if (own !== tag) {
      out.push(own === null ? '## Steps' : `### ${own}`, '')
      tag = own
    }
    const marks = `${step.kind === 'review' ? ' *(review)*' : ''}${step.owner === 'user' ? ' *(you)*' : ''}${step.parallel ? ' (parallel)' : ''}`
    out.push(`- [${finished.has(step.id) ? 'x' : ' '}] **${step.title}**${marks}`)
    if (step.detail) for (const l of step.detail.split('\n')) out.push(l ? `      ${l}` : '')
  }
  out.push('')
  if (plan.later.length) out.push('## Later', ...plan.later.map(l => `- ${l}`), '')
  const days = [...new Set(plan.decisions.map(d => d.at))]
  for (const day of days) out.push(`## Decisions (${day})`, ...plan.decisions.filter(d => d.at === day).map(d => `- ${d.text}`), '')
  if (plan.revisions.length) out.push('## Revisions', ...plan.revisions.map(r => `- ${r.at} · ${r.text}`), '')
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '\n')
}

/** The run file a plan starts with when some of its steps are already ticked: those are done with the evidence "ticked in the Markdown plan", the rest todo, nothing under way */
export function seedRun(plan: Plan, done: readonly string[], at: number, rev = 1, sha256 = sha256Hex(planText(plan))): RunFile {
  const finished = new Set(done)
  const by = { session: 'markdown-plan', host: 'pace', model: null, agent: null }
  const steps = plan.steps.map(s => ({
    id: s.id,
    state: finished.has(s.id) ? ('done' as const) : ('todo' as const),
    substeps: Object.fromEntries(s.substeps.map(x => [x.id, finished.has(s.id) ? ('done' as const) : ('todo' as const)])),
    attempts: 0,
    done: finished.has(s.id) ? { at, evidence: 'ticked in the Markdown plan', commit: null, by } : null,
    assignee: null,
  }))
  const run = { ...idle(), mode: plan.run.mode, plan: '.pace/plan.json', phase: 'idle' as const, max: plan.run.maxTurns, total: plan.steps.length }
  return toRunFile(run, { rev, plan: { sha256, revision: plan.revisions.length }, steps, ticks: steps.filter(x => x.state === 'done').length })
}

/** The banner of a rendered roadmap: it says the file is generated, from which files, and that the plan is what to edit */
const BANNER = `<!-- This roadmap is generated from ${PLAN_FILE} and ${RUN_FILE} by node scripts/plan.ts render: edit the plan, not this file. -->`

/** The steps a run says are done, in the plan's order */
export function doneSteps(plan: Plan, run: RunFile): string[] {
  return plan.steps.filter(s => Object.hasOwn(run.steps, s.id) && run.steps[s.id]!.state === 'done').map(s => s.id)
}

/** The roadmap for people: the plan as Markdown with the steps in `done` ticked, under a banner that says it is generated */
export function renderRoadmap(plan: Plan, done: readonly string[]): string {
  return `${BANNER}\n\n${renderMarkdown(plan, done)}`
}

const unticked = (text: string) => text.replace(/^(\s*- )\[x\]( )/gm, '$1[ ]$2')

/**
 * Whether a roadmap on disk is what the plan and the run render. With no run the ticks are not known, so a roadmap that carries ticks (written where there was a run file, and read where there
 * is none, as in a fresh clone) is current while everything but its ticks is the plan's.
 */
export function roadmapIsCurrent(text: string, plan: Plan, run: RunFile | null): boolean {
  const expected = renderRoadmap(plan, run ? doneSteps(plan, run) : [])
  return text === expected || (run === null && unticked(text) === unticked(expected))
}

/** What keeps a Markdown plan from converting, as lines to say: the plan file's schema or rules refusing what it comes to, or its rendering coming back as another plan; none when it converts */
export function convertProblems(markdown: string): string[] {
  const { plan, done } = convertMarkdown(markdown)
  const read = readPlan(planText(plan))
  if (!read.ok) return read.problems.map(p => `${p.path} ${p.message}`)
  const broken = planProblems(plan).map(p => `${p.path} ${p.message}`)
  if (broken.length) return broken
  const again = convertMarkdown(renderMarkdown(plan, done))
  return JSON.stringify(again.plan) === JSON.stringify(plan) && again.done.join() === done.join() ? [] : ['rendering the plan and converting that gives another plan']
}
