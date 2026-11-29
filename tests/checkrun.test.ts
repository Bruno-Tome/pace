// A Check run as data (ADR 0028): its argv or shell line, the folder it runs in (inside the worktree), the environment it may see (the names it lists, with the basics a command needs) and the rule that judges it.
// What is decided here is pure; the hosts start the process (Claude Code through `$.process.spawn`, Node through `child_process`).

import { describe, expect, test } from 'claude-code/testing'

import type { Check } from '../core/checks.ts'
import { lineCheck } from '../core/checks.ts'
import { BASE_ENV, checkArgv, checkStart, confinedArgv } from '../core/run/checkrun.ts'
import { checkEnd } from '../core/run/run-host.ts'

const check = (over: Partial<Check> = {}): Check => ({ ...lineCheck('npm test', 10), ...over })
const WT = '/work/tree'

describe('what a Check runs', () => {
  test('an argv is run as it is, each element one word whatever it holds: a quote, a space, a dollar sign are not shell\'s', () => {
    const argv = ['node', '-e', 'console.log(process.argv[1])', 'it\'s "x" $HOME; rm -rf /']
    expect(checkArgv(check({ command: { argv } }))).toEqual(argv)
  })

  test('a shell line is run by sh -c, in one piece', () => {
    expect(checkArgv(check({ command: { shell: 'npm test && echo ok' } }))).toEqual(['sh', '-c', 'npm test && echo ok'])
  })
})

describe('where a Check runs', () => {
  const at = (cwd: string | null) => checkStart(check({ cwd }), WT)

  test('in the worktree when it names no folder, and in a folder of the worktree when it names one', () => {
    expect(at(null)).toMatchObject({ ok: true, cwd: WT })
    expect(at('scripts')).toMatchObject({ ok: true, cwd: WT + '/scripts' })
    expect(at('a/b/../c')).toMatchObject({ ok: true, cwd: WT + '/a/c' })
    expect(at(WT + '/sub')).toMatchObject({ ok: true, cwd: WT + '/sub' })
    expect(at('.')).toMatchObject({ ok: true, cwd: WT })
  })

  test('refused when it leaves the worktree: .., an absolute path elsewhere, a sibling that shares the name, and a way out through the middle', () => {
    for (const cwd of ['..', '../x', '/etc', '/work/tree2', '/work', 'a/../../x', '/work/tree/../other']) {
      const r = at(cwd)
      expect([cwd, r.ok]).toEqual([cwd, false])
      expect(r.ok ? '' : r.why).toContain('leaves the worktree')
    }
  })
})

describe('what a Check sees of the environment', () => {
  test('the basics a command needs and the names it lists, each once, and nothing else', () => {
    const r = checkStart(check({ env: ['GITHUB_TOKEN', 'PATH', 'GITHUB_TOKEN'] }), WT)
    expect(r.ok && r.env).toEqual([...BASE_ENV, 'GITHUB_TOKEN'])
    expect(BASE_ENV).toContain('PATH')
    expect(BASE_ENV).not.toContain('GITHUB_TOKEN')
  })

  test('refused when a name it lists is not the name of a variable: it would be part of a shell script', () => {
    for (const name of ['A B', 'A;rm -rf /', '$(id)', '1A', 'A=1', '', 'a-b']) {
      const r = checkStart(check({ env: [name] }), WT)
      expect([name, r.ok]).toEqual([name, false])
      expect(r.ok ? '' : r.why).toContain('environment')
    }
  })

  test('for a host that cannot clear its own environment, sh starts the command under env -i with each name taken from its environment when it is set there; the command is never in the script', () => {
    const argv = confinedArgv(['PATH', 'TOKEN'], ['echo', 'a b', '$(id)'])
    expect(argv).toEqual(['sh', '-c', 'exec env -i ${PATH+"PATH=$PATH"} ${TOKEN+"TOKEN=$TOKEN"} "$@"', 'sh', 'echo', 'a b', '$(id)'])
  })
})

describe('how a Check is judged', () => {
  const pass = (contains: string | null, exit = 0) => ({ exit, contains })

  test('a pass is the exit the Check names (0 unless it says), and a failure is any other, with its exit kept', () => {
    expect(checkEnd({ code: 0 }, 'ok', 10, pass(null))).toMatchObject({ ok: true, ended: 'pass', exit: 0 })
    expect(checkEnd({ code: 3 }, 'three', 10, pass(null, 3))).toMatchObject({ ok: true, ended: 'pass', exit: 3 })
    expect(checkEnd({ code: 0 }, 'zero', 10, pass(null, 3))).toMatchObject({ ok: false, ended: 'fail', exit: 0 })
    expect(checkEnd({ code: 1 }, 'one', 10, pass(null))).toMatchObject({ ok: false, ended: 'fail', exit: 1 })
  })

  test('a Check that needs a word in its output is a failure without it, saying so, and a pass with it', () => {
    expect(checkEnd({ code: 0 }, '12 passed, 0 failed', 10, pass('0 failed'))).toMatchObject({ ok: true, ended: 'pass' })
    const r = checkEnd({ code: 0 }, '12 passed, 2 failed', 10, pass('0 failed'))
    expect(r).toMatchObject({ ok: false, ended: 'fail', exit: 0 })
    expect(r.tail).toContain('did not contain "0 failed"')
    expect(r.tail).toContain('2 failed')
    // The word is looked for in the whole output the host kept, not the tail alone
    expect(checkEnd({ code: 0 }, 'needle\n' + 'x\n'.repeat(100), 10, pass('needle')).ok).toBe(true)
  })

  test('a timeout and a Check that could not start are what they were, whatever the rule', () => {
    expect(checkEnd({ code: null, timedOut: true }, '', 10, pass('x')).ended).toBe('timeout')
    expect(checkEnd({ code: null, error: 'nope' }, '', 10, pass('x')).ended).toBe('unstarted')
  })
})
