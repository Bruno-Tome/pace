// Send work in Herdr: the pane that shows it, and the one already open. The form and what follows a start are core/send.ts's. Pure;
// adapters/herdr/fleet/main.ts draws it and runs what these return.

/** The shared state's key for the Send work panes open, `{ [pane]: 'send' }` */
export const SEND_PANES_KEY = 'fleet.panes'

/** The Herdr command that shows Send work as a pane: the one recorded and still open focused, else a new one */
export function openSendPane(registry: unknown, panes: readonly string[]): [string, Record<string, unknown>] {
  const known = typeof registry === 'object' && registry != null ? (registry as Record<string, unknown>) : {}
  const open = Object.keys(known).find(p => known[p] === 'send' && panes.includes(p))
  return open ? ['pane.focus', { pane: open }] : ['pane.split', { direction: 'right', mod: 'fleet', props: { view: 'send' } }]
}
