// The Claude mods atoms and its module state, one object per concern
import type { PacePrefs, PaceCacheTtl, PaceSnapshot, PaceUltra, PaceGear } from '../../types'
import type { PaceFeed } from '../../core/host.ts'
import { type PlanState, newHostState, idle, type Run, type RunEngine } from '../../core/api.ts'
import type { StartExtra } from './runhost.ts'

export const PANE = 'pace'

/** The plan `/pace auto` works through when it is given none */
export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

export const MIN = 60_000

export const DEFAULT_PREFS: PacePrefs = { band: true, line: true, warm: 'off' }

export const logsSt = {
  /** The other live feeds as last read: the harnesses on this session's quota pool into its snapshot, which a drawing reads and never refreshes */
  shared: { at: -Infinity, feeds: [] } as { at: number; feeds: PaceFeed[] },
  /** The read under way, so a tick and a turn's end that ask together read once */
  sharing: null as Promise<void> | null,
  /** The day pruning last ran on, in this process */
  prunedOn: '',
  /** The session's folder's repo, as git says it, asked once (a worktree's is the repo it belongs to); null outside git */
  repoAsked: null as { cwd: string; repo: string | null } | null,
  /** This session's log as written so far today: its path, its text, the header in force at its end */
  ownLog: null as { path: string; text: string; head: string | null } | null,
}

export const feedSt = {
  placement: 'above' as 'above' | 'status',
  ttlOption: 'auto' as 'auto' | PaceCacheTtl,
  terminalApp: 'Terminal',
  /** The status-line entry last said; null until this load says one, since the engine keeps an entry across a hot reload */
  lastLine: null as string | undefined | null,
  lastRow: undefined as string | undefined,
  lastState: undefined as string | undefined,
  /** The host feed last written, without its time, and when: rewritten when it changes, and each minute to stay live */
  lastFeed: undefined as string | undefined,
  lastFeedAt: 0,
  /** The window was opened from this session: keep its state file current */
  feeding: false,
  /** The last window key handled, by its id (the time it was pressed) */
  lastKey: 0,
  keysTimer: undefined as { cancel: () => void } | undefined,
  lastFetch: 0,
  lastFetchPrompt: 0,
  /** A turn is running: warm mode waits */
  working: false,
  /** What the engine said was still in flight when the turn stopped (`classic.Stop`): scripts, shells, subagents, monitors and crons */
  inFlight: undefined as string | undefined,
  /** Warm-mode actions since the person's last prompt, and the reply it last acted on */
  warmActions: 0,
  warmFor: null as number | null,
  timers: [] as { cancel: () => void }[],
  /** The session's cost when it was last measured, which the next reply's cost is counted from */
  lastUsd: null as number | null,
  /** The models that answered requests since the last cost reading, the subagents' included: whose the next dollars are */
  answered: [] as string[],
  /** This session's own name in the shared spend: a reload counts on from the ledger under it, never twice */
  spendId: '',
  /** Where the session is drawn: the terminal, or an app that draws the split in a pane */
  surface: 'terminal',
  /** HOME and the tmux pane do not change under a session: asked once, at its start (null: not asked yet) */
  homeDir: null as string | undefined | null,
  terminalId: null as string | undefined | null,
  /** What `$.pace.snapshot()` answers: kept here, since the noun has no `$` of its own to read the state through */
  published: undefined as PaceSnapshot | undefined,
  /** Writes this session's host feed, for the band beside other hosts and the fleet: aside, then moved into place */
  /** The account this session's feed names, worked out once per email; undefined signed out */
  accountCache: undefined as { email: string; id: string } | undefined,
  /**
  * The account Claude Code is signed in with (.agents/decisions/0017-quota-is-provider-and-account.md): the email in
  * ~/.claude.json hashed under pace's key (core/account.ts), the key made on first use, the account numbered as
  * first seen. No email is written
  */
  /** The account as last read, and when: ~/.claude.json is read at most once a minute, not by every feed, tick and snapshot */
  accountSeen: undefined as { at: number; id: string | undefined } | undefined,
}

export const panesSt = {
  /** The tmux pane the viewer runs in, while it lives */
  splitPane: undefined as string | undefined,
}

export const samplesSt = {
  /** The last answer a command from the window got, for its feed */
  lastNotice: undefined as { id: number; text: string; at: number } | undefined,
  /** The session's own limits as it last recorded them */
  lastLimits: '',
}

