# 27. The meter and the driver, and runs driven by tools

Status: accepted, 2026-11-23. Supersedes the part of [12](0012-auto-mode.md) and [13](0013-ultra-pace.md) where the last
`PACE:` line of a turn moves the run. Builds on [3](0003-pure-core-thin-adapters.md), [18](0018-core-api-acp-ports.md) and
[22](0022-surfaces-not-harnesses.md).

## Context

A week of auto mode and ultra pace runs (on a prototype project, 2026-11-12 to 2026-11-16) went wrong wherever pace guessed
from the model's words or from the plan file's text:

- 105 reviews for "no progress", 38 of them while the run waited, 3 of which said `PACE: WAITING`;
- 21 plan turns on plans that already had their steps;
- a goal claimed in prose and never checked;
- two false locks after a branch checkout: pace read a change to the plan file it had not made as the model's;
- a Check killed at the engine's ten minutes, questions answered that were the user's, a plan file that was not there. The
  hardening plan fixed these in its group A; this decision carries the rules they taught into the core.

Two causes. The model never told pace what it did: a turn ended in prose, and pace read its last line (`markerOf`), the
plan's checkboxes and the handoff file. And the run's logic and the quota logic were one tangle: `core/throttle.ts` imports
`forModel` from `core/auto.ts`, `decide` reads the quotas, the cache and the resets itself, and five hosts each carry their own
copy of what to do with its answer.

## Decision

### Two modules, and one question between them

- **The meter** knows quotas: readings, windows, the rate, spend, the cache, estimates, alerts and the room. `core/quota`,
  `rate`, `spend`, `cache`, `estimate`, `alerts`, `model`, `throttle`, `gears`, and `meter` (the host-side recorder).
- **The driver** works a plan on the meter's room: auto mode, ultra pace, the run, the tools and the waits. `core/auto`,
  `ultra`, `run`, `tools`, `waits`.
- **Neither:** what both read or what shows them: `command`, `plan`, `prefs`, `host`, `log`, `view`, `chart`, `chips`, `fleet`,
  `activity`, `timeline`, `api`. They import neither module's insides.
- **The one question.** `roomOf(snapshot, model, run)` in `core/throttle.ts`, pure, answers: the headroom (push, cruise, ease,
  hold), the gear, how many subagents are allowed, a hold and its why (a quota gassed out, or a pacing hold, until when),
  the context's fill and the cache (what a handoff needs), and the pacing notes. `run` is only the person's two calls
  about the meter, `burst` and `ignore`, and the room applies them: a week the run ignores is in no field of the answer.
  The driver reads the meter through `roomOf` and through nothing else of it.
- **The seams are a test** (`testing/seams.node-test.ts`, reading every file's imports): the meter imports nothing from the
  driver; `core/` imports nothing from `hooks/`, `adapters/` or `bin/`; no host imports `core/run.ts`, `auto.ts`, `ultra.ts` or
  `tools.ts` except through `core/api.ts`, the one surface of [18](0018-core-api-acp-ports.md). A host's action switch names
  every `PaceAction` and ends in no catch-all, so a new command that a host does not carry is a type error there.

### The run is a state machine

`core/run.ts`, pure: `step(state, event, room)` returns `{ state, effects }`. Nothing in it reads a clock, a file or the
model's words.

- **State** (versioned, stored in prefs as an additive `run?` on `PaceAuto`): the mode and its phase, the current step, the turn
  under way and who started it, the one wait (its id, items and maximum), a block, the Check under way and the plan's
  revision it started on, reviews owed, the turns pace started and the turns in a row that moved nothing, a hold or pause with
  its why, and the fields `PaceAuto` already has (`burst`, `ignore`, `neverAnswer`, `reviewers`, …), which a transition keeps
  unless it changes them.
- **Events:** the six tools' calls; a start, a stop and a resume (`burst` and `ignore`, on and off, with them); a turn started
  (with its owner) and ended (with the pace calls it made, whether work is still running, and why it ended: an answer, an
  error, an interrupt); a wait's probe read, a wait that reached its maximum; the Check finished (pass, fail, timed out, could
  not start); a compaction; a timer pace set. `/pace status` is a query on the state, not an event.
