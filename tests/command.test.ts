import { describe, expect, test } from 'claude-code/testing'

import { AUTO_TURNS, commandOf, paceArgsOf, ULTRA_TURNS, USAGE } from '../core/command.ts'
import { PLAN_FILE } from '../core/paths.ts'

describe('/pace and its arguments, as a command', () => {
  test('alone or with a place, opens a view', () => {
    expect(commandOf('')).toEqual({ kind: 'view', where: '' })
    for (const where of ['split', 'pane', 'window', 'band', 'fleet', 'activity'] as const) expect(commandOf(where)).toEqual({ kind: 'view', where })
  })

  test('the plain ones: refresh, timeline, close, on pace mode, the band and the status line', () => {
    expect(commandOf('refresh')).toEqual({ kind: 'refresh' })
    expect(commandOf('timeline')).toEqual({ kind: 'timeline' })
    expect(commandOf('close')).toEqual({ kind: 'close' })
    expect(commandOf('on')).toEqual({ kind: 'onPace', on: true })
    expect(commandOf('off')).toEqual({ kind: 'onPace', on: false })
    expect(commandOf('show')).toEqual({ kind: 'band', show: true })
    expect(commandOf('hide')).toEqual({ kind: 'band', show: false })
    expect(commandOf('line on')).toEqual({ kind: 'line', on: true })
    expect(commandOf('LINE  off')).toEqual({ kind: 'line', on: false })
  })

  test('warm mode takes compact, ping or off, and says so for anything else', () => {
    expect(commandOf('warm ping')).toEqual({ kind: 'warm', mode: 'ping' })
    expect(commandOf('warm compact')).toEqual({ kind: 'warm', mode: 'compact' })
    expect(commandOf('warm off')).toEqual({ kind: 'warm', mode: 'off' })
    expect(commandOf('warm soon')).toEqual({ kind: 'error', text: 'Use /pace warm compact, ping or off' })
  })

  test('a plan\'s timeline names up to two files as written, or none', () => {
    expect(commandOf('plan')).toEqual({ kind: 'plan', files: [] })
    expect(commandOf('plan docs/PLAN.md  ROADMAP.md extra.md')).toEqual({ kind: 'plan', files: ['docs/PLAN.md', 'ROADMAP.md'] })
  })

  test('auto mode: a plan file and turns, the roadmap and its turns by default; off, resume and burst', () => {
    expect(commandOf('auto')).toEqual({ kind: 'auto', plan: PLAN_FILE, max: AUTO_TURNS })
    expect(commandOf('auto docs/Plan.md 12')).toEqual({ kind: 'auto', plan: 'docs/Plan.md', max: 12, turnsGiven: true })
    expect(commandOf('auto PLAN.md 0')).toEqual({ kind: 'auto', plan: 'PLAN.md', max: 1, turnsGiven: true })
    expect(commandOf('auto off')).toEqual({ kind: 'stop', ultra: false })
    expect(commandOf('auto resume')).toEqual({ kind: 'resume' })
    expect(commandOf('auto burst')).toEqual({ kind: 'burst', on: true })
    expect(commandOf('auto burst on')).toEqual({ kind: 'burst', on: true })
    expect(commandOf('auto burst off')).toEqual({ kind: 'burst', on: false })
    expect(commandOf('auto a b c')).toEqual({ kind: 'error', text: 'Use /pace auto [plan file] [turns], /pace auto off or /pace auto resume' })
  })

  test('auto ignore <model> takes a model\'s week out of the run, and off puts it back; the model is read in lower case', () => {
    expect(commandOf('auto ignore fable')).toEqual({ kind: 'ignore', model: 'fable', on: true })
    expect(commandOf('auto ignore fable on')).toEqual({ kind: 'ignore', model: 'fable', on: true })
    expect(commandOf('AUTO Ignore Fable OFF')).toEqual({ kind: 'ignore', model: 'fable', on: false })
    expect(commandOf('auto ignore claude-fable-5-2')).toEqual({ kind: 'ignore', model: 'claude-fable-5-2', on: true })
    // Without a model, with two, or with on and off for the model, it says what it takes
    for (const c of ['auto ignore', 'auto ignore off', 'auto ignore fable opus', 'auto ignore fable 12']) {
      expect(`${c}: ${commandOf(c).kind}`).toBe(`${c}: error`)
    }
    expect(commandOf('auto ignore')).toEqual({ kind: 'error', text: 'Use /pace auto ignore <model> [off]' })
    expect(USAGE).toContain('auto ignore <model> [off]')
  })

  test('status says where the run is: one command, whatever the mode', () => {
    expect(commandOf('status')).toEqual({ kind: 'status' })
    expect(commandOf('  STATUS ')).toEqual({ kind: 'status' })
    expect(USAGE).toContain('status')
  })

  test('auto status and ultra status say to use /pace status, and keep saying the word is a keyword', () => {
    for (const mode of ['auto', 'ultra']) {
      const c = commandOf(`${mode} status`)
      expect(c.kind).toBe('error')
      expect((c as { text: string }).text).toContain('Use /pace status')
      expect((c as { text: string }).text).toContain('keyword')
    }
  })

  test('ultra pace: a plan, turns and the models it may use; off, resume and preview', () => {
    expect(commandOf('ultra')).toEqual({ kind: 'ultra', plan: PLAN_FILE, max: ULTRA_TURNS })
    expect(commandOf('ultra PLAN.md 20 haiku..opus')).toEqual({ kind: 'ultra', plan: 'PLAN.md', max: 20, turnsGiven: true, floor: 'haiku', ceiling: 'opus' })
    expect(commandOf('ultra off')).toEqual({ kind: 'stop', ultra: true })
    expect(commandOf('ultra resume')).toEqual({ kind: 'resume' })
    expect(commandOf('ultra preview')).toEqual({ kind: 'preview' })
    expect(commandOf('ultra a b c d')).toEqual({ kind: 'error', text: 'Use /pace ultra [plan file] [turns] [floor..ceiling], /pace ultra off or /pace ultra resume' })
  })

  test('anything else says what /pace takes', () => {
    expect(commandOf('faster')).toEqual({ kind: 'error', text: `Unknown argument "faster": use ${USAGE}` })
  })
})

