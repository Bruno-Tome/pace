// Send work, the fleet's dispatch: the form it shows (the host to start, the folder to start it in, the task), what the keys and clicks do to it, the screen it
// is drawn as, and the tmux command that starts the work. Pure.

import { oneOf, type ChipRow } from './chips.ts'
import { PROVIDER_NAME, type PaceProvider } from './host.ts'
import { windowCommand } from './tmux.ts'
import { chipLines, type Hit, type Line } from './view.ts'

/** The hosts Send work can start */
export type SendHost = Extract<PaceProvider, 'claude' | 'codex'>

/** Where a copy of Send work is: a popup (given `props().overlay`) or a pane */
export type SendWhere = 'overlay' | 'pane'

/** What the form offers: the host picked first, and the folders to pick from */
export type SendForm = { where: SendWhere; recommended: SendHost; folders: string[] }

/** The fleet as the form reads it: the provider recommended, and the folders its agents work in */
type FleetNow = { recommended: { provider: PaceProvider } | null; agents: readonly { cwd: string | null }[] }

const hostOf = (v: unknown): SendHost => (v === 'codex' ? 'codex' : 'claude')

/**
 * The form a copy shows. A popup keeps what it was opened with; a pane follows the fleet live: the host recommended
 * now (one Send work cannot start falls back to Claude), the folders the agents work in now, else home
 */
export function sendForm(props: unknown, fleet: FleetNow, home: string): SendForm {
  const p = (typeof props === 'object' && props != null ? props : {}) as Record<string, unknown>
  if (p.overlay) {
    const folders = Array.isArray(p.folders) ? p.folders.filter((f): f is string => typeof f === 'string') : []
    return { where: 'overlay', recommended: hostOf(p.host), folders: folders.length ? folders : [home] }
  }
  const folders = [...new Set(fleet.agents.map(a => a.cwd).filter((f): f is string => !!f))]
  return { where: 'pane', recommended: hostOf(fleet.recommended?.provider), folders: folders.length ? folders : [home] }
}

/** Once an agent is started: the popup closes, the pane clears for the next task */
export const afterStart = (where: SendWhere): 'close' | 'clear' => (where === 'overlay' ? 'close' : 'clear')

/** The `@pace_view` key of Send work's pane: one for every session, so a second press finds it open */
export const SEND_VIEW = 'send'

/** The hosts Send work can start, and how each starts */
export const SEND_HOSTS: readonly SendHost[] = ['claude', 'codex']
const ARGV: Record<SendHost, readonly string[]> = { claude: ['claude'], codex: ['codex'] }

