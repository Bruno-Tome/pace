# Roadmap: pace runs on four typed files and the tools it owns: checks, the plan, the fleet and the board

Run with auto mode from a worktree of the main checkout (branch `data-as-json`): `/pace auto PLAN-DATA.md 300`
(`/pace ultra PLAN-DATA.md 300` ends on the Check below; resume with `/pace auto resume`). The plan before this one is
`ROADMAP.md` (87 steps, done). The release items (live trials, a model ladder, CI, `ql`, 1.0.0, the band's setting) are in
`PLAN-1.0.md` and stay there. The design this plan builds is `.agents/drafts/plan-json.md`.

## Goal

pace owns what "done" means and keeps its state in four strict files, validated by one schema library: the Check is data pace runs
(a tool, `pace_check`, and pace ends the run on its own pass), the plan is `.pace/plan.json` with the run's policy, its steps, sub-steps
and parallel groups, the run's memory is `.pace/run.json`, the fleet's roster and limits are a file, and agents talk, delegate and start
agents through a board shared by every worktree of a repo.

Done when:
- A Check is data in the plan (an argv or a shell line, a timeout, what counts as a pass, what it gates, when it runs); `pace_check` runs one at once-return
  and wakes the session with the verdict; with `run.finish: 'pace'` (the default) pace starts the goal checks when the last step is ticked and ends the
  run on a pass at the current plan revision, with no model claiming it; `pace_goal` means "run every goal check now"; today's `Check:` line still works
- TypeBox is the one validator, vendored (an ADR amends "no new dependencies"), loads in Claude Code's engine and in Node, and validates `plan.json`, `run.json`,
  `fleet.json`, `board.json` and the tools' inputs; every schema is strict (an unknown key, a wrong type, a missing key, a broken reference is an error that names its path)
- `.pace/plan.json` (what, and how the run may do it) and `.pace/run.json` (where it stands) are read and written in the worktree; a tick goes to `run.json`, never the plan;
  the plan changes by a person or by the model only through `pace_replan` with a validated patch; sub-steps are ticked by `pace_step_done(step, substep, evidence)`;
  a Markdown plan converts to JSON, round-trips, and still runs for a release; a Markdown roadmap is rendered from the two files
- `fleet.json` exists in two layers (the machine's and the repo's) and the repo's can only tighten the machine's, by a property test over random pairs
- `board.json` is one per repo (the git common directory), shared by every worktree, written only by pace under a lock, and its invariants hold over seeded random sequences
  and over two real processes writing at once; agents say, delegate, claim, report and ask for agents through tools; the human can message and task agents
- A spawn follows the harness (a harness on auto approves, one that asks asks), never starts an agent looser than its parent, and obeys the limits; a plan step can go to the fleet
- The fleet view shows each agent's run and task; the docs, the README (as JSON), the CHANGELOG and the ADRs say all of it; `PACE_API` changed only additively, pinned by a test

Check: `sh scripts/goal-data-check.sh`
Check timeout: 10m (the Check runs in about 3 minutes on this machine)

## Rules for this run

- **Where:** the worktree `../pace-data` on branch `data-as-json` only. The driving pace is `main`'s, merged and with the `pace_*` tools; it loads from the live checkout, so
  nothing done here reaches it until the user merges. Never edit the live checkout, `~/.claude`, `~/.config` or `~/.local/state`: tests use a scratch home.
- **Authorised:** a commit on `data-as-json` after each green step, one concern a commit. Never push, merge, open a PR, tag, or delete a branch or the worktree.
- **The guardrails:** [.agents/README.md](.agents/README.md) and [.agents/playbook.md](.agents/playbook.md): red first, green on every host, never weaken a test, the
  contract moves additively and says so in CHANGELOG.md. A test that has to change says why in its commit.
- **No new runtime dependency but TypeBox**, vendored under `vendor/typebox/` with its version, licence and hash; `package.json` keeps dev tools only. Nothing off the machine.
- **Seams:** `core/` imports no host, adapter or bin; no host imports the run, auto, ultra, tools, plan, fleet or board modules except through `core/api.ts` (`testing/seams.node-test.ts`
  grows to say it).
- **Markdown plans keep working** for a release: every step must leave `ROADMAP.md` and `PLAN-1.0.md` readable and runnable, and the existing suites green.
- **Pace's files are pace's:** `run.json` and the board are written only by pace; a hand edit is refused and the last good file kept.
- **No real agent is started by a test in a suite.** Spawning is tested on a fake port. A live trial (a step marked *(you)*) is run by the agent itself on a toy folder through the real CLI, as the user asked on 2026-11-24 in answer to task #1: a scratch repo, `claude --plugin-dir ../pace-data --model haiku` in a tmux of its own (`tmux -L`, started with `env -u TMUX_PANE`), a turn cap, and every shell command approved one at a time against a strict allowlist; what it saw goes under Revisions.
- **The user:** a step marked *(you)* is handed over with `pace_block` (a task for the user) and the run goes on with the rest. A decision only the user can make is a task too.
- **Ticking:** change `[ ]` to `[x]` only; never reword a ticked step's first line. A step marked *(review)* ends with a test for each defect it found, or a Revisions line saying none.
- **The engine suite** (`claude plugin test .`) is run twice before a red is believed (it has failed once under load with every test passing); never two suites at once.
- **Parallel steps** (marked `(parallel)`) touch only their own files; the main thread commits.

## Decisions taken for this run (the user's, 2026-11-24)

- **TypeBox** validates every JSON; schemas are strict; the Check, the plan and the tools share its JSON Schema.
- **The plan changes only through a tool** (`pace_replan`); a model's direct edit of `.pace/plan.json` is refused where the host can and detected where it cannot.
- **`run.json` lives in the worktree, in a `.pace/` folder with all of pace's files** for the run: `plan.json`, `run.json`, `fleet.json` (the repo's layer), `handoff.md`.
- **The board is one per repo**, in the git common directory (`<git-common-dir>/pace/board.json`), so every worktree of a repo shares it and two repos never do; whatever should be
  shared is shared by default (the board, its archive), whatever is one run's is not (`run.json`).
- **Spawn follows the harness's own mode:** a harness on auto approves a spawn, one that asks asks; `unknown` asks. A spawned agent is never looser than its parent. (My reading of
  "it should follow the config of the harness"; `fleet.json` may only make it stricter.)
- **The repo's fleet file can only tighten the machine's**, by a pure merge (the way is in the step): numbers take the lower, allow-lists intersect, deny-lists union, the repo defines no host.
- **Agents may start agents** (`spawnDepth` default 1: a spawned agent cannot spawn); raised in `fleet.json`. (My reading of "yes".)
- **Sub-steps** are ticked by `pace_step_done(step, substep, evidence)`. **A human channel** is on the board. **`run.finish: 'pace'`** is the default, and a check may be a shell line or an argv.
- **Order:** checks first, then the plan as data, then the fleet file and the board without spawning, then spawning and the live trial.

