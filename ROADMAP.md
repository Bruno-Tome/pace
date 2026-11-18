# Roadmap: pace stable enough to share: runs driven by tools, on tmux and ACP alone

Run with ultra pace from this worktree (`/Users/brunorosa/personal-projects/pace-harden`, branch `harden-for-sharing`):
`/pace ultra ROADMAP.md 300` (resume with `/pace ultra resume`). It also works with `/pace auto ROADMAP.md 300`.
The pace that drives the run is the one in `~/personal-projects/pace` (`main`), which Claude Code loads through
`CLAUDE_CODE_PLUGIN_DIRS`; this worktree is the one being changed, so a half-done step never reaches a live session.
The plan before this one is archived in [.agents/roadmap-0.x.md](.agents/roadmap-0.x.md).

## Goal

pace is stable enough to hand to someone else: the bugs and the friction found in a week of auto mode and ultra pace
runs (ai-quoting-prototype, 2026-11-12 to 2026-11-16) are fixed, the band costs nothing while it is still and shows
every week, auto mode and ultra pace are driven by tools the model calls instead of pace reading the model's words, and
Herdr is gone: every view it gave (the charts, the band, activity, the fleet, Send work) runs on native tmux, and on ACP for
the agents pace proxies. brnt, a tmux client, then shows them for free.

Done when:
- The band's clock runs only while something on it moves, and a still band makes no calls on the frame clock
- `/pace auto` and `/pace ultra` refuse a plan file that is missing, resolve it to its real name on disk, and read
  `on`, `off`, `resume`, `burst` as keywords, never as a plan; starting one mode stops the other
- pace is two modules (ADR 0027): the meter (readings, quotas, rate, room) and the driver (auto mode, ultra pace); the
  driver reads the meter only through its room (headroom, gear, subagents allowed, a hold and why, the context's
  fill, the pacing notes), and reads the model's words only through the deprecated marker fallback
- The run's state lives in pace and moves only on tool calls and pace's own events: `pace_step_done`, `pace_wait`,
  `pace_block`, `pace_goal`, `pace_replan`, `pace_room`. A compaction, an interrupt or a task's answer resumes the run
  where it was, never plans it again; a tick is pace's own, so no lock fires on a branch checkout
- `pace_wait` takes a process, a PR's checks, a file, a human task, a subagent or a time (never a free-form command),
  each with a maximum, and wakes the session with what cleared; no review fires while a wait is set, and a fan-out's
  reports wake the integrate turn with no command
- `pace_goal` runs the Check in the background and wakes the session with PASS or the failure's output
- Every host's run goes through `core/run.ts`; no host calls `decide` or `decideUltra` itself
- The same tools reach ACP agents through `bin/pace-mcp.ts` (the proxy adds it on `session/new`, `session/load` and
  `session/resume`), Codex through the same server (its config lines printed, never written) and pi natively in
  its extension; Hermes through its bridge. A wait the server clears is woken by the host's own process, and where
  a host cannot start a turn, it is said at the next one
- A turn that ends with no pace tool call is nudged once, then read as continue; the `PACE:` markers still work as a
  fallback, and the README says they are deprecated
- The band shows the 5-hour window, a model's own week where there is one, and the all-models week
- The Check's time limit is read from the plan (`Check timeout: 20m`, at most 60m, 10m by default) and holds past
  the engine's 10-minute cap on `$.process.run` (the Check is spawned, on pace's own timer); a timeout and a Check
  that could not start are told apart
- Questions on a topic the plan names under `Never auto-answer:` (merge, secret, credential and protected file by
  default) are not answered by pace: Claude is told to give the user a task and keep working
- Burst under ultra pace keeps the gear in push; only a quota already gassed out holds. `/pace auto ignore <model>`
  takes that model's own week out of auto mode's and ultra pace's decisions (the band still shows it)
- A subagent the plan names under `Reviewers:` runs on the model it asks for and is not counted against the gear
- The band's render makes no file call; the shared feeds are read in the background
- Ultra pace's instructions are in the prompts it sends and the tools' descriptions, so a turn never searches the
  disk for them