/** A window's name for a task: the task on one line, 32 characters at most, with each # doubled: tmux expands formats in a name, and `#(…)` and `#{…}` would eat the task's words */
const windowName = (task: string) => task.replace(/\s+/g, ' ').trim().slice(0, 32).replace(/#/g, '##')

/**
 * The tmux command that starts `host` in `folder` on `task`: a new window, detached (the form stays where it is), named for the task. The task is the agent's first
 * prompt, handed as an argument of its own after `--` so that it is never read as a flag, and never typed into a shell string: tmux runs a command given as
 * several arguments directly (tmux 3.0 and later).
 */
export const sendCommand = (host: SendHost, folder: string, task: string): string[] =>
  windowCommand({ name: windowName(task), cwd: folder, argv: [...ARGV[host], '--', task], detached: true })

/**
 * Send work's form as the user has filled it: the task typed, the host and folder picked (none: the recommended host, the first folder), which stop has the
 * focus (a place in `stops`: the task, the hosts, the folders, then the buttons), whether it has asked once more, and what it last started
 */
export type SendState = { task: string; host: SendHost | null; folder: string | null; focus: number; confirming: boolean; started: string }

/** A form with nothing filled in */
export const NEW_SEND: SendState = { task: '', host: null, folder: null, focus: 0, confirming: false, started: '' }

/** The work to start, once the user has confirmed it */
export type SendRequest = { host: SendHost; folder: string; task: string }

/** What can have the focus, in order: the task, the hosts, the folders, and the buttons (Start and Clear, or once it has asked, Back and Confirm) */
const stopsOf = (state: SendState, form: SendForm): string[] => [
  'input', ...SEND_HOSTS.map(h => `host:${h}`), ...form.folders.map(f => `folder:${f}`), ...(state.confirming ? ['act:back', 'act:confirm'] : ['act:start', 'act:clear']),
]

const hostPicked = (s: SendState, form: SendForm): SendHost => s.host ?? form.recommended
const folderPicked = (s: SendState, form: SendForm): string => (s.folder && form.folders.includes(s.folder) ? s.folder : form.folders[0]!)

/** The task edited: whatever was asked or said before is off */
const edited = (s: SendState, task: string): SendState => ({ ...s, task, confirming: false, started: '' })

/**
 * What pressing a stop does (a click, or enter or space on it): the task takes the focus, a host or folder is picked, Start asks once more (never with no
 * task) with Confirm in focus, Back and Clear go back and empty the form, and Confirm hands back the work to start and clears the form for the next task
 */
export function sendPress(state: SendState, stop: string, form: SendForm): { state: SendState; start?: SendRequest } {
  if (stop === 'input') return { state: { ...state, focus: 0 } }
  if (stop.startsWith('host:')) return { state: { ...state, host: stop.slice('host:'.length) as SendHost, confirming: false, started: '' } }
  if (stop.startsWith('folder:')) return { state: { ...state, folder: stop.slice('folder:'.length), confirming: false, started: '' } }
  if (stop === 'act:clear') return { state: NEW_SEND }
  if (stop === 'act:back') return { state: { ...state, confirming: false, focus: 0 } }
  if (stop === 'act:start') {
    if (!state.task.trim()) return { state }
    const asked: SendState = { ...state, confirming: true, started: '' }
    return { state: { ...asked, focus: stopsOf(asked, form).indexOf('act:confirm') } }
  }
  if (stop === 'act:confirm' && state.confirming) {
    const start: SendRequest = { host: hostPicked(state, form), folder: folderPicked(state, form), task: state.task.trim() }
    return { state: { ...NEW_SEND, started: `Started ${start.host} in ${start.folder}` }, start }
  }
  return { state }
}

/**
 * A key on the form: tab and the arrows move the focus round the stops; on the task, what is typed is the task (a backspace takes a character back, enter is
 * Start); on anything else, enter or space presses it; ctrl-C quits. A key is one character or one escape sequence.
 */
export function sendKey(state: SendState, key: string, form: SendForm): { state: SendState; start?: SendRequest; quit?: true } {
  if (key === '\x03') return { state, quit: true }
  const all = stopsOf(state, form)
  const at = Math.min(Math.max(0, state.focus), all.length - 1)
  const move = (by: number) => ({ state: { ...state, focus: (at + by + all.length) % all.length } })
  if (key === '\t' || key === '\x1b[B' || key === '\x1b[C') return move(1)
  if (key === '\x1b[Z' || key === '\x1b[A' || key === '\x1b[D') return move(-1)
  const enter = key === '\r' || key === '\n'
  if (all[at] === 'input') {
    if (enter) return sendPress(state, 'act:start', form)
    if (key === '\x7f' || key === '\b') return { state: edited(state, state.task.slice(0, -1)) }
    if ([...key].length === 1 && key >= ' ' && key !== '\x7f') return { state: edited(state, state.task + key) }
    return { state }
  }
  return enter || key === ' ' ? sendPress(state, all[at]!, form) : { state }
}

/** A folder as it is shown: under the home as `~` */
const shown = (folder: string, home: string) => (folder === home ? '~' : folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder)

/**
 * Send work's whole screen for a terminal: its title, a row of hosts (the recommended one named) and one of folders, the task (with a caret while it has the
 * focus), the buttons, and the question or what was last started; the chip in focus in brackets. Each chip and the task is a hit on its row, keyed as its stop,
 * and `stops` is what the focus moves across.
 */
export function sendScreen(state: SendState, form: SendForm, o: { cols: number; home: string }): { lines: Line[]; hits: Hit[]; stops: string[] } {
  const stops = stopsOf(state, form)
  const at = Math.min(Math.max(0, state.focus), stops.length - 1)
  const host = hostPicked(state, form)
  const folder = folderPicked(state, form)
  const choices: ChipRow[] = [
    oneOf('host', 'Host', SEND_HOSTS.map(h => ({ value: h, label: `${PROVIDER_NAME[h]}${h === form.recommended ? ' · recommended' : ''}` })), host),
    oneOf('folder', 'Folder', form.folders.map(f => ({ value: f, label: shown(f, o.home) })), folder),
  ]
  const buttons: ChipRow = oneOf('act', '', state.confirming ? [{ value: 'back', label: 'Back' }, { value: 'confirm', label: 'Confirm' }] : [{ value: 'start', label: 'Start…' }, { value: 'clear', label: 'Clear' }], '')
  const first = SEND_HOSTS.length + form.folders.length
  const choose = chipLines(choices, o.cols, at >= 1 && at - 1 < first ? at - 1 : undefined)
  const act = chipLines([{ ...buttons, title: ' '.repeat(6) }], o.cols, at - 1 >= first ? at - 1 - first : undefined)
  const title = Math.max('Host'.length, 'Folder'.length) + 2
  const room = Math.max(8, o.cols - title - 2)
  const typed = state.task.length > room ? `…${state.task.slice(-(room - 1))}` : state.task
  const taskLine: Line = [{ t: 'Task'.padEnd(title), dim: true }, { t: typed }, ...(at === 0 ? [{ t: '▌', bold: true }] : [])]
  const note: Line = state.confirming
    ? [{ t: `Start ${host} in ${shown(folder, o.home)} with this task?`, color: 'warning' }]
    : state.started ? [{ t: state.started, color: 'success' }] : []
  const head = 2
  const taskAt = head + choose.lines.length
  const actAt = taskAt + 2
  const lines: Line[] = [[{ t: 'Send work', bold: true }], [], ...choose.lines, taskLine, [], ...act.lines, [], note]
  const hits: Hit[] = [
    ...choose.hits.map(h => ({ ...h, y: h.y + head })),
    { x: 1, y: taskAt + 1, w: o.cols, label: 'Task', key: 'input' },
    ...act.hits.map(h => ({ ...h, y: h.y + actAt })),
  ]
  return { lines, hits, stops }
}