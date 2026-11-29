// pace's one surface for the hosts it runs under (.agents/decisions/0018-core-api-acp-ports.md and
// 0022-surfaces-not-harnesses.md). A host declares what it can show and what it can do to its agent; the core decides
// what each `/pace` command and each of auto mode's decisions comes to there, and the host only carries it out. No
// rule here names a harness: the answers name the host by the name it gives. Pure; times in ms. This file is re-exports and one value (PACE_API), no logic.

import type { PaceView } from './view/viewspec.ts'

/**
 * The version of this surface; it only grows, and a change to it is additive.
 * 1: the commands, the surfaces and what a host can do (the routes below).
 * 2: the six tools a run is driven by (core/run/tools.ts), their schemas pinned by tests/tools.test.ts.
 * 3: what the data-as-JSON goal adds, one version for all of it (additive over 2): the seventh tool, `pace_check`, and the wait item kind `check`; the board (ADR 0031): its
 *    seven tools (`BOARD_TOOLS`, `pace_spawn` among them), the wait item kinds `message`, `delegated`, `agent` and `spawn`, the actions `tell` and `assign`, `canSpawn` with its builders, and the
 *    exports `board`, `boardtools` and `fleetfile`; and for a plan step that goes to the fleet, the run's effects `assign` and `verify` and its events `assigned` and `verified`, the optional
 *    `RunHost.assign` and `RunHost.verify` that carry them out (a host with none leaves the run waiting, and the run gives up on a check at its stall timer), the optional `by` of `RunHost.tick`,
 *    `BoardReading.tasks`, and `verifiedOf`, and the optional `steps` of the run's `start` event (a first step that is the fleet's is asked for at the start). tests/tools.test.ts pins the shapes.
 */
export const PACE_API: number = 3

export * from './run/route.ts'
export * from './run/hostkit.ts'
export * from './run/runner.ts'

export type { PaceView }

export { paceArgsOf } from './command.ts'

// The driver, for every host: auto mode, ultra pace, the gear policy, on pace mode, the run and its tools. A host imports none of
// these modules but through here (testing/seams.node-test.ts holds it).
export * from './run/auto.ts'
export * from './run/driver.ts'
export type { HostPort, PortMember, UsageLimit } from './run/hostport.ts'
export { agentNameOf, cacheTtlOf, DEFAULT_HOST, feedHasPane, hostOfMcpKey, modeOfSession, needsCsrfToken, ownsFeed, providerOfCommand, readsTranscriptMode } from './pacing/hosts.ts'
export { FEATURES, featuresOf } from './run/hostport.ts'
export * from './run/ultra.ts'
export * from './pacing/gearing.ts'
export * from './pacing/onpace.ts'
export * from './run.ts'
export * from './run/tools.ts'
export * from './run/waits.ts'
// The plan, as a host reads and ticks it, and the run's store and host over a narrow engine (ADR 0030): a host reaches them here and in no other way
export * from './plan/planread.ts'
export * from './run/runstore.ts'
export { CHECK_TAIL_CHARS, checkEnd, engineRunHost, newHostState, verifiedOf, type HostState, type RunEngine, type RunPorts } from './run/run-host.ts'
export { stepsOf, resolvePlan, type Step } from './plan.ts'
// The fleet file and the board (ADR 0031): the schemas, the strict readers, the merge and the pure transitions, by module, since a name like `say` or `claim` is no name for the whole surface
export * as fleetfile from './fleet/fleetfile.ts'
export * as board from './fleet/board.ts'
// What a host carries a board tool out with (ADR 0031): the rules of a call on the board through a port that host gives, and the lint on what is said
export * as boardtools from './fleet/boardtools.ts'
// Whether an agent may be started (ADR 0031), and how
export { canSpawn, firstPrompt, safeName, startArgv, worktreeOf, type ChildMode, type HostMode, type SpawnDecision, type SpawnRequest, type SpawnRoom, type Started } from './fleet/spawn.ts'
// The fleet, as its views and the readers of ql's feeds ask for it
export { feedRunOf, fleetModel, fleetScreen, harnessLines, liveAgentsOf, qlFeedOf, QL_FEEDS_DIR, type FleetScreen, type FleetTab, type LiveAgent, type QlSession } from './fleet/fleet.ts'

