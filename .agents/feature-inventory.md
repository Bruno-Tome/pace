# Feature inventory, for triage

Every feature found across the code base on 2026-11-26, with where it lives, which hosts have it, and what overlaps or is missing. Made by two read-only passes over core/, hooks/ and adapters/, bin/, scripts/, skills/. **It is a pass over file headers and exported names, not a line-by-line audit; items marked unverified need a look before acting.** Triage by striking a line, or moving it under a roadmap.

## Part 1. core/ and hooks/

## pace inventory: core/*.ts, hooks/, pure rules

Hosts key: claude / codex / pi / acp / hermes / mcp / tmux. "all" = every host through the core API (core/api.ts). Hosts known to core/pacing/host.ts: claude, codex, pi, antigravity, hermes; providers: claude, codex, antigravity.

### Command grammar and host seam
- **/pace command parser** — one grammar read once for all hosts: split|pane|window|band|fleet|activity|refresh|status|timeline|close|on|off|auto|ultra|plan|hide|show|line|warm|say|task|approve|deny — core/command.ts (USAGE, commandOf, paceArgsOf) — all — notes: each host may answer "cannot"
- **Host API / surfaces** — host declares surfaces (split, window, pane, overlay, band, status, toast, answer) and drives (prompt, compact, clear, effort, model, ping); core decides, host carries out — core/api.ts (PACE_API, route, viewLines, runner, runEffects) — all (ADR 0018/0022)
- **Host prefs** — band, line, onPace, warm per host — core/api.ts HOST_PREFS — acp/pi/hermes/codex (Claude keeps its own in prefs.ts)
- **Driver for hosts without own commands** — /pace auto, ultra, resume, off, burst, ignore, status read into run events — core/run/driver.ts — acp/pi/hermes/codex (Claude Code uses hooks/register.tsx)
- **Feeds** — each session writes a feed (provider, account, quotas, run phase, terminal) that the fleet and band read; stale after 6h — core/pacing/host.ts (feedOf, feedFor, fleetOf, snapshotFor) — all
- **Paths** — names of .pace/plan.json, run.json, fleet.json, handoff note, ROADMAP, board in git common dir, machine fleet.json — core/paths.ts — all
- **Per-session prefs by reach** — shared prefs (band, line, onboarding) vs session-keyed modes (warm, on pace, auto run) that survive claude --resume — core/prefs.ts — claude (mainly), others via feed

### Quotas, rate, meter
- **Quota readings and pace** — window, percent, reset, pace status, outlook, trajectory, merge of samples — core/pacing/quota.ts — all
- **Prompting rate vs quota** — rate since, budget, score text, bars, sparklines — core/pacing/rate.ts, core/pacing/model.ts (rateOf, worstOf, verdictOf, adviceOf, snapshotOf) — all
- **Alerts** — nearly spent / gassed out / rate runs it out, once per window id across sessions — core/pacing/alerts.ts — claude (hooks), others via snapshot
- **Meter** — one rule that turns what a host meters into its feed, pooling the quota's history across harnesses and accounts — core/history/meter.ts — all
- **Account identity** — HMAC-SHA256 of sign-in email with a machine key, JWT email extraction, account numbering/labels, hand-written utf8/sha256 — core/pacing/account.ts, hooks/files.ts (ACCOUNTS_FILE, KEY_FILE) — claude, codex (quota is provider+account, ADR 0017)
- **Spend pooling** — merge spend across local sessions, dollars/hour, dollars per quota %, spend verdict — core/pacing/spend.ts — all
- **Inferred quotas (pi)** — windows opened by first activity, capacity learned from limit hit or real readings — core/pacing/estimate.ts — pi (hosts told nothing of quotas)
- **Claude usage readers** — usage endpoint and ~/.claude.json copy parsed — hooks/usage.ts — claude
- **Append-only log** — one file a day per session, checkpoints, hydrate feeds, slim snapshots, expiry — core/history/log.ts — all
- **Activity** — hourly rows by provider/account/harness/repo/model, queries with metric/range/breakdown/filters, chips — core/history/activity.ts, core/chips.ts, core/history/dims.ts — all (ADR 0025)