describe('a prompt that is /pace', () => {
  test('is /pace or $pace (a skill by name), with any arguments; any other prompt is not', () => {
    expect(paceArgsOf('/pace')).toBe('')
    expect(paceArgsOf('  /pace band\n')).toBe('band')
    expect(paceArgsOf('  $pace auto PLAN.md 12 ')).toBe('auto PLAN.md 12')
    expect(paceArgsOf('/pace\nfleet')).toBe('fleet')
    expect(paceArgsOf('/pace band and fix the tests')).toBe('band and fix the tests')
    expect(paceArgsOf('/pacer')).toBeNull()
    expect(paceArgsOf('$paced')).toBeNull()
    expect(paceArgsOf('why is /pace slow')).toBeNull()
  })
})

describe('a turn count', () => {
  test('too large to be a number of turns is refused, so auto mode always stops', () => {
    const huge = '9'.repeat(400)
    expect(commandOf(`auto ROADMAP.md ${huge}`).kind).toBe('error')
    expect(commandOf(`ultra ROADMAP.md ${huge}`).kind).toBe('error')
    expect(commandOf('auto ROADMAP.md 1000')).toEqual({ kind: 'auto', plan: 'ROADMAP.md', max: 1000, turnsGiven: true })
  })
})

describe('a keyword is never a plan', () => {
  // `/pace auto on` started a run on a plan file named "on"
  const KEYWORDS = ['on', 'off', 'resume', 'burst', 'status', 'ignore']
  const planOf = (c: ReturnType<typeof commandOf>) => (c.kind === 'auto' || c.kind === 'ultra' ? c.plan : undefined)

  test('after auto or ultra, a keyword that does not mean something there is a usage error, not a plan', () => {
    for (const mode of ['auto', 'ultra']) {
      for (const word of ['on', 'status']) {
        for (const spelled of [word, word.toUpperCase(), `${word} 12`]) {
          const c = commandOf(`${mode} ${spelled}`)
          expect(`${mode} ${spelled}: ${c.kind} ${planOf(c) ?? ''}`).toBe(`${mode} ${spelled}: error `)
          expect((c as { text: string }).text).toContain(`/pace ${mode}`)
          expect((c as { text: string }).text).toContain('keyword')
        }
      }
    }
    // Burst is set with auto, on the run under way, ultra pace's too; so is the model whose week it ignores
    expect(commandOf('ultra burst').kind).toBe('error')
    expect(commandOf('ultra burst off').kind).toBe('error')
    const ignored = commandOf('ultra ignore fable')
    expect(ignored.kind).toBe('error')
    expect((ignored as { text: string }).text).toContain('/pace auto ignore <model> [off]')
  })

  test('a keyword with more after it is not a plan with turns', () => {
    for (const c of ['auto off 12', 'auto resume 3', 'auto burst 5', 'ultra off 12', 'ultra resume 3', 'ultra preview 5']) {
      expect(`${c}: ${commandOf(c).kind}`).toBe(`${c}: error`)
    }
  })

  test('what a keyword does where it means something still works', () => {
    expect(commandOf('auto off')).toEqual({ kind: 'stop', ultra: false })
    expect(commandOf('AUTO Resume')).toEqual({ kind: 'resume' })
    expect(commandOf('auto burst')).toEqual({ kind: 'burst', on: true })
    expect(commandOf('auto burst off')).toEqual({ kind: 'burst', on: false })
    expect(commandOf('ultra off')).toEqual({ kind: 'stop', ultra: true })
    expect(commandOf('ultra preview')).toEqual({ kind: 'preview' })
  })

  test('a plan whose name only holds a keyword is a plan: by path or with its extension', () => {
    for (const word of KEYWORDS) {
      expect(planOf(commandOf(`auto ./${word}`))).toBe(`./${word}`)
      expect(planOf(commandOf(`auto ${word}.md 7`))).toBe(`${word}.md`)
      expect(planOf(commandOf(`ultra docs/${word}`))).toBe(`docs/${word}`)
      expect(planOf(commandOf(`ultra ${word}.md`))).toBe(`${word}.md`)
    }
  })

  test('the usage in the error is the command\'s own, so a host can show it as it is', () => {
    expect((commandOf('auto on') as { text: string }).text).toContain('/pace auto [plan file] [turns]')
    expect((commandOf('ultra on') as { text: string }).text).toContain('/pace ultra [plan file] [turns] [floor..ceiling]')
  })
})