export const runhostSt = {
  pendingPlan: null as { plan: string; max: number; ultra?: PaceUltra; extra?: StartExtra } | null,
  /** The effort the main loop last asked for: the user's, which ultra pace's cruise gear keeps */
  lastEffort: 'high' as PaceGear['effort'],
  /** The plan as the last turn left it, for ultra pace's ticks and lock; null before one was read */
  planMark: null as PlanState | null,
  /** The refusal of the plan file last said, so that it is said once until it changes or is put right */
  refusedSaid: null as string | null,
  /** The plan file's text as pace last knew it: when a turn began, and after pace wrote it (pace_replan). What the file holds at the turn's end that this does not is the model's own edit */
  planBaseline: null as { path: string; text: string } | null,
  /** The branch checked out when the last turn began or ended, which tells a checkout from a model's edit of the plan; null outside git or before one was read */
  branchMark: null as string | null,
  /** The model ultra pace switched the main thread to, on a cold cache; null for the session's own */
  mainModel: null as string | null,
  /** How long the goal's check may run */
  /** Lines of the check's output a failed check's review carries */
  /** The pending end of a hold or a wait: one at a time */
  holdTimer: undefined as { cancel: () => void } | undefined,
  /** The session's working directory, where a plan's relative path starts */
  cwd: '',
  /** The plan and the handoff file as the last turn left them; null before one was read */
  progressMark: null as string | null,
  /** The plan the timeline shows; null for auto mode's, else ROADMAP.md */
  planShown: null as string | null,
  /**
  * The run: core/run.ts's machine, carried out by Claude Code's host (core/run-host.ts). The commands are its events; the turn hooks still decide through
  * the legacy path until their own step, and a run they save without the machine's state is lifted onto it again (`runOfAuto`) at the next command.
  */
  hostState: newHostState(),
  /** The run as the machine last had it, which the host reads its plan and Check from */
  currentRun: idle() as Run,
  /** Whether the toasts of the effects are held back: a command answers in its own words */
  muted: false,
  /** Whether a command is under way: its prompts wait for its hook to return */
  inCommand: false,
  /** The events of the run apply one at a time, in order, each on the run as the last one left it: a timer, a probe, the Check and a turn's end never overwrite one another */
  runQueue: Promise.resolve() as Promise<unknown>,
  /** The session's model as the band reads it, '' while it is not known; written only when it changed */
  seenModel: '',
}

export const toolsSt = {
  /** The tools' calls wait in turn: a script's calls apply in order, one at a time, each on the run as the last left it */
  toolChain: Promise.resolve() as Promise<unknown>,
  /**
  * The board as this session reads it, for a wait on it and for the wake: the repo's, by its git common directory, read as a sealed file is (boardRead). The identity is the one the board's tools
  * register this session under (boardTool): claude, its session id and its pane, or the board would see an agent that is not on it. None: no board yet (nothing unread); null: it cannot be read.
  */
  boardAt: undefined as { dir: string; worktree: string } | null | undefined,
  /** When a folder with no repository is asked again: a repository made later is found, git is not asked every poll */
  noRepoUntil: 0,
  /** Whether the board file was there at the last poll: a board that is read straight, with no look first (one call a poll, as a session with no board has with its look) */
  boardKnown: false,
  /** What the last poll read of the board and what it made of it: the same text, asked as the same caller, is the same reading, parsed and checked once */
  boardSeen: undefined as { text: string; who: string; reading: Awaited<ReturnType<NonNullable<RunEngine['board']>>> } | undefined,
  /** The session's id as the board's tools register it, asked of the engine once: the wake polls every 15 s, and a session at rest asks the engine for little (tests/claude/idle.test.ts) */
  boardSession: undefined as string | null | undefined,
  /** The ids of the unread messages the session was last woken for (core/boardtools.ts wakeOf), and whether the board is being read now */
  wakeTold: '',
  /** The ids of the questions the person was last told of (core/boardtools.ts askOf) */
  askTold: '',
  waking: false,
  wakeTimer: undefined as { cancel: () => void } | undefined,
}

export const planpaneSt = {
  /** The tmux pane the plan sidebar runs in, while it lives */
  planSplit: undefined as string | undefined,
}
