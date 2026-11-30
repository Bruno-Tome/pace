// The contributor docs say what the code is: they name no terminal tool pace left, and the architecture list in .agents/README.md names every module the
// code has. Run by Node: `node --test testing/docs.node-test.ts`.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { BOARD_FILE, FLEET_FILE, HANDOFF_FILE, MACHINE_FLEET_FILE, PLAN_FILE, PREV_SUFFIX, RUN_FILE } from '../core/paths.ts'
import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
/** What git tracks and the tree holds: a file deleted but not yet committed is gone, not unreadable */
const tracked = (...patterns: string[]) => execFileSync('git', ['ls-files', ...patterns], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(f => f && existsSync(join(ROOT, f)))
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

describe('the whole tree', () => {
  test('names no terminal tool pace left outside the history (the changelog, the decisions, the reviews, the plans, the Check\'s own script)', () => {
    // The name in pieces: this file is read by the Check's grep for it
    const name = ['her', 'dr'].join('')
    const files = [...tracked(), ...execFileSync('git', ['ls-files', '-o', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)]
    const history = /^(CHANGELOG\.md|ROADMAP\.md|\.pace\/plan\.json|scripts\/goal-check\.sh|\.agents\/(decisions\/|review-|roadmap-))/
    const named = files.filter(f => !history.test(f) && read(f).toLowerCase().includes(name))
    expect(named).toEqual([])
  })
})

describe('the contributor docs', () => {
  test('name no terminal tool pace left, nor the variable it set: only the decisions, the reviews and the old plans do', () => {
    // The names in pieces: this file is read by the Check's grep for them
    const left = [['her', 'dr'].join(''), ['HC_TERMINAL', 'ID'].join('_')]
    const docs = tracked('.agents', '.claude', 'AGENTS.md').filter(f => /\.(md|json)$/.test(f) && !/^\.agents\/(decisions\/|review-|roadmap-)/.test(f))
    const named = docs.filter(f => left.some(w => read(f).toLowerCase().includes(w.toLowerCase())))
    expect(named).toEqual([])
  })

  test('the architecture list in .agents/README.md names every module of core/, hooks/, bin/ and adapters/', () => {
    const list = read('.agents/README.md')
    const modules = tracked('core/*.ts', 'hooks/*.ts', 'hooks/*.tsx', 'bin/*.ts', 'adapters/*.ts', 'adapters/*/*.ts')
      .filter(f => !/\.(node-)?test\.ts$/.test(f) && !f.endsWith('fixtures.ts'))
    // A file is named by its path, or by its name under the folder's own line (`adapters/codex/`: `hook.ts`)
    const missing = modules.filter(f => !list.includes(f) && !(list.includes(`${dirname(f)}/`) && dirname(f).split('/').length > 1 && list.includes(basename(f))))
    expect(missing).toEqual([])
  })
})

describe('the docs of the checks and the tools say what the code does', () => {
  test('the README counts the tools, names each of them, and does not say the model claims the goal for the Check to run', async () => {
    const { TOOLS } = await import('../core/run/tools.ts')
    const readme = read('README.md')
    expect(readme).toContain('driven by ' + ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][TOOLS.length]! + ' tools')
    for (const t of TOOLS) expect(readme).toContain('`' + t.name + '`')
    expect(readme).toContain('pace starts the Check')
    expect(readme).not.toContain('When Claude calls `pace_goal`, pace runs the')
  })

  test('the ultra pace design says pace starts the goal check on the last tick, that pace_check asks for one, and what a stale pass is', () => {
    const doc = read('.agents/ultra-pace.md')
    expect(doc).toContain('pace starts the goal Check')
    expect(doc).toContain('`pace_check`')
    expect(doc).toContain('stale')
    expect(doc).toContain('[ADR 0028]')
  })

  test('the changelog says it: the seventh tool, and who ends a run', () => {
    const unreleased = read('CHANGELOG.md').split('\n## ')[1]!
    expect(unreleased).toContain('seven `pace_*` tools')
    expect(unreleased).not.toContain('six `pace_*` tools')
    expect(unreleased).toContain('**`pace_check` runs the Check on the model\'s call.**')
    expect(unreleased).toContain('**Pace ends an ultra run on its own pass.**')
    expect(unreleased).toContain('**The checks are seen.**')
  })
})

describe('the README on what the plugin needs', () => {
  test('says it needs no npm install, and that the one library it uses is vendored, with where', () => {
    const readme = read('README.md')
    expect(readme).toContain('needs no `npm install`')
    expect(readme).toContain('TypeBox')
    expect(readme).toContain('vendor/typebox/')
  })
})

describe('the decisions', () => {
  test('every decision is in the index', () => {
    const index = read('.agents/decisions/README.md')
    const files = tracked('.agents/decisions/*.md').map(f => basename(f)).filter(f => /^\d{4}-/.test(f))
    expect(files.filter(f => !index.includes(f))).toEqual([])
  })

  test('the rule on dependencies says its one exception, TypeBox, and links the decision that makes it', () => {
    const rules = read('.agents/README.md')
    const lines = rules.split('\n')
    const at = lines.findIndex(l => l.includes('**No new dependencies.**'))
    // The rule is the bullet, with its wrapped lines
    const rule = lines.slice(at, at + 1 + lines.slice(at + 1).findIndex(l => !l.startsWith('  '))).join(' ')
    expect(rule).toContain('TypeBox')
    expect(rule).toContain('vendor/typebox')
    expect(rule).toContain('decisions/0029-typebox.md')
    expect(read('.agents/decisions/0029-typebox.md')).toContain('# 29. TypeBox is the one validator')
  })

  test('every link in a decision, in the documents of .agents/ and in the README lands on a file', () => {
    const broken: string[] = []
    for (const file of [...tracked('.agents/decisions/*.md'), ...tracked('.agents/*.md'), 'README.md']) {
      for (const match of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1]!
        const path = target.split('#')[0]!
        if (path && !/^[a-z]+:/.test(path) && !existsSync(join(ROOT, dirname(file), path))) broken.push(file + ' -> ' + target)
      }
    }
    expect(broken).toEqual([])
  })

  test('the decision on the four files says where each lives, who writes it, and how a hand edit of the run or the board is told', () => {
    const adr = read('.agents/decisions/0030-pace-files.md')
    expect(adr).toContain('# 30. Four files, one truth per fact')
    // Where each file lives: the worktree's folder, the machine's layer, the repo's common directory
    for (const where of ['.pace/plan.json', '.pace/run.json', '.pace/fleet.json', '.pace/handoff.md', '~/.config/pace/fleet.json', '<git-common-dir>/pace/board.json']) expect(adr).toContain(where)
    // A hand edit that is valid is told by the seal, and a refused file leaves the last good one
    for (const word of ['`rev`', '`sum`', 'canonical JSON', 'board.json.prev', 'run.json.prev']) expect(adr).toContain(word)
    expect(adr).toContain('only `run.json` says a step is done')
    expect(read('.agents/decisions/README.md')).toContain('(0030-pace-files.md)')
  })
})

