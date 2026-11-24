// The files pace writes, relative to the home directory: the shell writes them, the viewer reads two of them.

/** A session id as a file name: letters, digits, hyphens and underscores, so an id never names a path (the same rule as a feed's and a log's) */
const safe = (session: string) => session.replace(/[^A-Za-z0-9_-]/g, '_')

/** The status-line row, in ANSI, for a status-line command to print */
export const ROW_FILE = '.claude/pace-row.txt'
/** The window's feed for one session: the samples, prompts, cache and plans the viewer draws */
export const stateFile = (session: string) => `.claude/pace-state-${safe(session)}.json`
/** The window's launcher script for one session */
export const viewFile = (session: string) => `.claude/pace-view-${safe(session)}.command`
/** The window's keys for one session, `{ id, cmd }`: the viewer writes it, the mod polls it while feeding */
export const keysFile = (session: string) => `.claude/pace-keys-${safe(session)}.json`
/** The plan sidebar's feed for one session, a `PlanFeed`: the mod writes it, bin/plan-viewer.ts reads it */
export const planFeedFile = (session: string) => `.claude/pace-plan-${safe(session)}.json`

/** pace's key for hashing account emails, and the accounts numbered as first seen (adapters/account.ts writes the same) */
export const KEY_FILE = '.local/state/pace/key'
export const ACCOUNTS_FILE = '.local/state/pace/accounts.json'
