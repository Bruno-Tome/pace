<!-- This roadmap is generated from .pace/plan.json and .pace/run.json by node scripts/plan.ts render: edit the plan, not this file. -->

# Clean core, clean surfaces: the audit's refactor

## Goal
pace keeps its behavior and gets cleaner: the core stays harness agnostic and every adapter reaches it through one narrow API and one Host port, the Claude mod is split by concern and runs on the shared run host and command bus, helpers live once, and no error is swallowed silently.

Done when:
- a boundary test fails on any import of core internals from adapters, hooks or bin outside core/api.ts, and passes with an empty baseline
- atomic write, lock, json read, feed write and the formatters each live in one module, with no copies
- the Claude run host and command path run on core's shared run host and command bus; hooks/register.tsx is split by concern and no file of core, hooks or adapters/claude is over 600 lines
- hosts are described by a registry, with no kind-or-host comparison chains outside it
- core/run.ts's advance and tool are transition tables, each transition tested
- every empty catch is gone or justified in a comment; dead policy fields are used or removed
- the other adapters compile and their suites pass unchanged, behind the same port
- scripts/goal-check.sh, npm run check and the boundary test all pass

Check: sh scripts/goal-check.sh && npm run check && node --test adapters/boundary.node-test.ts
Check timeout: 45m

## Rules for this run
- Red before green: each step starts with a test that fails for the reason the step fixes, and the commit message says so.
- Behavior does not change: every existing suite stays green after every step; a step that must change behavior says so in its title and the CHANGELOG.
- PACE_API stays 3 unless a step says otherwise; a change to it is a new ADR.
- Other hosts (Codex, pi, ACP, Hermes, Antigravity) get no new features; they only keep compiling and green behind the new port.
- One commit per step, never pushed.
- Prefer deleting code to adding it; a new module must remove at least as much as it adds.

### red-first