describe('where pace\'s files are', () => {
  test('the README says where each file is', () => {
    const find = (node: unknown): object | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean)
      if (node && typeof node === 'object') return (node as { id?: string }).id === 'what-pace-stores' ? node : Object.values(node).map(find).find(Boolean)
      return undefined
    }
    const flat = (node: unknown): string[] => (typeof node === 'string' ? [node] : Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' ? Object.values(node).flatMap(flat) : [])
    const section = find(JSON.parse(read('README.json')))
    expect(section === undefined).toBe(false)
    const text = flat(section).join('\n')
    for (const path of [PLAN_FILE, RUN_FILE, RUN_FILE + PREV_SUFFIX, FLEET_FILE, HANDOFF_FILE, '<git-common-dir>/' + BOARD_FILE, '~/' + MACHINE_FLEET_FILE]) expect(text).toContain(path)
  })

  test('the repo shares the plan and the fleet and ignores what is one run\'s', () => {
    // Exit 0 means ignored; git exits 1 (and execFileSync throws) when it is not
    const ignored = (path: string) => {
      try {
        execFileSync('git', ['check-ignore', '-q', path], { cwd: ROOT })
        return true
      } catch {
        return false
      }
    }
    for (const path of ['.pace/run.json', '.pace/run.json.prev', '.pace/handoff.md', '.pace/fanout/1.md', '.pace/run.json.123.tmp']) expect([path, ignored(path)]).toEqual([path, true])
    for (const path of ['.pace/plan.json', '.pace/fleet.json']) expect([path, ignored(path)]).toEqual([path, false])
  })
})

describe('the checks every change passes', () => {
  test('include the plan files\' check, in the contributor guide and in CI, beside the README\'s', () => {
    const guide = read('.agents/README.md')
    const ci = read('.github/workflows/ci.yml')
    for (const check of ['node scripts/readme.ts --check', 'node scripts/plan.ts --check']) {
      expect([check, guide.includes(check)]).toEqual([check, true])
      expect([check, ci.includes(check)]).toEqual([check, true])
    }
  })
})