## Steps

### A. Checks are pace's, and the stop is pace's

- [x] **ADR 0028: checks are data, and pace decides when the run stops.**
      No code. `.agents/decisions/0028-checks-first-class.md`: why a Check is a structured, versioned thing pace runs
      (not a script
  the model runs and judges), the four results (`pass`, `fail`, `timeout`, `unstarted`), `run.finish`, why `pace_check` returns at once, what a stale pass is. Index it in
  `.agents/decisions/README.md`.
- [x] **`checkOf`: what a run owes its checks.**
      `core/checks.ts`, pure: the `Check` type (an argv or a shell line, `cwd`, `timeoutMinutes` up to 60, `env`
      names, `pass` as an exit and an optional
  word, `gate`: goal, step or none, `when`: last-step, each-step, review or manual, `retries` up to 3) and `checkOf(checks, state, now)` returning what is owed: start these, a pass gone stale
  (a step ticked or the plan revised since), done, a fail with its tail, parked after `checkFailLimit`. Red: one test per case, with the clock fixed; a pass at an older revision is not a
  pass; a timeout is not a fail; a check that could not start is told apart.
- [x] **Today's `Check:` line is one check.**
      `checksOf(markdown)` in `core/plan.ts` reads `Check:` and `Check timeout:` into one shell check with `gate:
      'goal'`, `when: 'last-step'`; `PaceRun` gains an additive
  `checks?` (last result, running, runs, fails), read back strictly and older runs read as none. `core/run.ts` asks `checkOf` instead of its own check state; `tests/run-invariants.test.ts`
  and the existing autopilot and ultrapilot suites stay green unchanged.
- [x] **`run.finish: 'pace'`.**
      When the last step is ticked (a `pace_step_done`, or a plan tick), pace starts every `last-step` goal check on
      its own timer and ends the run on a pass at the current
  revision, with the closing prompt as today; a fail goes to the next prompt with the output's tail and the run goes on; `checkFailLimit` fails in a row park it; a step ticked after a pass makes
  it stale and it runs again. `pace_goal` means "run every goal check now". `'model'` keeps today's behavior, and until `plan.json` exists `finish` is a start option kept in the run's prefs (default `'pace'`); the existing autopilot and ultrapilot suites that expect the model's `pace_goal` start with `finish: 'model'`, and each such change says why in its commit. Red: scenarios in `testing/run-contract.ts` (the last tick starts the Check with no
  `pace_goal`; a stale pass; a fail then a pass), run against every host's adapter.
- [x] **`pace_check`.**
      The seventh tool in `core/tools.ts`, additive to `PACE_API` and pinned: `pace_check(check?)` spawns the check
      detached on pace's timer, returns at once with a run id, and wakes
  the session with the verdict, the exit, the duration and the output's tail once the turn under way has ended; a second call while one runs answers with the one under way; a repeat with
  nothing changed since the last pass answers with that pass. A wait item kind `check` in `pace_wait`. Claude Code, the MCP server and pi build it from `core/tools.ts`; the contract suite passes on every host.
- [x] **The checks are seen.**
      `/pace status`, the plan's timeline and the closing report say each check's last result and what is running;
      `/pace auto` and `/pace ultra`'s answers name every check they will run
  (the existing rule, now for all of them). Red in the driver, ACP, pi and Claude suites.
- [x] **Docs for group A.**
      `README.json` (the seven tools, `pace_check`, the Check as data, who ends an ultra run), `.agents/ultra-pace.md` (the goal check section: pace starts it on the last tick,
      `pace_goal` means "run it now"), `CHANGELOG.md` *Unreleased* (a titled entry for each of the five steps since ADR 0028, and the summary's line), then `node scripts/readme.ts`
  and every check under *Checks*. Steps that follow add their own lines; the last docs step reads them all once more rather than writing them all.
- [x] **A live run ends on pace's own pass** *(you)*. (Handed over 2026-11-24 as task #1 in the user's task list; the run goes on without it. It needs this branch's pace loaded, e.g. `claude --plugin-dir ../pace-data`, since the driving pace is main's.)
      In a scratch repo, a three-step plan with a `Check:` line: `/pace ultra plan.md 50`. Expected: the last tick
      starts the Check by itself, no `pace_goal`
  from the model, the run ends on the pass; try `pace_check` once by hand. Say what you saw in the log.
- [x] **Review after group A** *(review)*.
      Is the goal still the right one, does every *Done when* line still have a step; log it under Revisions.

### B. TypeBox, and the plan as data

- [x] **ADR 0029: TypeBox is the one validator.**
      No code. `.agents/decisions/0029-typebox.md`: why it (schemas are JSON Schema, which the tools already speak;
      strict by `additionalProperties: false`; inferred types),
  the exception it makes to "no new dependencies" (one vendored file, its version, licence and hash recorded), what was weighed (Zod, Valibot, a hand-written one). Amend the rule in `.agents/README.md`.
- [x] **TypeBox vendored, and loaded in the engine.**
      `vendor/typebox/` (the current release, bundled to one ES module with no Node API; version, licence and sha256
      in `vendor/typebox/VERSION`), imported by a test
  that runs in `claude plugin test .` and one on Node; `tsc` and `oxlint` cover or ignore it on purpose; the README's requirements say the plugin still needs no `npm install`. If the engine cannot load it, stop:
  log what failed and hand the user a task (`pace_block`), do not work around it.
- [x] **`core/schema.ts`: strict, with paths.**
      `strict(schema)` closes every object, recursively; `validate(schema, value)` returns the value or `[{ path,
      message }]`; `readStrict(schema, text)` parses and validates;
  no coercion, no defaults, no clamping. Red: an unknown key, a wrong type, a missing key, an extra array item, a number out of range, each failing with its path; a test that walks every exported schema
  in `core/` and fails any object left open.
- [x] **`core/planfile.ts`: the plan.**
      The `Plan` schema (goal, `checks`, `run` policy, rules, `neverAnswer`, steps with `needs`, `parallel`,
      sub-steps, `agent` as `{ where, use, ... }`, `verify`, `owner`, `kind`, later, decisions, revisions) and
  `planProblems(plan)` for what a schema cannot say: unique ids across steps and sub-steps; a `needs` names an earlier step (so no cycle can be written); a parallel group's members do not need one another;
  an `owner: 'user'` step has no agent; `subagents.allowed: false` forbids a subagent step; `floor ≤ main ≤ ceiling` on the ladder; an ultra plan has a goal check; every `verify` and `use` exists. One red test per rule, naming its path.