### Cache and token advice
- **Prompt cache timer and next-prompt cost** — core/pacing/cache.ts (cacheLeft, nextCost, replyEquivalents, priceOf) — claude (cache info is Claude-shaped; types PaceCacheInfo)
- **Suggestions** — token-use advice from context/cache — core/pacing/cache.ts suggestions, core/pacing/model.ts adviceOf — all via snapshot
- **Warm mode** (compact | ping | off) — acts before an idle cache lapses, capped per mode — core/pacing/cache.ts warmAction, core/pacing/onpace.ts warmModeFor, core/api.ts warmStep — claude (hooks), api hosts via drive 'ping'/'compact'
- **On pace mode** — compacts a heavy context while cache is warm, keeps cache alive, lowers effort one level while rate runs a quota out — core/pacing/onpace.ts (HEAVY, effortFor, upkeep), core/run/auto.ts — claude; api hosts if they declare drives

### Run engine (auto, ultra)
- **Run state machine** — step(state,event,room) -> state + effects (store, send, fanout, assign, verify, recall, tick, replan, answer, arm/disarm, poll/unpoll, check, killCheck, toast); turn ownership; stall handling; JSON round-trip — core/run.ts, core/run/run-host.ts (Claude Code RunHost over the engine), core/run/runstore.ts — all (run-host is claude-only; others via core/api.ts runner)
- **Auto mode** — continues plan steps with no one at the keyboard, handoff to fresh context, hold while gassed, wait on background work, stop when done/blocked — core/run/auto.ts, core/run.ts, core/view/status.ts — all
- **Auto-answer guard** — answers AskUserQuestion except for NEVER_AUTO_ANSWER topics — core/run/auto.ts (answerQuestions, askedAbout) , hooks/register.tsx on('tool.call', AskUserQuestion) — claude hook; other hosts through run events
- **Ultra pace** — auto given a goal; plan/work/review/integrate/verify/close phases, fan-out to subagents, reviewers as gates — core/run/ultra.ts, core/run.ts, core/pacing/gearing.ts — all
- **Gears / throttle** — ladder of models+effort per provider, climb one notch after two decisions, subagent count/model per gear, room from quotas — core/pacing/gears.ts, core/pacing/gearing.ts, core/pacing/throttle.ts — all (ADR 0021)
- **Burst and ignore** — run harder at the end of a week; ignore a model's quota — core/command.ts, core/pacing/quota.ts (withoutIgnored), core/run/auto.ts (withIgnore) — all
- **Waits** — typed wait items (process, pr, file, time, task, subagent, shell, check, message, delegated, agent, spawn), probes built from fields, 10s..24h — core/run/waits.ts, core/prefs.ts STORED_WAIT_KINDS — all
- **Checks as data** — argv/shell, cwd confined to worktree, env allow-list, pass rule (exit/contains), gate, when, retries, tail, streaks — core/checks.ts, core/run/checkrun.ts, core/run/run-host.ts (checkEnd, verifiedOf) — claude host runs them; others via api
- **Policy block** — reviewEvery, checkFailLimit, subagents, effort floor/ceiling, git commit policy captured at start, overridden by flags — core/plan/policy.ts — all
- **Fleet-assigned steps** — a step handed to the fleet by template, verified with the plan's check in the task's worktree — core/run.ts (assign, verify effects), core/fleet/boardtools.ts assignTool — all with a board

### Plans
- **Plan reading (Markdown)** — steps, substeps, Check lines, goal, never-auto-answer, similar names, revisions, tick — core/plan.ts — all
- **Plan file (.pace/plan.json)** — strict schema, id/dependency/parallel-group rules — core/plan/planfile.ts, core/schema.ts — all (ADR 0029/0030)
- **Plan <-> Markdown conversion and ROADMAP rendering** — core/plan/planconvert.ts — all
- **Run file (.pace/run.json)** — durable run state beside the plan, reseed — core/plan/runfile.ts, core/run/runstore.ts — all
- **Unified plan reader** — Markdown or JSON, guard against manual edits, put-back, patch, tick — core/plan/planread.ts — all
- **pace_replan patch** — ops over not-done steps, whole-or-nothing — core/plan/planpatch.ts — all
- **Sealed files** — rev + sha256 sum, .prev fallback, never overwrite a refused file — core/plan/seal.ts, core/plan/sealedfile.ts — all (Node store in adapters/filestore.ts, Claude via port in hooks)
- **README as data** — README.json -> README.md validate/render — core/readme.ts — repo tooling only