describe('the audit refactor is said where it is read', () => {
  test('ADR 0034 says the command bus, the host registry and the guards that hold them, and is in the index', () => {
    const adr = read('.agents/decisions/0034-command-bus-registry-guards.md')
    expect(adr).toContain('# 34. One command bus, one host registry, and the guards that hold them')
    for (const word of ['actionOf', 'goesToModel', 'startOf', 'resumeOf', 'core/run/driver.ts', 'core/run/route.ts', 'core/pacing/hosts.ts', 'FEED_HOSTS', 'AGENT_HOSTS', 'testing/imports.ts', 'testing/hostwords.ts', 'testing/copies.ts', 'scripts/goal-lines.ts']) expect(adr).toContain(word)
    for (const marker of ['host-word:', 'own-write:', 'own-lock:', 'own-read:', 'own-format:', 'swallowed:']) expect(adr).toContain(marker)
    expect(read('.agents/decisions/README.md')).toContain('(0034-command-bus-registry-guards.md)')
  })

  test('the contributors\' guide names the markers a guard takes and ADR 0034', () => {
    const guide = read('.agents/README.md')
    for (const marker of ['host-word:', 'own-write:', 'own-lock:', 'own-read:', 'own-format:', 'swallowed:', 'ADR 0034']) expect(guide).toContain(marker)
  })

  test('the README says how it is built by the new folders: core/run/, the registry, the tables, the one door', () => {
    const doc = read('README.md')
    for (const word of ['core/run/driver.ts', 'core/run/eventrows.ts', 'core/pacing/hosts.ts', 'core/plan/', 'core/fleet/', 'core/view/', 'core/api.ts']) expect(doc).toContain(word)
    expect(doc).not.toContain('core/run-host.ts')
    expect(doc).not.toContain('core/spawn.ts')
  })

  test('the changelog says the refactor in one entry: what moved, what is told now, and what behavior moved', () => {
    const unreleased = read('CHANGELOG.md').split('\n## ')[1]!
    const entry = unreleased.split('\n- **').find(e => e.startsWith('The code is in folders, behind one door'))
    expect(entry === undefined).toBe(false)
    for (const word of ['core/api.ts', 'core/pacing/hosts.ts', 'one command bus', 'eight days', 'timeline', 'told', 'no behavior']) expect(entry!).toContain(word)
  })

  test('both skills say that the plan\'s run.hosts limits the hosts a step\'s agent may name', () => {
    for (const skill of ['skills/pace-modes/SKILL.md', 'skills/pace-plans/SKILL.md']) {
      const text = read(skill)
      expect(text).toContain('run.hosts')
      expect(text).toContain('agent.host')
    }
  })
})


describe('the plan file is the one plan the docs teach', () => {
  /** What only a Markdown plan has: its names, its headings, its checkbox, its conversion and its rendered roadmap */
  const MARKDOWN = [/\bROADMAP\.md\b/, /\bPLAN\.md\b/, new RegExp(['## ', 'Steps'].join('')), new RegExp(['## ', 'Goal'].join('')), /plan\.ts (convert|render)/, /\.pace\/roadmap\.md/, /Markdown plan/i, /Markdown PLAN/]
  // The patterns in pieces: testing/markdown-fixtures.node-test.ts reads this file for a Markdown plan
  const CHECKBOX = new RegExp(['- ', '\\[[ x]\\]'].join(''))
  test('the skills, the README and the contributor docs name no Markdown plan', () => {
    const docs = ['skills/pace-plans/SKILL.md', 'skills/pace-modes/SKILL.md', 'README.json', '.agents/README.md', '.agents/playbook.md']
    const found = docs.flatMap(f => read(f).split('\n').flatMap((l, i) => {
      // The contributor checklist of .agents/README.md is a list of what done means, not a plan
      const box = f !== '.agents/README.md' && CHECKBOX.test(l)
      return MARKDOWN.some(r => r.test(l)) || box ? [f + ':' + (i + 1)] : []
    }))
    expect(found).toEqual([])
  })

  test('ADR 0030 says the Markdown plan was dropped and where the seed of a plan file is written', () => {
    const adr = read('.agents/decisions/0030-pace-files.md')
    expect(adr).toContain('core/plan/seed.ts')
    expect(adr).not.toContain('planconvert')
    expect(adr).toContain('The Markdown plan was dropped')
  })
})

describe('the docs of one source and the dashboard', () => {
  const adrFile = () => tracked('.agents/decisions/0035-*.md')[0] ?? ''
  test('ADR 0035 says the plan file is the only plan, the dashboard is a view over the feed\'s run, status is in words, the window\'s keys are no new command, and the one feed field is the plan\'s revisions; the index lists it', () => {
    const adr = read(adrFile())
    for (const said of ['# 35.', 'the only plan', "the feed's run", 'in words', 'no new /pace command', 'revisions']) expect(adr).toContain(said)
    expect(read('.agents/decisions/README.md')).toContain(basename(adrFile()))
  })

  test('the README says the window\'s keys c and e, the plan section, the fleet\'s run tab and its count line', () => {
    const readme = read('README.md')
    for (const said of ['`c`', '`e`', 'Revisions', 'By run', 'need you']) expect(readme).toContain(said)
  })

  test('one CHANGELOG entry says it, and the feed\'s revisions are typed', () => {
    const unreleased = read('CHANGELOG.md').split('\n## ')[1]!
    expect(unreleased).toContain('run dashboard')
    expect(unreleased).toContain('only plan')
    expect(read('types/index.d.ts')).toMatch(/revisions\??: .*at: string.*by: string.*text: string/)
  })
})