- **Effects, as data, in the order they run:** send a prompt, start or kill the Check, poll a wait (arm or cancel its timer),
  tick a step in the plan file, store the state, toast. A host carries them out through one port, `RunHost` (send a prompt,
  spawn and kill the Check, probe a wait, write the plan, store the state, now, toast), by `runEffects(effects, host)`, which
  stores the state before it runs the first effect.

| Event | The state changes | Effects |
|---|---|---|
| start | resolves and checks the plan; the other mode's run stops first | send the first prompt (unless a turn is in flight), store, toast |
| stop | the run ends; a prompt not yet out is taken back | cancel timers and the Check, store, toast |
| resume | the plan is resolved again; turns allowed grow when the cap was hit | send the next prompt, store |
| `pace_step_done` | the step is ticked, progress counts, stalls reset | tick it in the plan file, store |
| `pace_replan` | a review is owed | store |
| `pace_room` | none | answers from `roomOf` |
| `pace_wait` | the wait replaces any set; its id is new | arm its probes and its maximum, store |
| `pace_block` | the run is parked on the task | store (no prompt while parked) |
| `pace_goal` | the Check is under way, on this plan revision | start the Check, store |
| turn ended, pace calls made | the turn is spent; no stall | send the next prompt unless a wait, a block, a hold or a user's turn forbids it |
| turn ended, none made | nudged once; then read as continue | send the nudge, then the next prompt |
| turn ended on an error | not a stall | send it again after a back-off |
| interrupt | the run pauses until resume | store, toast |
| wait cleared, or at its maximum | the wait ends, with what happened | send one prompt saying so, once no turn is under way |
| a wake of a wait that was replaced or cleared | none | none: dropped, by id |
| Check finished, pass on the plan's current revision, every step ticked | the run is done | store, toast |
| Check finished, a step changed since it started | the pass is stale: not done | start the Check again |
| Check finished, fail, timeout or could not start | a review is owed, with the output | send the review prompt |
| compaction | none | none: the run resumes from the state, and is never planned again |

**Rules the first group of the plan found, now the machine's, so every host has them:**

- A start resolves its plan (`resolvePlan`) and checks it (`planLacks`: auto mode needs a step left, ultra pace a goal), and is
  refused with what it needs. A word that is a keyword is never a plan (`command`).
- Starting one mode stops the other's run first, and says so. One prompt waits at a time; a stop or a replacing start takes
  it back. A start under a turn in flight sends nothing: the turn's end sends the next prompt.
- A resume resolves the plan again and says when it has gone or lost what the run needs.
- **Who started a turn is read, never guessed:** from `prompt.submit`'s `origin.kind` (`composer` is the user, `task-notification`,
  `scheduled-trigger`, a plugin). A turn the user typed is theirs: pace sends nothing until it ends, it counts against neither
  the turn cap nor the stall rule, and it lifts a block. A turn that ended on an API error is sent again after a back-off,
  never counted as a stall; an interrupt pauses.
- **Progress is a pace call, or the plan or the handoff file changing** — never the words of a reply. A turn with a wait set,
  or work still running, is no stall. A wake that comes while a turn is under way is held to its end.
- **A tick is pace's own:** pace ticks a step in the plan file itself, so a change it did not make is a lock to notice no
  longer, and nothing fires on a branch checkout. The check on ticked steps' first lines retires with it.

**Invariants**, held over seeded random sequences of events (`tests/run-invariants.test.ts`): at most one prompt in flight, and
none while a turn is under way, the run is parked or a wait is set; every wait ends by its maximum; a wake from a wait that
was replaced or cleared is dropped; the state is stored before its effects run and reads back equal; the run is done only on
a passing Check that started after the last step changed, with every step ticked; a field a transition did not change is kept.

### The six tools