- [x] **`core/runfile.ts`: the run's memory.**
      The `RunFile` schema: the plan's path, sha256 and revision, a lease, the mode and phase, the turns, each step's
      state, sub-steps, attempts, who finished it and how, the waits, the block, the hold,
  the checks' state, the reviews, the gear, the sessions, a log bounded at 500; the durable part of `PaceRun` maps onto it and back (what is volatile, a turn under way or an armed timer, stays in memory and is rebuilt as `rearm` does). Rules: the keys are
  exactly the plan's step ids; the run is `done` only on passing goal checks at the current revision with every step done or skipped. Red: a round trip equal, on the seeded sequences of `tests/run-invariants.test.ts`.
- [x] **ADR 0030: four files, one truth per fact.**
      No code. `.agents/decisions/0030-pace-files.md`: the plan says what, the run what stands, the fleet who may be
      started, the board who is doing what; only `run.json` says a step is done; where each lives and why. It also says how a hand edit of `run.json` or the board is told, valid or not: each carries a `rev` that only grows and a `sum` (the sha256 of its canonical JSON without `sum`), written by pace, and a file whose `sum` does not match was edited by hand, is refused and the last good file kept as `.prev` (a `sum` is no secret: it tells a casual edit from pace's own write, not an attacker).
- [x] **`.pace/`: where the files are.**
      `core/paths.ts` (pure) names `.pace/plan.json`, `run.json`, `fleet.json`, `handoff.md` in the worktree,
      `<git-common-dir>/pace/` for the board, `~/.config/pace/fleet.json` for the machine; `adapters/filestore.ts`
      writes atomically
  (temp file and rename) and reads strictly; `RunFile` gains `rev` and `sum` (the schema grows, with a pure sha256: `core/account.ts` has one) and a file whose `sum` does not match is refused and the last good one kept as `.prev`; `.gitignore` stops ignoring all of `.pace/` (the plan and the fleet are shared) and ignores `run.json` and `handoff.md`; `resolvePlan` finds `.pace/plan.json` or a Markdown plan. Update the README's *what pace stores*
  section (its test ties it to the paths). Red: a scratch worktree, a scratch home, no write outside them.
- [x] **The plan converts from Markdown.**
      `core/planconvert.ts` (pure: `convertMarkdown` and `renderMarkdown`) and `scripts/plan.ts convert`: a Markdown plan becomes `plan.json` (steps, `(parallel)` as
      a group, `Check:`, `Reviewers:`, rules, never-answer, revisions, a step's id made from its title and kept unique); `*(you)*` is `owner: 'user'`, `*(review)*` is `kind: 'review'`, a revision's `by` is `model` (the Markdown does not say) and a plan with no `## Revisions` has none; the steps ticked in it come out as the steps done in a seed `run.json` (evidence: ticked in the Markdown plan); what cannot be
  converted is listed, never dropped. Red: a round trip (convert, `renderMarkdown`, convert again equal; the CLI's `render` is the next step) on `ROADMAP.md` (87 steps), `PLAN-1.0.md` and this plan.
- [x] **A Markdown roadmap rendered from the two files.**
      `scripts/plan.ts render` writes the Markdown roadmap (with `renderMarkdown`, from the step before) from `plan.json` and `run.json` (ticks as `[x]`), and
      `node scripts/plan.ts --check` (the goal script runs it) fails on an invalid `.pace/plan.json`, a rendered roadmap gone stale, or a Markdown plan of the repo's that no longer converts, as `scripts/readme.ts --check` does;
  it joins `.agents/README.md`'s Checks, `.github/workflows/ci.yml` and the goal script.
- [x] **The run reads the plan and ticks into `run.json`.**
      `core/run.ts` takes steps, the policy and the checks from `plan.json`; the tick effect writes `run.json` (a
      Markdown plan still edits the Markdown, as today); `step(state, event, room)` keeps its shape and `RunHost`
  gains the read and the write behind its port. The host builds the steps the core is given (a title as the text, the state from `run.json`) from the two files, so the pure core is unchanged; `core/driver.ts` and Claude Code's start read a plan by its kind (JSON or Markdown) for its goal, its checks and what it lacks, and name the plan's checks in their answer. Red: `testing/run-contract.ts` run on a JSON plan and on a Markdown plan, against every host.
- [x] **The run is kept in `run.json`, and the Check's counters come from it.**
      The durable part of a run on a plan file (what `toRunFile` maps: phase, turns, waits, block, hold, checks, reviews, gear) is saved to `.pace/run.json` through `core/sealedfile.ts` where it goes to
      the prefs today, and `/pace auto resume`, a restart and a compaction read it back with `fromRunFile`; the prefs keep the plan's path and what is volatile, and a Markdown plan keeps its run in the
      prefs as today, so every run has one home. A tick already writes `run.json` (the step before); this makes it the run's own memory. A run file `readRunFile` refuses (a hand edit, steps the plan no
      longer has) is said once, with the file and why, its `.prev` kept, and the run goes on in memory until it is put right; a start or resume is refused. With it, `checksAt` in `core/run.ts` reads the plan's revision, the count of ticks (a step ticked, reopened or dropped) and
      whether every step is done (on a plan file; a Markdown plan's claim is taken for done, as ADR 0028 has it) from the plan and `run.json`, in place of the Markdown run's stand-ins (`ticks` is the count of steps done); a `CheckRun` records the ticks it started
      on, so a step ticked after a pass makes it stale, as ADR 0028 says. Red: a run saved and read back after each event of the seeded sequences equals, through the host on a scratch folder; a new host
      state resumes the same phase, step and wait from the file alone; a pass, then a tick, then `checkOf` says stale; a reopened step makes `done` false; the Markdown run's tests stay green.
- [x] **Hosts run a Check as data.**
      `RunPorts.runCheck` takes a `Check` and not a shell string: an argv is spawned with no shell, a shell line through `sh -c`, in `cwd` (inside the worktree, refused if it
      leaves it), with only the environment names it lists, stopped at its timeout, and judged by its `pass` (an exit and, when given, a word the output must hold; `checkEnd` takes the rule).
  Claude Code (`$.process.spawn`) and the Node hosts (`adapters/run-host.ts`) both; the result keeps `exit`. Red: an argv with a quote in it is one word; a `cwd` outside the worktree is refused;
  a pass that needs a word is a fail without it; an env name not listed is not seen. No test runs anything but a scratch command.
- [x] **Every check runs, not only the goal's.**
      The run asks `checkOf` about all of the plan's checks: `each-step` and `review` checks start when their moment comes, several at once; `Run.check` (one marker) stays for the goal's Check and the others use
      `checks[id].running`, and the `check` effect and `check.finished` carry the check's id; a failing `each-step` or `review` check goes to the next prompt with its tail like the goal's
  (and parks after `checkFailLimit`); `pace_check(check)` and a wait on a check name any of them. The goal check's behaviour stays as step A4 has it. The run carries the plan's checks as data, captured at the start like the `Check:` line, so a plan file's argv, `cwd`, `env` and `pass` reach the hosts from a real run (`ultra.check` is a shell line until then). Red: two checks running at once; a `manual`
  check never starts alone; the contract suite on every host.
- [ ] **The plan's policy drives the run.**
      The `run` block (subagents allowed, how many and on which model, model and effort bounds, `reviewEvery`,
      `checkFailLimit`, `finish` (a flag to ask for `'model'`, which has no flag until then), burst, weeks ignored, git commit policy) is read where the flags and defaults are today; a
      flag overrides it and the override is logged.
  Red: one test per field, each reading the wrong value the old default gives.
- [ ] **The tools' schemas come from TypeBox.**
      `core/tools.ts` builds its inputs from TypeBox; the JSON Schema it produces equals the pinned one (the existing
      pin test stays unchanged and must stay green). `pace_replan`'s patch is added (`pace_check` is the seventh tool already, from PACE_API 3, and is built the same way).
- [ ] **The plan changes only through a tool.**
      `pace_replan(why, patch?)` carries a validated patch (add, remove or reorder steps that are not done; edit a
      step's text, `needs`, `agent`; never a done step) and appends a revision; a model's direct edit of
      `.pace/plan.json` is refused by a pre-tool hook where the host has one
  (Claude Code) and otherwise seen by its sha256 and put back, with a prompt that says to use `pace_replan`; a person's edit between turns is accepted when valid and refused with its paths when not. The branch-checkout lock retires for JSON plans. The two files move together: a valid plan whose steps or revision differ from `run.json`'s (a person's edit, or the patch) is re-seeded into the run file by id under its `rev` (what is done and still a step stays done; a dropped step's record goes to the log) and said; a plan that is not valid is refused with its paths and the run goes on with the last good one. Red: a valid hand edit of `plan.json` re-seeds `run.json`, a patch that drops a done step is refused, a patch writes both files, in the run contract. Additive in `PACE_API`.
- [ ] **Sub-steps.**
      `pace_step_done(step, substep?, evidence)`, additive: a step is done when all its sub-steps are; ticking the
      last one ticks the step; the timeline and `/pace status` show them. Red in `core/run.ts` and the contract suite.
- [ ] **The hosts on the plan file.**
      `testing/seams.node-test.ts` grows first (red): no host imports the run, auto, ultra, tools, plan, fleet or board modules except through `core/api.ts`. `planProblems` is asked with each host's own ladder, not Claude's alone. Today `hooks/register.tsx`, `bin/plan-viewer.ts`, `bin/pace-acp.ts`, `bin/pace-hermes.ts` and the pi, Codex and MCP adapters import `core/plan.ts`, `core/planread.ts`, `core/run.ts` or `core/tools.ts` themselves, and the test names each; `core/api.ts` exports the plan reader and the sealed save, and they go through it. Then ACP, Hermes, pi, Codex and the MCP server read the plan with `planState` and `planFacts` in place of `stepsOf` on the Markdown (`bin/pace-acp.ts`, `bin/pace-hermes.ts`, `adapters/pi/extension.ts`, `adapters/codex/hook.ts`, `adapters/mcp/state.ts`), give the run host their `who`, and tick with `tickPlan` (`adapters/codex/run.ts` has its own `tickStep`), and save the run as the step before does; the Markdown path stays, with a
      deprecation note in the README and CHANGELOG. The contract suite passes on every adapter.
- [ ] **A live run on a JSON plan** *(you)*.
      In a scratch repo, convert a small plan, run auto mode on `.pace/plan.json`, try a sub-step, a `pace_replan`, a
      direct edit the hook refuses, a compaction and an interrupt. Say what you saw in the log.
- [ ] **Review after group B** *(review)*.
      Goal, *Done when* lines, a test for each defect found; log it under Revisions.

### C. The fleet file, and the board without spawning

- [ ] **ADR 0031: the fleet file and the board.**
      No code. `.agents/decisions/0031-fleet-and-board.md`: the two layers and why the repo may only tighten; the
      board in the common directory, written only by pace; messages are data, not commands; spawn follows the harness;
      depth and limits.
- [x] **`core/fleetfile.ts`: the roster, and the merge that only tightens** (parallel)
      The `Fleet` and `RepoFleet` types (hosts as argv, never a shell string, with provider, models and efforts; templates; limits;
      spawn policy; tmux; reap; view; their schema is the step after the two) and `mergeFleet(machine, repo)`, pure, returning the merged file and
  `clipped[]` (what the repo asked and was refused, shown to the user): numbers take the lower, allow-lists intersect, deny-lists union, the stricter approval wins, the repo defines no host and may only name a template's host from the machine's, a template's capabilities are inside the machine's.
  Red: a table of cases, and a seeded property test that for random machine and repo pairs the merge never exceeds the machine on any axis.
- [x] **`core/board.ts`: the transitions and their invariants** (parallel)
      The `Board` types (agents, tasks, messages bounded at 1000 with the older ones archived, spawns, path claims,
      `rev`; the strict schema is the next step, `readBoard` is a hand-written reader until then) and pure transitions `say`, `delegate`, `claim`, `report`, `cancel`, `heartbeat`,
  `requestSpawn`, each returning the next board. Invariants on seeded random sequences, as the run's: an agent holds at most one task; a path is claimed by at most one live task; a task is claimed by one agent; `rev` only grows; every message has a sender or is the user's;
  an agent that is gone holds nothing. Red first.
- [ ] **The Fleet and Board schemas on TypeBox.**
      `core/fleetfile.ts` and `core/board.ts` gain their `Fleet`, `RepoFleet` and `Board` schemas from `core/schema.ts` (strict, with paths) and
      derive their types from them; `readBoard`'s hand-written checker is deleted. `planProblems`-style cross-field checks: a template's `host` is in `hosts`, its
  model and effort are on the host's ladder, `perProvider` keys are providers of a host; a board's `invariants` stay. Red: an unknown key, a wrong type, a missing key and a broken reference
  each fail with their path, for both files; the 12 merge tests and 19 board tests stay green unchanged.
- [ ] **`adapters/fleet-store.ts`: the two layers, read and merged.**
      Reads the machine's `~/.config/pace/fleet.json` and the repo's `.pace/fleet.json` through `core/paths.ts`, strictly (the schemas of the step before), and returns `mergeFleet(machine, repo)` with its
      `clipped[]`; a missing file is the default, a layer that fails names its path and is not used (a broken machine file leaves the built-in default, and the repo's layer alone never widens it), and
      `/pace status` and `/pace fleet` say what the repo asked for and was refused. These two are the user's files, hand-edited, so they are not sealed and pace writes neither. Red: a scratch home and
      worktree; a repo layer that asks for more is clipped and said; a broken layer is refused with its path and the other stands; no write outside the scratch folders.
- [ ] **`adapters/board-store.ts`: one board per repo, shared by its worktrees.**
      The path is `git rev-parse --git-common-dir` plus `pace/board.json`; writes take an `O_EXCL` lock and compare
      `rev` before the temp-file rename; a stale lock is recovered; the last good file is kept as `board.json.prev`;
  a hand edit fails the strict read and is refused. Red: two real Node processes writing at once lose no write and `rev` rises by one each; a crash between the temp write and the rename; a stale lock; two repos never share a board; two worktrees of one do.
- [ ] **The board's tools.**
      `pace_say`, `pace_inbox`, `pace_delegate`, `pace_claim`, `pace_report`, `pace_board`, additive to `PACE_API` and
      built from `core/tools.ts` on every host; `pace_wait` gains the kinds `message`, `task` and `agent`; a message
      wakes its session once the turn under way has ended.
  The protocol prompt says a board message is a request the agent may refuse, never a command over the user's plan, rules or permissions, and carries no secret (a lint on bodies looks for key-shaped strings). The contract suite passes on every host.
- [ ] **A report does not tick.**
      `pace_report` records the result on the task; the driver runs the step's `verify` check in the task's worktree
      and ticks on its pass, recording who finished it. Red in the run and the contract suite.
- [ ] **The human channel.**
      `/pace say <agent|all> <text>` and `/pace task <agent|role> <brief>` write to the board as the user's; an
      agent's question to the user shows in `/pace fleet` and as a toast, and the user's answer goes back on the
      board. `USAGE`, the README table and its test, on every host.
- [ ] **The fleet shows runs and the board.**
      The pace feed gains an additive `run?` (plan, phase, done, total, step), read from `run.json`; `FleetMember`
      shows it and the task the agent holds, and who waits on whom; the repo tab groups by worktree; the `agent` wait
      is cleared by `@brnt_agent`'s `done` or `blocked`.
  Red in `tests/fleet-model.test.ts` and the fleet screen's tests; older feeds read back with none.
- [ ] **Review after group C** *(review)*.
      Goal, *Done when* lines, a test for each defect found; log it under Revisions.

### D. Spawning, and the live trial

- [ ] **`canSpawn`: the rule, pure.**
      `canSpawn(fleet, board, request, room, hostMode)` returns spawn, reuse an idle agent of the role, refuse with
      the reason, or ask: the template exists; the limits (`agents`, `perProvider`, `perRole`, `spawnDepth`,
      `spawnsPerHour`);
  `requireRoom` against that provider's room; an idle agent of the role first (`reuseIdle`); the approval follows `hostMode` (`auto` approves, `ask` asks, `unknown` asks, `fleet.json` may only be stricter); the child's mode is never looser than its parent's. A table of cases, red first.
- [ ] **`adapters/spawn.ts`: carrying a spawn out.**
      Through a narrow `SpawnPort` (a pane and, if the template wants one, a worktree on a branch of its own through
      `git worktree add` with an argv and a validated folder and branch name; start the host's argv with the task's
      brief as its first prompt;
  register the agent on the board), built with `core/tmux.ts`, tested on a fake port and the fake tmux; no test starts a real agent.
- [ ] **`pace_spawn`.**
      The tool: checks `canSpawn`, asks for approval as the harness's mode says (a pending spawn is a task for the
      user, answered from `/pace fleet` or a toast), carries it out, and answers the caller with the agent's id and a
      wait it can sleep on. `spawnDepth` 1 by default, so an agent can start
  agents and they cannot. Additive in `PACE_API`; the contract suite on every host with the fake port.
- [ ] **A plan step goes to the fleet.**
      `agent: { where: 'fleet', use }` makes the driver ask the board as a person would (spawn or reuse, delegate the
      step, wait on the task); the room is asked per assignee's provider, so a hold on one provider does not hold a
      step on another.
- [ ] **Agents end cleanly.**
      An agent idle past `reap.idleMinutes` or whose task is done is closed or kept as `reap.onDone` says; an agent
      whose pane has gone is `gone` and holds nothing; a worktree is never removed while it has changes (it is left
      and a task says so).
- [ ] **Docs: the four files, the tools, the fleet and the board.**
      Group A's docs are in already; this step writes the rest and reads all of them once more. `README.json` (the files and where they live, `.pace/`, the tools, checks, the fleet file and its two layers,
      the board and its trust rule, spawning and the harness's mode, the command table), `CHANGELOG.md` *Unreleased*
      (titled entries and the summary's lines),
  the ADRs indexed, `.agents/` docs, the *what pace stores* section; `node scripts/readme.ts`, then every check under *Checks*.
- [ ] **A live trial with two real agents** *(you)*.
      Two hosts (say Claude Code and Codex), one repo, two worktrees: delegate a task from one to the other, ask a
      question across them, spawn an agent under a harness on auto and under one that asks, message an agent from
      `/pace fleet`. Say what you saw in the log.
- [ ] **Closing review** *(review)*.
      The goal against every *Done when* line and the log; what is left, ledgered under *Later*.

## Later (outside this goal)

- The band's setting, a model ladder from other hosts, CI for the Node suites, `ql`, whether a roadmap ships, 1.0.0: `PLAN-1.0.md`.
- The fleet running steps on another machine; a check run on a fleet agent; budgets per plan (dollars an hour) and a time limit per step; a notification channel.
- Retiring the Markdown plan after a release.

## Revisions

- 2026-11-24 · the plan written from `.agents/drafts/plan-json.md` and the user's answers (TypeBox, a tool-only plan, `.pace/`, a board per repo, spawn following the harness, depth 1, sub-steps, a human channel, pace-owned checks, in the order checks, plan, fleet and board, spawning).
- 2026-11-24 · plan turn: read the goal against the steps; every *Done when* line has a step and the order stands (checks, plan, fleet and board, spawning). Three changes: (1) `run.finish` before `plan.json` exists is a start option, and the autopilot and ultrapilot suites that expect the model's `pace_goal` start with `finish: 'model'` (it would otherwise break the "stay green unchanged" step); (2) the render step now names `node scripts/plan.ts --check`, which `scripts/goal-data-check.sh` runs, and what it checks; (3) the seams test grows first, in the hosts step, instead of last in the docs step. Noted, not changed: `core/tools.ts` has six tools today, so `pace_check` is the seventh, and `pace_replan` and `pace_step_done` exist and only gain; `checkFailLimit` replaces the constant `CHECK_FAILS = 3` in `core/run.ts`; `scripts/goal-data-check.sh` is untracked and checks the files and tools by name, the suites it runs carry the behavior. No production code written.
- 2026-11-24 · integrated the fan-out of `core/fleetfile.ts` and `core/board.ts` (reports `.pace/fanout/1.md` and `2.md`): 12 and 19 tests, the engine suite (1295, 22 of them these), the core suite (1044), the Node-only suite (286), `tsc` and `oxlint` green. Both ran before group B, so TypeBox and `core/schema.ts` do not exist: the Fleet schema was not written and `readBoard` is a 40-line hand checker. Both steps ticked for what they hold (the board's first line now says "transitions and their invariants", reworded before it was ticked, as its schema moved); the schema is a new step, "The Fleet and Board schemas on TypeBox", ahead of the board store, and runs after `core/schema.ts`. Left open by the reports: spawn approval, denial and start are not board transitions (`resolveSpawn` is for the spawn steps); a task a gone agent held reopens for that agent's role.
- 2026-11-24 · review after five steps (ADR 0028, `checkOf`, the `Check:` line, `run.finish`, `pace_check`; `fleetfile` and `board` ran ahead). Defects in what was built: none found by reading it again; the code is covered by the tests each step added. Gaps in the plan, three: (1) the Goal says a Check is data with an argv, a `cwd`, env names, a pass rule and a `when`, but nothing yet runs one but the goal's shell line, so two steps are added in group B, "Hosts run a Check as data" and "Every check runs, not only the goal's" (that also retires `Run.check`, one marker, for `checks[id].running`); (2) the Markdown run's `checksAt` fixes `ticks: 0` and `allDone: true`, so a tick after a pass does not make it stale yet: a step "The Check's counters come from the plan" is added in B, after the run reads the plan; (3) the docs would all be left to the last step, and README.json, `.agents/ultra-pace.md` and the CHANGELOG already say what is no longer true (six tools, the model claims the goal): a step "Docs for group A" is added before the live run, and the last docs step now reads rather than writes. Also: the plan's policy step names `finish` (a run has no flag for `'model'` until then), and the TypeBox tools step no longer says `pace_check` is added. Nothing dropped or reordered.
- 2026-11-24 · review after group A (everything in it but the live run, which is the user's task #1): the goal is still the right one and every *Done when* line has a step (the Check as data: A1-A6 and the three group B steps added at the last review; TypeBox: B; the files, the fleet, the board and spawning: B-D). A reviewer read the group's code against the event orders a host can produce and found six defects, each now with a test that failed first and a fix (commit `3cb73e6`): a pass from `pace_check` before the work was done stayed current, so a claim could end the run on it (a Check now notes the steps done when it started, and a step ticked since makes its pass stale: this is the Markdown run's half of the step "The Check's counters come from the plan", which now only has `ticks` from `run.json` and `allDone` from the steps left); a wait on a Check that is not running could never clear (refused); a verdict that came while an unrelated wait was set was lost when that wait cleared (kept); a Check that ended while an interrupt had paused the run restarted it (its verdict waits for the resume); a failure on a plan that changed while it ran counted toward parking the run (not counted); a resume while a Check ran lost its running note and an ended run kept one (fixed). The reviewer found the rest sound: a late `check.finished` after a stop or a second start, the order of the tick and check effects, `turn.end` before or after `check.finished`, the streak limit, `pace_goal` while a probe runs, a reload, and the core's purity. If the live run finds more, a second look follows it.
- 2026-11-24 · review after five steps (ADR 0029, TypeBox vendored, `core/schema.ts`, `core/planfile.ts`, `core/runfile.ts`). The goal stands and every *Done when* line still has a step. Seven changes to the plan: (1) ADR 0030 and `.pace/` move ahead of the converter (the code already cites ADR 0030, and the converter and `scripts/plan.ts` write through the paths and the file store); (2) the tools' schemas from TypeBox move ahead of `pace_replan` and sub-steps, so their new inputs are written once, in TypeBox; (3) the convert step holds the pure `renderMarkdown` too (its round trip needs it; the CLI's `render` and `--check` stay in the next step), maps `*(you)*` to `owner: 'user'` and `*(review)*` to `kind: 'review'`, makes ids from titles, seeds `run.json` with the ticked steps, and says a revision's `by` is `model` (ROADMAP.md has 87 steps and 100 dated revisions, PLAN-1.0.md 16 steps, 11 for the user, and no revisions); (4) ADR 0030 decides how a hand edit of `run.json` or the board is told even when it is valid, which a strict read cannot: `rev` and `sum`, and the `.pace/` step adds them to `RunFile` with a `.prev`; (5) the step where the run reads the plan says the host builds the core's steps from the two files (so `core/run.ts` keeps its shape) and that `core/driver.ts` and Claude Code's start read a plan by its kind; (6) the hosts step asks `planProblems` with each host's own ladder; (7) the planfile and runfile tests are read by a reviewer, whose nine defects are fixed with a test each (commit `c8a4f3b`): union faults reported on the union instead of where they sit, two bad items of a list sharing one message, a read that listed no problem when it had ten thousand, a number-like key named as an item, a parallel group's members needing one another through another step, an effort off the ladder taken for the lowest, an id `constructor` found on every object, and a gear with no subagent model refused. Not changed: a person's edit to the plan between turns is the plan's own rule, and the numeric-key paths are one rule now.
- 2026-11-24 · the live run of group A ("A live run ends on pace's own pass", task #1) was done by the agent and not handed over: the user answered the task with "test it using a toy project folder and spawning an agent through the cli", and asked for the same in the tests (the rule on real agents above now says it). Two runs of `/pace ultra plan.md` on a toy repo in the scratchpad (three files, a `Check:` line), this branch's pace through `claude --plugin-dir`, haiku, 12 and 14 turns, about $0.05 in all. Run 1: the last step ticked with `pace_step_done`; two seconds later pace's own message, "The goal's check passed … Ultra pace has stopped", with the closing report asked for; the model made no `pace_goal` or `pace_check` call in the whole session. Run 2: the model called `pace_check` before any file existed and was woken two seconds later with "The Check goal failed (exit 1) in 0 s: cat: a.txt: No such file or directory" (the verdict, the exit, the time and the tail); after the last tick it called `pace_goal` itself, which means "run it now", and the run still ended on pace's pass. What running one taught: the first `/pace ultra` in a plugin copy opens an onboarding pane that holds the run until Start is pressed with its hotkey `s` (Enter does nothing and the button does not say `s`: noted, not changed); the user's `ql-reap` hook sets `destroy-unattached` on the pane's tmux session, so a detached session dies seconds after Claude starts (start it with `env -u TMUX_PANE`); and a Bash command needs an approval under `--permission-mode acceptEdits`. Footprint: per-session files of the toy sessions in `~/.claude` (`pace-plan-*`, `pace-state-*`, `pace-keys-*`) and in `~/.local/state/pace/feeds`, left for pace's own pruning; this plugin copy's onboarding is set.
- 2026-11-24 · the converter (`core/planconvert.ts`, `scripts/plan.ts convert`) done: `ROADMAP.md` (87 steps, 100 revisions), `PLAN-1.0.md` (16 steps; its `## Log` is listed and not taken, since the step says Revisions) and this plan convert, render and convert again equal, and no line is dropped without being listed (a test reads the words of every line). The first run of the real plans showed three defects that tests now pin: `plain()` ate the `__` in identifiers like `mcp__pace__<name>` and the code marks the author wrote (texts are kept as written), a wrapped Done when line took the next setting line with it, and a note after `Check timeout:` was lost (it is listed). Noted, not changed: the engine's round-trip test of the run file (150 seeds, every state mapped and sealed) takes 3.1 s of the engine's 5 s on a quiet machine and fails on a loaded one, the commit before the seal included (it took 4.1 to 4.5 s at load 20 to 40, and failed at load 40); the seal added about 1.5 s to it, cut to about 0.3 s by a faster hash. Splitting the test in two halves is the cheap fix if it flakes for someone else, and is left for the review after group B.
- 2026-11-24 · the roadmap render and its check done (`node scripts/plan.ts render`, `--check`, in `.agents/README.md`, CI and the goal script). One choice for the user: the render goes to `.pace/roadmap.md` by default and `--out` names another file, because `ROADMAP.md` is the hand-written roadmap that must stay readable and runnable and a default that wrote there would replace it; once the Markdown plan is retired, `--out ROADMAP.md` (on `render` and on `--check`) is the whole change. A roadmap committed with ticks passes `--check` in a fresh clone, where there is no `run.json` (the ticks are not held against it, the rest of it is); with a run file the ticks are. The check also refuses a run file edited by hand, and reads the folder's `ROADMAP.md` and `PLAN*.md` as the Markdown plans that must still convert and come back equal. The engine suite passed clean this time (1545, load about 10): the run-file round trip is still the test nearest its 5 s limit.
- 2026-11-24 · the run reads the plan by kind and ticks into `run.json` done: one reader, `core/planread.ts` (`planState`, `planFacts`, `lacksOf`, `planMoved`, `tickPlan`), which the Claude Code hook, the driver, the plan sidebar and the engine and Node run hosts all use; the pure `step(state, event, room)` is unchanged, since its events already carried `steps` and `revision`. The sealed load and save moved to `core/sealedfile.ts` behind a port (the Node store is thin over it, its 11 tests unchanged). The run contract runs on a Markdown plan and on a plan file; the Node host's test ticks a real `.pace/plan.json` and finds `plan.json` byte for byte and `run.json` at rev 2 with the evidence and the actor. A fresh live run on a plan file is its own step. Noted, not changed: (1) `PaceRun` itself still lives in the prefs; `run.json` holds the step state and the seed fields, and moving the rest is left to the step on the hosts; (2) a hand edit of `plan.json` that changes its steps or revision leaves `run.json` out of step with it, so the run file is refused (its path named, the `.prev` kept) until `pace_replan` or the sync step writes both; the check on it is `readRunFile`'s plan check, not a new rule; (3) pi, ACP, Hermes, Codex and the MCP server still read the Markdown plan for their events' steps, which is the step on the hosts and not this one; (4) under a machine load of 40 to 130 the engine's suite fails one or two tests that run past its 5 s limit, a different one each run (the round-trip test of the run file at 15 s, and start-a-run tests at 5.2 s while unrelated band tests took 4 to 5 s); the round-trip test is now four tests of a quarter of the seeds each (the cheap fix noted in the converter's line), and the rest are a machine's load, not a test's. Every suite passes: the engine's 1629, the core suite on Node 1371, the Node-only 357.
- 2026-11-24 · review after five steps (ADR 0030, `.pace/` and the sealed file, the converter, the roadmap render, the run reads the plan). The goal stands, every *Done when* line still has a step, and the order stands (the run, then checks as data, then the fleet and the board, then spawning). A reader (sonnet, read only) went through the code of the five steps and ran what it claimed; its defects are fixed, each with a test written red first (three commits): (1) a run file that is there and reads empty (a crash cut it short, a read that failed) was read as a file that is not there, so the next tick started a new run at rev 1 and deleted the `.prev` with the progress in it: `SealedIO` has an optional `exists`, and the engine host, Claude Code's reader and the plan sidebar give it, so such a file is refused and answered from the `.prev` (a port that cannot say keeps an empty read as not there); (2) `plan.ts convert` wrote a plan file the checker refuses (a plan with no steps), and with `--force` removed the old run before it knew: it asks `convertProblems` first and writes or removes nothing when there is a problem; (3) the converter trimmed the indentation of every non-bullet line under a step, which flattened fenced code and said nothing: a fenced block keeps its indentation (prose is trimmed as before; code indented with no fence is still flattened, and noted, not changed); (4) `(you)` and `(review)` were read as markers anywhere in a title: only `*(you)*` or the bare marker at the end of the title is one now; (5) `planState` did not say a run file was refused, so a turn that began on a refused file and ended on a good one counted every step done as a tick: `PlanState.refused` says why, and `planMoved` reads no tick across a refusal. Not found by the reader: the paths, the seal and the canonical JSON, the store's atomic write, duplicate titles and ids, and anything that needs Node in `core/` (the sum equals `node:crypto`'s on 20 000 random strings). Six changes to the plan: (a) a step that was glued to the end of the docs step (`...every check under *Checks*.- [ ] **A live trial with two real agents**`) is a step again, so the plan has 48 steps and not 46; (b) a new step, *The run is kept in `run.json`*, takes the place of *The Check's counters come from the plan* and holds it: the run reads the plan and ticks into `run.json`, but the rest of the run (phase, turns, waits, checks, gear) is in the prefs, so `run.json` is a tick ledger and not the run's memory, which *Done when* says it is, and a restart or a compaction on a plan file does not read it back; (c) a new step, *`adapters/fleet-store.ts`: the two layers, read and merged*, between the fleet and board schemas and the board store: `mergeFleet` exists and nothing reads the machine's and the repo's files, which *Done when* asks for; (d) the replan step says the two files move together (a valid hand edit of `plan.json` re-seeds `run.json` by id, a plan that does not fit is refused with its paths), which closes the gap noted under the last step; (e) the hosts step names the modules each host imports directly today (the seams test will name them) and the plan reads and ticks each of pi, ACP, Hermes, Codex and MCP still does on the Markdown; (f) nothing is dropped. To spend less: the fleet store and ADR 0031 touch no file the board store or the schemas do, so they are the ones to hand to a subagent each when the group is reached. Every suite passes: the engine's 1638, the core suite on Node 1380, the Node-only 357 (one test of the Antigravity hook, which waits 4 s, ran over at a load of 45 and passed alone).
- 2026-11-24 · the run is kept in `run.json`, and the Check's counters come from it, done in two commits. (1) Counters: the run file counts the plan's ticks (a step ticked, reopened or dropped; the seed starts it at the steps done, a tick adds one, a file with none is read as the steps done), the tool, turn-end and check-finished events carry it, and the Check notes it when it starts, so a pass is stale once a step was reopened and ticked again though as many are done; a Markdown plan has no count and the steps done stand in. (2) The run's memory: `core/runstore.ts` (`keepRun`, `recallRun`) saves the durable part of a run on a plan file into its run file from the engine run host's `store` (so Claude Code and the Node hosts both), keeps what a tick wrote, writes nothing when nothing changed (`rev` counts changes), logs a change of phase, keeps the plan's goal check under the plan's own name for it, and is never written over a file that is refused; `/pace auto resume` reads the run back from the file when the prefs hold none, and refuses a file edited by hand with its path. Decisions, each with why: (a) the step said `allDone` should come from the plan and `run.json` in place of the stand-in `true`, but a test pinned since ADR 0028 says a pass is the goal reached whatever steps a claim leaves (`tests/run.test.ts`, *ultra pace, the goal and its Check*), and a test is not weakened: the stand-in stays for a Markdown plan, and on a plan file a run is done only with every step, which is what its run file says (a pass with steps left wakes the session and the work goes on; `pace_goal` with steps left and a pass already on this plan does not end the run); the first version of my test for this was written against the pinned one and dropped; (b) the run file's rule that a done run has each goal check passed is the ultra run's (auto mode runs no check): an auto run on a plan with a Check could not be written as done otherwise; (c) a run that cannot be kept (its file was edited by hand) is said once, with the file and why, and goes on in memory: the step said it stops, which needs an event for it and a person to put the file right (`.prev` restores it), and a stopped run is no safer than one that keeps its work in the prefs; the next start or resume is refused, naming the file; (d) the store of a run that is done comes before the tick that finishes the plan (the runner stores first), so that store is silent when the file refuses it and the tick brings the file up to done; (e) a Node-only test of this session changed: the Node host's JSON test expected run.json at rev 2 after a tick and the `.prev` equal to the seed; the start now keeps the run (rev 2), so the tick makes rev 3 and the `.prev` is the file the tick replaced (a test that has to change says why: the behaviour it pinned is the one this step changes). The prefs stay a mirror of the run for the views; `lease`, `sessions` and the log's events other than a change of phase are not written yet, since nothing sets them. Not done and left to the step on the hosts: pi, ACP, Hermes, Codex and the MCP server read a Markdown plan only, so none starts a run on a plan file yet (the Node ones keep one through the shared host once they do). Every suite passes.
- 2026-11-24 · hosts run a Check as data, done. `core/checkrun.ts` (pure): `checkArgv` (an argv as it is, each element one word; a shell line as `sh -c` in one piece), `checkStart` (the folder inside the worktree, judged after . and .. are folded so a sibling that shares the name is outside, and the environment names: the basics `BASE_ENV` plus the names the Check lists, each a variable's name or the Check is refused) and `confinedArgv` (for a host that cannot clear its own environment: `sh -c 'exec env -i ${NAME+"NAME=$NAME"} ... "$@"'`, each name taken from the host's environment when set, the command passed as arguments and never as script text). `checkEnd` takes the Check's rule: the exit it names and a word its output must hold (a failure without it says so), the exit kept. `RunPorts.runCheck(check, plan)` takes the Check; the Node host spawns it with no shell for an argv, in its folder, with a real clean environment, killed with its group at its limit, and Claude Code spawns it through `$.process.spawn` with `cwd` and the `env -i` form. Four decisions: (a) the step says a Check sees only the names it lists; with nothing more a command is not found (no PATH) or misbehaves (no HOME), so the basics are always there and the list is for the rest (tokens, CI flags); (b) the `Check:` line of a Markdown plan keeps the whole environment and its shell line, as it always did (`Markdown plans keep working`): the hosts confine a Check only when its plan is a plan file, which `plan` in the port says; (c) a link inside the worktree that leads out of it is not followed or refused here (noted, not changed: the folder is judged by its path); (d) the run still holds the goal's Check as the shell line it captured (`ultra.check`), so a plan file's `cwd`, `env`, `pass` and argv do not yet reach the host from a real run: the run carries the plan's checks as data, captured at the start, in the next step, which has to hold all of them (its text says so now). Tests: the pure ones were red first (stub), the Node ones went green on the first run after the code, so a mutation (confinement off) shows they fail for the right reason; three tests that called the old port (`nodeRunCheck(...)(command, plan, minutes)` and the host's `runCheck` spy) changed to pass a Check, as the port does now. Every suite passes.
- 2026-11-24 · every check runs, done in one commit, with two subagents for the persistence and the hosts (each red first, reviewed here) and the core by the main thread. What the step built: the run carries the plan's checks as data from its start (`PaceRun.planChecks`, from the start event the driver and Claude Code build for a plan file; the goal's Check is the plan's own under its own name, so its folder, environment and pass rule reach the host from a real run, which closes the gap logged under the last step); `core/run.ts` starts the others by `checkOf` as their moment comes (an each-step check on a tick by the tool or in the file, a last-step one when every step is done, a review check as a review goes out in auto mode and under ultra pace, a manual one never alone), at once with the goal's, each in `checks[id].running` with its effect and its end naming its id; `pace_check(id)` and a wait on an id work for any check, a failure goes to the next prompt with its tail (the auto review prompt now carries the tail too) and parks the run after the limit, a pass says nothing, and a verdict for a run that is over or a check no longer waited on says nothing; the host runs each by its own token (`checkDone` covers all in flight; a kill silences all), the persistence maps the new fields (prefs, run file, `runProblems`), and the contract suite pins the id reaching the host. Decisions, each with why: (a) the step said `Run.check` (one marker) gives way to `checks[id].running`: it is kept for the goal's Check, since about forty tests pinned since ADR 0028 read it and the goal's rules (the wait, the probe, the finish) hang on it, and the others use `checks[id].running`, so nothing pinned was weakened; (b) the others do not hold the run (the goal's Check does, as it ends it): an each-step check runs while the work goes on and speaks when it ends; (c) a review check starts on the revision and ticks the run last saw (`seen`, kept in the run and the run file), since a review is sent where no event carries them; (d) a verdict on a plan that changed while it ran only wakes the session, as the goal's does for a probe; (e) the run file now holds the plan's checks again (a copy captured at the start): it is the run's own record of what it ran, ADR 0030's one-truth table says the plan's definitions are the plan's, so the file's rule is that every id in `planChecks` is a check of the plan; (f) a step's call now writes the run file twice (what the run saw of the plan, then the tick), so the Node host's test expects rev 4 (a test that has to change says why: the behaviour it pinned, the count of writes, is the one `seen` changes); (g) the stored reader accepts a fractional timeout the plan file does not (noted, not changed: a plan file with 0.5 is refused where it is written). Not done: retries of a failed check (the `retries` field is read by `checkOf` and nothing sets an attempt), and the closing report and `/pace status` do not yet group the extras apart from the goal's (they list every check in the run's state already). Every suite passes.
