# Working on pace

Guidelines for anyone changing pace, human or agent: how the code is laid out, what polished code looks like
here, and the guardrails every change goes through. Read this before writing code; [the playbook](playbook.md) is
the order of work that keeps to them. The user-facing description is
in the [README](../README.md).

## Guardrails

These are not optional. A change that skips one is not done.

1. **Red first.** No production code without a failing test that asks for it. See
   [Test-driven development](#test-driven-development-red-first).
2. **Green on every host.** Claude Code (`claude plugin test .`, `claude plugin validate .`, `npm run typecheck`, `npm run lint`), Node (the
   core suite and the Node-only tests) pass before a change is called
   done; the commands are under [Checks](#checks). Run them and read the output; never claim a result you did not
   see.
3. **Never weaken a test to get green.** Do not delete, skip, loosen or rewrite an assertion to fit the code.
   If a test is wrong, say why in the change and fix the test on its own, red first like any other change.
4. **Small and in scope.** Change what the task asks for. Note anything else you find; do not fix it on the way.
5. **The contract moves on purpose.** A change to `types/index.d.ts` or a stored shape is additive, documented
   in `CHANGELOG.md` under *Unreleased*, and read back safely from older data.
6. **Nothing in the transcript, nothing off the machine.** `/pace` answers in toasts and panes, never in the
   conversation. No telemetry: the only network call is the usage endpoint, and warm mode's one-word ping. A call
   on loopback to a harness's own server (Antigravity's, for its quotas) stays on the machine and is allowed
   ([ADR 0020](decisions/0020-antigravity-cli.md)). An account is a keyed hash of its email; no email is written.
7. **Ask before what can't be undone.** Commits, pushes, deleting files and anything that leaves the machine wait
   for the user.

## Test-driven development: red first

Every feature and every bug fix follows red, green, refactor, in that order.

1. **Red.** Write the test that shows the behavior you want, or that reproduces the bug as the user saw it. Run it
   and watch it fail.
   - It must fail **for the reason you expect**: the assertion that names the behavior, with the wrong value
     the bug produces. A failure from a typo, an import or a fixture that does not set up the case is not red
     yet. Fix the test until the failure message describes the bug.
   - A test that passes on the first run proves nothing. Either the behavior already exists or the test does
     not reach it. Find out which before going on.
2. **Green.** Make the smallest change in production code that turns the test green. Put the rule at the one
   layer that owns it (see [Architecture](#architecture)), not where the symptom shows.
3. **Refactor.** With the whole suite green, clean up the test and the code: names, duplication, comments. Run
   the suite again after.

Choosing the test:

- **A rule** (a level, a status, a budget, a merge) gets a unit test against the pure function that owns it:
  `tests/rate.test.ts`, `tests/spend.test.ts`, `tests/alerts.test.ts`, `tests/auto.test.ts`, and so on.
- **What the user sees** (the band, the pane, a toast, a command) gets an integration test through the engine
  with the fake world in `tests/claude/world.ts`: submit prompts, move the clock, measure a reading, mount the
  surface and read what was drawn. Tests that need the engine live in `tests/claude/`.
- **A host adapter's I/O** (the Codex hook, `bin/band.ts`, `bin/fleet.ts`) gets an end-to-end test on Node: run
  it in a scratch home and read what it wrote.
- **Where a test runs.** A `*.test.ts` runs on every host: Claude Code loads every one under the repo, so it
  imports only its own relative files and `claude-code/testing`, with the matchers `testing/expect.ts` has. A test
  that needs Node (files, processes) is a `*.node-test.ts`, which Claude Code does not load, and imports
  `testing/node.ts` itself.
- A bug that shows on screen usually wants both: the integration test that reproduces it, and a unit test that
  pins the rule.

Writing the test:

- Name it as a sentence about behavior: `a window over pace is not too fast once the prompting stops`.
- Use the fixed clock (`NOW`, `H`, `MIN`) and build the smallest data that makes the case. Comment the numbers
  that matter: `// 80% used with two thirds of the window gone: over pace`.
- Assert on what matters to the user or the caller, not on incidental formatting.

## Architecture

pace is a core of pure functions, host-agnostic, with a thin adapter for each host it runs under: Claude Code,
Codex, pi, Antigravity, Hermes and ACP agents, with tmux for the views they open. [hosts.md](hosts.md) is the spec for the hosts; the decisions
that shape them are in [decisions/](decisions/README.md) (views open in tmux, ADR 0026).

```
hooks/register.tsx  the Claude Code adapter: hooks, commands, state atoms, the shared store. The only module that
                    touches `$`.
hooks/usage.ts      Claude Code's usage readings: the usage endpoint's answer and ~/.claude.json
hooks/files.ts      the files pace writes in ~/.claude, shared with bin/viewer.ts
hooks/band-client.tsx the band's animation, on the client's frame clock
hooks/plan-client.tsx the timeline in a pane, on the client's frame clock
hooks/mod/state.ts  the Claude mod's module state, one object per concern (the register split)
hooks/mod/logs.ts   the mod's log reading and the debug lines
hooks/mod/feed.ts   the feed the mod writes and the events it listens to
hooks/mod/draw.tsx  the mod's drawing: the band, panes and the client modules they load
hooks/mod/panes.ts  opening and closing the mod's panes
hooks/mod/samples.ts the usage readings the mod takes and records
hooks/mod/runhost.ts the Claude run host: what a run's effects do in Claude Code
hooks/mod/tools.ts  the mod's tool handlers
hooks/mod/planpane.ts the plan pane's state and refresh
hooks/mod/commands.ts the /pace commands as the mod receives them
core/pacing/model.ts       the core's entry: rows, the rate against each quota, advice, the public snapshot
core/pacing/quota.ts       readings and windows, statuses, names
core/pacing/rate.ts        the prompting rate; bar and sparkline primitives
core/pacing/spend.ts       the shared spend; pacing in dollars an hour
core/pacing/cache.ts       the prompt cache's timer and the next prompt's cost
core/run/auto.ts        auto mode's prompts, protocol and questions (the decisions are core/run.ts's)
core/pacing/onpace.ts      on pace mode and warm mode: what to do about a heavy or cold context and a rate that runs a quota out
core/view/status.ts      what /pace status says about a run, in one line
core/run/markers.ts     the deprecated `PACE:` markers of a turn's answer, read as the events the tools would have made
core/run/           core/run.ts split by concern, which re-exports it: base.ts (constants, the idle run), goal.ts (the Checks), moves.ts (what a run does between events), toolrows.ts and eventrows.ts (the two transition tables), persist.ts (a run as the host keeps it); and route.ts (how a /pace command is routed on a host), hostkit.ts (what a host calls to draw a view and keep a cache warm), runner.ts (the run on a host: its port and its runner), which core/api.ts held before
core/format.ts      durations, dollars, token counts and clock times in words, once
core/run/hostport.ts    the Host port: what an adapter supplies (prompt, tick, probe, runCheck, toast, readUsage, guardPlan), each optional, and the features a missing one turns off (ADR 0032)
core/pacing/hosts.ts       the hosts as data: a row per host (how its permission setting reads, the argv that loosens or holds to asking, whether it takes a first prompt, its gear flags, a few facts adapters tested by name: a pane's aliases, the cache TTL, an MCP key's host, the command that names a provider, how Send work starts it); the lists of hosts and their types (PaceHost, PaceProvider, AgentHost, SendHost) are its keys; no file outside it compares a host to a word or lists three of them (a line that is one host's own logic says so with a host-word: comment, testing/hostwords.ts)
core/prefs.ts       preferences by reach: what the person sets for every session, what a session's own modes keep, and a mirror of the run for the views (the run itself is in run.json on a plan file: core/plan/runfile.ts)
core/run/driver.ts      a run's commands (`/pace auto`, `ultra`, `resume`, `off`, `burst`, `ignore`, `status`) for a host with none of its own: what to say, which events to give the run
core/pacing/throttle.ts    the meter's room: headroom, hold, context, notes (roomOf); the gear it allows within a run's bounds
core/pacing/gearing.ts     ultra pace's gear policy, the driver's: the climb after two decisions, subagent and model rules, reviewers
core/run/ultra.ts       ultra pace's words: its prompts, the gear note, the subagent's brief and its instructions (its decisions are core/run.ts's)
core/run/run-host.ts     the RunHost over a narrow engine: Claude Code's, and the Node hosts' by adapters/run-host.ts (its check runs in the folder it is given); verifiedOf reads a fleet task off the board and runs the step's check in its worktree
core/run.ts         the run as a state machine, step(state, event, room) → { state, effects }: auto mode's and ultra pace's rules, and a step for the fleet (effects assign, verify), pure
core/run/tools.ts       the seven tools a run is driven by, and beside them the seven of the board (the seventh, pace_spawn, asks for another agent): names, JSON Schema inputs, descriptions, how a call is read, a step named, the answers
core/run/waits.ts       what a run can wait on, as data: each kind's probe, its reading parsed, what clears it by an event; a wait on the board (a message, a task delegated, an agent) is read off a BoardReading (it carries each delegated task, for the check)
core/fleet/spawn.ts       whether an agent may be started, as a rule (canSpawn: the template, the approval and the harness's mode, the gear, an idle agent to reuse, the limits, the room, the child's mode; hostModeOf reads the harness's), and the pure builders of carrying one out: safe names, the worktree's folder and branch, the host's argv with the first prompt
core/schema.ts      strict validation of the JSON pace reads on the vendored TypeBox: every object closed, every fault named by its path, no coercion (ADR 0029)
core/plan/runfile.ts     the run file's schema (the plan it follows, each step by its id, the waits, the checks, a log of 500) and how a run maps onto it and back: the durable part, not a turn under way, and how the file follows a plan a person edited (`reseedRun`, `readRunFileOn`)
core/plan/planfile.ts    the plan file's schema (goal, checks, the run's policy, steps with their needs, groups, sub-steps and agents) and `planProblems`: what a schema cannot say
core/paths.ts       where pace's files are, by name: the plan, the run, the fleet and the note in a worktree's .pace/, the board in the git common directory, the machine's fleet (ADR 0030)
core/plan/planconvert.ts a Markdown plan as a plan file and back: the steps with their marks, groups and ticks, every line with no place listed, the seed run file, and the roadmap rendered from the plan and the run (ADR 0030)
core/plan/seal.ts        the seal on the files only pace writes: canonical JSON, a rev that only grows and a sum, and what a sum that does not match says (ADR 0030)
core/plan/sealedfile.ts  a sealed file loaded and saved through a port (a read, a write, a remove): what a refused file keeps as .prev, and the rev that goes up by one with each save; the Node store and every host's run file are this (ADR 0030)
core/plan/planread.ts    a plan read by its kind, for every host: the steps, the revision, the facts (goal, checks, what it lacks) and the ticks of a Markdown plan, or of a plan file with the run file beside it, the tick that writes either, a patch applied to a plan file and its run file, both or neither, and a plan file put back as a turn began when anything but pace changed it (`guardPlanText`) (ADR 0030)
core/plan/planpatch.ts   pace_replan's patch to a plan file: ops over the steps that are not done, by their ids, applied to a copy and read as a plan file is, taken or refused entire, with the revision it appends; pure (ADR 0030)
core/run/runstore.ts   a run kept in its run file and read back from it: what a save keeps of the file (the steps and their ticks), nothing written when nothing changed, a file that is refused never written over (ADR 0030)
core/run/checkrun.ts   a Check run as data: the argv or shell line, the folder inside the worktree, the environment it sees (the basics and the names it lists), the argv for a host that cannot clear its environment (ADR 0028)
core/plan/policy.ts     a plan file's policy read where the flags and defaults are: what a start takes (turns, models, who ends the run, burst, ignored weeks), what the run keeps to read as it goes, the gear held within it and the git note of a prompt (ADR 0030)
core/checks.ts      a Check as data, and `checkOf`: what a run owes its checks (start, stop, a stale pass, a fail's tail, parked, done), pure
core/fleet/fleetfile.ts   the fleet file's types and `mergeFleet`: the repo's layer can only tighten the machine's, and what it asked and was refused
core/fleet/board.ts       the board agents talk and hand work through: its shape, a strict read, and the pure transitions (say, delegate, claim, report, cancel; a spawn that will not start cancels a plan step's task), and the person on it (what agents asked them, their say and their task)
core/fleet/boardtools.ts  the board's seven tools as a session uses them (pace_spawn decides canSpawn on the board inside the update that registers the caller, through a SpawnSide the host gives): the caller registered on its first call, one call as one change of the board through a port a host gives, assignTool (a plan step handed to the fleet) with assignBrief, taskBack, the answers, the protocol text, the lint for keys, what a waiting session reads of the board, and when a message wakes it
core/pacing/alerts.ts      warnings, keyed so each is said once per window
core/api.ts         the one surface hosts call, the driver and RunHost/runEffects too (ADRs 0018, 0022): a host declares its surfaces and what it can do
                    to its agent; route() turns a /pace command into what it does there, stepOf() auto mode's
                    decision, warmStep() warm mode's, viewLines() any view for any surface
core/history/meter.ts       what a host meters (prompts, readings, spend, cache, context), into its session's feed; the feed
                    carries its whole quota's history in memory, every harness on the provider and account
core/history/log.ts         the history as an append-only log, a file a day per session (ADR 0024): its lines, read back,
                    feeds hydrated from it and written slim, the days kept
core/pacing/account.ts     an account as a keyed hash of its email (HMAC-SHA-256, plain TypeScript), numbered, labelled
core/pacing/gears.ts       ultra pace's ladders: each provider's models and thinking levels, lightest first, and a notch on one
core/command.ts     /pace's arguments as a command, read once for every host; its defaults and usage
core/pacing/estimate.ts    quotas a host is told nothing of, estimated from its spend: windows, capacities learned
core/pacing/host.ts        the feed every host writes (PaceFeed), and the fleet: one row per quota, provider and account
core/fleet/fleet.ts       the fleet's model: agents (from tmux's panes and the feeds, `liveAgentsOf`) joined to pace's and ql's feeds, by provider, repo and urgency, and where work goes
core/history/activity.ts    activity (ADR 0025): the log as hourly rows by provider, account, harness, repo and model, every
                    metric; an Activity kept like a History; a question as bins, groups and totals; its chips
core/history/dims.ts        what views slice by and how each value is named, for the fleet and activity alike
core/chips.ts       chips: one-of and any-of rows of choices, a click's toggle, the keyboard over them
core/view.ts        every drawing as lines of styled segments, the fleet's too
core/view/shared.ts the pieces every view draws with: segments, colours, quota rows, wrapping, columns
core/view/band.ts   the band
core/view/pane.ts   the charts pane and its layout
core/view/plan.ts   the plan's timeline
core/view/screen.ts the feed, the command bar, clicks and the screen as a whole
core/view/fleet.ts  the fleet view
core/view/activity.ts the activity view
core/view/registry.ts VIEWS: each view's name and drawing, by kind
core/view/chart.ts       braille burn-up charts
core/fleet/tmux.ts        tmux as data: the commands pace builds, the pane listing it parses, an agent's `@brnt_agent` option
core/view/viewspec.ts    the views /pace opens: the key each view's split carries (`@pace_view`) and where it goes
core/fleet/send.ts        Send work: the form, its keys, its screen, and the `tmux new-window` that starts the agent
core/readme.ts      the README as a typed document: validate and render (README.json to README.md)
core/plan.ts        the plan's checklist as steps on a timeline
core/view/timeline.ts    the plan timeline's animation as frames, shared by the pane and the sidebar
adapters/account.ts the account a Node adapter's session spends: pace's key made once, the email hashed, numbered
adapters/acp/       proxy.ts: pace between an ACP client and agent, the traffic as metered events, pure
adapters/mcp/       server.ts: the protocol over the seven tools and the board's seven (a board call is answered with no run on, through what the bin gives it); session.ts: who calls, read
                    from the environment; state.ts: the run file and inbox the server and the host's process share; disk.ts: those files on disk (bin/pace-mcp.ts runs it)
adapters/antigravity/ status.ts: GetUserStatus read into readings, the server found, pure; feed.ts: the hook's input
                    and the shared history, pure; server.ts: the server asked on loopback; hook.ts: the hook
adapters/hermes/    events.ts: Hermes's providers, windows and its two modes as hosts, pure; plugin/: the Hermes plugin
                    (Python) that hands its events to bin/pace-hermes.ts
adapters/log.ts     the log on disk for the Node hosts: appended, read on from where it was left, feeds read hydrated
adapters/fsutil.ts  atomic write (a temp file of the writer's own, an optional mode), lock and JSON read, once, for every Node adapter; the engine's one whole write is writeWhole in hooks/mod/feed.ts, the account files' names are core/paths.ts's. No file renames, moves, locks by an exclusive create or reads a JSON file by hand outside them, unless a line says why with an own-write:, own-lock: or own-read: comment (testing/copies.ts, run by scripts/goal-lines.ts)
                    and written slim, pruned by whole files
adapters/filestore.ts a file only pace writes, on disk: atomic write, strict read, the last good copy as .prev, and a file that fails refused (ADR 0030)
adapters/plan-guard.ts the plan file's guard on the persistent Node hosts (pi, ACP, Hermes): its text as a turn begins, moved when pace writes it itself, put back when the turn ends changed, and the refusal of a call that names it
adapters/fleet-store.ts the fleet file in its two layers, read off disk: the machine's and the repo's strictly, merged so the repo only tightens, a layer that fails named and not used, and no write at all (ADR 0031)
adapters/board-store.ts the board on disk, one per repo in its git common directory: an update under an O_EXCL lock (a stale one recovered), one pure transition, the rev compared as it is written, the file sealed with the last good one as .prev, a hand edit refused, the messages past the bound archived (ADR 0031)
adapters/board-port.ts the board for a Node host: the port its tools reach the board by (the store, in this process), where a folder is, and a board call answered for a session in a folder: the MCP server, pi and the bin Claude Code's engine runs for its writes; assignBoard asks the fleet for a plan step (ADR 0031)
adapters/board-wake.ts the idle poll that wakes a Node host's session for what is on the board: reads the board for the session, asks core's wakeOf, tells the session once when it is idle (pi, ACP, Hermes)
adapters/claude-mode.ts Claude Code's permission mode from the session's transcript, for a spawn: the last permissionMode of the main conversation in the end of the file (bin/pace-board.ts)
adapters/spawn.ts   carrying an approved spawn out through a SpawnPort (git worktree add, a tmux window with the host's argv, each an argv and never a shell string): the worktree, the window, the agent on the board with its pane; what failed marks the spawn failed and leaves the worktree
adapters/reap.ts    the machine's side of an agent ending: tmux's panes and git's word on a worktree put on the board through core's reap, the panes it names closed, a worktree removed only when clean and otherwise left with a task for the person; run by every Node host's board call (once in 15 seconds) and by the fleet view's read
adapters/plan-steps.ts the steps and revision of a plan as ACP and Hermes need them where a call cannot wait: the last reading of a plan by its kind, refreshed and stored in the order the calls came, kept when a plan file is briefly unreadable, with the plan state's ticks and why a read failed, and whether a refresh changed it
adapters/views.ts   a view opened where the core routed it, for the Node bridges
adapters/tmux.ts    a view in a tmux split, marked `@pace_view` and found again, for the Node hosts (core/fleet/tmux.ts builds the commands)
adapters/codex/     rollout.ts: Codex's rollout and hook input, pure; hook.ts: the hook that writes the feed;
                    run.ts: the run in a hook, one event at a time, carrying assign and verify; fixtures.ts: rollout lines for tests;
                    open.ts: /pace's views opened in a tmux split; pace.md and skill/: /prompts:pace and $pace
adapters/pi/        feed.ts: the quota a pi session spends and its feed, pure; commands.ts: pi's thinking levels,
                    pure; extension.ts: the pi extension that writes the feed, draws the band and runs /pace
bin/viewer.ts       the full-screen window, a Node process fed through a state file
bin/plan-viewer.ts  the plan's timeline as a tmux sidebar, fed through a file per session
bin/band.ts         the band, or a harness's charts (every live session of it together), live, in any terminal, from the feeds
bin/send.ts         Send work in a pane: the form (host, folder, task), asked once more, then a new tmux window running the agent on the task
bin/fleet.ts        the fleet full screen: every agent tmux runs, by provider, repo or urgency, drawn again only when something it shows changed
adapters/fleet.ts   what the fleet reads: tmux's panes each time, the feeds and ql's only when their files changed, a folder's branch once a minute
bin/activity.ts     activity full screen in any terminal, from the log: chips on top, the chart under them
bin/pace-hermes.ts  the Hermes bridge: the plugin's events in, the core run on them, replies and prompts out
bin/pace-acp.ts     pace as an ACP proxy: `pace-acp -- <agent>`; meters, answers /pace, runs auto mode
bin/pace-board.ts   the board's writes for Claude Code's engine, which can neither lock nor rename a file: one board call (or an assign) on stdin, one JSON line {ok, text} on stdout, answered through adapters/board-port.ts
bin/pace-mcp.ts     pace's fourteen tools (the run's seven, the board's seven) as an MCP server on stdio, for the hosts that cannot register tools (ACP agents, Codex, Hermes)
testing/            expect.ts: the matchers, host-neutral; node.ts and register.ts: the suite on node:test;
                    load.ts: feeds the size real use makes; budget.ts: a step held to a time budget; bridge.ts: a bridge run
                    for a Node test, waiting for the output the test expects;
                    fake-tmux.ts: a tmux of a Node test's own, on the PATH, that records its calls and lists the panes it made;
                    live.ts: a program run as in a terminal, its frames read and its keys sent
scripts/codex.ts    installs /prompts:pace and the pace skill into ~/.codex
scripts/plan.ts     plan files from the command line: `convert` writes .pace/plan.json and a seed .pace/run.json from a Markdown plan and lists what it could not convert, `render` writes the roadmap from the plan and the run, `--check` fails on a plan, a run file or a roadmap that is not right and on a Markdown plan that no longer converts
scripts/readme.ts   writes README.md from README.json; `--check` fails when it is stale
scripts/antigravity.ts installs the Antigravity plugin whose hooks run adapters/antigravity/hook.ts
scripts/hermes.ts   installs the Hermes plugin into ~/.hermes/plugins and enables it
scripts/pi.ts       installs the pi extension into ~/.pi/agent/extensions
types/index.d.ts    the public contract: stored shapes and `$.pace`
vendor/typebox/     TypeBox, the one library pace loads (ADR 0029): one bundled ES module, its declarations, its licence and VERSION (version, source, hashes)
```

### Rules

- **The meter never imports the driver.** Quotas, rate and room (`core/quota`, `rate`, `spend`, `cache`, `estimate`, `alerts`, `model`,
  `throttle`, `meter`) know nothing of auto mode, ultra pace or the run (`core/auto`, `ultra`, `gearing`, `run`, `tools`, `waits`), directly
  or through what they import: `testing/seams.node-test.ts` reads every file's imports and fails on it. [ADR 0027](decisions/0027-meter-driver-tools.md).
- **A host reaches the run, the plan, the fleet and the board through `core/api.ts`.** No file of `hooks/`, `adapters/`, `bin/` or the host installers of `scripts/` imports `core/run`, `auto`, `ultra`, `gearing`, `tools`, `waits`,
  `onpace`, `plan`, `planread`, `runstore`, `run-host`, `fleet` or `board` directly: it takes what it needs from the API, which exports them (additively), and the same test fails on an import that goes round it, in any spelling (`testing/imports.ts` reads `from`, `import()`, `require`, with or without the extension). Two stand outside, by name: test files, and the repo's own tools `scripts/plan.ts` and `scripts/readme.ts`.
- **The core is in folders, and the layers are held.** `core/` keeps its shared vocabulary flat (format, paths, schema, command, plan, checks, prefs, chips, readme), the door `api.ts` (which holds no code, only exports) and the entry of a folder beside it (`run.ts`, `view.ts`); the rest is in `pacing/`, `history/`, `plan/`, `view/`, `fleet/` and `run/`, from the bottom up. A file imports its own folder, the root and the layers below; `testing/core-layers.node-test.ts` fails on an import the other way that is not in `testing/core-layers.baseline.json`, which may only shrink (six today: `boardtools` and `tools` need each other, and the plan's readers use the run's tools).
- **A guard is a test of the tree, and a line that is its own says why.** scripts/goal-lines.ts (run by scripts/goal-check.sh, [ADR 0034](decisions/0034-command-bus-registry-guards.md)) fails on a host named in a branch or a list outside the registry, a rename, a lock or a JSON read by hand outside the fsutil helpers, money or time made into text outside core/format.ts, and an error dropped silently. A line that is the exception carries a comment with its reason, on it or the line above: `host-word:`, `own-write:`, `own-lock:`, `own-read:`, `own-format:` or `swallowed:`. A new baseline file instead of a fix is not an option: none is left.
- **A pure core and thin adapters.** `core/` is pure, and so are `hooks/usage.ts`, `adapters/codex/rollout.ts`,
  `adapters/pi/feed.ts` and `adapters/pi/commands.ts`. Of the rest, only `register.tsx` touches `$`; the hook, the bins and the
  scripts do the I/O around pure functions. In the core: values in, values out, no `$`, no
  I/O, no `Date.now()`. Time comes in as `now`, data as a `Snapshot`. This is what makes every rule testable in
  milliseconds.
- **Decisions, not actions.** Logic that would act returns what to do instead: `step(state, event, room)` in `run.ts` returns the
  next state and its effects (send a prompt, start the Check, poll a wait, tick a step, store, toast) as data, and a host carries them out. Keep new behavior in
  this shape.
- **One rule, one owner.** Each rule lives in exactly one function, and every surface reads it from there.
  `rateOf` in `model.ts` owns the rate level of a quota (idle, steady, brisk, burst, too fast); the band, status
  line, pane, alerts and auto mode all read its verdict. Fix a rule at its owner, never by patching one drawing.
- **Model, then view.** `model.ts` decides *what* is true; `view.ts` decides *how it looks*. The view gets styled
  segments (`Seg`, `Line`) with semantic colors (`error`, `warning`, `success`, `subtle`), never ANSI codes or
  rules of its own. The shell turns segments into elements, ANSI or text.
- **The shared store merges, never overwrites.** Parallel sessions share samples, prompts and spend. Every merge
  is order-free and only grows: a session's bucket keeps the larger of two copies, so no session undoes another's.
  Keep any new shared data to that pattern.
- **Read defensively, write strictly.** Stored and external data may be old, partial or malformed: drop what does
  not parse, never throw over it. What pace writes always matches the types.
- **A change to a stored file owes an ADR, and is additive.** The plan, run, fleet and board files, the prefs, the log and the
  feeds are read by sessions and versions that do not share a release. A change to one is written up in an ADR
  ([decisions/](decisions/README.md)), adds a field or a kind and removes or renames none, and data an older version wrote is
  read back as it was (a test holds it). A strict file (core/schema.ts) that cannot be read is refused and never written over.
- **Engine constraints.** A `$.state` atom must be read in the file that defines it, and `$` is followed across
  files only into `function` declarations. That is why the shell stays in `register.tsx`. Move logic out of it
  as pure functions; do not move `$` into the core.
- **History is a log; readers hydrate.** Each session appends what it saw itself to its day's file in the log;
  feeds carry live state only; a reader fills each feed's history in from the log with a `History` (core/history/log.ts,
  [ADR 0024](decisions/0024-append-only-log.md)). Nothing is copied from feed to feed, and a merge never sees two
  copies of one event as two.
- **Nothing is worked out twice.** Read paths run in many copies and often: read only what changed, work out only
  what changed, fold what is final once, draw only when what is shown changed. How, in
  [the playbook](playbook.md#4-never-work-anything-out-twice).
- **Units are fixed.** Timestamps are milliseconds. Window lengths, `emptyIn` and `resetIn` are seconds. Percents
  are 0–100. Say the unit in the name or the doc comment when it is not one of these.

## Polished code

Write code that reads like the code around it.

- **Module headers.** Every file opens with a comment saying what it holds and, for core modules, `Pure; times in
  ms.`
- **Doc comments say what, in plain words.** Every export gets a one-line `/** … */` that says what the value *is*
  or what the function *answers*, in the domain's words: `/** The quota the rate hurts most: the one that runs out
  soonest among equals */`. Explain *why* only where the code cannot: a tradeoff, a constraint, a bug it avoids.
- **The domain's vocabulary, everywhere.** Quota, reading, sample, window, reset, status, rate, budget, spend,
  gassed out. One name per concept, in code, tests, UI text and docs alike. Do not invent synonyms.
- **Small functions, early returns, no cleverness.** Prefer a named helper to a nested ternary. Prefer `const` and
  expressions. No dead code, no commented-out code, no speculative options.
- **Types carry the meaning.** Use the `Pace*` contract types at the edges and narrow unions (`RateLevel`,
  `Status`) over strings and booleans. Use `null` for "not known yet" and say so in the doc comment. Avoid `any`
  outside the engine boundary in `register.tsx`.
- **No new dependencies.** pace runs on the engine and Node's standard library: `package.json` lists dev tools only
  (`@types/node`, `typescript`, `oxlint`), never something pace loads. Adding a package needs a strong reason and
  the user's agreement. The one exception is TypeBox, vendored as a single file in `vendor/typebox/` with its version, licence and
  hash ([ADR 0029](decisions/0029-typebox.md)); `package.json` still lists dev tools only.
- **UI text is short and plain.** Sentence case, no jargon, numbers with their unit (`26 of 17%/h`, `out in
  1h04m`). Red and flashing are for the one thing that needs action now; everything else is calm.
- **Docs move with the code.** A change the user can see updates the README and the changelog in the same
  change.

## Checks

```
claude plugin test .                    # Claude Code: every *.test.ts, in the engine
claude plugin validate .
npm install                             # once: @types/node, TypeScript, oxlint (dev tools only)
npm run typecheck                       # tsc -p .: every .ts and .tsx the repo tracks, tests and scripts too, strict
npm run lint                            # oxlint (.oxlintrc.json): correctness and suspicious code, in under a second
node --import ./testing/register.ts --test tests/*.test.ts adapters/*/*.test.ts      # the core suite on Node
node --test testing/*.node-test.ts scripts/*.node-test.ts adapters/*.node-test.ts adapters/*/*.node-test.ts bin/*.node-test.ts  # Node-only
node scripts/readme.ts --check          # README.md is what README.json renders (edit README.json, then node scripts/readme.ts)
node scripts/plan.ts --check            # .pace/plan.json is valid, the run file is pace's, the roadmap rendered from them is current, and the repo's Markdown plans still convert
```

Node 23.6 or later runs these (it strips the types).

## Definition of done

- [ ] A test was written first and seen to fail for the right reason.
- [ ] `claude plugin test .` passes, with the new test among the passes.
- [ ] `claude plugin validate .` passes.
- [ ] `npm run typecheck` and `npm run lint` are clean.
- [ ] The core suite and the Node-only tests pass on Node.
- [ ] The README (edit `README.json` by section, then `node scripts/readme.ts`; `README.md` is generated) and `CHANGELOG.md` say what changed, if a user or another mod can see it.
- [ ] A change to a stored file (plan, run, fleet, board, prefs, log, feeds) has its ADR, is additive, and a test reads old data back.
- [ ] The diff holds only what the task asked for.