Defined once in `core/tools.ts` (names, JSON Schema inputs, results, descriptions) and built from there by Claude Code, the MCP
server and pi. A result says what changed and what to do next; a refusal says why. Each returns at once. A call repeated
changes nothing, and several in one script apply in order.

| Tool | Input | Does |
|---|---|---|
| `pace_step_done` | `step` (its number or its first line; one that is ambiguous is refused), `evidence` | Ticks the step in the plan file. Refused for a step the plan does not have; for one already ticked it answers that it is done and changes nothing. |
| `pace_replan` | `why` | Owes a review. |
| `pace_room` | none | Answers from `roomOf`: the headroom, the gear, the subagents allowed, a hold, the context's fill, the notes. |
| `pace_wait` | `items` (one or more, below), `any` (default: all) | Sets the wait and returns its id; the session is woken with what happened. |
| `pace_block` | `task` (a task id), `why` | Parks the run on a task for the user, with no prompt sent while parked. |
| `pace_goal` | `summary` | Ultra pace: claims the goal. Pace runs the plan's Check detached and wakes the session with a pass, or with the failure's output and a review owed. |

Only the main loop's calls are answered: a subagent's pace call (`tool.call`'s `agentId` set) is refused with "report to the main
conversation", so two loops never move one run.

### Waits

- **Kinds, each with a maximum** (required, from 10 seconds to 24 hours; a wait with no way out is not one): a `process` id
  (gone: `ps -p`), a `pr`'s checks (`gh pr checks <n> --json bucket,name,state` through `$.process`: finished when no check is
  pending, and what failed is said), a `file` (there), a `time` (a duration), a `task`, a `subagent`, a `shell`. Processes and files
  are polled every 15 seconds, a PR's checks every 60; a task, a subagent and a shell are not polled: an event clears them.
- **No free-form command.** The probes are the ones pace builds from typed inputs (`core/waits.ts`: the command to run or the
  file to read, as data, and its reading parsed), never a string the model wrote. Pace runs outside the permission prompts, so
  a command it ran on the model's say would be a way around them; and a typed input cannot be quoted wrong.
- **Never blocks.** A wait returns at once with its id, because Claude Code's Code Mode stops a script at 10 minutes and a tool
  call from one errors at 10: a tool that waited would cut a script at the ceiling. The protocol says to wait with
  `pace_wait`, never a script's `sleep` or a polling loop.
- **One wait at a time.** A new `pace_wait` replaces the one set; the old one's wakes are dropped by id. It clears when all its
  items clear (or any, if asked). Pace wakes the session with what cleared or timed out, once the turn under way has ended,
  never on top of one. No review fires while a wait is set, and a fan-out's reports wake the integrate turn with no command.
- **What a turn clears.** A subagent's item clears on its `agent.report` (by `agentId`, any status). A task answered by
  human-in-the-loop, a subagent or a background shell finishing: Claude Code starts a turn for each (pace sees it in
  `prompt.submit` by its `origin`), and on that turn pace clears the wait and sends nothing of its own. Pace never calls
  `list_tasks`: it would take the answer from Claude.
- **Work still running at a turn's end.** A turn that ends with a script, a background shell, a subagent or a monitor running,
  or a cron set, is waiting on it: no nudge, no stall. The engine says what is running: the classic `Stop` hook's
  `background_tasks` and `session_crons`.

### The tools in Claude Code

- Registered with `$.tool.register` at `session.start` (it rejects before the session binds), in every session, as
  `mcp__pace__<tool>`; answered by `tool.call` hooks, ahead of the permission check, so pace's own tools never ask; pinned with a
  `tool.describe` hook (`isDeferred: false`) so they are listed from the first prompt, not behind ToolSearch. The engine has no
  unregister: with no run on, a call is refused with a plain message that says how to start one. A description is read to
  4096 characters, and carries the protocol: what to call when, with no path to look up.
- **The turn's end.** A turn that ended with no pace call is nudged once ("say what you did with a pace tool"), then read as
  continue. The `PACE:` markers still work as a fallback, mapped onto the same events (`NEXT` continue, `DONE` and `GOAL` the goal
  claimed, `BLOCKED` a block, `WAITING` a wait on "background work", `REPLAN` a replan), and are deprecated.