- `/pace status` says the mode, the plan, the step, the gear and how to resume, in a toast
- The fleet (by provider, by repo, by urgency, with ql's feeds and the recommendation) runs in a tmux split from
  `/pace fleet` on every host, reads agents from `tmux list-panes` (each pane once) and their status from brnt's
  `@brnt_agent` pane option, else from the agent's feed, and focuses an agent's pane on a click or enter
- A harness's pane (`/pace pane <provider>`) draws every live session of that harness together, as Herdr's did
- Send work opens in a tmux pane, asks before it starts, starts the work in a new tmux window in the chosen folder,
  and clears for the next task
- The load check Herdr had (each view's work on feeds the size real use makes, within a budget) runs for the Node
  views and the band's client on Node
- A view `/pace` opened is found again by its `@pace_view` pane option and focused, never opened twice
- No code, test, script or current doc names Herdr; ADR 0026 records why and supersedes ADR 0001
- A fresh install works for someone else: no path, account or company name of the author's in the code, tests or
  docs beyond the authorship lines (`plugin.json`, `marketplace.json`'s owner, `LICENSE`, the install line), a test
  says so, and the README's install, requirements and command table match the code (a test compares the table to
  `USAGE`)
- The hooks and bins quote every argument they hand tmux or a shell, and the security pass is logged under Revisions
- Every check under *Checks* in `.agents/README.md` passes, and CHANGELOG.md *Unreleased* lists every change

Check: `sh scripts/goal-check.sh`
Check timeout: 10m (the Check runs in about 2 minutes on this machine)

## Rules for this run

- **Where:** this worktree and branch only. Never edit `~/personal-projects/pace` (the live pace), `~/.claude`
  (settings, mods, plugins), `~/.config` or the user's data in `~/.local/state/pace` and `~/.local/state/ql`: tests
  use a scratch home. Read the user's data for measurements only, through a script in the scratchpad.
- **Authorised:** a commit on `harden-for-sharing` after each green step, one concern a commit, message as the
  playbook says. Never push, never merge into `main`, never open a PR, never delete a branch or the worktree.
- **The guardrails:** [.agents/README.md](.agents/README.md) and [.agents/playbook.md](.agents/playbook.md), red
  first, every step. A test that has to change says why in its commit.
- **The order:** steps top to bottom; a later step may be pulled forward only when the one before waits on the user.
  Steps marked `(parallel)` touch only their own files.
- **Stored shapes** (feeds, prefs, `PaceAuto`, the log) change additively, read older data back, and say so in
  CHANGELOG.md. Feeds already on disk carry Herdr terminal ids: they age out, never break a join.
- **The user:** give a task (`assign_task`) for a decision only the user can make and keep working; end with
  `PACE: BLOCKED` only when every remaining step needs that answer.
- **This run is driven by the pace on `main`, which still has every bug this plan fixes.** So, for this plan:
  a plan or review turn keeps the steps as they are, logs one line under Revisions and ends with `PACE: NEXT`;
  never call `AskUserQuestion` (pace would answer it), use `assign_task`; and these rules override the system
  prompt's line that a task handed to the user ends the turn with `PACE: BLOCKED`. Edits here never reach the
  driving pace (it loads from `~/personal-projects/pace`); the one exception is `.claude/skills/changing-pace`,
  read from this folder, so keep it working at every commit.
- **The `pace_*` tools do not exist in this session**, even after group B lands: the driver is the pace on `main`.
  End every turn with a `PACE:` marker as the driving pace expects.
- **The definition of done** in `.agents/README.md` asks for `node scripts/herdr.ts check`; `herdr-app` is not
  installed, so that line is waived for this run, and the step that deletes Herdr removes it.
- **Ticking:** tick a step by changing `[ ]` to `[x]` only; never rewrap or reword a ticked step's first line (pace
  locks steps by their first line). A step marked *(review)* has no red of its own: it ends with a test for each
  defect it found, or a Revisions line saying none was.
- **The engine suite** (`claude plugin test .`) has failed once under load with every test passing: rerun it once
  before believing a red. Do not run two suites at once; this machine runs other sessions.

## Decisions taken for this run

- **The band's calm sheen** plays once when the figures change, then the band is still; cruise and push keep their
  animation while ultra pace runs. Revisit only if the user says so.
- **Send work** opens in a tmux pane, not `display-popup`: a popup is local to one client and brnt cannot show it.
- **A terminal** is `$TMUX_PANE` in the feeds' `terminal` field, where Herdr's `HC_TERMINAL_ID` was.
- **Agent status** is read from the `@brnt_agent` pane option (`state=…:app=…`), with no dependency on brnt.
- **Context in the fleet** comes from the feeds; the `ctx=` label was written by something outside pace and goes.
- **ACP** has no way to draw: an ACP session's views open in tmux like every other host's.

## Steps

### A. The band, and the fixes that stand on their own

- [ ] **The engine suite green under load.** With the machine at a load average of about 80 (other repos' runs:
      test suites, eslint, a browser), 3 to 7 tests in `tests/claude/` fail at about 5 s each with every other test
      passing (the band's rows, warnings, warm mode, auto mode's hold, the desktop pane), so the Check fails with no
      defect. Find what each one waits on in real time (a real timer, a sleep, a poll of the world) and move it to
      the fake clock or an awaited event, at its cause; never raise a timeout. Red: run the suite under load
      (`yes > /dev/null` on every core for the run, killed after) and see them fail; green: the same run passes.
- [ ] **The band still while nothing moves.** `hooks/band-client.tsx` ticks every 80 ms in every session forever;
      the engine unmounts a client call past 1 s, which happened in 5 sessions at once when the machine was busy.
      Red: a test of a pure rule (export it from the client, as `sheenAt` is) for which frames move: the fill growing,
      a sheen crossing, a pulse, an ultra gear; and a `tests/claude/` test on the fake clock counting the band's
      calls over a minute while it is still (today about 750). Green: the clock is started once, at mount, as the
      engine asks (`every` while `state` is undefined); a tick that finds nothing moving cancels it and keeps the
      props' key in state; a call with props of another key starts it again. Mind the engine's rule that three
      `setState`s with nothing between unmount the instance. In calm the sheen plays once per change of the figures.
      The bar's cells are worked out once per props, not per frame. Say the calls a minute before and after in the
      commit.
- [ ] **Every week on the band.** `bandRows` (`core/model.ts:49`) shows the 5-hour window and one week: Fable's week
      takes the all-models week's place, for any session. Make it `bandRows(rows, model)`: the 5-hour window, the
      session's model's own week where there is one (`drawsOn`), and the all-models week. `lineText` and `statusRow`
      read `bandRows` through `ratedOf` (`core/view.ts:290-317`, `core/model.ts:286`), and so do `verdictOf` (the
      status line's and the pane's headline) and `adviceOf` (the weekly advice, `model.ts:298-308`): the red covers
      each. Where the width is short (`bandLines` and `statusRow` below 85 columns), the week with the most room
      drops first. Red: `tests/model.test.ts`, `tests/view.test.ts` at 120 and 70 columns, a `tests/claude/` band
      test.
- [ ] **Keywords are not plans.** `core/command.ts` reads `/pace auto on` as a plan named `on`. Red in
      `tests/command.test.ts`: `on`, `off`, `resume`, `burst`, `status` after `auto` or `ultra` are keywords or a
      usage error, never a plan.
- [ ] **A plan file that is there, by its real name.** `/pace auto ROADMAP` started a run on a file that does not
      exist, and prompts named one plan `ROADMAP.md`, `ROADMAP.MD` and `roadmap.md`. Red in a `tests/claude/` test:
      a missing file is refused, and `ROADMAP.MD` is stored as `ROADMAP.md`, the name on disk, for auto and ultra.
- [ ] **Resume and an empty plan.** `/pace auto resume` and `/pace ultra resume` on a plan that has gone say so; a
      plan with no unticked step (auto) or no `## Goal` (ultra) is refused with what it needs. Red first.
- [ ] **One mode at a time.** Starting auto mode while ultra pace runs, or the other way, queued both prompts with no
      turn between them (6 times). Starting one stops the other first, and says so in the toast.
- [ ] **The Check's time limit from the plan.** `hooks/register.tsx:856` holds it at 10 minutes; a Check of 11m40s
      failed twice with no defect. Red in `tests/ultra.test.ts` for the line as plans write it (`Check timeout: 20m`,
      and `Check timeout: 10m (about 2 minutes)` with trailing words), read with the goal, capped at 60m, 10m by
      default, and kept out of the goal's text.
- [ ] **A Check past ten minutes.** The engine caps `$.process.run` at ten minutes, so `runCheck`
      (`hooks/register.tsx:1132`) moves to `$.process.spawn` with pace's own timer, killed at the plan's limit. Red in
      `tests/claude/`: a Check of 12 fake minutes under a 20m limit passes; a timeout says "took longer than 20
      minutes"; a Check that could not start says why. The ultra-pace instructions tell the planner to time the
      Check and set the line.
- [ ] **Questions pace must not answer.** pace answered "who merges a PR that creates a database" and "accept the
      change to a protected file" with the recommended option in 0 s. Red: a plan's `Never auto-answer:` line (and
      the default topics) makes the `AskUserQuestion` hook decline with a message that tells Claude to give the user
      a task and keep working, and to end with `PACE: BLOCKED` only if nothing else is left (group B's prompts step
      turns this into `pace_block`).
