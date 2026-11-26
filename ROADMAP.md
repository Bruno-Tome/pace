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

- [ ] **A boundary test lists every import of core internals from adapters, hooks and bin**
      Red first: adapters/boundary.node-test.ts fails on any import of core/* other than core/api.ts, with a baseline file of today's violations that may only shrink. The baseline is the audit's first measurement.
### dedupe

- [ ] **Atomic write, lock, json read and feed write live once**
      Today writeAtomically is defined 4 times, withLock and readJson twice, writeFeed twice, feed code in six places. Move them to one adapters/fsutil.ts (the Claude mod and the others import it), with a test for each; delete the copies.
- [ ] **Duration, usd, clock and token formatters live once in core/format.ts**
      formatDuration, usd and formatUsd, clockAt and clockOf are repeated in quota, cache, alerts, rate and status. One module, one test table, the others import it.
### errors

- [ ] **No empty catch hides a failure**
      Red first: a test counts empty catch blocks per file against a baseline that may only shrink (57 today, 35 in hooks/register.tsx). Replace each with a handled, logged or justified one; leave a comment where ignoring is right.
## Steps

- [ ] **A size test caps every file of core, hooks and adapters/claude at 600 lines**
      Red first: a test lists each non-test file over 600 lines in core, hooks and adapters/claude against a baseline that may only shrink (hooks/register.tsx 2189, core/view.ts 1320, core/run.ts 961 today). The splits lower the baseline as they land; the last step drops the file.
- [ ] **Review after the cheap cleanups** *(review)*
      Re-read the goal against the plan and the audit; reorder or split what the numbers say. Log it under Revisions.
### port

- [ ] **The Host port: what an adapter supplies, as one interface in core**
      Write ADR 0032 and core/hostport.ts: prompt, tick, probe, runCheck, toast, readUsage, guardPlan, each optional, a missing one meaning the feature is off. A contract test any host must pass, red first against the Claude mod. No host is moved yet.
- [ ] **The Claude mod runs core's shared run host**
      Move the Claude run host out of hooks/register.tsx onto engineRunHost and the Host port; delete its private carry-out. The unattended-finish and plan-file tests stay green.
### commands

- [ ] **One command bus: core/driver.ts parses and dispatches every /pace command**
      The Claude hook forwards the raw string and renders the result; the second parser goes. Red: a table test of every command against both paths showing today's drift.
### split

- [ ] **hooks/register.tsx is split by concern** (parallel)
      usage, run host glue, panes, commands, tools, notifications, each a module with its own test; the file keeps only registration. Under 600 lines each.
- [ ] **core/view.ts is split by view behind a registry** (parallel)
      band, fleet, activity and plan each their own module and a view registry; under 600 lines each. The snapshot tests do not change.
### registry

- [ ] **A host registry replaces the kind-or-host comparison chains**
      Descriptors as data: spawn mode map (merging hostModeOf and hookModeOf), effort support, quota source, capabilities. Red: a test that no file outside the registry compares a host kind to a string. Other hosts get descriptors only.
### state-machine

- [ ] **core/run.ts: advance and tool become transition tables**
      A table of phase and event to next, each row tested; the 237-line advance and 105-line tool shrink to a lookup. Red: a test per row written before the move.
## Steps

- [ ] **core/run.ts is split by concern and ends under 600 lines**
      The tables shrink advance and tool, but the file is 961 lines and the goal caps it at 600. Split what is left (phases, checks and goal, tools, persistence) into modules with their own tests, behavior unchanged, and lower the size baseline.
### cleanup

- [ ] **Dead fields are used or removed**
      policy.subagents.max and .model cap fan-out (red: a test that three parallel steps under max 2 start two), git.push either gains a second value or goes (ADR), feed retention in the README and in adapters/log.ts say the same thing.
### boundary

- [ ] **core/api.ts is the only way in**
      Move what adapters still import from core internals behind core/api.ts, or into the port; the boundary baseline reaches empty and its test drops the baseline file. Bump PACE_API only with an ADR.
### deferred

- [ ] **The other adapters still compile and pass behind the port**
      Codex, pi, ACP, Hermes and Antigravity: no features, only their suites and typecheck green, and a stub per missing capability saying so. Anything that needed more than an import change is logged under Revisions as deferred.
## Steps

- [ ] **scripts/goal-check.sh proves this goal: size, catches, copies, boundary and registry**
      The script still checks the previous roadmap (Herdr left, ROADMAP.md, decide outside run). Red first: seed a violation of each new line and see it fail. Keep the suites, plugin validate and README check; drop the Herdr and roadmap lines that are history; add: no file over 600 lines with an empty size baseline, no empty-catch baseline left, one definition each of writeAtomically, withLock, readJson, writeFeed and the formatters, the boundary test with no baseline file, and no host-kind comparison outside the registry.
- [ ] **Review after the structural work** *(review)*
      Check every Done when line against the code and the boundary test; add steps for what is left.
### docs

- [ ] **ADRs, README, CHANGELOG and the two skills say the new shape**
      ADR 0032 (the Host port) and 0033 (the command bus, the registry), the README's How it is built, CHANGELOG Unreleased, the pace-modes and pace-plans skills, then node scripts/readme.ts.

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
