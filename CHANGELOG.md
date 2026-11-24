# Changelog

## Unreleased

- **Pace runs as written on a machine with an odd path, and says what it will run.** A home with an apostrophe, a space or a backslash in it (a name like O'Brien in the user folder) no longer breaks a view: `showInSplit` takes the program as an argument list and `core/tmux.ts` quotes it once for the shell tmux hands it to, in Codex, pi, ACP, Hermes, the fleet and Send work, and the launcher scripts of Claude Code, Codex and Antigravity quote every word the same way (their three copies of the quoting are gone, and `testing/seams.node-test.ts` fails on a new one). The install scripts write the repo's path as a string of the file's own language, so `scripts/pi.ts`, `scripts/codex.ts`, `scripts/hermes.ts` and `scripts/antigravity.ts` produce a working extension, skill, config lines and hooks for such a path (`scripts/paths.node-test.ts` reads each back as the language reads it). A session id with a `/` or `..` in it is made safe in the names of the four files Claude Code keeps under `~/.claude` (`hooks/files.ts`; a UUID is unchanged, so no existing file moves). `/pace ultra`'s answer now names the Check it will run (`Ultra pace on: PLAN.md (Check: …)`), as the band's ultra row and `/pace status` do, so it is read before the first turn; auto mode's answer is as it was. Send work refuses a folder that is no directory and says so, where tmux would have started the agent somewhere else. Nothing stored changes.
- **The README, tried on a fresh copy.** It now says how to install from a clone (`claude plugin marketplace add /path/to/pace`, `claude plugin install pace@pace`, or `claude --plugin-dir`), a section *What pace stores* says where each file goes (feeds, log, account key, MCP folder, each host's folder, `~/.claude/pace-*`), what pace reads and that the only calls off the machine are Claude's usage endpoint and warm mode's ping, and Development says that Claude Code lays the types `tsc` needs in `.claude-plugin/types` the first time a session loads the plugin from the folder. `scripts/readme.node-test.ts` fails when the README drops any of them.
- **The README's command table and Codex's hint match what pace has.** The table gains `/pace split`, `band`, `activity` and `close`, which `USAGE` had and it lacked, and the hint of `/prompts:pace` gains `split`, `activity`, `refresh` and `timeline`, which Codex carries and it did not name. `testing/commands.node-test.ts` fails on a command in `USAGE` and not in the table, on one in the table `USAGE` lacks, and on a hint that differs from what Codex carries (read from `route`, so a command pace adds to Codex shows up as a missing hint).
- **Nothing of the author's in the tree.** The sample emails of the account tests, the example repository names, an ADR's project name and the plan's own paths are generic; the three planning notes at the repo's root (the open-sourcing plan and two test runs of ultra pace) are archived under `.agents/` as `roadmap-*.md`. `testing/names.node-test.ts` fails on a home path, the author's name, the company's, a work repository's, a default machine name or the plan's worktree in any tracked or new file, but the manifest's author and repository, the marketplace's owner, the LICENSE and the README's install line.
- **The contributor docs without Herdr.** `.agents/README.md`, `.agents/hosts.md` (rewritten around tmux: the views, `@pace_view`, the fleet from `tmux list-panes`, Send work as a new window), the playbook, `.agents/antigravity.md` and the `changing-pace` skill say what runs now, and `.agents/README.md`'s architecture list names every module (`core/prefs.ts`, `driver.ts`, `tmux.ts`, `viewspec.ts`, `send.ts`, `readme.ts`, `adapters/mcp/`, `bin/pace-mcp.ts` were missing). The record of the 2026-11-05 live test, made through Herdr, is kept as history under its dated name (`.agents/review-2026-11-05-live-test.md`). `testing/docs.node-test.ts` fails when a contributor doc names Herdr or its terminal variable, or when a module is missing from the list.
- **The README without Herdr, with ACP.** The section *Codex, pi and Herdr* is *Codex, pi, ACP and tmux* (its anchor moves with it): a feed's terminal is `$TMUX_PANE`; `/pace` opens in a tmux split, `band` a short one under the session and `fleet` the fleet, each found again through the pane option `@pace_view`; the two Herdr mods' sections are one about the fleet in tmux (`bin/fleet.ts`: agents from `tmux list-panes` and brnt's `@brnt_agent`, the keys and the mouse, Send work opening a new tmux window); the requirements say tmux 3.0 or later for Send work and `git` optional; and a new paragraph says how to run `pace-acp` as an ACP client's agent command, with every `--host` and `--provider` it takes. `scripts/readme.node-test.ts` fails on a README that names the multiplexer or its terminal variable, or that does not name the bin and every host and provider.
- **Every TypeScript file is type-checked.** `tsconfig.json` includes whole folders (`hooks`, `core`, `types`, `tests`, `testing`, `scripts`, `bin`, `adapters`) instead of a list, so the scripts, the Node-only tests and the test helpers are under `npm run typecheck` too, and `testing/tsc.node-test.ts` fails on a tracked `.ts` or `.tsx` file `tsc` does not list. Tests only; no change to what pace does.
- **Dead code the views left, removed.** `bin/band.ts --pane` (one feed's charts: `/pace` opens a harness's pane, `--harness`, on every host) and Send work's popup form are gone, with a dozen exports nothing called (`ageOf`, `statusOf`, `openAgents`, `afterStart`, `startGears`, `shiftGears`, `maxMs`, `readOptionCommand`, Antigravity's `bandArgs`, a fleet agent's `ctx`). `liveOf('pane', …)` needs the harness it draws, in the types and when run. Nothing stored changes.
- **The Herdr mods are deleted.** `adapters/herdr/` (the pace mod, the fleet mod, their drawing, opener and Send work popup), `scripts/herdr.ts` (the build, install and check), its test and `testing/herdr.ts` (the runner inside Herdr) are gone, with their entries in `tsconfig.json` and `.oxlintrc.json` and the Herdr check in the definition of done: every view they gave runs on tmux (`bin/fleet.ts`, `bin/band.ts --harness`, `bin/send.ts`, `bin/activity.ts`). `core/account.ts` keeps its by-hand UTF-8 (it still serves: the core uses no runtime's codec). Nothing stored changes.
- **`pace-acp` names its clients.** Its header says the ACP clients that run it are Zed, a JetBrains IDE or any client that starts its agent by a command, not Herdr; under tmux a `/pace` typed to a proxied session opens the harness's charts in a split and, typed again, focuses it (pinned by `bin/pace-acp.node-test.ts`). No behavior change.
- **No Herdr surface.** `HC_TERMINAL_ID` no longer makes any host open a view in Herdr: Claude Code, Codex, pi, Antigravity, the ACP and Hermes bridges drop the `herdr` surface (`core/api.ts`'s `Surface` loses it, and `PaceAction`'s `open` loses `fallback`, which only Herdr used), so `/pace` opens in a tmux split, a terminal window or where the host draws it, and says nothing of Herdr. `/pace band` on a host with no band of its own opens a short split (8 rows) under the session, every other view beside it at 64 columns (`core/viewspec.ts`'s `splitOf`, taken by `adapters/tmux.ts`'s `showInSplit`); Claude Code's own band is still above its prompt. `adapters/codex/open.ts` is the tmux opener alone (`openInHerdr` and `paceViewOf` are gone). The Herdr mods stay in the tree until they are deleted. Nothing stored changes.
- **`/pace` from Codex's skill, and from Antigravity, opens in tmux.** `node adapters/codex/open.ts [band|fleet]`, which the Codex skill runs when the hook is not trusted, now opens the view in a tmux split of the Codex's own pane (found by its feed's terminal), marked as the hook marks it (`pane:codex`, `band:<session>`, `panel`), so a view the hook opened is focused, not opened again; outside tmux, or where tmux cannot split, it prints why and exits 1. Antigravity's hook gains the tmux split as a surface, ahead of its Terminal window. Herdr's opener stays until the Herdr surface goes. Nothing stored changes.
- **Send work, in tmux.** The fleet's top row has a Send work chip (after its three tabs): enter or a click opens `bin/send.ts` in a split of its own (pressed again, it focuses the one open). The form takes the host (the one with the most room is recommended, Claude or Codex), the folder (those its agents work in, else home) and the task, by typing, tab and the arrows, or clicks; enter on the task asks once more, and Confirm starts the agent in a new tmux window in that folder, named for the task, with the task as its first prompt, and clears the form for the next one. The task is handed to tmux as an argument of its own after `--`, never typed into a shell string, so quotes, `;`, `$(…)` and a leading dash are the agent's to read, and a `#` in the window's name is escaped, since tmux expands formats in it: this needs tmux 3.0 or later, which runs a command given as several arguments directly. A tmux that cannot start it says so and keeps the task. Nothing stored changes.
- **A harness's pane draws every live session of it together.** `node bin/band.ts --harness <provider> [--account <id>]` shows the harness's name and how many sessions are live on it, then the charts of its quota grown to fill the pane (two accounts of one provider are two panes; none live says so). `/pace` and `/pace split` in tmux now open it for Codex, pi, the ACP and Hermes bridges and Antigravity's window, instead of the charts of one session's feed, and the split is marked `pane:<provider>` (and the account), so a second session of the same harness focuses the pane open and never opens another. Claude Code's own viewer keeps one session's key, now `viewer:<session>`, so it can never be taken for a harness's pane. Nothing stored changes.
- **`/pace fleet` opens the new fleet, on every host.** In a tmux split (or a terminal window), Claude Code, Codex, pi, ACP and Hermes now run `bin/fleet.ts`, the screen that reads tmux's panes, takes keys and the mouse and goes to an agent's pane, where they ran `bin/band.ts --fleet`; the split is still marked `panel` and found again, not opened twice. `bin/band.ts --fleet` is gone (`bin/band.ts` is the band and the charts), and `--terminal` takes a tmux pane. Nothing stored changes.
- **The fleet takes keys and the mouse.** In `bin/fleet.ts` the arrows move across the tabs and down the agents that have a pane, enter or space on a tab shows that view and on an agent goes to its pane (`select-window`, `select-pane`, `switch-client`), and a click does the same on a tab or an agent's line; q quits and gives the terminal back. The focus follows an agent by its pane, so a refresh that reorders agents never moves it onto another. A list longer than the screen scrolls to the agent in focus, with the lines above and below counted, never cut in silence. Nothing stored changes.
- **The fleet, full screen, from tmux** (`node bin/fleet.ts [--tab provider|repo|urgency]`). Every agent tmux runs (`core/fleet.ts`'s `liveAgentsOf`) and every provider's quotas as three tabs (the tabs are chips, as in activity), with ql's state, the branch of each agent's folder (asked of git once a minute) and the recommendation of where the next piece of work goes. It asks tmux for the panes every two seconds, reads the feeds, ql's and the log again only when a file changed or the minute turned, and works out and draws a frame again only when something it shows changed; a screen longer than the terminal says how many lines it left out. `--once` draws one frame and exits. Keys, the mouse and focusing an agent's pane, and `/pace fleet` opening it, are the next steps: `/pace fleet` still opens `bin/band.ts --fleet`. Nothing stored changes.
- **The fleet's agents come from tmux's panes.** `liveAgentsOf` (`core/fleet.ts`, pure) turns `tmux list-panes` into the agents `fleetModel` reads, in place of Herdr's own list: a pane runs an agent when its `@brnt_agent` says so or a live pace or ql feed names it as its terminal, each pane once, with its folder, its title, its host (the pane's app, else its feed's, else ql's) and its status (the pane's word, else ql's state, else what its feed implies); a shell has no row. Not drawn yet: `bin/fleet.ts` follows. A pane whose program ended (`remain-on-exit` keeps it, listed `#{pane_dead}`) is no agent and no open view, so `/pace` opens a view anew rather than focus a dead pane. Nothing stored changes.
- **A view is found again, not opened twice.** In tmux, every split pace opens (the charts, the band, the plan's timeline, the fleet, activity) is marked with the view it shows, in the pane option `@pace_view` (`pane:<session>`, `band:<session>`, `plan:<session>`; `panel` and `activity` are one for every session), and the next `/pace` finds it with `tmux list-panes -a` and focuses it (`select-window`, `select-pane`, `switch-client`) instead of opening another. It no longer depends on what the process remembers, so a split opened before Claude Code restarted is found, and another session's charts are never taken for this one's; a pane that is gone is opened again. Claude Code, `pace-acp`, the Hermes bridge, Codex and pi share it (`adapters/tmux.ts`, `core/tmux.ts`'s `viewPaneOf` and `core/viewspec.ts`'s `splitKeyOf`). A run's start opens the plan's sidebar as before and does not take focus from the session when it is already open; `/pace plan` does. Nothing stored changes.
- **Auto mode and ultra pace are driven by tools.** Claude Code now lists six tools, `pace_step_done`, `pace_replan`, `pace_room`, `pace_wait`, `pace_block` and `pace_goal`, from the first prompt of every session. A run moves on the model's calls, not on the last line of its reply: a step done is ticked in the plan file by pace, a replan owes a review, a wait returns at once and pace wakes the session when it is over. With no run on, a call is refused with how to start one; a subagent's is refused, so two loops never move one run. The `PACE:` markers still work as a fallback.
- **A feed names its session's model.** Each host writes the model the session runs on into its feed where it knows it (Claude Code's band model, Codex's rollout, pi's session, an ACP agent's model option, Hermes's own calls), and the band, the pane and the fleet draw the weeks that model draws on instead of every week. A feed from before, or a host that does not say, shows every week as it did.
- **A feed's terminal is the tmux pane.** Every host writes `$TMUX_PANE` as its feed's `terminal`, where it wrote Herdr's terminal id. A feed written before still parses: its id matches no pane and ages out.
- **The README is data.** `README.json` is the source, edited by section; `README.md`, which GitHub and the marketplace render, is generated from it by `node scripts/readme.ts` and says so on its first line, and `node scripts/readme.ts --check` (in CI and the checks every change passes) fails when the two differ.
- **No lock on a checkout.** Ultra pace's lock on ticked steps no longer fires when the branch checked out changed during a turn (or since the last one): the plan an older branch holds is no one's edit, and the run's baseline is the plan as it now stands.
- **The `PACE:` markers are deprecated.** Auto mode and ultra pace are driven by the six tools (README, *The tools*); the last-line markers still work as a fallback and map onto the same events. The legacy `decide` and `stepOf` are gone from the core, their rules held by the run machine and the meter's room.
- **Hermes runs on the run and the tools.** The bridge drives auto mode through the shared run: `/pace auto` refuses a missing plan and keeps its name on disk, a turn with no tool call is nudged once, and the agent's calls come through pace's MCP server. `node scripts/hermes.ts install` prints the `mcp_servers:` lines to add to `~/.hermes/config.yaml` (it never writes that file).
- **pi runs on the run and the tools.** pi registers pace's six tools natively and drives auto mode and ultra pace through the shared run: `/pace auto` refuses a missing plan and keeps its name on disk, a turn that made no tool call is nudged once, and a refused call is an error pi shows the model. Ultra pace on pi now follows the machine's gear where pi's model names match it, in place of pi's own ladder.
- **Codex runs on the run and the tools.** The Codex hook drives auto mode through the shared run: `/pace auto` refuses a missing plan and keeps its name on disk, a turn with no tool call is nudged once, a wait or hold that clears within the hook's budget is carried on in the same Stop, else at the next turn. `node scripts/codex.ts install` prints the `[mcp_servers.pace]` lines that give Codex pace's tools (it never writes `config.toml`).
- **ACP agents run on the run and the tools.** `pace-acp` gives every session pace's tools as an MCP server, carries `/pace auto`, `ultra`, `resume`, `off`, `burst`, `ignore` and `status` through the shared commands (a missing plan is refused, a name kept as on disk), and drives the run through the machine: a turn that makes no tool call is nudged once. Ultra pace over ACP now needs a plan with a goal, not an agent that offers a model option.
- **`bin/pace-mcp.ts`, pace's tools as an MCP server.** For the hosts that cannot register tools (ACP agents, Codex, Hermes): the same six tools over stdio, from `PACE_MCP_KEY` and `PACE_MCP_DIR`. The host's process keeps the run in a file the server reads and takes the calls the server queued; the server writes nothing else.
- **The instructions say to use the tools.** Auto mode's and ultra pace's instructions, the declined-question message and the verify prompt name `pace_step_done`, `pace_wait`, `pace_block`, `pace_room`, `pace_replan` and `pace_goal`, say to wait with `pace_wait` and never a script's `sleep`, and keep the `PACE:` lines as a deprecated fallback.
- **A turn that ends with work in flight is waiting, not stalled.** In Claude Code, a turn that stops with a script, shell, subagent or monitor still running, or a cron set, is no longer nudged to say what it did: the run waits for what wakes the session.
- **A run's state is kept, and read back.** A run now stores its own state beside the plan, the turns and the gear: the wait it is in, the block it is parked on, the Check under way, the reviews owed. A run stored by an older pace has none and is driven as before; one that does not parse is dropped, a wait that does not is left out. After an unload, a wait is armed again with what is left of each item's maximum (one past it times out at once) and a Check under way is run again.
- **Ultra pace's pacing note counts the session's quotas.** The note ultra pace puts in each prompt (a week over pace, a brisk rate) was
  built from every quota but the ignored ones, so a model's week the session was not on could appear in it. It now reads the same room
  the hold and the gear do: the quotas the session's model draws on, less the weeks the run ignores.
- **Every bin is type-checked, strictly, and linted.** `tsc -p .` covered neither `bin/` nor the hosts' hooks and extensions, so
  the edits of the last steps to `bin/pace-acp.ts`, `bin/pace-hermes.ts`, `adapters/codex/hook.ts` and `adapters/pi/extension.ts`
  were never checked. It now includes them (`@types/node`, in a new `package.json` that lists dev tools only: `@types/node`,
  `typescript`, `oxlint`; `npm install` once), with `noImplicitReturns`, `noUnusedLocals`, `noUnusedParameters`,
  `noFallthroughCasesInSwitch`, `noImplicitOverride`, `allowUnreachableCode: false`, `noUncheckedSideEffectImports`,
  `verbatimModuleSyntax` and `erasableSyntaxOnly` (what Node needs to run the `.ts` files by stripping types) on, and `npm run lint`
  (oxlint, under a second over the repo, `.oxlintrc.json`: correctness and suspicious code as errors, the Herdr code left out
  until it is deleted). What they found and is fixed: `afterTurn` in the Hermes bridge returned a value from a `void` function,
  three functions with a path that returned nothing, dead imports and helpers in `bin/pace-acp.ts`, the Antigravity hook,
  `core/view.ts` and three engine tests, and `new Array(n)`. `testing/node-free.node-test.ts` keeps `process`, `Buffer`, timers
  and `node:` imports out of `hooks/`, `core/` and the engine tests, which `tsc` refused before `@types/node` made them
  known everywhere. CI runs the lint. Not on: `exactOptionalPropertyTypes` (19 errors, most against the engine's own prop
  types) and `noPropertyAccessFromIndexSignature` (398).
- **The band's render makes no file call.** The render read the other harnesses' feeds, the log and the account file
  itself whenever the last read was a minute old, and a minute's tick that came a few milliseconds under a minute
  after the last read skipped its own and left it to the next render; the day's pruning ran there too. The feeds are
  now read in the background (`refreshShared`: the minute's tick and `/pace refresh` always read, a turn's end reads
  when the last read is a minute old, one read at a time), pruning runs at the session's start, and the render
  draws what was read: a session's very first draw, before the first read, shows its own figures. `tests/claude/idle.test.ts`
  holds the render's file-call budget, none.
- **`/pace status`.** "What command enables ultra?" and "where were we?" were asked in the middle of a run, with nothing to
  answer them. `/pace status` now says, in a toast, where the run is: the mode, the plan, the step it is on (the first
  one not done, with how many are done), the turn, ultra pace's phase and gear, burst and the weeks it ignores, whether
  it is paused, held until when or waiting, and the command to resume or stop it; with no run, how to start one. It
  changes nothing and sends the model nothing. `/pace auto status` and `/pace ultra status` (a usage error since
  *Keywords are not plans*) now say to use it. Claude Code, Codex, pi, ACP and Hermes; the step is read from the plan in
  Claude Code only.
- **A model's week ignored.** A Fable week gassed out held a run that was working on another model's quota, and a week
  over pace took ultra pace's gear down though the run did not spend it. `/pace auto ignore <model>` (`fable`, or a
  model id; `off` takes it back) now takes that model's own week out of auto mode's and ultra pace's decisions: its
  holds, the gear's room, and the pacing notes in the prompts. The 5-hour window and the all-models week still count,
  a hold under way ends at once, and the band keeps drawing the week and says `ignoring fable wk` under its figures.
  Claude Code, Codex, pi, ACP and Hermes; `ignore` on the run in prefs and feeds: additive, older runs read as none.
- **Burst means push.** `/pace auto burst` stopped auto mode holding for pacing, but under ultra pace a quota over pace
  or bursting still took the gear down to ease, so a run told to spend now slowed itself. In burst the headroom is now
  push whatever the rate, and only a quota already gassed out holds: Claude Code, pi and ACP. The gear still climbs one
  notch at a time, on the second decision.
- **Quality gates keep their reviewers.** At the ease gear (one subagent, on haiku) a run spawned no subagent and ran its
  code and security reviews inline. A `Reviewers:` line in the goal (`Reviewers: code-reviewer, security-review`; a
  plugin's agent by its short name too) now names the subagent types that are quality gates: pace lets them run on the
  model they ask for, leaves them out of the gear's subagent count, and the work prompt names them. Captured with the
  run at the start (`reviewers` on ultra pace's run: additive, older runs read as none).
- **Questions pace does not answer.** While it worked alone, pace answered "who merges a PR that creates a database" and
  "accept the change to a protected file" with the recommended option, at once. A question on merging, secrets,
  credentials or protected files is now the user's: pace declines it and tells Claude to give the user a task and keep
  working, ending with `PACE: BLOCKED` only when nothing else is left. A plan can name more with a `Never auto-answer:`
  line (`Never auto-answer: database, deploys`), captured with the run at the start so an edited line changes nothing
  (`neverAnswer` on the run: additive, older runs read as none). Any other question is answered as before, and both
  protocols say which are the user's.
- **A Check past ten minutes.** The engine stops `$.process.run` at ten minutes whatever it is asked, so a Check of
  11m40s failed twice with no defect. Ultra pace now spawns the Check (`$.process.spawn`) on its own timer at the
  plan's `Check timeout:` (an hour at most, ten minutes when there is none) and leaves the child's loop to kill it. A
  Check that outlasts its limit is stopped and the review says "The check took longer than 20 minutes and was stopped",
  with the end of its output so far; one that could not start says "The check could not start: …". The planner's
  instructions tell it to time the Check and set the line.
- **The Check's time limit comes from the plan.** A Check of 11m40s failed twice with no defect: ten minutes was the
  only limit, and a plan could not say otherwise. A `Check timeout:` line in the goal (`Check timeout: 20m`, `1h`,
  `90s`, with any words after it) is now read with the goal, kept to an hour, ten minutes when there is none, and kept
  out of the goal's text, where it used to land. Ultra pace captures it at the start with the check, so an edited line
  changes nothing, and stores it on the run (`checkTimeout`, in minutes: additive, older runs read as ten).
- **One mode at a time.** Starting auto mode while ultra pace ran, or the other way, left both prompts queued with no
  turn between them (six times in a week of runs). Starting one now stops the other first and says so in the toast
  ("Ultra pace stopped. Auto mode on: …"). A prompt a run had not yet sent is taken back when that run is stopped,
  replaced or turned off with `/pace auto off`, and a run started while a turn is under way sends nothing on top of
  it: the turn's end sends the next prompt, as a hold's end already did.
- **Resume checks the plan, and an empty plan is refused.** `/pace auto resume` and `/pace ultra resume` on a plan that
  has gone now say so ("No such plan file: ROADMAP.md …") and resume nothing, where they sent a prompt about a file
  that was not there; a plan that lost what the run needs is refused too. Auto mode needs a step not yet ticked and
  ultra pace a `## Goal`; a plan without them is refused at the start (before the first-run pane opens) with what it
  needs, as it is on resume. A plan renamed in case while paused resumes under its name on disk.
- **A plan file that is there, by its real name.** `/pace auto ROADMAP` started a run on a file that does not exist,
  and a run's prompts named one plan `ROADMAP.md`, `ROADMAP.MD` and `roadmap.md` (a case-insensitive disk says every
  spelling exists). Claude Code now refuses a plan that is not there ("No such plan file: ROADMAP (in /repo). Did you
  mean ROADMAP.md?", before the first-run pane opens), and a run keeps the name on disk, in every folder of the path,
  for auto mode and ultra pace. Other hosts take this in their own steps.
- **A keyword is never a plan.** `/pace auto on` started a run on a plan file named "on". After `auto` or `ultra`,
  `on`, `off`, `resume`, `burst`, `status` (and ultra's `preview`) are read as what they mean where they mean
  something (`auto off`, `auto resume`, `auto burst [off]`, `ultra preview`), and anywhere else, with more words after
  them (`auto off 12`) or in another mode (`ultra burst`), are a usage error that says what the command takes. A file
  of that name is `./on` or `on.md`.
- **pace does half the work in an idle minute.** A session asked the engine for about 36 things a minute (12 times
  the time, every past day of the log listed again, HOME and the terminal asked each time, `~/.claude.json` read by
  every feed and tick, the minute's tick run twice when the 3-minute timer landed on it, and a whole snapshot built by
  each 15-second cache tick to learn the context's fill). It now asks for about 17: past days with no log are marked
  done, HOME and the terminal are asked once a session, the account is read at most once a minute, the 3-minute timer
  leaves the minute's tick to its own timer, and the cache tick reads the cache alone. What the band shows is
  unchanged. Under heavy load the engine suite fails 1 to 2 tests, not 14.
- **The band shows every week.** It showed the 5-hour window and one week, and Fable's week took the all-models
  week's place for any session, an Opus one too. It now shows the 5-hour window, the session's model's own week where
  the plan has one for it, and the all-models week; with the model not known yet, every week the plan has. The
  status line, its entry, the headline and the weekly advice read the same weeks, so an all-models week over pace
  is no longer left out of them. Below 85 columns the band and the status-line row drop the week with the most room.
  The model comes from the session at its start, a model switch and its first request; the new `pace.model` state
  carries it (additive, nothing stored).
- **The band costs nothing while it is still.** Its client ticked every 80 ms in every session, forever (750 calls a
  minute, each one drawing the band again), and the engine unmounts a client call that runs past a second, which
  happened in five sessions at once on a busy machine. The clock now runs only while something moves: the bars filling
  in, a sheen crossing, a too-fast warning pulsing, or an ultra gear (cruise and push keep their animation while ultra
  pace runs). A still band makes no tick and no call. Calm plays its sheen once, and again when the figures change
  (about 60 frames, 5 seconds, on a wide bar), where it came round every few seconds. Nothing stored changes.
- **`/pace fleet` opens in a tmux split on every host, as `/pace split` does.** Inside tmux it runs `bin/band.ts
  --fleet` in a split beside the session in Claude Code and pi too, where it opened Claude's pane (drawing the charts,
  not the fleet) and pi's overlay; Codex, ACP and Hermes already did. Outside tmux it opens where it did.
- **The rate is smoothed over the last 30 seconds.** A quota's points an hour (and so "% at reset" and "out in")
  are the average of the moment's rate every 5 seconds over the last 30, each from what was known then
  (`rateOf`; the moment's own is `rateNow`). A whole point arriving moves the projection over 30 seconds instead of at
  once; the level, and the warnings on it, stay the moment's. With nothing new in the last 30 seconds there is nothing
  to smooth, and a past moment is worked out once, so a drawing costs what it did. On real data the projection moves
  at most 2.8 points in any 5 seconds.
- **A reading that went back is stale, and dropped.** Within one window a quota's use never goes down, so a reading
  below the highest seen (an idle Claude Code session still holding its last reply's limits, stamped anew) is left out
  of the history (`mergeSamples`, `appendSample`), and a session records its own limits only when they changed. Those
  readings made "% at reset" swing by up to 232 points a minute and showed an idle session's old use; on the same
  three hours it now moves 1.7 points a minute at the median.
- **Activity** ([ADR 0025](.agents/decisions/0025-activity.md)): `/pace activity` opens every metric over all of
  history in a split (Herdr, tmux or a terminal window; `node bin/activity.ts` anywhere): tokens in, out, cache read
  and write, reasoning, dollars, prompts and replies, by day, week, month, year or all of it, broken down by provider,
  account, harness, repo or model, filtered by chips. A reply's tokens are a log event of their own, from Claude Code
  (`turn.complete`), Codex (its rollout's running totals), pi and Hermes; a log header names its harness and folder
  (`h`, `c`). Checkpoints carry each day's activity and are kept for good; a day's raw lines go at nine days.
  Shared core: `core/dims.ts` (what views slice by, the fleet's repo names too), `core/chips.ts`, and `liveOf` in
  `core/api.ts`, the one place a view's live command is worked out for every host.
- **Nothing worked out twice.** A finished day is folded once into a checkpoint (`log/<day>/checkpoint.json`); readers
  keep a `History` that reads only what the log added and works out only the quotas it touched, giving back the same
  feeds when nothing changed. Feeds are parsed again only when they change. The Herdr mods read a burst of changes
  once and draw a view again only when what it shows changed. Measured on 2026-11-06: a reader's pass over the feeds
  and the log went from about 75 ms each time to 0.4 ms with nothing new, 0.4 ms for a prompt on another quota and
  5 ms for one on a busy quota.
- **History moves to an append-only log** ([ADR 0024](.agents/decisions/0024-append-only-log.md)). Each session
  appends the readings, prompts and costs it saw itself to `~/.local/state/pace/log/<day>/<host>-<session>.jsonl`, a
  line an event; feeds are written slim (their `samples` and `prompts` empty, no `spend` or `modelPrompts`), and every
  reader hydrates them from the log (`core/log.ts`). Measured on 2026-11-06: 6.4 MB of feeds held 572 KB of history,
  each reading copied 24 times, each feed of about 200 KB written whole at every event. Feeds written before this still
  count while they last. Eight days are kept; the day folders and feeds older than that are deleted, at most once a
  day. Antigravity still writes its feeds from its own history file, which they carry; readers count it the same way.
- **Spend no longer compounds across feeds.** Merging every feed's copy of the spend as one list summed the copies,
  so each merge multiplied the spend by the number of feeds (seen at up to 1.8e308 dollars a bucket). Copies merge a
  pair at a time (`mergeCopies`), and a bucket past $10,000 is dropped before it can win a merge.
- The fleet's Send work opens as a pane too (**in a pane**, beside **Send work ⇥**): it stays open, follows the fleet
  live and clears for the next task once an agent starts. The pane is recorded under Herdr's shared `fleet.panes`, so
  a second click focuses it. The popup is as before.
- From the review by four agents on four accounts (`.agents/review-2026-11-05.md`):
  - Metering keeps each account's readings its own. `meter` takes readings only from feeds of the session's account,
    and from none while a session that cannot tell has two accounts on its provider. Prompts and spend still pool.
    The adapters' own guards are gone.
  - Claude Code pools the prompts and spend of the other harnesses on its Claude account into its snapshot
    (`pooled`, reading the feeds at most once a minute).
  - A turn count past 10,000 is refused (`MAX_TURNS`), so auto mode always stops.
  - Hosts declare the modes they keep (`Host.keeps`, additive), so `/pace on` over ACP no longer claims a mode that
    nothing runs. A host that can neither ping nor compact says warm mode is not there, instead of pointing in a
    circle.
  - `pace-acp` meters sessions the client loads or resumes, and refuses a host or provider no reader accepts.
  - Hermes keeps one feed file per session and quota, and tells a restarted bridge its sessions again.
  - Making pace's key and numbering accounts is safe in parallel processes.
  - Antigravity's per-model quotas are named as Antigravity's ("Claude Opus 4.6 (Antigravity)").

- Fixes from the live test of every harness (`.agents/review-2026-11-05-live-test.md`):
  - Antigravity's plugin ships a `pace` skill, so `agy` knows `/pace` and never completes it to another skill. The
    hook reads `/pace:pace` as `/pace`.
  - A Herdr chart pane is keyed by provider and account (`HerdrView.account`, additive), so two accounts of one
    provider no longer share a pane.
  - A session that cannot tell its account (pi on ChatGPT) learns from no other account's feeds once its provider
    has two here (`learnsFrom`).

- Hermes Agent (ADR 0023): `'hermes'` is a host (additive). A Python plugin (`adapters/hermes/plugin`, installed by
  `node scripts/hermes.ts install`) runs in `hermes chat` and in the messaging gateway, and hands its events to a Node
  bridge (`bin/pace-hermes.ts`) that runs the core. Each provider call's tokens, cache and context come from
  `post_api_request`, and the account's real windows from Hermes's `fetch_account_usage` (`adapters/hermes/events.ts`
  maps them). `/pace` is answered in place, in the session or the chat. Auto mode's prompts go into the same session or
  chat. A bot has its chat alone, so every view is drawn into it. `adapters/views.ts` is the view-opening shared by the
  two Node bridges. The plugin also handles:
  - Background calls (`post_auxiliary_call`) and subagents' calls are their session's, with no prompt counted, and
    `/pace` keeps its session.
  - A session moving between Claude and ChatGPT keeps a history on each.
  - A pooled credential names its account (`adapters/account.ts`, `accountForIdentity`). It is Codex's own account
    when Codex is signed in here on it.

- Ultra pace's gears on every provider (ADR 0021, `core/gears.ts`): a ladder of the models and thinking levels a host
  offers, ranked lightest first by the provider's families. `core/throttle.ts` picks the notch on any ladder (Claude's
  by default, so Claude Code's gears are unchanged); `startGears` and `shiftGears` run a plan with gears on a host other
  than Claude Code. `/pace ultra` now runs in pi (`pi.setModel`, `pi.setThinkingLevel`) and over ACP
  (`session/set_config_option` on the agent's `model` and `thought_level` options): the plan as auto mode, a gear shift
  at every turn's end. The goal-owned plan, its check and fan-out stay Claude Code's. Contract, additive:
  `PaceAuto.gears` (`PaceGears`), and `PaceGear.effort` widened to any host's thinking level.
- Antigravity installed here: the plugin in `~/.gemini/config/plugins/pace`, and an `agy` shell function in
  `~/.zshrc` that starts it with a CSRF token of its own.

- The core's API (`core/api.ts`, ADRs 0018 and 0022): a host declares its surfaces (Herdr, a split, a window, a pane,
  an overlay, the band, the status line, toasts, an answer) and what pace can do to its agent; `route()` decides what
  each `/pace` command comes to there, `stepOf()` what auto mode's decision does, `warmStep()` warm mode's, and
  `viewLines()` draws any view for any surface. Codex, pi, Antigravity and Claude Code all route through it;
  `adapters/codex/commands.ts`, `piAction`, `piStep`, `piWarm` and `agyAction` are gone, their tests moved to
  `tests/api.test.ts`. Small changes on the way: pi's `/pace split` shows the charts in tmux (it showed the band), the
  status-line answer says "status line" on every host, the in-place band's answer says Herdr can open it, and Claude
  Code's `/pace band` outside Herdr says the band is above the prompt.
- Metering is one rule (`core/meter.ts`): every host's feed is built from what it metered, merged with every live
  feed on its quota, real readings only. pi's spend now counts with every harness's on its quota.
- Accounts (ADR 0017): `PaceFeed.account`, additive, a keyed hash of the sign-in's email (`core/account.ts`; the key
  in `~/.local/state/pace/key`, mode 600; accounts numbered in `accounts.json`, ids only). Claude Code, Codex, pi and
  Antigravity name theirs; pi on ChatGPT, whose token names no email, joins the one account its provider has here.
  The fleet has one row per quota, `Codex account 1 · 1233ab…`; `FleetRow` gains `account` and `name`,
  `FleetMember` gains `session`.
- Antigravity is a host and a provider (`'antigravity'` in `PaceHost` and `PaceProvider`), with a 5-hour window per
  model (`five_hour_<model>`). Its CLI (`agy` 1.5.1, verified live): the language server runs inside `agy`, whose
  CSRF token comes from `ANTIGRAVITY_CSRF_TOKEN`; the hook finds it there, asks over HTTP then HTTPS, and answers
  `/pace` as the message of the turn it ends rather than in a macOS notification.
- The ACP proxy (`bin/pace-acp.ts`, `adapters/acp/proxy.ts`, ADR 0019): `pace-acp -- <agent>` passes every message
  through, meters prompts, cost (`usage_update`) and context into the feed, answers `/pace` without the agent seeing
  it, adds `/pace` to the agent's commands, and runs auto mode by sending the agent its next prompt. Under `agy acp` it
  starts the agent with a token of its own and reads its quotas.

- pi: `adapters/pi/extension.ts`, a pi extension (`node scripts/pi.ts install`) that writes the session's feed
  (`host: 'pi'`) and draws the band above pi's editor and the quotas in its footer. A session paces the quota of its
  subscription sign-in, ChatGPT's as Codex's and Claude's as Claude's; on an API key it writes nothing. pi is told no
  readings, so they are estimated from its spend (`core/estimate.ts`): a window's spend over what it holds, learned
  from a usage limit reached or a live feed's real readings. Until then the band shows each window's spend.
- pi: `/pace` is a pi command (`adapters/pi/commands.ts` decides, the extension carries it out): the views in Herdr,
  the charts or the fleet over pi, the band in a tmux split, `hide`/`show`, `line on`/`off`, `refresh` and on pace
  mode, which lowers pi's thinking level one step for a run while the rate would gas a quota out. Warnings are said
  once per window. Auto mode, ultra pace and the plan's timeline say they are not in pi yet.
- pi: its prompt cache, read from each reply's cache tokens with an hour's TTL; on pace mode compacts a heavy context
  while the cache is warm and keeps a large idle one warm; `/pace warm compact`. Auto mode (`auto`, `off`, `resume`,
  `burst`): the instructions in the system prompt, each next prompt sent after a run, holds on pi's clock, a handoff
  compacting. The plan's timeline in a tmux split or over pi. Ultra pace says it is not in pi yet.
- `resumed()`, a run picked back up with more turns when it ran out, is the core's (`core/auto.ts`), shared by Codex and
  pi.
- Herdr first: in Herdr every `/pace` view opens there first, `pane` and `window` too, and falls back to the harness's
  own when Herdr cannot (`.agents/decisions/0001-herdr-first.md`). Claude Code's `/pace pane` and `/pace window` in
  Herdr now open the charts in a Herdr pane.
- Codex: every `/pace` command. Views open in Herdr first, else in a tmux split or a macOS window, else drawn into the
  answer (`bin/band.ts --pane` draws the charts); the plan's timeline likewise. Auto mode runs through the hooks:
  the prompt goes on with auto mode's instructions, the Stop hook sends each next prompt, waits out a hold of up to
  nine minutes and pauses a longer one, and an Interrupt hook pauses the run. Ultra pace, on pace mode, warm mode and
  the band's preferences say why Codex's hooks cannot run them. Warnings show in Codex's UI once per window. The
  Stop hook now runs synchronously with a 600-second timeout, and an Interrupt hook is added: update
  `~/.codex/config.toml` from the README. A `/pace` prompt with arguments pace does not know is answered with what
  `/pace` takes rather than sent to the model, as in Claude Code.
- `/pace`'s arguments are read once for every host, `core/command.ts`; Claude Code's `/pace` reads them there, its
  behavior unchanged.
- Contract, additive: `PaceHost` adds `'pi'`; `PaceReading` adds `estimated?: true`, which the band and the status
  line mark with `~`; a feed's snapshot adds `estimated?: true` for a host that estimates its quotas. Older feeds
  read as before.
- The fleet counts an agent under the provider its feed names, so a pi agent signed in with ChatGPT counts under
  Codex. The Codex hook carries the prompts of every live feed on Codex's quota, pi's too, not only Codex's.
- The fleet lists what is running: a terminal that ran two sessions shows its newest, and in Herdr an agent whose
  terminal is gone is left out rather than listed as idle. The Herdr panel says how old its figures are once they
  are a minute old, a failed claim of its pane no longer stops it drawing, and a failed watch of the feeds is tried
  again instead of given up on.
- Herdr: a second mod, `fleet`, built by the same `node scripts/herdr.ts install`. It joins every agent Herdr runs to
  pace's and ql's feeds by terminal, and shows them by provider, by repo (two agents on one tree flagged) or by
  urgency, with the provider to send work to and why. **Send work ⇥** starts `claude` or `codex --no-daemon` with a
  task in a new tab, after asking once more. The model and its drawing are `core/fleet.ts`; `scripts/herdr.ts`
  builds and checks every mod in its `MODS` table.
- pace runs beyond Claude Code. Every session writes a feed, `~/.local/state/pace/feeds/<host>-<session>.json`
  (a `PaceFeed`, version 1: host, provider, session, Herdr terminal when there is one, folder, time, snapshot and
  context use), written aside then moved into place, whenever it changes and once a minute to stay live. Feeds are read
  defensively and dropped after 6 hours without a write.
- Codex CLI: `adapters/codex/hook.ts`, a Codex hook for `SessionStart`, `UserPromptSubmit`, `PostToolUse` and
  `Stop`, reads the session's rollout on from where it left off and writes the session's feed. Its readings are
  Codex's `codex` rate limit (`primary` the 5-hour window, `secondary` the week); the `premium` limit Codex
  0.153–0.155 wrote with no windows is skipped. The README has the config to add; pace never writes Codex's
  config itself.
- `bin/band.ts`: the band, live, in any terminal, for the newest feed, a Herdr terminal's agent or a feed file; or
  `--fleet`, every provider's quotas with the agents on each.
- Herdr: a mod (`node scripts/herdr.ts install`) with the fleet, every provider ordered by the room its quotas leave,
  and the agents on each, a line each with Herdr's status of their terminal; click an agent to go to it. `band ⇥`
  opens the agent's band in a Herdr pane under it, and `charts ⇥` the harness's `/pace` pane, charted from all its
  live sessions together.
  The mod draws whichever view its pane's props ask for.
- `/pace` in Herdr opens pace in a Herdr pane beside the session, ahead of tmux: the harness's charts, or with
  `band` the session's band and with `fleet` the fleet. In Claude Code `/pace` does it; in Codex the hook catches a
  `/pace` prompt (sent by the custom prompt `adapters/codex/pace.md`, `/prompts:pace`), opens the view and blocks
  the prompt before the model. A `/pace` prompt is not counted as a prompt. In Codex, `node scripts/codex.ts
  install` adds `/prompts:pace` and the skill `$pace`; the hook catches `$pace` too, and the skill falls back to
  running `node adapters/codex/open.ts` when the hook is not trusted. A view already open is focused rather
  than opened again: each pace pane records its view under its pane in Herdr's shared state, `pace.panes`.
- Herdr's panes no longer open empty. Drawing every session's week of history ran past the time Herdr gives a
  mod for one call, and Herdr kept the empty first frame. A feed now carries its harness's whole history (the
  Codex hook merges the other live Codex sessions'), so the fleet takes the session with the newest reading
  rather than merge eleven copies of one history; the mod draws in steps, one call each; and a quota's price is
  worked out in one pass over the spend. `node scripts/herdr.ts check` now checks each step on a week of feeds.
- In Herdr a bar is drawn as blocks exactly its columns wide: `█` and `░` come from a fallback font wider than the
  panel's columns, which pushed the rate off the right edge.
- Herdr's panes fit their room: rows as tight as a terminal's, so a chart's braille rows meet, and the charts
  grow to fill the pane's height as Claude Code's docked pane does. The rule moved to `fittedLayout` in
  `core/view.ts`, which both use.
- A host with no prompt cache (Codex) gets no cache row on its band: the core `Snapshot` gains `noCache`.
- The pure core moved from `hooks/` to `core/`; Claude Code's usage parsers are `hooks/usage.ts`. No change for
  the user.
- The core suite also runs on Node (`testing/node.ts`) and inside Herdr's runtime (`node scripts/herdr.ts check`).
  Tests that need Claude Code's engine are in `tests/claude/`.
- Merging readings no longer slows with their number: each set of quotas' last reading is kept by key rather than
  searched for.
- The split comes to the Claude desktop app. There `/pace` (and `/pace split`, which no longer answers "Not
  inside tmux") opens a pane that is the split: its title and run, the `on` / `off` / `do` command bar as native
  buttons lit while on, each key its hotkey, and the body under it. `auto…`, `ultra…` and `plan…` show a list of
  the plans the session knows and a path field; a digit button per quota draws it alone. VS Code draws the same;
  the terminal and mobile keep the pane as it was. New state value `pace.splitUi` (what the buttons chose),
  empty at first. `view.ts` gains `splitParts` and `picked`; `screenOf` draws what it did.
  Its lines are drawn in the desktop's monospace face, and each chart is an SVG instead of braille rows: usage as
  a filled area with a point at every reading, even pace and the projection dashed, a mark at now, at a height of
  its own (braille in the desktop's font lost its dots and stretched its rows). `chart.ts` gains `chartSvg`; a
  `Seg` may carry an `svg` picture, which a surface without SVG draws as nothing.
- Each session feeds its own split. The window's state, keys and launcher were one set of files every session
  shared, so a split showed whichever session wrote last (another project's roadmap) and a button pressed in one
  split ran in every session feeding one. They are now `~/.claude/pace-state-<session>.json`,
  `pace-keys-<session>.json` and `pace-view-<session>.command`; the shared files are no longer written or read.
  A split opened before this change keeps reading the old file: close it and open it again.
- The split's command bar sits under the title, and each button is lit while what it flips is on (`[p] on pace`,
  `[w] warm compact`, `[b] band`, `[l] status line`, `[a] auto`, `[u] ultra`, `[s] burst`); the row of modes spelled
  out above the charts is gone. The body under the bar scrolls (↑ ↓, PgUp PgDn, the mouse wheel) instead of
  squeezing to fit: a plan no longer shrinks the charts, which keep at least 6 rows, and the last row says how
  much is left below.
- The split names its own keys where it used to name `/pace` commands: the run row under the title ends `[a] off`,
  `[u] off`, `[a] resume` or `[p] off`, warm mode reads `[w] steps it`, and with no usage yet `press r`. The pane
  inside Claude Code still names the commands.
- The split's command bar is three rows: `on`, the modes that are on with their keys (`nothing` when none is);
  `off`, the ones you can turn on; `do`, the rest. Every `/pace` command now has a key: `[f] plan…` picks the
  plan whose timeline shows, `[i]` opens the pane, `[m]` the window, and a paused run gains `[x] stop` beside
  `[a] resume`. Warm mode's button reads `[w] warm` while off, not `warm off`. `UiState.picking` gains `plan`.
- The split is the whole mod in one view. A modes block at the top says what is on (on pace mode, warm mode, the
  band, the status line) and shows the run under way: its plan and turn, and under ultra pace its goal, gear,
  phase and check. Two plans draw side by side on a wide split, as the plan sidebar does. A command bar at the
  bottom offers every `/pace` command as a button, by key or by click: `[a] auto…` and `[u] ultra…` pick a plan
  from those the session knows (`t` types a path), and while a run is on the bar offers `auto off`, `burst`,
  `resume` or `ultra off`; `[p]` `[w]` `[b]` `[l]` flip on pace mode, warm mode, the band and the status line.
  `[t] timeline` (`/pace timeline`) opens the plans' timelines in a second split carved under the Pace split, and
  closes it again; quitting the split closes it too (the viewer sends `close`).
  The answer shows under the title for 10 seconds. The window's keys file now carries any `/pace` argument
  (`warm` alone still steps warm mode); the feed gains `also`, `prefs`, `known` and `notice`, all optional. The
  keys that were in the title (`w warm · r refresh`) live in the bar.
- The pane wraps its lines to its width: a narrow split used to cut the per-quota figures, the context line, the
  cache bar, the legend and the pace summary mid-word.
- A model with a week of its own is paced by that week alone. On a plan with a Fable week, the 5-hour window's rate,
  `out in` and notices now count only the other models, by their share of the dollars (else the prompts) over the
  last 15 minutes; a Fable burst used to make the shared window `too fast` in every session. The window's fill and
  pace status still count every model. New `pacedBy` in `quota.ts`; plans with no per-model week are unchanged.
- A burst ends when the prompting does. Readings come only with use, so after a busy stretch its last few minutes
  stood as the rate for up to 15 minutes: `9% On pace ↻ 4h24m │ ▲ burst · out in 2h9m`. With no prompt or spend
  since the last reading, the quota now counts as unmoved up to now.
- A model's own week (Fable's) moves while another session's subagents spend it with no prompt anywhere: the
  usage check now runs every 3 minutes (was 15) after any session's spend, not only after a prompt.
- Under a minute reads `<1m`, not `0m` (`out in <1m`); 999.5k tokens and up read `1M`, not `1000k`; nothing spent
  reads `$0.00`, not `<$0.01`.
- Ultra pace integrates a fan-out once every subagent has reported, even across a reload. The reports were kept in
  memory, so a subagent editing pace's own code reloaded it and lost the reports already in: the run waited on
  subagents that had finished. They are now kept with the run (`fanout.reported` in `PaceUltra`), and a subagent
  Claude Code no longer lists at work counts as reported. A 0-subagent gear says to work inline, and a session
  stored with a timestamp of `NaN` or `Infinity` is forgotten like any old one. `/pace ultra resume` on a run
  waiting on its fan-out integrates what the subagents did, and the wait says how Claude Code lists each subagent.
- The band's sheen crosses each bar to its last cell. It wrapped after a fixed 40 frames (20 in cruise, 14 in push),
  so on a bar wider than that it turned back short of the end.
- `/pace ultra preview` plays ultra pace's push animation on the band for 20 seconds, whatever the quota says.
- The plan's timeline shows the roadmap and an ultra run's own plan side by side, each with its own count of steps
  done. `/pace plan A.md B.md` puts any two plans side by side; the tmux sidebar opens twice as wide for two.
- The band powers up while ultra pace runs: in cruise the sheen comes round twice as often; in push it goes super
  saiyan, a wide gold sheen three times as often, the filled cells crackling gold and the `▶` on ultra pace's row
  flickering through sparks.
- A quota pace sees no prompt for is no longer idle while it moves: where its readings measure its movement, idle
  means it has not moved, whoever moved it. A Fable subagent in a session prompting Opus, another session or
  claude.ai now shows on the Fable week's rate in every session, instead of `idle`. Prompt counts decide idle only
  until there are readings enough.
- Ultra pace (`/pace ultra [plan] [turns] [floor..ceiling]`, `ultra off`, `ultra resume`): auto mode given a goal
  instead of a checklist. The plan's `## Goal` holds the goal, its *Done when* lines and a `Check:` command, run by pace
  as it was when the run started. Claude plans, works one step a turn red first, reviews the plan every 5 steps or on
  `PACE: REPLAN`, and claims the goal with `PACE: GOAL`. Ticked steps are locked unless a revision line says why. It
  stops on a passing check, 3 failed checks or 3 quiet reviews in a row, or 80 turns. A gear set by the tightest
  quota (push, cruise, ease) picks the main thread's model (on a cold cache) and effort, the subagents' model and
  how many run at once, and fans `(parallel)` steps out to background subagents in push. It shows under the band,
  in the status-line entry and on the plan's timeline.
- The plan's timeline scrolls instead of folding steps away. The pane draws every step, opens on the step under
  way, and scrolls with the wheel or the arrows. The tmux sidebar follows the step under way until you scroll it:
  arrows or j/k, PgUp/PgDn or space, Home/End or g/G, the mouse wheel; f follows again.
- Usage pace cannot see (claude.ai, another machine) no longer makes a dollar look dearer: a span in which a quota
  moved while no session here spent anything is left out of how much of it a dollar uses.
- The rate is the quota's own movement in points an hour wherever its readings measure it: a least-squares fit
  through the last 15 minutes of readings for the 5-hour window, the last 3 hours for a week. Burst, too fast,
  `out in`, `→ % at reset` and auto mode's holds follow it. Before, the rate was the last hour's dollars (or
  prompts) times an estimated cost, so a burst that had ended kept the rate high: auto mode held a fresh window at
  10% as "gasses out in 1h 26m" while it moved 2 points in 7 minutes. The estimate from dollars and prompts still
  fills in until there are readings enough.
- `/pace auto burst` keeps auto mode going at full speed: it no longer holds while the rate would gas a quota out,
  and a pacing hold under way ends at once. A quota already gassed out still holds until its reset. `/pace auto
  burst off` brings the holds back. `PaceAuto` gains an optional `burst: true`.
- Dollars a subagent earns on another model count toward that model's week, not the session's: the spend a cost
  reading brings goes to the one model that answered since the last reading, and to none (every quota) when
  several did.
- `/pace auto` inside tmux sends its first prompt again. Opening the plan's sidebar ran after the prompt was
  scheduled, so the prompt fired while the command still held the turn, was refused, and auto mode sat on turn 1.
- Auto mode stops when Claude is waiting on you. Its instructions have Claude end with `PACE: BLOCKED <what it
  needs>` when it hands you a task or needs your feedback, and a turn that ends on a question with no `PACE:` line
  reads as blocked too, the question as its reason. Before, such a turn read as `PACE: NEXT` and pace prompted on
  while you were away.
- The contract adds ultra pace's shapes, ahead of the mode itself: `PaceAuto` gains an optional `ultra: PaceUltra`
  (the goal, its check, the phase, the counters for its guards, the model bounds, the gear, any subagents out on
  a fan-out and a review owed through a hold) and `PaceGear` (model, effort, subagents, their model, fan-out). A run stored without it, or with one
  that does not parse, reads as plain auto mode.
- The plan's timeline reads no steps from a `## Goal` or `## Revisions` section, and drops a step's `(parallel)`
  mark from its text. A step in the window's state file (`~/.claude/pace-state.json`) adds an optional
  `parallel: true` when it carries the mark.
- The `/pace` split shows the new modes and the roadmap: auto mode's run or on pace mode under its title, with
  `effort a level lighter` while the rate would run a quota out, and the plan's timeline (auto mode's plan, the one
  `/pace plan` named, or `ROADMAP.md`) under the charts when it has a checklist. The window's state file
  (`~/.claude/pace-state.json`) adds an optional `plan` with the plan's name and steps.
- The modes row puts what a mode is doing before the command that turns it off, and on pace mode's row says
  `compacts heavy contexts, keeps the cache warm · /pace off`.
- The Chinese README is gone; the README is in English only.
- `/pace plan [file]` opens the plan's timeline in a sidebar, and starting auto mode opens it too: inside tmux a
  narrow split on the right of Claude, elsewhere a pane, docked beside the transcript in fullscreen. It shows the steps
  done, the step under way and the step up next, read from the plan's checklist each time a turn ends, under a
  header with the count done, a progress bar and what auto mode is doing. A long step wraps under its own text with
  the timeline's line beside it, its `· under way` or `· up next` kept on one row. A long plan folds the steps far behind and
  far ahead. It is animated: the steps come in from the top, a dot runs into the step under way, and a step ticked
  off pops into a check.
- `/pace auto` with no plan file works through `ROADMAP.md`.
- Auto mode's last turn, done or blocked, ends with a report: what got done, why it stopped, what needs you with
  its reason and urgency, how to do it, and the plan's checklist as it now stands.
- The status-line entry is built from the band's own rate cell, so the two always agree:
  `5h 60% ▲ burst · out in 20m at this rate │ Fable wk 68% ● → —`. Quotas are now separated by `│`.
- On pace mode, and so auto mode, thinks one effort level lighter while the rate would run a quota out before its
  reset (a burst, or too fast with a known run-out), and goes back to the effort you set once the rate is steady.
  It lowers the effort rather than the model, since a new model starts with a cold cache.
- A burst says it is the recent rate: `▲ burst · out in 2h51m at this rate` on the band and
  `5h 11% ▲ burst · out in 2h51m at this rate` on the status line, so it no longer reads against an `Under pace`
  status beside it.
- A quota over pace with no per-prompt cost yet reads `▲ over pace · no cost yet` in the band and the status line,
  `over pace` in the pane, instead of a red, flashing `→ — at reset too fast`. Red and flashing wait for a cost
  that shows the rate runs the quota out. Its rate level is still `fast`, so alerts and auto mode's holds are unchanged.
- A window whose reset has passed shows the new window from that moment, at 0% and counting toward its next
  reset, until a reading of it arrives. Before, the band said `Window ended` and the status line kept the old
  window's percent (`5h 65%`). `$.pace.snapshot()` reports the new window's percent and reset the same way.
- Auto mode, on pace mode and warm mode are scoped to the session that turned them on, stored under its id, so
  `claude --resume` picks a run back up. Before, they lived in prefs every session shared: an auto run started in
  one session drove any other that started or reloaded. Modes an older pace stored there are ignored. A session's
  modes are forgotten a month after it last changed them.
- Auto mode no longer prompts turns that only wait. Claude ends a turn with `PACE: WAITING <what>` while background
  work runs, and pace sends nothing until a turn of its own starts or 15 minutes pass. Two turns in a row that move
  neither the plan nor the handoff file stop the prompting, with waits of 5, 10, 20 and 30 minutes.
- A context whose window is not known reads its size alone (`context 180k`) instead of `Infinity%`, and no longer
  reads as heavy: auto mode stops handing off on every turn and on pace mode stops compacting it.
- A rate limit reported without a percent, or a stored reading of `NaN` or `Infinity`, is dropped instead of read
  as on pace.
- Auto mode's hold ending during a turn of your own sends nothing on top of it: that turn's end decides. A
  resumed session whose run was holding picks the plan back up when the hold ends.
- A subagent starting a turn of its own no longer keeps warm mode and on pace mode from keeping the cache warm.
- `/pace line off` clears the status-line entry after a hot reload too: a freshly loaded module says its entry
  once instead of assuming none is shown.
- Each quota shows where your rate takes it: the percent it lands at by its reset (`→ 71% at reset`), or when it
  runs out (`out in 38m`). It replaces the `rate of budget %/h` score, whose budget grew without bound as a
  window neared its reset. `$.pace.snapshot()` adds `percentAtReset` to each quota's rate.
- A model's own week counts only that model's prompts and spend: prompting Opus no longer makes the Fable week
  too fast. Prompts and spend record the session's model; ones recorded before still count everywhere.
- Too fast flashes red only while you are prompting: a quota with no prompt in the last 15 minutes reads idle,
  however far over pace it is or whatever a running turn still spends. Alerts and auto mode's holds follow.
- Each quota keeps its own score: the band, the status line and the pane rate every quota in points of it an hour
  against its own budget (`19 of 20%/h`, `0.3 of 0.44%/h`), instead of repeating the prompts or dollars an hour
  every quota shares. `$.pace.snapshot()` adds `percentPerHour` and `percentBudgetPerHour` to each quota's rate.
- The status-line row puts each quota's rate beside it, without the band's column padding.
- The pane's advice names the quota mid-sentence (`the week · Fable`) and says its budget in prompts or dollars.

## 0.8.0

pace, a terminal-first take on [weektoken](https://github.com/3dnow/claude-mods/tree/main/weektoken)'s idea, with
its own quota model. What differs from weektoken:

- Terminal surfaces: a band above the prompt, a status-line entry or row, and `/pace`'s full-screen window
  (two columns when wide; keys `1`–`9`, `w`, `r`, `q`).
- `/pace` runs at once, mid-turn too, and answers in a toast: nothing lands in the conversation.
- Statuses: under pace, on pace, over pace, and **gassed out** for a spent quota.
- The rate against each quota: steady, brisk, burst, too fast.
- Shared spend across parallel sessions: pacing in dollars an hour against what each quota has left, and a
  per-prompt cost from the first prompt.
- The prompt cache: a countdown and the next prompt's cost, warm vs cold, in tokens and dollars.
- Warm mode keeps an idle cache from lapsing.
- Usage warnings at 80%, 95%, a rate that gasses a quota out, and gassed out: once per window, as a toast and a
  notification.
- On pace mode (`/pace on`) for long-running sessions: compacts a heavy context while its cache is warm.
- Auto mode (`/pace auto <plan>`): works through a plan with no one at the keyboard, with handoffs, subagents on
  lighter models, holds for pacing, and an onboarding pane.
- `$.pace.snapshot()` for other mods.
