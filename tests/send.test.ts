import { describe, expect, test } from 'claude-code/testing'

import { afterStart, NEW_SEND, sendCommand, sendForm, sendKey, sendPress, sendScreen, type SendForm, type SendState } from '../core/send.ts'

const model = (provider: 'claude' | 'codex' | 'antigravity' | null, cwds: (string | null)[]) => ({
  recommended: provider ? { provider } : null,
  agents: cwds.map(cwd => ({ cwd })),
})

describe('Send work, in a popup or in a pane', () => {
  test('the popup keeps the host and folders it was opened with', () => {
    const props = { view: 'send', overlay: 'o1', host: 'codex', folders: ['/r/a'] }
    expect(sendForm(props, model('claude', ['/r/b']), '/h')).toEqual({ where: 'overlay', recommended: 'codex', folders: ['/r/a'] })
  })

  test('the pane follows the fleet live: the host recommended now, the folders the agents work in now', () => {
    expect(sendForm({ view: 'send' }, model('codex', ['/r/a', null, '/r/b', '/r/a']), '/h')).toEqual({ where: 'pane', recommended: 'codex', folders: ['/r/a', '/r/b'] })
  })

  test('with no agents the pane offers home, and a host it cannot start falls back to Claude', () => {
    expect(sendForm({ view: 'send' }, model('antigravity', []), '/h')).toEqual({ where: 'pane', recommended: 'claude', folders: ['/h'] })
    expect(sendForm({ view: 'send' }, model(null, []), '/h').recommended).toBe('claude')
  })

  test('once started, the popup closes and the pane clears for the next task', () => {
    expect(afterStart('overlay')).toBe('close')
    expect(afterStart('pane')).toBe('clear')
  })
})

describe('the tmux command that starts the work', () => {
  test('a new window, detached, named for the task, in the folder, running the agent with the task as its own argument after --', () => {
    expect(sendCommand('claude', '/r/a', 'fix the tests')).toEqual(['tmux', 'new-window', '-d', '-n', 'fix the tests', '-c', '/r/a', 'claude', '--', 'fix the tests'])
    expect(sendCommand('codex', '/r/b', 'add CI')).toEqual(['tmux', 'new-window', '-d', '-n', 'add CI', '-c', '/r/b', 'codex', '--', 'add CI'])
  })

  test('a task is never read by a shell or as a flag: quotes, semicolons, substitutions and a leading dash are one argument, after the --', () => {
    for (const task of ["fix it; rm -rf ~", 'echo $(whoami) "x" \'y\'', '--dangerously-skip-permissions', 'a\\b `c`']) {
      const argv = sendCommand('claude', '/r/a', task)
      expect(argv.at(-1)).toBe(task)
      expect(argv.at(-2)).toBe('--')
      // Nothing after it but the task: the agent's own arguments end there
      expect(argv.indexOf('--')).toBe(argv.length - 2)
    }
  })

  test('a # in the name is escaped: tmux expands formats in a window\'s name, which would eat the task\'s words (#(…) and #{…}); a % is left as it is', () => {
    expect(sendCommand('claude', '/r', '#(touch x) go')[4]).toBe('##(touch x) go')
    expect(sendCommand('claude', '/r', 'use #{pane_id} in 100% of cases')[4]).toBe('use ##{pane_id} in 100% of cases')
    // The task itself is handed as it is
    expect(sendCommand('claude', '/r', '#(touch x) go').at(-1)).toBe('#(touch x) go')
  })

  test('the window\'s name is the task on one line, 32 characters at most', () => {
    expect(sendCommand('claude', '/r', 'one\n  two   three')[4]).toBe('one two three')
    expect(sendCommand('claude', '/r', 'x'.repeat(80))[4]).toBe('x'.repeat(32))
  })
})

