# pace on every host: Claude Code, Codex, pi and the views in tmux

The spec for running pace's one core under every host, each through a thin adapter. Read
[README.md](README.md) first: every guardrail there still holds, and this spec adds to them.

## Goal

The same pace, the same rules and nearly the same drawing, wherever the agent runs:

- **Claude Code:** today's plugin, unchanged for the user.
- **Codex CLI:** the same quotas paced from Codex's own readings, and the same band, in a pane beside Codex.
- **tmux:** the views every host opens beside its agent (the charts, the band, activity, the plan's timeline), and a fleet view
  that sets every host's quotas side by side, so work goes where there is room for it. Each view is a Node program (`bin/`) in a
  tmux split, found again and never opened twice.
- **pi, Antigravity, Hermes and ACP agents:** the same quotas and the same `/pace`, through each one's own extension, hook, bridge or proxy.

## Layout

```
core/                 the pure core, host-agnostic: everything hooks/ holds but register.tsx, the clients and the
                      Claude-specific parts. Pure; times in ms.
  host.ts             the contract a host's feed meets (PaceFeed), and the fleet: hosts side by side
  fleet.ts            the fleet across hosts: tmux's agents joined to pace's and ql's feeds, its views and pick
  tmux.ts             tmux as data: the commands pace builds, the pane listing it parses, an agent's `@brnt_agent` option
  viewspec.ts         the key each view's split carries (`@pace_view`) and where it goes
hooks/                the Claude Code adapter, where Claude Code's plugin layout wants it: register.tsx,
                      band-client.tsx, plan-client.tsx, files.ts and usage.ts (the usage endpoint's and
                      ~/.claude.json's readings)
adapters/codex/       hook.ts: a Codex hook (Node) that reads the session's rollout and writes its feed;
                      rollout.ts: pure rollout and hook-input parsing; fixtures.ts: the shapes Codex 0.161 writes;
                      open.ts: /pace's views in a tmux split
adapters/tmux.ts      a view in a tmux split, marked and found again, for the Node hosts
adapters/fleet.ts     what the fleet reads: tmux's panes each time, the feeds and ql's only when their files changed
bin/                  viewer.ts and plan-viewer.ts as today, plus band.ts (the band, or a harness's charts), fleet.ts
                      (the fleet), send.ts (Send work) and activity.ts, live in any terminal
testing/              expect.ts: claude-code/testing's matchers, host-neutral; node.ts: describe and test on
                      node:test, register.ts mapping the module name to it; fake-tmux.ts: a tmux of a test's own
```

The full list of modules is in [README.md](README.md#architecture).

Auto mode, ultra pace and throttle stay in `core/`: they are pure, and the band draws them; a host without them
never turns them on. Imports between core files keep their `.ts` extensions: Node runs the TypeScript directly.

## The seam

- **Inputs** are what the core already takes: `PaceSample` readings, prompt times, `PaceSpend`, the cache
  (`tokens`, `window`, `ttl`), `now`. Spend, price and cache are optional per host: a host that reports no
  dollars (Codex) paces on readings and prompts alone, and the band leaves out what it cannot know.
- **Quota keys** stay as they are for Claude (`five_hour`, `seven_day`, `seven_day_<model>`). A feed names its
  provider (`claude`, `codex`), so two hosts' `five_hour` never mix.
- **Feeds.** Each host session writes one file, `~/.local/state/pace/feeds/<host>-<session>.json`, a `PaceFeed`:
  `{version, host, provider, session, terminal?, cwd, at, snapshot, context?}`. `terminal` is the tmux pane
  (`$TMUX_PANE`) when the session runs in tmux; a feed an older pace wrote names its terminal otherwise, matches no pane and ages out. Written atomically and slim (live state only), read defensively,
  dropped once stale.
- **The log** (`core/history/log.ts`, [ADR 0024](decisions/0024-append-only-log.md)): each session appends the events it saw
  itself (readings, prompts, costs) to `~/.local/state/pace/log/<YYYY-MM-DD>/<host>-<session>.jsonl`, a line each.
  Readers hydrate the feeds from it: every feed on a quota gets the quota's history, each event counted once.
- **The fleet** (`core/pacing/host.ts`): feeds in, one row per provider out, with each provider's pace status and
  headroom, and the agents on it with their context use. A pure rule: `fleetOf(feeds, now)`.
- **A feed read back carries its quota's whole history**, hydrated from the log, not just its session's; on disk it
  carries none, so no history is copied. The fleet picks, per provider, the session with the newest reading.
- **Readers have a budget.** A view is a process drawn again only when something it shows changed (a feed's file, the
  panes, the size, the minute), and `testing/load.node-test.ts` holds each Node view's read and draw, and the band client's
  call, to a time budget on feeds the size real use makes (`testing/load.ts`), so a step that grows past it fails there, not
  on someone's machine. tmux is asked once a read (`list-panes`), counted, since a call is a process.
- **The drawing** is `view.ts`'s `Seg`/`Line`, unchanged. Claude turns them into elements, `bin/` into ANSI.
  A host never draws rules of its own.

## Codex

Codex has hooks but no custom prompt area, status line or pane (its `tui.status_line` takes only built-in items).

- `adapters/codex/hook.ts` runs on `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `Stop` and `Interrupt`, reads
  the hook's JSON on stdin (`session_id`, `transcript_path`, `cwd`), parses the rollout's new lines from where it
  left off, and writes the feed. Prompts come from `UserPromptSubmit`; readings from `token_count` events
  (`rate_limits.primary` → `five_hour`, `secondary` → `seven_day`, `used_percent`, `resets_at` in seconds);
  context from `info.last_token_usage` and `model_context_window`.
- The rollout is not a stable interface, so `rollout.ts` drops any line it cannot read and the tests pin the
  shapes seen in Codex 0.161. Only the `codex` rate limit (or one with no id) is read: Codex 0.153–0.155 also
  wrote a `premium` limit with null windows. `transcript_path` may be null; the feed is written all the same.
- Codex has no prompt cache or dollars to report: its snapshot sets `noCache`, and the band leaves the cache's row
  out.
- The hook prints only its event's JSON (a `UserPromptSubmit` hook's plain stdout joins the conversation), always exits 0, and keeps
  how far it has read in `~/.local/state/pace/codex/<session>.json`. Async hooks can overlap a prompt's hook, so
  it holds a lock while it reads and writes.
- The band shows through `bin/band.ts` in a pane beside Codex; `/pace band` opens it in a short tmux split under the session.
- `/pace`'s commands (routed by `core/api.ts` for Codex's surfaces, ADR 0022): a `/pace` or `$pace` prompt is pace's; its answer blocks it
  (the reason shows to the user), except auto mode's start and resume, which go on with auto mode's instructions as
  `additionalContext`. Views open in a tmux split, else a macOS
  window, else are drawn into the answer. Auto mode runs at the Stop hook, synchronous with a 600-second timeout:
  the run machine's next prompt is `decision: block` with the prompt as its reason, a hold under nine minutes is waited
  out in the hook, a longer one pauses the run; an Interrupt hook pauses it. Its run lives in the feed's
  `snapshot.auto`. Warnings are `systemMessage`, once per window. Codex's hooks cannot change the model or effort
  or run `/compact`, so ultra pace, on pace mode and warm mode say so.
- Installing writes hooks to `~/.codex/config.toml` only with the user's go-ahead.

## tmux

- Every view a host opens in tmux is a split of the session's pane running one of `bin/`'s programs (`liveOf` in `core/api.ts` names it: `bin/band.ts
  --harness <provider>` for the charts, `bin/band.ts <feed>` for the band, `bin/fleet.ts`, `bin/activity.ts`). `core/view/viewspec.ts` says where it goes (`splitOf`: the band
  short and under the session, the rest beside it at 64 columns) and the key it is marked with (`hostKeyOf`: a harness's charts are `pane:<provider>`
  for every session of it; the band and the plan are one session's; the fleet and activity are everyone's).
- A split is marked in the pane option `@pace_view` and the next `/pace` finds it with `tmux list-panes -a` and focuses it (`select-window`,
  `select-pane`, `switch-client`) rather than open another; a pane that is gone, or whose program ended, is opened anew. `adapters/tmux.ts`'s `showInSplit` does
  it for the Node hosts, `openMarked` in `hooks/register.tsx` for Claude Code. A host hands `showInSplit` the program as an argv and `core/fleet/tmux.ts`'s `commandLine` quotes it
  for the shell tmux hands it to, so a path with a quote or a space is one word; the launcher scripts quote the same way, and the install scripts write a path as a string of
  the language it lands in (`JSON.stringify` for JavaScript, TOML and YAML, `shellWord` for a shell). No module has a quoting of its own (`testing/seams.node-test.ts`).
- `/pace` opens a view beside the session. Claude's shell runs the commands; the Codex hook does for a `/pace` or `$pace` prompt
  (`adapters/codex/open.ts` is also a command the pace skill runs: it finds the session's feed by the pane it runs in), then blocks the prompt. Codex's TUI refuses an unknown slash command, so the way in
  is the custom prompt `/prompts:pace` or the skill `$pace`, both installed by `node scripts/codex.ts install`.
- Antigravity, pi, ACP and Hermes open views through `adapters/views.ts` (or their own call of `showInSplit`); outside tmux a view is a macOS terminal window, else text.

## The fleet across hosts

- `core/fleet/fleet.ts`: `liveAgentsOf(panes, …)` turns `tmux list-panes` into the agents: a pane runs one when its `@brnt_agent` option says so (`state=working:app=claude-code`) or a live pace or
  ql feed names it as its terminal, each pane once, a shell none, a pane whose program ended none. `fleetModel({pace, ql, agents, now})`, pure, makes one member per agent, joined by pane to the newest live pace and ql
  feed of it; a live feed with no pane is a member outside tmux, pace's and ql's of one session together. The pane's status wins over a feed's. ql's feed is read by its shape (`qlFeedOf`): pace and ql share no code.
- Providers come from `fleetOf`, each with its 5-hour and weekly use, the room left in the tighter one, its agents
  and how many work. Stale: its newest reading is older than the 5-hour window. The pick: live first, then
  headroom, then room left, then fewer agents working.
- Views: `byProvider`, `byRepo` (a clash: two agents on one repo and branch), `byUrgency`; `fleetScreen` draws them with view.ts's segments and takes the focus and the scroll, and `bin/fleet.ts` reads the keys and the mouse.
- Send work (`bin/send.ts`, `core/fleet/send.ts`) never types into a running agent: it starts the host in a new tmux window in the folder chosen (`tmux new-window -n <name> -c <folder> <agent> -- <task>`, the task an argument of its own), after a second confirm.

## pi

pi (`@earendil-works/pi-coding-agent`) loads TypeScript extensions in its own process from `~/.pi/agent/extensions/`.
`adapters/pi/extension.ts` is one: it listens to pi's events, writes the session's feed and draws in pi's own UI.

- **Whose quota.** pi runs many providers. A session spends a quota pace knows only on a subscription sign-in
  (`ctx.modelRegistry.isUsingOAuth`): `openai` or `openai-codex` spend Codex's, `anthropic` Claude's
  (`providerOf` in `adapters/pi/feed.ts`). The feed says `host: 'pi'` and that provider, so in the fleet pi's
  agents count under the quota they spend; on an API key or any other provider pi writes no feed and draws nothing.
- **No readings.** pi is told nothing of the quotas: on a ChatGPT sign-in neither the response headers nor the
  stream carry them, and its token is not one the usage endpoint takes. pi stands alone, so it infers them.
- **What pi knows.** Its prompts (the `input` event, from the user, not from an extension); its spend, from each
  reply's `usage.cost` (pi's price table, so a reply weighs what it would cost); its context
  (`ctx.getContextUsage()`, whose tokens are null right after a compaction: the last known context stands); and a
  limit reached, an error naming the usage limit (`usage_limit_exceeded` on ChatGPT).
- **The estimate** (`core/pacing/estimate.ts`, pure): a window starts with the first prompt or spend after the last one
  ended, and resets its length later. Its use is the spend in it over the window's capacity, in dollars. The
  capacity is learned: a limit reached says the window held what was spent in it; a real reading of the same
  provider, from a Codex or Claude feed when one is live, says it through `quotaPerDollar`. Until either, there is no
  percent: the band shows the window's spend, its dollars an hour and its reset. An estimated reading carries
  `estimated: true` and the band marks it `~`; it is never history, so no rule learns from an estimate.
- **The feed** carries the session's prompts and spend, the other pi sessions' on its provider, any real readings
  of other feeds on it, and the estimate as its newest reading. The capacities learned are kept in
  `~/.local/state/pace/pi/<provider>.json`, shared by pi's sessions.
- **Drawing.** The band in a widget above the editor (`ctx.ui.setWidget`), the quotas in the footer
  (`ctx.ui.setStatus`), both from `view.ts` as ANSI. `/pace` is a pi command (`pi.registerCommand`), so pi's
  commands come in phases on the same core rules: views, on pace mode, auto mode, ultra pace, plans.

## Tests: green on every host

The guardrails' checks, plus one per host. All of them pass before a phase is done.

- **Claude Code:** `claude plugin test .`, `claude plugin validate .`, `tsc -p .`. Every test that passes today
  passes after the move, unchanged except for import paths.
- **Codex (Node):** `node --import ./testing/register.ts --test tests/*.test.ts adapters/*/*.test.ts` runs the
  core suite and the adapters' pure tests (rollout fixtures, hook stdin) on Node, through `testing/node.ts`; the
  files are named, since `tests/claude/` needs the engine. `node --test` on the `*.node-test.ts` files runs the
  tests that need Node: the hooks, `bin/band.ts`, `bin/fleet.ts` and `bin/send.ts` end to end, the shim.
- **Every `*.test.ts` runs on every host.** Claude Code loads each one under the repo and lets it import only
  relative files and `claude-code/testing`, so a Node-only test is a `*.node-test.ts`.
- **tmux:** a tmux of the test's own (`testing/fake-tmux.ts`, a program on the `PATH` that records its calls and lists the panes it made), so a view opened by one call is
  found by the next; and `testing/load.node-test.ts` holds each Node view to its time budget on a busy week's feeds.

## Phases

Each phase is red first and leaves every host green. All six are done.

1. **Move.** The pure modules `hooks/` → `core/`, behavior unchanged. The Claude-only parsers leave
   `quota.ts` for `hooks/usage.ts`. All 354 tests pass under `claude plugin test .`.
2. **Node.** `testing/node.ts`; the core suite green on Node.
3. **Feeds and fleet.** `PaceFeed`, `fleetOf`; the Claude adapter writes its feed.
4. **Codex.** `rollout.ts`, `hook.ts`, `bin/band.ts`.
5. **The fleet view.** First built as a mod of another terminal tool, `bin/fleet.ts` on tmux since ADR 0026; the core suite green on every host.
6. **Docs.** README, CHANGELOG, this file's layout in `.agents/README.md`.