- **The Check** runs under `$.process.spawn`, on pace's own timer for the plan's `Check timeout:`, and dies with the module: a
  Check under way when it unloads is run again on resume, as is a stored wait armed again with what is left of its maximum
  (one past it times out at once), so no wake is lost to an unload. What wakes the session tells a pass, a failure, a timeout
  and a Check that could not start apart.

### The other hosts

One MCP server on stdio, `bin/pace-mcp.ts`, with the same six tools over `core/run.ts`; the protocol is written out as
`adapters/acp/` writes ACP's, with no dependency.

- **How it knows its session:** a key the host passes in its environment (`PACE_SESSION`).
- **Who wakes the session:** the host's own process. It reads the run's state at each turn's end and on a timer, and starts
  the turn a cleared wait asks for; the feed has one writer, the host. Where a host cannot start a turn (Codex's Stop hook
  within its budget), the wake is said at the next one.
- **ACP:** the proxy adds the server to `session/new`, `session/load` and `session/resume` (stdio form `{name, command, args,
  env}`). **Codex:** the same server; the install prints the `[mcp_servers.pace]` lines and never writes `~/.codex/config.toml`.
  **pi:** native, in its extension, from `core/tools.ts` (pi has no MCP). **Hermes:** the same server, the install printing
  the `mcp_servers` lines (never written): Hermes's plugin registers hooks and a command today, and one server is one contract
  to keep, where tools over the bridge would be a second.
- One contract suite (`testing/run-contract.ts`) holds the run's scenarios, written once against `RunHost`, and each host's
  adapter test runs it on its own port. The tools' contract is versioned with `PACE_API` (`core/api.ts`), changed only
  additively and pinned by a test.

## Consequences

- The model says what it did, and pace holds the run's state: a compaction, an interrupt or a task's answer resumes the run
  where it was; nothing plans a plan that has its steps again, and a branch checkout locks nothing.
- One implementation of the run, carried out by five hosts through one port: a rule is written once, and tested once against
  every host.
- Every Claude Code session lists six tools, whether or not a run is on: their descriptions cost tokens in each. A
  description is short and the protocol rides in a run's own prompts. If it shows in the cache or the prompt's size, the lever
  is to answer `tool.describe` with `isDeferred: true` while no run is on (a one-time change to the cached prefix at a run's
  start).
- A run stored by an older pace reads as a marker-driven one (`run?` is additive); the markers keep working until a later
  release drops them.
- The room is the meter's whole interface: a new quota rule changes `roomOf` and nothing in the driver.

## Open until their steps

- **Code Mode scripts and `background_tasks`.** Whether a running script is listed there is read in the step that handles it,
  by a red test. If it is not, the fallback chosen is recorded here, in a dated line below.
- **A session key for Codex and Hermes.** A config file names a server once, not a session: where the host gives the server
  no per-session value, the server finds its session from the host's process id, which the host's hook writes in its feed.
  Settled in each host's step.

## Amended

- 2026-11-23: the seams test is `testing/seams.node-test.ts`, not `tests/seams.test.ts`: a `*.test.ts` runs in the engine, which cannot
  read files, so the test that reads every file's imports is Node-only. `forModel` and `withoutIgnored` live in `core/quota.ts`.
- 2026-11-23: `roomOf`'s `run` is `{ burst, ignore, gear?: { bounds, ladder } }`, not `burst` and `ignore` alone: its `gear` and `subagents`
  fields need ultra pace's bounds (and a host's ladder). `gear` is the gear the headroom allows, the target; the climb to it, one
  notch after two decisions (`gearFor`), stays in the run's state. The meter's own are `holdOf`, `fillOf` and `pacingNote`, which
  `roomOf` returns and the driver used to carry.