- [ ] **Quality gates keep their reviewers.** At the ease gear (1 subagent on haiku) the run spawned no subagent and
      ran code and security reviews inline. A `Reviewers:` line in the goal names subagent types (`code-reviewer`,
      `security-review`); pace's hook on the Agent tool (where `subagentModelFor` and `spawnAllowed` apply today)
      lets those run on the model they ask for and leaves them out of the gear's count, and the work prompt names
      them. Red: `tests/throttle.test.ts` for the rule, a `tests/claude/` test through the hook.
- [ ] **Burst means push.** The per-quota `roomOf` in `core/throttle.ts:23` eases on an over-pace or bursting quota
      even with burst on, and `headroomOf` (`:36`) takes no burst. Rename the per-quota function `quotaRoom` (the
      name `roomOf` goes to group B), give `headroomOf` the run's `burst`. Red in `tests/throttle.test.ts`: with
      `burst` the headroom is push unless a quota is gassed out. README's ultra
      table and the burst lines say it.
- [ ] **A model's week ignored.** `/pace auto ignore <model> [off]`: that model's own week leaves auto mode's and
      ultra pace's decisions (`forModel`), stored as an additive `ignore?: string[]` on `PaceAuto`, shown on the band
      as ignored, read back from older prefs. Red: `tests/command.test.ts`, `tests/auto.test.ts`, a prefs read-back
      test; types, CHANGELOG and README.