const form: SendForm = { where: 'pane', recommended: 'codex', folders: ['/r/a', '/r/b'] }
/** Keys typed one after the other, the state each leaves, and the last request to start */
function typed(keys: string[], from: SendState = NEW_SEND, f: SendForm = form): { state: SendState; start?: ReturnType<typeof sendKey>['start'] } {
  let state = from
  let start: ReturnType<typeof sendKey>['start']
  for (const k of keys) {
    const r = sendKey(state, k, f)
    state = r.state
    if (r.start) start = r.start
  }
  return { state, ...(start ? { start } : {}) }
}
const TAB = '\t'
const ENTER = '\r'

describe('Send work\'s form: typing and moving', () => {
  test('what is typed is the task, a backspace takes a character away, and the task starts the form\'s focus', () => {
    expect(NEW_SEND.focus).toBe(0)
    expect(typed([...'fix  it']).state.task).toBe('fix  it')
    expect(typed([...'fix it', '\x7f', '\x7f']).state.task).toBe('fix ')
  })

  test('tab goes on through the host, the folders and the buttons, and round to the task again; shift-tab goes back', () => {
    // The task, 2 hosts, 2 folders, 2 buttons: 7 stops
    expect(typed([TAB]).state.focus).toBe(1)
    expect(typed(Array(7).fill(TAB)).state.focus).toBe(0)
    expect(typed(['\x1b[Z']).state.focus).toBe(6)
    expect(typed(['\x1b[B', '\x1b[B', '\x1b[A']).state.focus).toBe(1)
    expect(typed(['\x1b[C', '\x1b[C']).state.focus).toBe(2)
    expect(typed(['\x1b[D']).state.focus).toBe(6)
  })

  test('off the task, typing changes nothing: a space presses what has the focus', () => {
    const onHost = typed([TAB, TAB, ' '])
    expect(onHost.state).toMatchObject({ task: '', host: 'codex' })
    expect(typed([TAB, TAB, TAB, TAB, 'x']).state.task).toBe('')
  })

  test('the host and folder start as recommended and the first; a press picks another', () => {
    // The first stop after the task is the first host, Claude: enter presses it
    expect(typed([TAB, ENTER]).state.host).toBe('claude')
    expect(sendPress(NEW_SEND, 'folder:/r/b', form).state.folder).toBe('/r/b')
  })

  test('ctrl-C quits', () => {
    expect(sendKey(NEW_SEND, '\x03', form).quit).toBe(true)
  })
})

describe('Send work\'s form: asking, then starting', () => {
  test('enter on a task asks once more, with the button to confirm in focus: nothing is started', () => {
    const r = typed([...'fix it', ENTER])
    expect(r.start).toBeUndefined()
    expect(r.state.confirming).toBe(true)
    expect(sendScreenStops(r.state)[r.state.focus]).toBe('act:confirm')
  })

  test('no task, nothing to ask: Start with an empty task does nothing', () => {
    expect(typed([ENTER]).state.confirming).toBe(false)
    expect(typed([...'  ', ENTER]).state.confirming).toBe(false)
    // As soon as there is a task, it asks
    expect(typed(['x', ENTER]).state.confirming).toBe(true)
  })

  test('confirm starts the work on the host and folder shown, the task trimmed, and clears the form for the next task', () => {
    const r = typed([...'  fix it ', ENTER, ENTER])
    expect(r.start).toEqual({ host: 'codex', folder: '/r/a', task: 'fix it' })
    expect(r.state).toMatchObject({ task: '', host: null, folder: null, focus: 0, confirming: false })
    expect(r.state.started).toBe('Started codex in /r/a')
  })

  test('back goes back to the form with the task as it was; typing after asking cancels the question', () => {
    const asked = typed([...'fix it', ENTER])
    const back = sendPress(asked.state, 'act:back', form).state
    expect(back).toMatchObject({ task: 'fix it', confirming: false, focus: 0 })
    expect(typed(['x'], { ...asked.state, focus: 0 }).state.confirming).toBe(false)
  })

  test('clear empties the form; a folder that is no longer offered falls back to the first', () => {
    expect(sendPress({ ...NEW_SEND, task: 'x', host: 'claude' }, 'act:clear', form).state).toEqual(NEW_SEND)
    const r = typed([...'go', ENTER, ENTER], { ...NEW_SEND, folder: '/gone' })
    expect(r.start!.folder).toBe('/r/a')
  })

  test('confirm presses nothing until it has asked: a click on a stale Confirm starts nothing', () => {
    const r = sendPress({ ...NEW_SEND, task: 'fix it' }, 'act:confirm', form)
    expect(r.start).toBeUndefined()
    expect(r.state.task).toBe('fix it')
  })

  test('the message of a start goes with the next edit', () => {
    const started = typed([...'fix it', ENTER, ENTER]).state
    expect(started.started).toBe('Started codex in /r/a')
    expect(typed(['a'], started).state.started).toBe('')
  })
})