- 2026-11-23: `core/gears.ts` (the ladders and `gearOf`) is neither the meter nor the driver: the room's `gear` and the driver's gear policy
  both read it. The policy (`gearFor`, `shiftGears`, `startGears`, `startingGear`, `spawnAllowed`, `subagentModelFor`, `mainModelFor`, `requestModel`,
  `isReviewer`, `gearText`, `notchName`) is the driver's, in `core/gearing.ts`; the meter keeps `roomOf`, `headroomOf`, `holdOf`, `fillOf`,
  `pacingNote` and `coldAt`.
- 2026-11-23: on pace mode and warm mode (`effortFor`, `upkeep`, `warmModeFor`) are neither the meter nor the driver: they read the meter's
  verdicts and need no plan, so they are in `core/onpace.ts`, not `core/auto.ts`; `runsOut`, the verdict they read, is the meter's.
- 2026-11-23: `statusText` (what `/pace status` says) is a view of the run, not the driver: `core/status.ts`. The driver builds a room's `run`
  with `roomRunOf(auto, gear?)` (`core/auto.ts`), the one place a run is mapped onto `RoomRun`; `decide` and `decideUltra` read `roomOf`'s fields and
  no other value of the meter, which `testing/seams.node-test.ts` holds (types are free).
- 2026-11-23: the tools' contract (`core/tools.ts`) and the waits (`core/waits.ts`) as built. A call is read by `callOf(name, input, agentId?)`,
  which answers `{ call }` or `{ result }`, a refusal that says why and that nothing was changed; a name pace has not, a subagent's call and input
  its schema refuses are each one. The schema is checked by pace's own small validator (the part of JSON Schema the tools use; an extra field is refused by
  name, so a typo is not dropped). `pace_wait`'s items are typed per kind, each with its `max` in seconds (10 to 86400): `process` `pid`, `pr` `pr` and an
  optional `repo` (`owner/name`), `file` `path`, `time` (its `max` is the duration), `task` `task`, `subagent` `agent`, `shell` `shell`; at most 8 items, and `any`
  (default all). `pace_step_done`'s `step` is a string or an integer: an integer is the step's number counting the ticked ones (1 is the first), a string its first line,
  whole or as its start, without regard to case or markdown; a line two steps share is refused as ambiguous, with their numbers. A probe is data (`probeOf`): `ps -p
  <pid>`, `gh pr checks <n> [--repo r] --json bucket,name,state` (the JSON is read, not the exit: gh exits 1 for a failed check and 8 for a pending one), a file to
  look for; a reading is `waiting`, `cleared` or `unreadable` (output that is no list of checks, an exit of ps other than 0 or 1), and the run decides what an unreadable
  probe means. A time ends by the clock, a task, a subagent and a shell by an event (`clearedBy`). `PACE_API` is 2: `tests/tools.test.ts` pins the six schemas as
  shipped at 2, equal while it is 2 and additive over them once it grows.
