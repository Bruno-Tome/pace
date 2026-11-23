// Send work, the fleet's dispatch: the form it shows (the host to start, the folder to start it in) and what happens once an agent is started. Pure.

import type { PaceProvider } from './host.ts'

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