### Tools given to the model
- **Run tools** — pace_step_done, pace_replan, pace_room, pace_wait, pace_block, pace_goal, pace_check — core/run/tools.ts (TOOLS, callOf, results) — claude native, pi, others via MCP
- **Board tools** — pace_say, pace_inbox, pace_delegate, pace_claim, pace_report, pace_board, pace_spawn — core/run/tools.ts (BOARD_TOOLS), core/fleet/boardtools.ts — claude, pi, mcp, tmux

### Fleet, board, spawn, send
- **Fleet model** — tmux panes joined to feeds and ql feeds; grouped by provider/repo/urgency; recommend lines "who has room"; fleet screen — core/fleet/fleet.ts, core/fleet/tmux.ts — tmux (all hosts' agents)
- **Fleet file** — machine layer defines templates and caps, repo layer may only tighten — core/fleet/fleetfile.ts — all
- **Board** — per repo agents, tasks, messages, spawns, claims, heartbeat/expire/reap, user say/task; sealed — core/fleet/board.ts — all
- **Spawn rules** — start / reuse idle / ask person / refuse by template, limits, room, host permission mode; worktree names, argv, first prompt — core/fleet/spawn.ts — claude, codex (mode known); others "unknown" so ask
- **Send work form** — host, folder, task, keys, tmux command — core/fleet/send.ts — tmux
- **tmux command builders** — argv lists, pane parse, @brnt_agent status, view split keys — core/fleet/tmux.ts, core/view/viewspec.ts — tmux

### Drawing
- **View lines/screens** — band, status row, pane, full-screen, plan lines, fleet lines, activity screen, compact layout, ANSI — core/view.ts — all
- **Burn-up chart** — braille and SVG, even-pace diagonal, slope projection — core/view/chart.ts — all (SVG for surfaces that draw it)
- **Plan timeline frames** — animated step line — core/view/timeline.ts, hooks/plan-client.tsx — claude pane, tmux sidebar
- **Band above prompt animation** — fill, sheen, warning pulse, gear-powered — hooks/band-client.tsx — claude
- **Status-line row** — ANSI row written to ~/.claude/pace-row.txt — hooks/register.tsx, hooks/files.ts — claude

### Claude Code hooks module (hooks/register.tsx, hooks/hooks.json)
- **Hook wiring** — engine.create, session.start/measure/end, PostModelSwitch, turn.start/complete/step, Stop, prompt.compose/submit, tool.call (AskUserQuestion), agent.spawn, command.run pace, ui.render for AbovePrompt, Pane (plan, onboarding, quotas) — hooks/register.tsx — claude
- **Onboarding pane** — drawOnboarding for auto mode — hooks/register.tsx — claude

### Overlaps
- formatDuration is defined twice (core/pacing/quota.ts exported, core/pacing/cache.ts private).
- usd formatter appears in core/pacing/alerts.ts, core/pacing/rate.ts (identical) and formatUsd in core/pacing/cache.ts.
- clockAt (quota.ts) vs clockOf (status.ts) both format times.
- STORED_WAIT_KINDS (prefs.ts) repeats WAIT_KINDS (waits.ts) literally.
- Auto-answer logic split: core/run/auto.ts, core/plan.ts neverAutoAnswerOf, and the hook in register.tsx.
- Run commands split: hooks/register.tsx handles them for Claude, core/run/driver.ts for others.
- Hand-rolled sha256 in core/pacing/account.ts and core/plan/seal.ts sumOf (check whether seal reuses it).
- Spawn mode tables: hostModeOf and hookModeOf in core/fleet/spawn.ts translate the same permission words.

### Gaps
- PacePolicy.subagents.max and .model are validated and captured but only `.allowed` is read (planfile.ts); gearing uses the gear's own count and model.
- git.push is only ever 'never'; the schema keeps a field with one value.
- HOSTS lists antigravity but hostModeOf knows only claude and codex; antigravity and pi/hermes/acp spawns always ask ("unknown").
- Cache timer, warm mode and cost are Claude-shaped (PaceCacheInfo); no equivalent for codex/pi/hermes unless a host fills it.
- Inferred quotas (core/pacing/estimate.ts) exist for pi only; hermes has no quota source (not in PROVIDERS).
- Run host with Check execution (core/run/run-host.ts) is Claude Code only; other hosts need their own RunHost.
- Plan timeline animation exists only for the Claude pane and tmux sidebar.
- Not verified: whether every PACE_API drive (clear, effort, model) is implemented by every non-Claude host.

### Enhancement ideas
1. Centralize formatters (duration, usd, clock, tokens) in one module and delete the duplicates.
2. Make policy.subagents.max/model actually cap fan-out, or drop them from the schema.
3. Derive STORED_WAIT_KINDS from WAIT_KINDS.
4. Add hostModeOf entries for pi, hermes, antigravity so spawn can auto-approve where safe.
5. Generalize the cache/warm model so Codex and others get a timer and warm mode.
6. Split core/view.ts (1320 lines) by view (band, fleet, activity, plan) and hooks/register.tsx (2189 lines) by concern (usage, run host, panes, commands).
7. Move the Claude command handler onto core/run/driver.ts so there is one command path.
8. Surface alerts (core/pacing/alerts.ts) on non-Claude hosts as toasts via the host API.


## Part 2. adapters/, bin/, scripts/, skills/

## pace inventory: adapters, bins, scripts, skills, stored files

Scope: <the repo>/{adapters,bin,scripts,skills,hooks (tool/command registration only)}. Core (core/*) is only cited where it owns the rule. Verified by reading headers and key code; host columns are from code and README "Where each host stands".

Host key: claude = Claude Code plugin (hooks/register.tsx), codex, pi, acp (bin/pace-acp.ts proxy), hermes, agy = Antigravity (hook), mcp = bin/pace-mcp.ts, tmux.

### 1. Slash command and grammar

- **/pace command grammar** — one grammar (view, refresh, status, on/off, auto, ultra, plan, timeline, warm, band/line, say/task/approve/deny); each host carries it out or says it cannot — core/command.ts (USAGE), core/api.ts routing — claude, codex, pi, acp, hermes, agy (open only) — a host answers "not in X yet" for the rest (see Gaps).
- **/pace delivery per host** — claude: registered command (hooks/register.tsx, `$.command.register`); codex: custom prompt `/prompts:pace` + skill `$pace`, answered by the hook which blocks the prompt (adapters/codex/pace.md, adapters/codex/skill/SKILL.md, adapters/codex/hook.ts); pi: `pi.registerCommand('pace')` answering in a notification (adapters/pi/extension.ts:310); hermes: `ctx.register_command("pace")` (adapters/hermes/plugin/__init__.py:238 -> bin/pace-hermes.ts); acp: the proxy intercepts a `/pace` prompt and answers it as the turn (adapters/acp/proxy.ts, bin/pace-acp.ts); agy: the hook answers it once per run before the model is called (adapters/antigravity/hook.ts).

### 2. Agent tools (the 14 tools)

- **Run tools (7)** — pace_step_done, pace_replan (with optional patch ops), pace_room, pace_wait, pace_block, pace_goal, pace_check — core/run/tools.ts:202-222 — claude (registered each session.start in hooks/register.tsx:1951), pi (pi.registerTool, extension.ts:428), codex/acp/hermes through MCP — refused with NO_RUN while no run is on.
- **Board tools (7)** — pace_say, pace_inbox, pace_delegate, pace_claim, pace_report, pace_board, pace_spawn — core/run/tools.ts:231-247 — same hosts — claude writes via bin/pace-board.ts; others via adapters/board-port.ts callBoard.
- **pace-mcp server** — pace's 14 tools as a stdio JSON-RPC MCP server (hand-written, no SDK) for hosts that cannot register tools — bin/pace-mcp.ts, adapters/mcp/server.ts, session.ts, state.ts, disk.ts — codex, hermes, acp, any mcp client — codex and hermes need a hand-added config block (scripts print it, never write it); ACP gets it injected into session/new (proxy.ts:61).
- **MCP run file + inbox bridge** — the host process is the single writer of `<key>.run.json`; the server only appends tool calls to `<key>.inbox.jsonl` and answers by stepping the stored run — adapters/mcp/state.ts, disk.ts — codex, acp, hermes — dir PACE_MCP_DIR (~/.local/state/pace/mcp).
- **Env-reference scrub** — drops unexpanded `${VAR}` values (Hermes) so a fake TMUX does not count — adapters/mcp/session.ts liveEnv — hermes, mcp.
- **Host identity of a caller** — PACE_HOST/PROVIDER/SESSION/CWD or PACE_MCP_KEY (codex, hermes, acp-*) and TMUX_PANE decide who a board call is — adapters/mcp/session.ts atOf — mcp hosts — Codex/Hermes carry no session id (README note).
- **pace-board bin** — one JSON in, one JSON line out; the board write path for Claude Code whose engine cannot lock or rename files — bin/pace-board.ts — claude — reads permission mode from transcript.
- **Claude permission mode from transcript** — tail-reads ~/.claude/projects/<folder>/<session>.jsonl for the last `permissionMode` so spawns know auto vs ask — adapters/claude-mode.ts — claude — undocumented Claude format; unreadable means "ask".

### 3. Host adapters (metering and feeds)

- **Claude Code mod** — band, status line, panes, auto/ultra, on-pace, warm, tools, board poll — hooks/register.tsx (2189 lines), band-client.tsx, plan-client.tsx, usage.ts, files.ts, hooks.json — claude — outside this scope's depth; another inventory likely covers it.
- **Codex hook** — reads rollout on from offset, writes feed, counts prompts, warns once per window, answers /pace (blocks prompt), steps auto mode at Stop (waits out holds up to 9 min, longer holds resumed by next hook) — adapters/codex/hook.ts, rollout.ts, run.ts, fixtures.ts — codex — events SessionStart, UserPromptSubmit, PostToolUse (async), Stop (sync, 600 s), Interrupt (pauses auto). Hook always exits 0, lock for overlap.
- **Codex rollout reader** — token_count -> 5h/week readings, context from last_token_usage — adapters/codex/rollout.ts — codex — tested on Codex 0.161 to 0.166 shapes; unstable interface.
- **Codex opener** — `node adapters/codex/open.ts [band|fleet|activity]` opens/finds a tmux split; fallback when hook did not answer — adapters/codex/open.ts — codex+tmux.
- **Codex run machine in a hook** — lifts stored run, steps on events (command, turn start/end, MCP inbox, wait probes, hold over), carries out effects synchronously — adapters/codex/run.ts — codex — separate from the shared Node run host.
- **Codex permission word** — hook's permission_mode drives hookModeOf so spawn knows auto/ask — core/fleet/spawn.ts, codex/hook.ts — codex.
- **pi extension** — band widget above editor, footer status, overlay charts, notifications, auto mode, on-pace (lower thinking level while the rate would gas out; compact when cache warm), warm compact, native tools, board wake — adapters/pi/extension.ts, feed.ts, commands.ts — pi — installs as one line in ~/.pi/agent/extensions/pace.ts.
- **pi quota estimation** — pi is told no quotas, so windows are estimated from spend and learned from limits reached or other live feeds; shown with a "~" — adapters/pi/feed.ts, core/pacing/estimate.ts, ~/.local/state/pace/pi/<provider>.json — pi.
- **pi thinking-level lowering** — one step down while runsOut, never below minimal — adapters/pi/commands.ts thinkingFor — pi.
- **ACP proxy** — stands in for any ACP agent, passes every message through, meters sessions (cost, context), intercepts /pace, drives auto and ultra prompts on its own ids, injects pace MCP server, sets the model/thought options to an ultra gear — adapters/acp/proxy.ts (pure), bin/pace-acp.ts (I/O) — acp (Zed, JetBrains, agy acp) — flags --host --provider -- <cmd>.
- **Antigravity hook** — PreInvocation/Stop: asks the language server (GetUserStatus on loopback with CSRF token) for each model's quota at most once a minute, shared history across conversations, per-conversation feed, answers /pace once per run — adapters/antigravity/hook.ts, server.ts, status.ts, feed.ts, scripts/antigravity.ts — agy — no prompt hook (first PreInvocation counts as a prompt); subagent hooks write the root's feed; needs ANTIGRAVITY_CSRF_TOKEN (set by bin/pace-acp.ts under agy).
- **Antigravity quota classification** — reset within 5 h = 5-hour window, later = week, model once on a week stays on it — adapters/antigravity/status.ts — agy, acp-under-agy.
- **Hermes plugin + bridge** — plugin hooks (pre_llm_call, post_api_request, post_llm_call, post_auxiliary_call) hand JSON lines to bin/pace-hermes.ts; account windows (fetch_account_usage) become readings; "_pace/inject" sends auto-mode prompts into the session or bot chat — adapters/hermes/plugin/__init__.py, plugin.yaml, events.ts, bin/pace-hermes.ts — hermes (chat session mode and messaging-gateway bot mode) — only anthropic and openai-codex providers are paced (events.ts QUOTA_OF).
- **Hermes install** — copies plugin to ~/.hermes/plugins/pace, enables it with `hermes plugins enable pace`, prints the mcp_servers YAML — scripts/hermes.ts — hermes.
- **Account identity** — hashes the sign-in email under a local 32-byte key, numbers accounts by first sight; no email stored — adapters/account.ts (core/pacing/account.ts), ~/.local/state/pace/key and accounts.json — all Node hosts (Codex, Hermes use accountFor/accountForIdentity).

### 4. Auto/ultra runtime shared by Node hosts

- **Node run host** — real timers, files, child_process for the shared run machine; each host gives send/clear/say/spawnAgent/board — adapters/run-host.ts — pi, acp, hermes (Codex has its own run.ts).
- **Goal Check runner** — runs the plan's Check spawned, killed at the plan limit — adapters/run-host.ts nodeRunCheck, core/run/checkrun.ts — pi, acp, hermes, codex (via codex/run.ts), claude (own).
- **Plan guard** — remembers the plan file as a turn begins, puts back any edit not made by pace_replan at turn end (kept in <plan>.rejected), denies a call whose target is the plan file — adapters/plan-guard.ts, core/api guardPlanText/planEditDenied — pi, acp, hermes; codex keeps baseline in its own file; claude has its own.
- **Plan steps reader** — plan by kind (JSON with run file ticks, or Markdown) -> steps, revision, ticks, error — adapters/plan-steps.ts — acp, hermes.
- **Plan CLI** — convert Markdown to .pace/plan.json + seed run.json, render roadmap.md, --check — scripts/plan.ts — any.
- **Board wake poll** — every 15 s, if idle, tells the session of board messages once; toast/notification of open asks — adapters/board-wake.ts — pi, acp, hermes (claude via own poll; Codex cannot be woken).
- **ULTRA gear on ACP** — an ultra run's gear is set on the agent's own model/thought options where it offers a matching value — bin/pace-acp.ts:227 — acp.

### 5. Fleet, board, spawn, reap

- **Board store** — per-repo board.json in the git common dir (shared by worktrees), O_EXCL lock (30 s stale), rev recheck, sealed with sum, .prev kept, bad file put aside as .rejected, messages past 1000 archived — adapters/board-store.ts, filestore.ts (core/plan/sealedfile.ts, seal.ts) — all.
- **Board port** — one answer rule for tool calls, /pace say|task|approve|deny, wake reads, plan-step assignment, close — adapters/board-port.ts — all.
- **Spawn** — approved spawn becomes git worktree (own branch) + tmux window running host argv with the task as first prompt, registered on the board; never removes a worktree; model/effort never heavier, mode never looser than the harness — adapters/spawn.ts, core/fleet/spawn.ts — hosts claude, codex, pi startable; acp and hermes refused ("cannot be given a first prompt").
- **Reap** — notes ended agents from tmux and git, closes panes, removes the worktree only if clean, else raises a task for the person; silent > 30 min — adapters/reap.ts — all (nodeReapPort).
- **Fleet file (two layers)** — ~/.config/pace/fleet.json machine, <worktree>/.pace/fleet.json repo; repo can only tighten; read-only for pace; broken layer named and skipped — adapters/fleet-store.ts, core/fleet/fleetfile.ts — all. (~/.config/pace does not exist on this machine now.)
- **Fleet reader** — tmux panes, pace feeds and ql feeds (changed-file keyed), branch per agent, board — adapters/fleet.ts — tmux.
- **Fleet screen** — tabs provider, repo, urgency; chips, arrows, click, enter goes to an agent's pane; recommendation of where the next work goes — bin/fleet.ts — tmux, any terminal.
- **Send work form** — host, folder, task, one confirmation, starts a new tmux window with task as first prompt — bin/send.ts, adapters/tmux.ts startWork — tmux 3.0+.
- **tmux split helper** — opens a view in a split marked `@pace_view` so it is found again and not opened twice; focusPane — adapters/tmux.ts, views.ts — codex, pi, acp, hermes, agy, claude.
- **Terminal-window view** — a macOS Terminal window running bin/band.ts when no tmux — adapters/views.ts, ~/.local/state/pace/views — acp, hermes, agy.

### 6. Views and bins

- **Band** — live band of a feed, a tmux pane, or a harness (`--terminal`, `--harness`, `--account`, `--once`) — bin/band.ts — any with feeds.
- **Activity** — spend from the log by metric (tokens, input, output, cache read/write, reasoning, usd, prompts, replies) x range (day to all) x by (provider, account, harness, repo, model) with filters; chips — bin/activity.ts, adapters/log.ts LogReader — tmux or any terminal.
- **Plan timeline sidebar** — plan(s) animated side by side, follow/scroll — bin/plan-viewer.ts — claude (fed by the mod's feed), tmux.
- **Pace window** — full-screen pane from the mod's state file — bin/viewer.ts — claude.
- **Doc/README tooling** — README.md rendered from README.json; --check — scripts/readme.ts.
- **Goal Checks** — scripts/goal-check.sh and goal-data-check.sh, the Check of ROADMAP.md and PLAN-DATA.md for ultra runs — scripts — dev.
- **Path/test scripts** — scripts/paths.node-test.ts (path convention test) — dev.

### 7. Log and feeds

- **Feeds** — one slim JSON per live session at ~/.local/state/pace/feeds/<host>-<session>.json; dropped after 6 h (code keeps 8 days of feed files, adapters/log.ts FEED_KEPT) — adapters/log.ts — all.
- **Append-only log** — day/host-session.jsonl events, read on from a reader's offset, daily checkpoint.json, raw lines deleted after nine days — adapters/log.ts — all.
- **Account/quota history files** — codex/ (offset, warnings), pi/<provider>.json, antigravity/history.json — adapters under ~/.local/state/pace — codex, pi, agy.

### 8. Skills and plugin-facing docs

- **pace-modes skill** — how auto and ultra run and which tool to call when — skills/pace-modes/SKILL.md — claude (plugin skill).
- **pace-plans skill** — how to write a plan (plan.json or Markdown) for auto/ultra, pace_replan, converting — skills/pace-plans/SKILL.md — claude.
- **Codex $pace skill** — fallback opener when the hook did not answer — adapters/codex/skill/SKILL.md — codex.

### 9. Stored files (adapters' view)

- ~/.local/state/pace/{feeds,log,key,accounts.json,mcp,codex,pi,antigravity,views}; ~/.config/pace/fleet.json (absent here); <worktree>/.pace/{plan.json,plan.json.rejected,roadmap.md,fleet.json,run.json(.prev),handoff.md,fanout/<n>.md}; <git-common-dir>/pace/{board.json,.prev,.rejected,board.archive.jsonl,board.lock}; ~/.claude/pace-* (mod); ~/.codex, ~/.pi/agent/extensions, ~/.hermes/plugins/pace, ~/.gemini/config/plugins/pace (installers only). Present in this repo's .pace: fanout/1.md, 2.md, handoff.md only.

### Overlaps

1. Three run drivers: adapters/run-host.ts (pi, acp, hermes), adapters/codex/run.ts (Codex, synchronous), and the Claude mod's, which has run on core's engineRunHost too since before the audit refactor (hooks/mod/runhost.ts; only its Check's spawn loop is its own, as the engine's spawn is not Node's). Same machine in core/run.ts, three carry-outs of its effects (prompt, plan tick, probe, check).
2. Plan baseline guard exists three ways: adapters/plan-guard.ts (Node hosts), a baseline file inside the Codex hook, and the mod.
3. bin/pace-acp.ts and bin/pace-hermes.ts both repeat the same command() switch (say/refresh/prefs/open/close/preview/tell/assign/approve/deny) and sessions/feed bookkeeping.
4. Three "open a view" paths: adapters/tmux.ts showInSplit, adapters/views.ts openView (split, Terminal, text), adapters/codex/open.ts (same again for Codex skill) and the Antigravity hook's own copy.
5. Feed writing/lock/atomic-rename code is repeated in codex/hook.ts, antigravity/hook.ts, pi/extension.ts, adapters/account.ts (own write()), filestore.ts writeAtomic and board-store.ts.
6. Two stores of "who is an agent": pace feeds (adapters/log.ts readFeeds) and tmux `@brnt_agent`/ql feeds (adapters/fleet.ts) merged at read time; the board is a third (adapters/board-store.ts).
7. Board read paths: nodeBoardPort, boardReading/boardWatch, and callBoard all read the board separately.
8. Quota learning: pi estimates (core/pacing/estimate.ts) while Codex/Claude/Hermes read real windows and Antigravity classifies by reset; three ways of turning a number into a window.
9. Skill and docs duplication: pace-modes SKILL.md, adapters/codex/skill, README "Commands", core/command.ts USAGE and adapters/codex/pace.md description repeat the command list (codex pace.md omits ultra, warm, hide, line, on/off).

### Gaps

- **Ultra pace** — only Claude, pi, ACP; Codex says "Ultra pace is not in Codex" (hook.ts:367), Hermes says "not in Hermes yet" (pace-hermes.ts:207), Antigravity "cannot do that yet". ACP and Hermes/Codex "preview" not supported (pace-acp.ts:249).
- **On pace mode and warm mode** — Claude and pi only; comment in pace-acp.ts:124 "on pace and warm mode nowhere yet"; Codex and Hermes not supported (no cache report). pi cannot ping (`warm ping` says so).
- **Antigravity as a host** — metering and /pace views only: no auto, ultra, tools, board (it answers "cannot do that yet" for anything but open, hook.ts:105); tools arrive only when run under pace-acp.
- **Codex** — cannot be woken idle (board message told once in a hook); no band/line prefs; MCP block and hooks are printed, not written, so Codex users must edit config.toml by hand and trust hooks in /hooks (scripts/codex.ts).
- **Hermes** — MCP config also manual (scripts/hermes.ts prints it); `/pace close` unsupported; only anthropic and openai-codex providers are paced; no toast, so asks are written to the terminal.
- **ACP and Hermes agents cannot be spawned** — startArgv refuses them ("cannot be given a first prompt"); fleet file allows kinds acp and hermes in templates that can never start. Antigravity is not a fleet-file kind at all.
- **Effort flag on spawn** — startArgv sets effort only for claude and codex; pi templates with efforts silently ignore the effort.
- **Caller identity limits** — Codex and Hermes carry no session id on board calls; pi gives its tool no agent id (README) so subagent attribution is lost.
- **ACP has no pane and no toast** — asks go as session messages; `close` unsupported.
- **Feed retention mismatch** — README says feeds drop after 6 h; adapters/log.ts keeps a feed file for 8 days (FEED_KEPT) and hides stale ones at read; docs and code describe different layers.
- **Docs pointing to missing code** — the fan-out report .pace/fanout/1.md mentions hooks/ultra.ts, which no longer exists in hooks/ (ultra code lives in core/run/ultra.ts).
- **.pace/fanout** — the directory is a convention only (core/run/ultra.ts FANOUT_DIR); nothing cleans it up, and two stale reports remain in this repo.
- **Fallback fragility** — claude-mode.ts, codex rollout, Antigravity language-server RPC and Hermes plugin arguments are all unversioned third-party formats; each has tests of shapes only (no version probe or "unsupported version" warning shown).
- **Config dir missing** — ~/.config/pace does not exist, so every machine default (the fleet) is the built-in one: Claude only; nothing creates an example file.
- **Codex pace.md** hint line lacks ultra/warm/hide/show/line/on/off while hook answers some of them.
- **No uninstall** — scripts for Codex, pi, Hermes, Antigravity only have `install`.
- **Node-only** — every adapter needs Node 23.6+ to run TypeScript directly; a host without it gets nothing (documented).

### Enhancement ideas (max 8)

1. One shared "host bridge" module for pace-acp and pace-hermes (command switch, session map, feed write, board tell/approve) so a new host is ~100 lines; today they are 333 and 324 lines of near duplicates.
2. `scripts/<host>.ts uninstall` and `doctor` (checks hook trusted, MCP block present, node version, feed freshness) with one `scripts/pace.ts` front door.
3. Auto-write the Codex and Hermes MCP blocks behind an explicit `--write` flag with a backup, and an example ~/.config/pace/fleet.json written by `scripts/pace.ts init`.
4. Give Codex a board wake: a `codex exec resume`-style nudge or a tmux `send-keys` through adapters/tmux.ts when the pane is idle (Codex is the only host without it).
5. Bring on-pace/warm to ACP and Hermes where the agent reports cache tokens, or drop the commands from their help so users do not discover them via an error.
6. Spawn support for ACP/Hermes via an initial prompt over their own protocol (session/prompt after start) or reject those kinds in the fleet file's schema.
7. A version probe per third-party format (Codex rollout, Claude transcript, agy language server, Hermes plugin) that shows one "pace reads this host unreliably" warning instead of silent drops.
8. Collapse the three plan-baseline guards and the three run carry-outs behind the shared core run-host so Codex, pi, ACP, Hermes and Claude share one effect executor.