test('/pace say and /pace task are the person\'s words to the board: to an agent, all or a role, and a brief for an agent or a role', () => {
  expect(commandOf('say a-codex-2 how is it going?')).toEqual({ kind: 'say', to: 'a-codex-2', body: 'how is it going?' })
  expect(commandOf('say all stand by, I am changing the plan')).toEqual({ kind: 'say', to: 'all', body: 'stand by, I am changing the plan' })
  expect(commandOf('say role:reviewer look at t4 first')).toEqual({ kind: 'say', to: 'role:reviewer', body: 'look at t4 first' })
  // what is said keeps its case and its words; only runs of blanks are one
  expect(commandOf('  Say   a-claude-1   Use the Store,   not the Port  ')).toEqual({ kind: 'say', to: 'a-claude-1', body: 'Use the Store, not the Port' })
  expect(commandOf('task a-codex-2 write the store and its test')).toEqual({ kind: 'task', to: 'a-codex-2', body: 'write the store and its test' })
  expect(commandOf('task implementer Wire the MCP server')).toEqual({ kind: 'task', to: 'implementer', body: 'Wire the MCP server' })
})

test('/pace say and /pace task refuse what has no words or no one to say them to, saying what they take; who it is for is the board\'s to judge', () => {
  const SAY = 'Use /pace say <agent|all|role:name> <text>'
  const TASK = 'Use /pace task <agent|role> <brief>'
  for (const args of ['say', 'say all']) expect(commandOf(args)).toEqual({ kind: 'error', text: SAY })
  for (const args of ['task', 'task a-codex-2']) expect(commandOf(args)).toEqual({ kind: 'error', text: TASK })
  // A recipient that is none is read as one and refused by the board, in its words ("to: not an agent, all or role:<role>")
  expect(commandOf('say nobody hello')).toEqual({ kind: 'say', to: 'nobody', body: 'hello' })
  expect(commandOf('task Implementer do it')).toEqual({ kind: 'task', to: 'Implementer', body: 'do it' })
  expect(USAGE).toContain('say <agent|all> <text>')
  expect(USAGE).toContain('task <agent|role> <brief>')
})

test('/pace say and /pace task keep the lines and the indentation of what is said; only its ends are trimmed', () => {
  expect(commandOf('task a-claude-1 fix x\n  - a\n  - b')).toEqual({ kind: 'task', to: 'a-claude-1', body: 'fix x\n  - a\n  - b' })
  expect(commandOf('  say all  line one\n\n    indented   two \n')).toEqual({ kind: 'say', to: 'all', body: 'line one\n\n    indented two' })
  expect(commandOf('task a-claude-1\nfix x\n  - a')).toEqual({ kind: 'task', to: 'a-claude-1', body: 'fix x\n  - a' })
  expect(paceArgsOf('/pace task a-claude-1 fix x\n  - a\n  - b')).toBe('task a-claude-1 fix x\n  - a\n  - b')
})

test('/pace approve and /pace deny are the person\'s answer to a spawn that waits for them: the spawn named, nothing else', () => {
  expect(commandOf('approve s1')).toEqual({ kind: 'approve', spawn: 's1' })
  expect(commandOf('  Deny   s2 ')).toEqual({ kind: 'deny', spawn: 's2' })
  expect(commandOf('approve')).toEqual({ kind: 'error', text: 'Use /pace approve <spawn>' })
  expect(commandOf('deny s1 now')).toEqual({ kind: 'error', text: 'Use /pace deny <spawn>' })
})