- [ ] **`/pace status`.** "What command enables ultra?" and "where were we?" were asked during the runs. A toast with
      the mode, the plan, the step, the gear, the turn and the command to resume or stop; with no run, how to start
      one. Red: `tests/command.test.ts` and a `tests/claude/` test.
- [ ] **The band's I/O out of the render.** `snapshot()` in the `AbovePrompt` render reads the feeds folder and the log
      once a minute and runs `prune()` once a day, inside the render. Red: a `tests/claude/` test that a render makes
      no `$.fs` call; the shared feeds are refreshed in the background (on the minute, on `turn.complete`) and the
      render reads what is cached; `prune()` runs at session start, in the background.

### B. Runs driven by tools

The week's runs went wrong where pace guessed from the model's words: 105 reviews for "no progress" (38 of them while
the run waited, 3 of which said `PACE: WAITING`), 21 plan turns on plans that had their steps, a goal claimed in prose
and never checked, two false locks after a checkout. From here the model tells pace what it did through tools, and
pace holds the run's state.

- [ ] **Every bin type-checked.** `tsconfig.json` includes neither `bin/` nor `adapters/views.ts`: include them and fix
      what `tsc` finds, so the new fleet bin is checked. The check that fails today is the red.
- [ ] **ADR 0027: the meter and the driver, and runs driven by tools.** Write it: the two modules and the one
      question between them (the room); the run as a state machine in `core/`, moved by tool calls and pace's events
      (a turn ended, a wait cleared, the Check finished, a compaction, an interrupt, a task answered); the six tools
      and their inputs; the kinds of wait, their bounds, why no free-form command, and which turns Claude Code or
      human-in-the-loop already start (a background shell or subagent finishing, a task answered), on which pace only
      clears the wait and sends nothing; tool registration (at `session.start`, answered by `tool.call` hooks, pinned
      with `tool.describe` `isDeferred: false`, refused with no run on; the engine has no unregister); the Check
      under `$.process.spawn` dies with the module, so a Check under way is run again on resume; per host: ACP
      through the MCP server, Codex through it with its config lines printed, pi natively, Hermes through its bridge;
      how the server knows its session (a key the host passes in its environment) and who wakes the session (the
      host's process reads the run's state at each turn's end and on a timer; one writer of the feed). No code.
- [ ] **The meter apart from the driver.** `forModel` moves from `core/auto.ts` into the meter (`core/throttle.ts:7`
      imports it from the driver today). Red: a test that no meter module imports from `core/auto.ts`,
      `core/ultra.ts` or `core/run.ts`. Behavior unchanged: the suite proves it.
- [ ] **The room, the meter's one answer.** A pure `roomOf(snapshot, model, auto)` returning headroom, gear,
      subagents allowed, a hold and its why (gassed out, a pacing hold), the context's fill and the cache (for a
      handoff), and the pacing notes (`pacingNote`, `core/auto.ts:106-111`). Red: `tests/throttle.test.ts` for each
      field from a snapshot.
