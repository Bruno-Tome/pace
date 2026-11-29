// A `tmux` of the test's own, for the Node tests: a program on the PATH that records every call and keeps a list of panes, so a view opened by one
// call is listed by the next, as tmux would. Node-only (it writes files): a *.node-test.ts imports it. The panes are tmux's: `split-window` and `new-window` make
// one (%20, %21, …) and print its id when asked, `set-option -p` marks it, `list-panes` lists them in the format core/fleet/tmux.ts asks for (a pane has a
// folder, a title, an `@brnt_agent` word and may be dead, as seeded), `kill-pane` closes one; every other command succeeds and does nothing but get recorded.

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The program, in plain JavaScript: the state in a file beside the calls, read and written once a call */
const PROGRAM = `const fs = require('node:fs')
const dir = process.env.FAKE_TMUX_DIR
const argv = process.argv.slice(2)
fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify(argv) + '\\n')
const state = JSON.parse(fs.readFileSync(dir + '/state.json', 'utf8'))
const target = argv[argv.indexOf('-t') + 1]
let out = ''
if (argv[0] === 'split-window') {
  const id = '%' + state.next++
  state.panes[id] = { view: '', cwd: '/tmp', title: '', agent: '', dead: false }
  if (argv.includes('-P')) out = id + '\\n'
} else if (argv[0] === 'new-window') {
  const id = '%' + state.next++
  state.panes[id] = { view: '', cwd: argv[argv.indexOf('-c') + 1] || '/tmp', title: argv[argv.indexOf('-n') + 1] || '', agent: '', dead: false }
  if (argv.includes('-P')) out = id + '\\n'
} else if (argv[0] === 'set-option') {
  if (state.panes[target] !== undefined && argv.at(-2) === '@pace_view') state.panes[target].view = argv.at(-1)
} else if (argv[0] === 'list-panes') {
  out = Object.entries(state.panes).map(([id, p]) => [id, p.cwd, p.title, p.agent, p.view, '@1', 'main', p.dead ? '1' : '0'].join('\\t')).join('\\n') + '\\n'
} else if (argv[0] === 'display-message') {
  if (state.panes[target] === undefined) process.exit(1)
  out = target + '\\n'
} else if (argv[0] === 'kill-pane') {
  delete state.panes[target]
}
fs.writeFileSync(dir + '/state.json', JSON.stringify(state))
process.stdout.write(out)
`

/** A fake tmux installed in a folder of its own: where it is, what runs it, what it was asked and which panes it lists */
export type FakeTmux = {
  /** The folder holding the program (`bin/tmux`) and its state */
  dir: string
  /** The environment that makes `tmux` this one: the PATH with it first, and where its state is */
  env: { PATH: string; FAKE_TMUX_DIR: string }
  /** Every call so far, as its arguments */
  calls: () => string[][]
  /** The panes listed, as `[id, @pace_view]` */
  panes: () => [string, string][]
  /** A pane that exists already, with the view it shows (none: an unmarked one), and what else tmux says of it: its folder, its title, its `@brnt_agent` word, whether it is dead */
  seed: (id: string, view?: string, more?: Partial<{ cwd: string; title: string; agent: string; dead: boolean }>) => void
  /** A pane that goes away: its process ended */
  close: (id: string) => void
}

/** A fake tmux in a scratch folder, or in `root` when one is given (its `bin/` then holds the program) */
export function fakeTmux(root: string = mkdtempSync(join(tmpdir(), 'pace-tmux-'))): FakeTmux {
  const dir = join(root, 'fake-tmux')
  mkdirSync(join(dir, 'bin'), { recursive: true })
  const program = join(dir, 'bin', 'tmux')
  writeFileSync(program, `#!${process.execPath}\n${PROGRAM}`)
  chmodSync(program, 0o755)
  writeFileSync(join(dir, 'calls.jsonl'), '')
  const stateFile = join(dir, 'state.json')
  writeFileSync(stateFile, JSON.stringify({ next: 20, panes: {} }))
  const state = () => JSON.parse(readFileSync(stateFile, 'utf8')) as { next: number; panes: Record<string, { view: string; cwd: string; title: string; agent: string; dead: boolean }> }
  const save = (s: ReturnType<typeof state>) => writeFileSync(stateFile, JSON.stringify(s))
  return {
    dir,
    env: { PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`, FAKE_TMUX_DIR: dir },
    calls: () => readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as string[]),
    panes: () => Object.entries(state().panes).map(([id, p]): [string, string] => [id, p.view]),
    seed: (id, view = '', more = {}) => { const s = state(); s.panes[id] = { view, cwd: '/tmp', title: '', agent: '', dead: false, ...more }; save(s) },
    close: id => { const s = state(); delete s.panes[id]; save(s) },
  }
}