- [x] **A boundary test lists every import of core internals from adapters, hooks and bin**
      Red first: adapters/boundary.node-test.ts fails on any import of core/* other than core/api.ts, with a baseline file of today's violations that may only shrink. The baseline is the audit's first measurement.
### dedupe

- [x] **Atomic write, lock, json read and feed write live once**
      Today writeAtomically is defined 4 times, withLock and readJson twice, writeFeed twice, feed code in six places. Move them to one adapters/fsutil.ts (the Claude mod and the others import it), with a test for each; delete the copies.
### split

- [x] **hooks/register.tsx is split by concern** (parallel)
      Already built in the working tree by a fan-out agent as a pure move: hooks/register.tsx 2189 -> 300 lines (registration only), hooks/mod/ with state, logs, feed, draw, panes, samples (usage), runhost, tools, planpane, commands, each under 450 lines; testing/register-split.node-test.ts was red first. Per-module unit tests are not possible (engine modules need the engine), so the existing tests/claude world tests plus the structure test are the proof. This step verifies and commits it alone: npm run check, the engine suite (claude plugin test .; it has timed out under load, rerun before believing red) and the register-split test, then stage only hooks/register.tsx, hooks/mod/ and testing/register-split.node-test.ts.
- [x] **core/view.ts is split by view behind a registry** (parallel)
      Already built in the working tree by a fan-out agent: core/view.ts is a barrel, core/view/ holds shared, band, pane, plan, screen, fleet, activity and a VIEWS registry (all under 400 lines); tests/viewregistry.test.ts and testing/view-split.node-test.ts were red first. This step verifies and commits it alone: re-run the view tests (snapshot tests unchanged), npm run check, then stage only core/view.ts, core/view/, tests/viewregistry.test.ts and testing/view-split.node-test.ts (not hooks/ or ROADMAP.md). Commit message says it was red first.
### dedupe

- [x] **Duration, usd, clock and token formatters live once in core/format.ts**
      formatDuration, usd and formatUsd, clockAt and clockOf are repeated in quota, cache, alerts, rate and status. One module, one test table, the others import it.
### errors

- [x] **No empty catch hides a failure**
      Red first: a test counts empty catch blocks per file against a baseline that may only shrink. Recount first: the plan's 57 was measured before the register split, which spread hooks/register.tsx's catches over hooks/mod/*. Write the baseline against the files as they are now. Replace each with a handled, logged or justified one; leave a comment where ignoring is right.
## Steps

- [x] **A size test caps every file of core, hooks and adapters at 600 lines**
      Red first: a test lists each non-test file over 600 lines in core, hooks (including hooks/mod) and adapters against a baseline that may only shrink. There is no adapters/claude: the Claude mod is hooks/ and hooks/mod/, so the glob is core, hooks and adapters. With the splits landed the baseline starts with core/run.ts (961) alone; its split step lowers it, and the last step drops the file.
- [x] **The Node-only suite is green on the docs again**
      Red is today's failing tests: testing/names (.pace/plan.json is plan history: add it to what the test lets name Herdr, as the other plans are), testing/docs (fix the links in .agents/roadmap-1.0.md to the files as they sit now; take the author's name and home path out of .agents/feature-inventory.md:118), testing/planconvert (point the 87-step and 100-revision expectations at the archived .agents/roadmap-1.0.md, and have the ROADMAP.md check read what the file now is: rendered from .pace/plan.json). No behavior of pace changes, only tests and docs. The two ACP plan-file tests time out only under load: run them per file before calling them red. Done when node --test --test-concurrency=2 over testing, scripts, adapters and bin has no red outside those two.
- [x] **Review after the cheap cleanups** *(review)*
      Re-read the goal against the plan and the audit; reorder or split what the numbers say. Log it under Revisions.
- [x] **The Claude mod's feed composer is named publishFeed, not writeFeed**
      Red first: extend testing/format-once-style single-definition test (or add testing/helpers-once.node-test.ts) so that writeFeed, writeAtomically, withLock and readJson are each defined in one module (adapters/fsutil.ts, adapters/log.ts); it fails on hooks/mod/feed.ts, whose writeFeed($, snapshot, now) composes the Claude feed from a snapshot and writes it through the engine's $ (the engine cannot import Node's fs). Rename it publishFeed and say in a comment why it stays beside, not on, adapters/log.ts. Pure rename; the world tests stay green.
### port

- [x] **The Host port: what an adapter supplies, as one interface in core**
      Write ADR 0032 and core/hostport.ts: prompt, tick, probe, runCheck, toast, readUsage, guardPlan, each optional, a missing one meaning the feature is off. A contract test any host must pass, red first against the Claude mod. No host is moved yet.
- [x] **The Claude mod runs core's shared run host**
      Move the Claude run host out of hooks/mod/runhost.ts (448 lines, split from register.tsx) onto engineRunHost and the Host port; delete its private carry-out. The unattended-finish and plan-file tests stay green.
### commands

- [x] **One command bus: core/driver.ts parses and dispatches every /pace command**
      The Claude hook (hooks/mod/commands.ts) forwards the raw string and renders the result; the second parser goes. Red: a table test of every command against both paths showing today's drift.
### registry

- [x] **A host registry replaces the kind-or-host comparison chains**
      Descriptors as data: spawn mode map (merging hostModeOf and hookModeOf), effort support, quota source, capabilities. Red: a test that no file outside the registry compares a host kind to a string. Other hosts get descriptors only.
### state-machine

- [x] **core/run.ts: advance and tool become transition tables**
      A table of phase and event to next, each row tested; the 237-line advance and 105-line tool shrink to a lookup. Red: a test per row written before the move.
## Steps

- [x] **core/run.ts is split by concern and ends under 600 lines**
      The tables are in, but the file is 949 lines and the goal caps it at 600. Split it into a folder core/run/ made now, so the folders step does not move it twice: events.ts (EVENT_ROWS), tools.ts (TOOL_ROWS and its context), checks.ts (the Check and goal code) and the run's persistence and views (autoOfRun, runOfAuto, rearm); core/run.ts keeps step(), the types and the re-exports. Each module with its own tests where it has a seam, behavior unchanged, and the size baseline lowered to its end (when it is empty, delete testing/size.baseline.json).
### cleanup

- [x] **Dead fields are used or removed**
      policy.subagents.max and .model cap fan-out (red: a test that three parallel steps under max 2 start two), git.push either gains a second value or goes (ADR), feed retention in the README and in adapters/log.ts say the same thing.
### commands

- [x] **Hosts forward the raw /pace string: actionOf parses and routes it**
      Red first: a test that no host calls route(commandOf(...)) itself (six sites today: Codex, pi, Antigravity, Hermes, ACP and the Claude mod) and that command(args, host, ctx) gives the action and, for a start, a resume, a burst, an ignore, a status or a stop, what it comes to. route, Host, Surface, Drive and PaceAction move from core/api.ts into core/route.ts (api re-exports them) so core/driver.ts can import route without a cycle. The Claude mod's handlers keep what is Claude's (the first-run pane, the run file it keeps). It also takes the hosts' imports of core/command.ts (12) out of the boundary baseline.
### boundary

- [x] **core/api.ts is the only way in: hooks/**
      Move what hooks/ and hooks/mod/ still import from core internals behind core/api.ts, or into the port (55 entries of the boundary baseline today); each line leaves the baseline as it goes. api.ts stays under 600 lines (a re-export is one line, grouped by module); if it would not, it splits by area behind one door.
- [x] **core/api.ts is the only way in: bin/**
      The same for bin/ (31 entries).
- [x] **core/api.ts is the only way in: adapters/, and the baseline file goes**
      The same for adapters/ (80 entries: codex 22, pi 16, antigravity 7, mcp 3, hermes 2, acp 1, the rest in adapters/*.ts); the baseline reaches empty and its test drops the baseline file. Bump PACE_API only with an ADR.
## Steps

- [x] **core/ is grouped by concern in folders, with the layers held by a test**
      Red first: testing/core-layers.node-test.ts reads every import inside core/ and fails on (1) a core file outside a folder that is not a shared leaf (format, paths, schema, policy, prefs, hostport, api) or the one entry of a folder (run.ts beside run/, view.ts beside view/), (2) an import against the layers: leaves import nothing; quota/ and plan/ import only leaves; run/ and fleet/ sit on those; view/ on everything; no cycle between folders. Then git mv by folder, one commit each, imports fixed and nothing else changed: run/ (run-host, runfile, runstore, auto, ultra, checks, checkrun, waits, tools, driver, command, markers, joining the core/run/ pieces that exist), plan/ (plan, planfile, planread, planpatch, planconvert, seal, sealedfile), quota/ (quota, rate, throttle, gearing, gears, meter, estimate, spend, cache, onpace, alerts), fleet/ (fleet, fleetfile, board, boardtools, spawn, tmux, activity), host/ (host, hosts, account, log), view/ (gains chart, chips, timeline, viewspec, status). core/api.ts stays at the top as the only public door, with no index files. Rules: a folder over about 20 files is split again; the size and boundary tests stay green after each move (the baseline is empty by then, so a move that adds a violation fails at once); .agents/README.md's architecture list and the tests' import paths follow; PACE_API stays 3.
### deferred

- [x] **The other adapters still compile and pass behind the port**
      Codex, pi, ACP, Hermes and Antigravity: no features, only their suites and typecheck green behind the new layout, and a Host port each (ADR 0032, which only the Claude mod has so far): adapters/run-host.ts's nodeHostPort for pi, ACP and Hermes, Codex's own, and Antigravity's of what it has (its hook says a line and reads nothing else), each passing testing/host-port-contract.ts, red first, with featuresOf naming what is off for the members a host lacks (a stub per missing capability saying so). Anything that needed more than an import change is logged under Revisions as deferred.
## Steps

- [ ] **scripts/goal-check.sh proves this goal: size, catches, copies, boundary and registry**
      The script still checks the previous roadmap (Herdr left, ROADMAP.md, decide outside run). Red first: seed a violation of each new line and see it fail. Keep the suites, plugin validate and README check; drop the Herdr and roadmap lines that are history; add: no file over 600 lines with an empty size baseline, no empty-catch baseline left, one definition each of writeAtomically, withLock, readJson, writeFeed and the formatters, the boundary test with no baseline file, and no host-kind comparison outside the registry. Also: the Node-only step reruns a failing file once before it calls it red, as the engine suite already does: bin/pace-acp.node-test.ts ('a plan file that breaks mid-run is refused by name', 'a plan file in ACP, past its first read') fails about one run in four alone and at dd67b38, before this refactor, so it is a flake, not a regression.
- [ ] **Review after the structural work** *(review)*
      Check every Done when line against the code and the boundary test; add steps for what is left.
### docs

- [ ] **ADRs, README, CHANGELOG and the two skills say the new shape**
      ADR 0034 (the command bus: actionOf, goesToModel, startOf and resumeOf; the host registry core/hosts.ts; 0032 is the Host port and 0033 the policy fields, both written), the README's How it is built (core/run/, the layers, the one door), CHANGELOG Unreleased (the refactor in one entry: behavior unchanged but run.hosts, the README's feed retention and the timeline action's flag), the pace-modes and pace-plans skills (the plan's run.hosts limits the hosts a step's agent may name), then node scripts/readme.ts and node scripts/plan.ts --check.

## Later
- Bring on pace and warm mode to every host that reports cache tokens.
- Spawn support for ACP and Hermes.
- A doctor and uninstall script per host.
- A board wake for Codex.
- A version probe for each third-party format.

## Decisions (2026-11-26)
- Order: measure first (boundary test), cheap dedupe, then the port, then the moves, then the narrowing; the other hosts are deferred and only kept green.

## Revisions
- 2026-11-26 · Plan written from the code audit of 2026-11-26 (.agents/feature-inventory.md and the smells list).
- 2026-11-26 · Review against the goal found gaps: no step measures the 600-line cap (core/run.ts 961 lines, view.ts 1320, register.tsx 2189; the table step alone will not bring run.ts under 600) and scripts/goal-check.sh still checks the previous roadmap (Herdr, ROADMAP.md) without proving this goal's Done when lines. Adding the steps first; their dependencies follow in a second patch once they have ids. (added a-size-test-caps-every-file-of-core-hooks-and-ad, added core-run-ts-is-split-by-concern-and-ends-under-6, added scripts-goal-check-sh-proves-this-goal-size-catc)
- 2026-11-26 · Wire the three new steps in: review-a waits on the size test, narrow-api on the run.ts split, review-b on the goal script, so nothing is reviewed or narrowed before the 600-line cap and the goal check are in place. (edited run-table, edited core-run-ts-is-split-by-concern-and-ends-under-6, edited review-a, edited narrow-api, edited review-b)
- 2026-11-29 · Same review, patch corrected: split-register and split-view are one parallel group (splits), so they cannot need each other; both now need shared-fs only. Both splits are already built in the working tree by fan-out agents (hooks/register.tsx 2189 -> 300 with hooks/mod/*; core/view.ts -> barrel over core/view/), uncommitted and ahead of their needs; npm run check is green on it. Move them right after shared-fs so each commits alone (one commit per step) and drop their needs on review-a and on claude-run-host/command-bus. claude-run-host and command-bus now wait for split-register and work on hooks/mod/runhost.ts and hooks/mod/commands.ts. catch-audit and the size test wait for the splits so baselines are measured on the final files. adapters/claude does not exist (the Claude mod is hooks/ and hooks/mod/): the size test caps core, hooks and adapters; after the splits only core/run.ts (961) is over 600. (moved split-register, moved split-view, edited split-view, edited split-register, edited claude-run-host, edited command-bus, edited catch-audit, edited a-size-test-caps-every-file-of-core-hooks-and-ad)
- 2026-11-29 · The suite check (goal-check.sh, Node-only tests) failed at the review gate, and not for a flake alone: five Node-only tests are red on HEAD since the roadmap, plan and inventory commits (fe7d0f7, 8aabe24, cf6aeae), before this refactor's steps: testing/names (.pace/plan.json names Herdr in its own text), testing/docs (links in .agents/roadmap-1.0.md to files it no longer sits beside; .agents/feature-inventory.md:118 names the author and a home path), testing/planconvert (still expects ROADMAP.md to be the 87-step 1.0 roadmap, and a first line that is now 'generated from .pace/plan.json'). Plus two ACP plan-file tests that time out under load (the known load flake: pass per file). Review-a runs this check, so without a step for it every review stays red. Adding the step; review-a's need follows in a second patch once it has an id. (added the-node-only-suite-is-green-on-the-docs-again)
- 2026-11-29 · Second patch of the suite-check fix: the step 'the-node-only-suite-is-green-on-the-docs-again' now has an id, so review-a waits on it. review-a runs the suite check, which stays red on the docs tests until that step lands; without the need a review could start before it. (edited review-a)
- 2026-11-29 · The review's suite check failed again on one test, bin/pace-acp.node-test.ts 'a plan file that breaks mid-run is refused by name' (Step 1 already ticked instead of the refusal). Run alone it failed 2 of 3 times here, and a clean export of dd67b38 (before any step of this refactor) failed 1 of 4 on the same test: a pre-existing race, not something the refactor broke. Since the suite check stays red on it, the goal script's Node-only step must rerun a failing file once, like the engine suite; recorded in the goal-script step, where the script is rewritten anyway. (edited scripts-goal-check-sh-proves-this-goal-size-catc)
- 2026-11-29 · review-a, measured on the tree (steps 1-8 done): formatters once (core/format.ts), empty catches 0, adapters/fsutil.ts the one atomic write, lock and json read; core/view.ts and hooks/register.tsx under 600; only core/run.ts (961) is over the cap, covered by run-table then its split; boundary baseline 168 entries for narrow-api; 22 host-kind comparisons left in core, hooks, adapters and bin for host-registry. One gap against 'feed write lives in one module': writeFeed is defined twice, adapters/log.ts (atomic write of a feed) and hooks/mod/feed.ts (the Claude engine's composer, which builds the feed from a snapshot and writes it through the engine's $; it cannot import the Node helper). They are different things sharing a name, so the goal script's one-definition check would fail on a copy that is not one. Adding a small step to rename the hooks one (publishFeed) and note why it stays apart; the goal-check step waits for it in a second patch once it has an id. Order otherwise holds. (added the-claude-mod-s-feed-composer-is-named-publishf)
- 2026-11-29 · Second patch: the publishFeed step now has an id, so the goal-check step waits for it (its one-definition check of writeFeed is only true after the rename), alongside other-hosts. (edited scripts-goal-check-sh-proves-this-goal-size-catc)
- 2026-11-29 · You asked for a folder structure for core/ with clean-code rules. core/ is 56 flat files; the groups are visible in the names. It goes after narrow-api: until api.ts is the only way in, adapters import about 170 core paths and every move would rewrite the boundary baseline; after it, a move touches imports inside core/ only. other-hosts and the goal-check step wait for it in a second patch once it has an id. (added core-is-grouped-by-concern-in-folders-with-the-l)
- 2026-11-29 · Review against the goal, ROADMAP.md being the plan now: steps go in the order they are read, so the two needs I tried to patch in are already carried by the order. command-bus (under commands) comes before core/api.ts is the only way in, and core/ is grouped by concern in folders comes before The other adapters still compile and pass behind the port. No step added, dropped or moved; the host-port step is under way.
- 2026-11-29 · Review after 5 steps (the Host port, the Claude run host, the command bus, the host registry, the run tables; 15 of 23 done), measured on the tree: no file but core/run.ts (949) is over 600; the size, catch, host-comparison, helper-once and run-table tests hold; the boundary baseline has 166 entries (hooks 55, bin 31, adapters 80); no empty catch. Three changes. (1) core/api.ts is the only way in was one step over 166 imports: split into hooks/, bin/ and adapters/ (the last drops the baseline file), each commit lowering the baseline. (2) The command bus stopped short of its goal line: the validation and the words are shared (startOf, resumeOf), but every host still composes route(commandOf(args)) itself and the Claude mod forwards the raw string only in part; added Hosts forward the raw /pace string before the narrowing, with route moved out of api.ts into core/route.ts to avoid a cycle, which also clears 12 baseline lines. (3) The run.ts split now makes the core/run/ folder directly, so the later folders step moves nothing twice. Order otherwise holds; dead-fields, the folders step, other-hosts, the goal script, review-b and docs follow.
- 2026-11-29 · The dead-fields step, as measured: subagents.max and .model were not dead (clampGear holds the gear to them and the fan-out takes no more than it has), so the test of them passes from the start; the dead ones were run.hosts (read nowhere: now it limits the hosts a step's agent may name), git.push (one value only: kept, its dead branch removed) and the README's silence on how long a feed is kept. The ADR is 0033, so the docs step's is 0034.
- 2026-11-29 · The command-forwarding step, as built: a combined command(args, host, ctx) that also drives would be used by no host (each handles the actions that are its own, a pane, a tell, an approval, before it drives, and only then has what drive needs), so it was not written; a host forwards the raw text through actionOf(args, host) in core/api.ts (parse and route), goesToModel(args) says whether a command goes on to the model, and paceArgsOf is exported there. route did not need to leave core/api.ts for that, so core/route.ts is not made. A timeline action now says it is one (timeline: true), so the Claude mod no longer reads the command again. Six hosts stopped calling route(commandOf(...)); six lines left the boundary baseline.
- 2026-11-29 · Review after 5 steps (dead fields, hosts forwarding the raw string, the hooks and bin narrowing, and the run split before them; 20 of 26 done), measured on the tree: no file over 600 lines (largest 559, 512, 490), the size and catch baselines are gone, the helper, host-comparison, run-table and run-split tests hold, hooks/ and bin/ import only core/api.ts; the boundary baseline has 77 entries left, all in adapters/ (the top-level adapters 29, codex 22, pi 16, antigravity 7, mcp 3, hermes 2, acp 1); core/api.ts is 413 lines. Three changes to the steps still to come, no step added or dropped. (1) The folders step names where the files built since it was written go (hosts, hostport, driver, command, markers) and lets a folder's one entry sit beside it (run.ts beside run/, view.ts beside view/), with the 12-file limit raised to 20 because run/ already holds 6 pieces. (2) The other-hosts step was only 'compile and pass'; the goal says every adapter reaches the core through one Host port, and only the Claude mod has one: it now gives pi, ACP, Hermes, Codex and Antigravity a port each, through the contract test, with featuresOf naming what a host lacks. (3) The docs step names what the refactor added (the registry, actionOf, core/run/, the plan's run.hosts in the skills). Order holds: adapters narrowing, folders, other hosts, the goal script, the last review, docs.