- [ ] **The driver asks the room.** `decide` and `decideUltra` read `roomOf` instead of the quotas, the cache and the
      resets (`core/auto.ts:86-102`). Red: a test that the driver imports nothing of the meter but `roomOf`; the
      auto and ultra suites unchanged and green.
- [ ] **The run as a state machine: auto mode's rules.** `core/run.ts`, pure: the run's state (phase, current step,
      wait, block, the Check under way, reviews owed, turns) and `step(state, event, room)` returning the next state
      and a decision, with auto mode's rules (a pause on interrupt, gassed out, a pacing hold, a wait, the stall
      rule, a handoff, the turn cap). Red first, one test per event; `tests/auto.test.ts`'s cases pass through it.
- [ ] **The run as a state machine: ultra pace's rules.** Phases, a review every 5 steps, a review owed carried, 3
      failed checks, 3 quiet reviews, the gear's climb and drop, the fan-out. Red: `tests/ultra.test.ts`'s cases
      pass through `step`.
- [ ] **The run's state stored and read back.** An additive `run?` on `PaceAuto` in prefs, written strictly, read
      defensively; a run stored by an older pace reads as a marker-driven one. Red: prefs read-back tests; types and
      CHANGELOG.
- [ ] **Claude Code runs on `core/run.ts`.** `act`, `actUltra` and `decideAndAct` (`hooks/register.tsx:1024-1186`)
      carry out `step`'s decisions; `lockBroken` (`:1124`) retires once ticks are pace's own. Red: the
      `tests/claude/` autopilot and ultrapilot suites unchanged and green, and a test that a branch checkout during a
      run raises no lock.
- [ ] **The tools registered.** At `session.start` in every session, `pace_step_done`, `pace_replan`, `pace_room`,
      `pace_wait`, `pace_block`, `pace_goal`, answered by `tool.call` hooks, pinned with `tool.describe`
      (`isDeferred: false`), refused with a plain message while no run is on. Red: `tests/claude/` that each is
      listed from the first prompt and refused with no run.
- [ ] **`pace_step_done`, `pace_replan` and `pace_room`.** `pace_step_done(step, evidence)` is refused for a step the
      plan does not have, and pace ticks it in the plan file itself; `pace_replan(why)` owes a review; `pace_room()`
      answers from `roomOf`. Red: `tests/claude/` through the tool calls.