- 2026-11-23: `core/run.ts` as built for auto mode (ultra pace's phases come in their own step). `step(state, event, room)` stores the state before its effects
  whenever it changed. Every event carries `at`; a start and a resume carry `lacks` (what the plan lacks, which the host read), a tool event the plan's
  steps as they are, a turn's end `running` and `progressed` (the plan or handoff file changed), a wait's item its index and text. Effects: `store`, `send` (`clear`
  for a handoff), `tick`, `answer` (what the call answers the model), `arm`/`disarm` of the timers `hold`, `stall` and `retry`, `poll`/`unpoll` by wait id, `check`, `killCheck`, `toast`.
  A turn that ends having made no pace call and moved no file is nudged once (the first of two turns in a row), and the second waits, five minutes doubling to
  half an hour; a timer that fires after its cause is gone (a pause, a resume) is dropped; a wake holds to the turn's end. The state keeps `step` and `done`, which
  `/pace status` reads on every host in place of the plan only Claude Code reads today.
- 2026-11-23: a turn's owner is `ownerOf(origin, self)` (`core/run.ts`): `composer` and `bridge` are the user's, a plugin of pace's name is pace's, any other origin (a task's answer, a schedule, a peer, `unclassified`) neither;
  only pace's own turns are judged by the nudge and the stall rule. `turnEndOf` maps `turn.complete`'s reason. `recall` is the effect that takes back a queued prompt, on a stop and on a start that replaces a run; `burst` and `ignore` are events.
- 2026-11-23: ultra pace in `core/run.ts`. A start carries `ultra` (the goal and its Check as the host read them, the user's bounds, the first gear, and `phase` plan or work), and a start of one mode replaces the other's run, saying so. The state keeps `ultra: PaceUltra`
  (phase, `sinceReview`, `quietReviews`, `checkFails`, the gear and its streak, the fan-out), `due` (why a review is owed, with the Check's output), `ticked` (the last turn ticked a step) and `parallel`. A review comes every 5 work turns, on `pace_replan`, on a quiet turn
  past the nudge (carried by the stall wait) and on a Check that failed, timed out, could not start or passed with steps unticked; three reviews in a row with no new step, and three failed checks in a row, stop the run (it pauses, `resume` goes on). `pace_goal` starts the Check on the plan's revision
  (`tool` events carry `revision`); a pass is the goal reached only when its revision is the plan's current one and every step is ticked, else it is run again or a review is owed; with no Check, a first claim verifies and a second ends the run. The last prompt is the closing report. While the Check runs the
  run sends nothing. The gear is `gearFor` on the room's headroom, with `model` and `effort` from the turn's end; with the gear's fan-out and parallel steps ahead the effect `fanout` sends subagents out (`agents` and `report` events) and the integrate turn follows the last report. Found by the random sequences (`tests/run-invariants.test.ts`):
  a turn's end with no turn under way is ignored, not nudged; a retry timer fires only on a running run; a start recalls a closing prompt still in flight.
- 2026-11-23: `core/api.ts` re-exports the driver (`auto`, `ultra`, `gearing`, `onpace`, `run`, `tools`, `waits`) and holds `RunHost`, the port a host carries a step's effects out through (one method for each effect kind), and `runEffects(state, effects, host)`, which awaits each in order and stores the state at the `store` the step puts first.
  The seams test reads every host file (`hooks/`, `adapters/`, `bin/`): none imports one of those modules, `core/onpace.ts` included, but through `core/api.ts`. A host's action switch names every `PaceAction` kind and has no catch-all (pi's ends in a `never` check, which is a compile-time one): a kind added to the type fails `tsc` in all five hosts.
- 2026-11-23: the run's stored form is `PaceRun` (`types/index.d.ts`, which the plugin contract keeps self-contained: no import, so `PaceWaitItem` is defined there and `core/waits.ts` aliases it), under `PaceAuto.run`, read by `runOf` in `core/prefs.ts`
  (the wait kinds it accepts are its own list, `STORED_WAIT_KINDS`, a test holding it equal to `WAIT_KINDS`, as prefs may not import the driver). A wait keeps `at`, when it was set, so `rearm(run, now)` can arm each uncleared item with what is left of its maximum
  (the poll effect carries `indexes`, the items' positions in the wait), time out the ones past it as events (a time is over, not timed out), run a Check under way again and arm a hold again. `runner(host, room, from)` in `core/api.ts` is a host's one way in: it applies events one at a time, in order, and carries each step's effects out. `testing/run-contract.ts` holds
  the scenarios (`runContract(host, make)`), run in `tests/run-contract.test.ts` on a fake port and by each host's own test on its port. A step done is ticked in the plan before the model is told it is.
- 2026-11-23: the markers' fallback is `markerEvents(answer, { at, steps, mode, why?, revision? })` in `core/run.ts`: the last `PACE:` line (`markerOf`) mapped onto the events the tools would have made, then the turn's end, for every host that has no tools yet and after them. `NEXT` is a turn with progress, `DONE` the plan done in auto mode
  (the `done` event) and the goal claimed in ultra pace (`pace_goal`; `GOAL` too, which auto mode reads as `NEXT`), `BLOCKED` and a turn ended on a question `pace_block` (task `marker`), `WAITING` a turn ended with work running, `REPLAN` `pace_replan` in ultra pace (auto mode reads it as `NEXT`), no marker a turn with no pace call; an error or an interrupt is that, whatever was said. `pace_replan` keeps its reason for the review's prompt.
- 2026-11-23: `autoOfRun(run)` (`core/run.ts`) is the run as the views read it, a `PaceAuto` with `paused`, `heldUntil`, `waitingUntil` and `why` derived from the phase (a block shows as paused; a wait as waiting until its first maximum, or its last under `all`; turns with no progress as waiting until the stall timer) and the run riding along as `run`; `runOfAuto(auto)` lifts a stored run that has no state onto the machine
  (`PaceRun.until` keeps the wait it was in). So a host moves onto the run while the band, the timeline and `/pace status` read the same fields.
- 2026-11-23: Claude Code's host is `engineRunHost(engine, ports)` in `core/run-host.ts` (first `claudeRunHost` in `hooks/run-host.ts`) over a narrow `RunEngine` (clock, submit, clear, toast, file and process access, spawn), so it is tested with fakes: a prompt waits for the hook that asked to return and goes one at a time, a plan's step is ticked with `tickStep`, an armed timer or a probe or the Check coming back is an event through `dispatch`, a probe that cannot be read clears its item saying so, and a Check killed or replaced is silent when it ends.
- 2026-11-23: in Claude Code the commands are events on `runnerOf($)`, the run stored as the views' `PaceAuto` with the machine's state riding along; the engine refuses a hooks module that keeps `$` in a variable, so a host is built per call over a shared `HostState` and the toasts of a command's effects are muted (the command answers in its own words). `runOfAuto` takes the stored state only if the view fields still read what they did when it was stored: a change made since (another path, a person) wins. A start says what it stopped of the other mode and what the run does and costs; `burst` on ends a pacing hold, `ignore` on any hold; a resume under a fan-out integrates it; `runCheck` returns how the Check ended as data.
- 2026-11-23: a Check that passes on the plan as it stands (the revision it started on is the plan's current one) is the goal reached, whatever steps are left: the plan's own Check says the goal holds, as ultra pace always had it; the table's "every step ticked" is dropped. A pass for a plan that changed since is run again, as before.
- 2026-11-23: Claude Code's turns run on the machine. A turn's start is `turn.start` (owner: pace's if a prompt was in flight, else another's), its end `markerEvents` (the fallback) with `progressed`, `ticked` and `lock` read from the plan and handoff files; a command's prompts wait for its hook to return (`RunEngine.later`) and a turn's go at once; a turn hook holds until the Check is done. `PACE: BLOCKED` (and a question) end the run saying why, as the markers always meant;
  `pace_block` parks it. Work left running (`running`, from the markers' `WAITING`) and a fan-out are checked on after 15 minutes by the stall timer, whose firing first asks the engine which subagents are still at work. The closing report goes after the turn that claimed the goal (`closing`).
- 2026-11-23: `decideUltra` is gone: ultra pace's decisions are the machine's alone, `core/ultra.ts` keeping what it says to the model. The run keeps `done`, `total` and `step` (from the plan as each turn leaves it, and from `pace_step_done`), so `/pace status` can say where it is on a host that reads no plan file.
- 2026-11-23: in Claude Code the six tools are registered at `session.start` with `isDeferred: false` in the spec (no `tool.describe` hook), served by `tool.call` hooks on `mcp__pace__<name>`; a call is read by `callOf`, answered by the machine (`answer` effect), queued behind the one before it; a pace call proves its turn has begun.
- 2026-11-23: in Claude Code the run's events are applied one at a time (`runQueue`), each on the run as the last left it, and what moves the run reads it from the store (`storedAutoOf`): the atom a hook sees may be the copy it began with. A wait item cleared by a `task-notification` turn is quiet: the notification carries no task id, so every task and shell item of the wait clears, and the turn says so itself. A subagent's item clears on its `turn.complete`, by `agentId`, whatever it reports; a report heard before the wait is set clears it at once. `rearm` runs at load. Any turn that is not pace's lifts a block.
