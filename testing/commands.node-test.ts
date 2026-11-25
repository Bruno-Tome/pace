// The commands the docs name are the commands pace has: the README's command table against `USAGE` (core/command.ts), and the hint of Codex's `/prompts:pace` against
// what Codex carries. Read as data, no Markdown parsed. Run by Node: `node --test testing/commands.node-test.ts`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'
import { route, type Host } from '../core/api.ts'
import { commandOf, USAGE } from '../core/command.ts'

const ROOT = join(import.meta.dirname, '..')

/** The commands that take a sub-command, which then tells two commands apart: `auto off` from `auto resume` */
const WITH_FORMS = new Set(['auto', 'ultra', 'warm', 'line'])

/** A command as it is typed, its optional and placeholder words made plain: `auto ignore <model> [off]` is `auto ignore x` */
const plain = (command: string) => command.replace(/^\/pace\b/, '').replace(/\[[^\]]*\]/g, '').replace(/<[^>]*>/g, 'x').replace(/\s+/g, ' ').trim()

/** What tells a command from another: its first word, and its second where the first takes forms (`auto burst`, not `auto` with a model) */
function formOf(command: string): string {
  const [head = '', next = ''] = plain(command).split(' ')
  return WITH_FORMS.has(head) && /^[a-z]+$/.test(next) && next !== 'x' ? `${head} ${next}` : head
}

/** `warm ping | compact | off` is three commands: the alternatives share the words before the last of the first */
function alternatives(text: string): string[] {
  const [first = '', ...rest] = text.split(' | ')
  const prefix = first.split(' ').slice(0, -1).join(' ')
  return [first, ...rest.map(r => `${prefix} ${r}`.trim())]
}

const usage = USAGE.split(' | ')
const usageForms = new Set(usage.map(formOf))

describe('the README\'s command table', () => {
  const doc = JSON.parse(readFileSync(join(ROOT, 'README.json'), 'utf8')) as { sections: { id: string; blocks?: { type: string; rows?: string[][] }[] }[] }
  const table = doc.sections.find(s => s.id === 'commands')?.blocks?.find(b => b.type === 'table')
  /** Each command a row's first cell names, in backticks (a pipe in a cell is escaped for Markdown) */
  const named = (table?.rows ?? []).flatMap(row => [...(row[0] ?? '').matchAll(/`([^`]+)`/g)].flatMap(m => alternatives(m[1]!.replace(/\\\|/g, '|'))))
  const forms = new Set(named.map(formOf).filter(Boolean))

  test('has a row for every command pace has', () => {
    expect([...usageForms].filter(f => !forms.has(f))).toEqual([])
  })

  test('names no command pace does not have', () => {
    expect([...forms].filter(f => !usageForms.has(f))).toEqual([])
  })
})

describe('the hint of Codex\'s /prompts:pace', () => {
  const codex: Host = { name: 'Codex', input: 'prompt', surfaces: ['split', 'answer', 'window'], drives: ['prompt'], cache: false }
  const carried = (command: string) => route(commandOf(plain(command)), codex).kind !== 'say'
  /** A word that takes arguments (`say`, `task`) is no command alone, so its form decides; any other is carried when its first word is */
  const headCarried = (c: string) => { const head = plain(c).split(' ')[0]!; return commandOf(head).kind === 'error' || carried(head) }
  /** What Codex carries: a command whose first word is carried, and itself carried (`ultra resume` is not: ultra pace is not in Codex) */
  const forms = new Set(usage.filter(c => headCarried(c) && carried(c)).map(formOf))
  const text = readFileSync(join(ROOT, 'adapters/codex/pace.md'), 'utf8')
  const hint = new Set((/^description:.*\((.*)\)\s*$/m.exec(text)?.[1] ?? '').split(' | ').map(formOf).filter(Boolean))

  test('names every command Codex carries', () => {
    expect([...forms].filter(f => !hint.has(f))).toEqual([])
  })

  test('names no command Codex does not carry, nor one pace does not have', () => {
    expect([...hint].filter(f => !forms.has(f))).toEqual([])
  })
})