// What the hooks import of the core, behind the one door (the boundary: no file of hooks/, adapters/ or bin/ imports a core module but this one)
export { accountId, accountsOf, isKey, numbered } from './pacing/account.ts'
export type { Accounts } from './pacing/account.ts'
export { alertsOf } from './pacing/alerts.ts'
export { priceOf, replyEquivalents, addPrice, ttlSeconds, warmAction } from './pacing/cache.ts'
export { checkStart, confinedArgv, checkArgv } from './run/checkrun.ts'
export { namedChecks } from './checks.ts'
export type { Check } from './checks.ts'
export { ULTRA_TURNS, AUTO_TURNS, DEFAULT_PLAN, USAGE } from './command.ts'
export { repoOfGitDir } from './history/dims.ts'
export { feedFile, FEEDS_DIR, FEED_STALE, feedOf } from './pacing/host.ts'
export type { PaceFeed } from './pacing/host.ts'
export { slimSnapshot, History, logDays, LOG_DIR, checkpointFrom, parseLog, checkpointDays, checkpointOf, expiredDays, logFile, headLine, logText } from './history/log.ts'
export type { LogHead, LogEntry, LogEvent } from './history/log.ts'
export { pooled } from './history/meter.ts'
export { snapshotOf } from './pacing/model.ts'
export type { Snapshot } from './pacing/model.ts'
export { isJsonPlan, PLAN_FILE, resolveFrom, BOARD_FILE, PREV_SUFFIX } from './paths.ts'
export type { PolicyStart } from './plan/policy.ts'
export { sessionKey, prefsFrom, isSessionKey, isStale, sharedOf, sessionOf } from './prefs.ts'
export { readingOf } from './pacing/quota.ts'
export { mergePrompts, mergeModelPrompts } from './pacing/rate.ts'
export { sealedText, sealedState } from './plan/sealedfile.ts'
export { hostModeOf } from './fleet/spawn.ts'
export { spendModel, addSpend, mergeSpend } from './pacing/spend.ts'
export { statusText } from './view/status.ts'
export { roomOf, coldAt } from './pacing/throttle.ts'
export type { Room } from './pacing/throttle.ts'
export { nowRow, FRAME_MS, planFrame } from './view/timeline.ts'
export type { PlanFeed } from './view/timeline.ts'
export { paneExistsCommand, commandLine, shellWord, paneOfEnv, listPanesCommand, viewPaneOf, parsePanes, focusCommands, splitCommand, setOptionCommand, VIEW_OPTION, killPaneCommand } from './fleet/tmux.ts'
export { paneLines, paneLayout, bandLines, fittedLayout, splitParts, picked, press, pairWidth, planLines, sideBySide, lineText, toAnsi, statusRow } from './view.ts'
export type { Seg, Feed, UiState, Line } from './view.ts'
export { splitKeyOf } from './view/viewspec.ts'
export * as quota from './pacing/quota.ts'

// What bin/ imports of the core, behind the one door
export { emailOfJwt, soleAccount } from './pacing/account.ts'
export { DEFAULT_QUERY, METRICS, pressed, RANGES } from './history/activity.ts'
export type { ActivityQuery, Metric, Range } from './history/activity.ts'
export { chipKey } from './chips.ts'
export type { Chip, ChipRow } from './chips.ts'
export { DIMS } from './history/dims.ts'
export type { Dim } from './history/dims.ts'
export { agentOf, feedFor, fleetOf, PROVIDERS, snapshotFor, HOSTS } from './pacing/host.ts'
export type { PaceHost, PaceProvider } from './pacing/host.ts'
export { logDay, eventsOf } from './history/log.ts'
export { meter } from './history/meter.ts'
export type { Metered } from './history/meter.ts'
export { SEND_VIEW, NEW_SEND, sendForm, sendKey, sendPress, sendScreen } from './fleet/send.ts'
export type { SendForm, SendRequest, SendState } from './fleet/send.ts'
export { followOffset, keyOf, scrollBy } from './view/timeline.ts'
export { activityScreen, click, agentLine, screenOf } from './view.ts'
export type { Hit } from './view.ts'

// What adapters/ import of the core, behind the one door
export { Activity, activityOf } from './history/activity.ts'
export { learn } from './pacing/estimate.ts'
export type { Capacities } from './pacing/estimate.ts'
export { harnessIdOf } from './pacing/host.ts'
export type { PaceContext } from './pacing/host.ts'
export { slim } from './history/log.ts'
export type { Tokens, Checkpoint } from './history/log.ts'
export { ACCOUNTS_FILE, KEY_FILE, paceFiles, FLEET_FILE, MACHINE_FLEET_FILE } from './paths.ts'
export type { PaceFiles } from './paths.ts'
export { appendSample, mergeSamples } from './pacing/quota.ts'
export { problemsText } from './schema.ts'
export type { Problem, Checked } from './schema.ts'
export { sealed } from './plan/seal.ts'
export { sealedSave } from './plan/sealedfile.ts'
export type { Loaded, Reader } from './plan/sealedfile.ts'
export { sendCommand } from './fleet/send.ts'
export { hookModeOf } from './fleet/spawn.ts'
export { runsOut } from './pacing/throttle.ts'
export { serverOfEnv, agentOptionOf, windowCommand } from './fleet/tmux.ts'
export { fleetLines } from './view.ts'
export { hostKeyOf, splitOf } from './view/viewspec.ts'