- [ ] **`pace_wait`.** Kinds: a process id, a PR's checks (`gh pr checks <n> --json bucket,name,state` through
      `$.process`), a file, a human-in-the-loop task, a subagent, a background shell, a time; each with a maximum and
      a poll interval within the playbook's rule. A task, a subagent or a background shell clears on the turn Claude
      Code or human-in-the-loop starts for it (pace's `prompt.submit` sees it) and pace sends no prompt of its own;
      pace never calls `list_tasks`, which would take the answer from Claude. The others wake the session with what
      happened, cleared or timed out. Red: `tests/claude/` on the fake clock, one test per kind and one timeout.
- [ ] **`pace_block`.** Parks the run on a task id with no prompt sent while parked; the turn human-in-the-loop starts
      with the answer resumes it. Red: `tests/claude/`.
- [ ] **`pace_goal`.** Returns at once and runs the Check detached (the spawn from group A), then wakes the session
      with PASS, or with the failing output and a review owed; a Check under way when the module unloads is run again
      on resume. Red: `tests/claude/` with a passing, a failing, a timed-out and an interrupted Check.
- [ ] **The turn's end.** A turn that ended with no pace tool call: nudged once ("say what you did with a pace tool"),
      then read as continue; the `PACE:` markers map onto the same events as a fallback. A compaction, an interrupt or
      a task's answer resumes from the stored state. Red: `tests/claude/` for each, and that a run with steps never
      gets the plan prompt again.
- [ ] **Prompts and tool descriptions carry the protocol.** Auto mode's and ultra pace's system-prompt protocol, the
      plan, review and work prompts, and each tool's description say what to call when, with no path to look up; the
      never-auto-answer message points to `pace_block`, and `Reviewers:` is said. Red: the prompts' tests.
- [ ] **`bin/pace-mcp.ts`.** An MCP server on stdio with the six tools over `core/run.ts`, its session from a key in
      its environment, the run's state in a file the host's process reads (one writer of the feed: the host). Red:
      `bin/pace-mcp.node-test.ts` drives it over stdio with a minimal client (no new dependency: the protocol written
      out, as `adapters/acp/` does for ACP).
- [ ] **ACP on the run and the tools.** `bin/pace-acp.ts` runs on `core/run.ts`, adds the server to `session/new`,
      `session/load` and `session/resume` (`adapters/acp/proxy.ts:58-62`, stdio form `{name, command, args, env}`)
      and starts the turn a cleared wait asks for. Red: `adapters/acp/proxy.test.ts`, `bin/pace-acp.node-test.ts`.
- [ ] **Codex on the run and the tools.** `adapters/codex/hook.ts:264` runs on `core/run.ts`; `scripts/codex.ts install`
      prints the `[mcp_servers.pace]` lines to add (it never writes `~/.codex/config.toml`); the Stop hook says a
      cleared wait within its budget (`HOOK_BUDGET_MS`), else at the next turn. Red: the hook's and the install's
      tests.
- [ ] **pi on the run and the tools.** `adapters/pi/extension.ts:378` runs on `core/run.ts`, and the extension registers
      the six tools natively (pi has no MCP). Red: `adapters/pi/extension.node-test.ts`.
- [ ] **Hermes on the run and the tools.** `bin/pace-hermes.ts:144` runs on `core/run.ts`; the tools travel over the
      existing bridge, or the install prints the `mcp_servers` lines; the ADR's choice. Red: the bridge's tests.
- [ ] **The markers deprecated.** README (auto mode, ultra pace, the tools), `.agents/ultra-pace.md` rewritten for
      tools, CHANGELOG. *(review)*

### C. Herdr out, tmux and ACP in

- [ ] **ADR 0026: tmux is the surface.** Write `.agents/decisions/0026-tmux-not-herdr.md`: Herdr leaves, every view
      opens in tmux (split, window, pane options), brnt shows tmux for free (its `@brnt_agent` option), ACP agents'
      views open in tmux too. It supersedes 0001; mark 0001 and the decisions index so. No code in this step.
- [ ] **Shared pure code out of `adapters/herdr/`.** Move what other hosts need (`send.ts`'s form logic, `draw.ts`'s
      `statusOf`, `openAgents`, `ageOf`, `open.ts`'s `paceViewOf` and `ALREADY_OPEN`) into `core/` or `adapters/`
      with their tests, imports updated, behavior unchanged (the suite proves it). `core/fleet.ts`'s `HerdrAgent`
      becomes `FleetAgent`-shaped for any terminal.
- [ ] **tmux in one place.** A pure module (`core/tmux.ts`) that builds the tmux commands pace runs: a split, a
      window, a pane option set and read, the pane listing format and its parse (`#{pane_id}`, `#{pane_current_path}`,
      `#{pane_title}`, `#{@brnt_agent}`, `#{@pace_view}`), focus (`select-window`, `select-pane`, `switch-client`),
      and `@brnt_agent` parsed to an `AgentStatus`: its value is `key=value` pairs joined by `:`
      (`state=done:app=claude-code:pid=2408:host=…`), unknown keys ignored, the host never kept. A pane listed twice
      (linked windows) counts once. With no `@brnt_agent`, the status comes from the agent's feed (working while a
      turn runs, idle after). Unit tests first, on made-up values, never a real host name.
- [ ] **A terminal is a tmux pane.** Every host writes `$TMUX_PANE` as the feed's `terminal` where it wrote
      `HC_TERMINAL_ID` (`hooks/register.tsx`, Codex, Antigravity, pi, ACP, Hermes); old ids still parse and simply
      match no pane. Red: each host's feed test.
- [ ] **A view found again.** `/pace` sets `@pace_view` on the pane it opens and, next time, finds it with
      `list-panes -a` and focuses it instead of opening another; a pane that is gone is opened again. Red: for Claude
      Code a `tests/claude/` test through the world's process fakes (as `tests/claude/band.test.ts` fakes tmux); for
      the Node hosts (`adapters/views.ts`) a Node test with a fake `tmux` on the `PATH` that records its calls.
- [ ] **The fleet's agents from tmux.** Pure: the pane listing and the feeds (and ql's) into `fleetModel`'s input
      (`core/fleet.ts`), as Herdr's `herdrAgents()` built it: pane, folder, branch, status, context. Red: the model's
      rows from a made-up listing.