/** The stops of a state, as the screen lists them */
const sendScreenStops = (s: SendState) => sendScreen(s, form, { cols: 80, home: '/h' }).stops
const textOf = (lines: ReturnType<typeof sendScreen>['lines']) => lines.map(l => l.map(s => s.t).join(''))

describe('Send work\'s screen', () => {
  test('the form: host with the recommended one named, folders under the home as ~, the task with a caret while it has the focus, the buttons', () => {
    const s = sendScreen({ ...NEW_SEND, task: 'fix it' }, { ...form, folders: ['/h/api', '/r/b'] }, { cols: 80, home: '/h' })
    const t = textOf(s.lines).join('\n')
    expect(t).toContain('Send work')
    expect(t).toContain('Codex · recommended')
    expect(t).toContain('~/api')
    expect(t).toMatch(/Task\s+fix it▌/)
    expect(t).toContain('Start…')
    expect(t).toContain('Clear')
    expect(s.stops).toEqual(['input', 'host:claude', 'host:codex', 'folder:/h/api', 'folder:/r/b', 'act:start', 'act:clear'])
  })

  test('the chip in focus is in brackets and the caret goes when the task has not the focus', () => {
    const t = textOf(sendScreen({ ...NEW_SEND, focus: 2 }, form, { cols: 80, home: '/h' }).lines).join('\n')
    expect(t).toContain('[Codex · recommended]')
    expect(t).not.toContain('▌')
  })

  test('a task longer than the room shows its end, after an ellipsis, so what is being typed is in sight', () => {
    const t = textOf(sendScreen({ ...NEW_SEND, task: 'a'.repeat(100) + 'THE-END' }, form, { cols: 40, home: '/h' }).lines).join('\n')
    expect(t).toContain('…')
    expect(t).toContain('THE-END▌')
    expect(t).not.toContain('a'.repeat(50))
  })

  test('asking: the question names the host, the folder and the task, with Back and Confirm', () => {
    const asked = typed([...'fix it', ENTER]).state
    const s = sendScreen(asked, form, { cols: 80, home: '/h' })
    expect(textOf(s.lines).join('\n')).toContain('Start codex in /r/a with this task?')
    expect(s.stops.slice(-2)).toEqual(['act:back', 'act:confirm'])
  })

  test('after a start it says what it started', () => {
    const t = textOf(sendScreen(typed([...'fix it', ENTER, ENTER]).state, form, { cols: 80, home: '/h' }).lines).join('\n')
    expect(t).toContain('Started codex in /r/a')
  })

  test('each chip and the task are hits on the row they are drawn on, keyed as their stop', () => {
    const s = sendScreen(NEW_SEND, form, { cols: 80, home: '/h' })
    const lines = textOf(s.lines)
    for (const [key, label] of [['host:claude', 'Claude'], ['host:codex', 'Codex'], ['folder:/r/a', '/r/a'], ['act:start', 'Start'], ['input', 'Task']] as const) {
      const hit = s.hits.find(h => h.key === key)!
      expect(hit).not.toBeUndefined()
      expect(lines[hit.y - 1]).toContain(label)
    }
  })
})