- [ ] **The fleet drawn.** `bin/fleet.ts` draws `fleetModel` full screen: the three tabs, ql's feeds, the
      recommendation, as lines from `core/view.ts`, redrawn only when its inputs change. Red: an end to end test in a
      scratch home with a fake `tmux`, reading the frame.
- [ ] **The fleet's keys, mouse and focus.** Tabs and rows by keys and mouse as `bin/activity.ts` takes them; enter or
      a click focuses the agent's pane (`select-window`, `select-pane`, `switch-client`). Red: the fake `tmux` records
      the focus.
- [ ] **`/pace fleet` opens the new fleet.** On every host, where `bin/band.ts --fleet` opens today (commit aab9af5);
      `bin/band.ts --fleet` goes or points at it. Red: each host's open test.
- [ ] **A harness's pane, every session pooled.** `/pace pane <provider>` in tmux draws every live session of that
      harness together, as Herdr's pace pane did; today `bin/band.ts --pane` draws one feed. Red first.
- [ ] **Send work in tmux.** From the fleet, Send work opens a pane with the form (folder, agent, task), asks before it
      starts, starts the work with `new-window -n <name> -c <folder> <argv>` (the task handed as the agent's first
      prompt, never typed into a shell string) and clears for the next task, as Herdr's did. Red: the commands built
      (pure) and the end to end with a fake `tmux`.
- [ ] **The load check, on Node.** `testing/load.ts` and Herdr's budget check go with `scripts/herdr.ts`; keep them for
      what stays: each Node view's read and draw, and the band client's call, on a week of feeds, within a budget
      (a client call well under the engine's 1 s). Red: the budget test fails on a deliberately slow step.
- [ ] **No `herdr` surface.** `core/api.ts` loses the `herdr` surface and its routing; each host stops adding it
      (`HC_TERMINAL_ID` checks in register.tsx, Codex, pi, Antigravity, ACP, Hermes); `/pace band` opens a short
      split under the session. Tests that faked `herdr-app` fake `tmux` instead, red first where behavior changes.
- [ ] **ACP's views.** `bin/pace-acp.ts` opens views in tmux like the other Node hosts, and its docs name the ACP
      clients it is used with (not Herdr). Red: `adapters/acp/proxy.test.ts` and `bin/pace-acp.node-test.ts`.
- [ ] **Herdr deleted.** Remove `adapters/herdr/`, `scripts/herdr.ts` and its test, `testing/herdr.ts`,
      `tests/claude/herdr.test.ts`, the tsconfig entries, the Herdr check in `.agents/README.md`'s definition of done and `core/account.ts`'s note on Herdr's missing TextEncoder
      (keep the code if it still serves; say so). The whole suite stays green with nothing skipped.
- [ ] **Docs without Herdr.** README (views, the fleet, install), `.agents/README.md` (the architecture list, the
      guardrail and check that named `scripts/herdr.ts`), `.agents/hosts.md`, the playbook's host table,
      `.agents/live-test.md`, `.agents/antigravity.md`, `.claude/skills/changing-pace/SKILL.md`, and CHANGELOG
      *Unreleased*. Herdr feeds' old terminal ids are noted as ageing out. ADRs keep their
      history; 0026 is the current word. `scripts/goal-check.sh`'s grep comes back empty.

### D. Ready to share

- [ ] **Nothing of the author's.** Find every path, account, email, company or host name of the author's in code,
      tests, docs and the manifests (`/Users/`, `brunorosa`, `Briko`, a machine's host name, personal repo names in
      examples) and make them generic. Kept: `plugin.json`'s author and repository, `marketplace.json`'s owner,
      `LICENSE`, and the README's install line. Red: a Node test that fails on any of them outside those.
- [ ] **A fresh install, from the README alone** *(review)*. The branch is not pushed, so install from this folder
      as a local marketplace (`claude plugin marketplace add <this folder>`) or with `CLAUDE_CODE_PLUGIN_DIRS`, with
      no login and no network: `claude plugin validate`, `claude plugin test`, and the bins on a scratch home. Fix
      what the README gets wrong: requirements (Node, tmux), what each `/pace` command does, what is stored where, and
      where a contributor gets `.claude-plugin/types` for `tsc` (it is laid by Claude Code, not committed). Log what
      was run under Revisions.
- [ ] **The command table matches `USAGE`.** A Node test reads the README's command table and `core/command.ts`'s
      `USAGE` and fails on a command in one and not the other. Red: it fails on today's README, or it passes and the
      step says so.
- [ ] **Security pass** *(review)*. Review the hooks and bins for what someone else's machine would run: the Check runs through
      `sh -c` from the captured plan line, tmux commands built from feed values (quote every argument, never
      interpolate a feed's text into a shell string), files written under `~`. Fix with tests what is found.
- [ ] **CHANGELOG and README final read** *(review)*. *Unreleased* lists every change of this run in the user's
      words. Run `sh scripts/goal-check.sh` and end with
      `PACE: GOAL` only when it prints `PASS` in the same turn.

## Later (outside this goal)

- Release 1.0.0: bump `plugin.json`, move *Unreleased*, tag and push (needs the user).
- Parallel steps across repos; one handoff per goal archived at its close; a closing-report template; a
  plan-time checklist (labels, waits, Check time, permissions the plan needs); an owner-approval task for a
  protected file.

## Revisions

- 2026-11-16 · the plan written from the diagnosis of the ai-quoting-prototype runs and the Herdr-to-tmux survey.
- 2026-11-16 · reviewed: Check past ten minutes split out, rules for a run driven by the old pace, Herdr's
  pooled pane, Send work's confirm and the load check kept, brnt's value parsed as pairs, big steps split.
- 2026-11-18 · restructured (the user): auto and ultra driven by tools (group B, ADR 0027) instead of marker fixes;
  four marker-heuristic steps dropped, the fan-out pickup folded into `pace_wait`; every week on the band.
- 2026-11-18 · reviewed: tools registered at session start and pinned (no unregister in the engine); waits on
  tasks never call `list_tasks`; pi native, Codex and Hermes by printed config or the bridge, ACP by the proxy;
  the meter split from the driver first; one step per host onto `core/run.ts`; bins type-checked before B.
