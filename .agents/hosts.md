# pace on every host: Claude Code, Codex and Herdr

The spec for running pace's one core under three hosts, each through a thin adapter. Read
[README.md](README.md) first: every guardrail there still holds, and this spec adds to them.

## Goal

The same pace, the same rules and nearly the same drawing, wherever the agent runs:

- **Claude Code:** today's plugin, unchanged for the user.
- **Codex CLI:** the same quotas paced from Codex's own readings, and the same band, in a pane beside Codex.
- **Herdr:** a mod that draws each agent's band, and a fleet view that sets every host's quotas side by side,
  so work goes where there is room for it.

## Layout

```
core/                 the pure core, host-agnostic: everything hooks/ holds today but register.tsx, the clients
                      and the Claude-specific parts. Pure; times in ms.
  host.ts             the contract a host's feed meets (PaceFeed), and the fleet: hosts side by side
  fleet.ts            the fleet across hosts: Herdr's agents joined to pace's and ql's feeds, its views and pick
hooks/                the Claude Code adapter, where Claude Code's plugin layout wants it: register.tsx,
                      band-client.tsx, plan-client.tsx, files.ts and usage.ts (the usage endpoint's and
                      ~/.claude.json's readings)
adapters/codex/       hook.ts: a Codex hook (Node) that reads the session's rollout and writes its feed;
                      rollout.ts: pure rollout and hook-input parsing; fixtures.ts: the shapes Codex 0.161 writes
adapters/herdr/       main.ts: the Herdr mod; draw.ts: segments as the theme's colors and which view (pure); built
                      to plain JS by scripts/herdr.ts
  fleet/              main.ts: the fleet mod (panel, and Send work as a popup or a pane), its own build, mods/fleet
  send.ts             Send work's rules, pure: popup or pane, its host and folders, the pane opened or focused
bin/                  viewer.ts and plan-viewer.ts as today, plus band.ts: the band or the fleet, live, in any terminal
testing/              expect.ts: claude-code/testing's matchers, host-neutral; node.ts: describe and test on
                      node:test, register.ts mapping the module name to it; herdr.ts: a collecting runner for Herdr
scripts/herdr.ts      strips types (node:module stripTypeScriptTypes) into a mod folder; installs or checks it
```

Auto mode, ultra pace and throttle stay in `core/`: they are pure, and the band draws them; a host without them
never turns them on. Imports between core files keep their `.ts` extensions; the Herdr build rewrites them to `.js`.

## The seam

- **Inputs** are what the core already takes: `PaceSample` readings, prompt times, `PaceSpend`, the cache
  (`tokens`, `window`, `ttl`), `now`. Spend, price and cache are optional per host: a host that reports no
  dollars (Codex) paces on readings and prompts alone, and the band leaves out what it cannot know.
- **Quota keys** stay as they are for Claude (`five_hour`, `seven_day`, `seven_day_<model>`). A feed names its
  provider (`claude`, `codex`), so two hosts' `five_hour` never mix.
- **Feeds.** Each host session writes one file, `~/.local/state/pace/feeds/<host>-<session>.json`, a `PaceFeed`:
  `{version, host, provider, session, terminal?, cwd, at, snapshot, context?}`. `terminal` is Herdr's
  `HC_TERMINAL_ID` when the session runs in Herdr. Written atomically and slim (live state only), read defensively,
  dropped once stale.
- **The log** (`core/log.ts`, [ADR 0024](decisions/0024-append-only-log.md)): each session appends the events it saw
  itself (readings, prompts, costs) to `~/.local/state/pace/log/<YYYY-MM-DD>/<host>-<session>.jsonl`, a line each.
  Readers hydrate the feeds from it: every feed on a quota gets the quota's history, each event counted once.
- **The fleet** (`core/host.ts`): feeds in, one row per provider out, with each provider's pace status and
  headroom, and the agents on it with their context use. A pure rule: `fleetOf(feeds, now)`.
- **A feed read back carries its quota's whole history**, hydrated from the log, not just its session's; on disk it
  carries none, so no history is copied. The fleet picks, per provider, the session with the newest reading.
- **Readers have a budget.** Herdr interrupts any call into a mod past its budget (between half a second and a
  second) and keeps showing what it drew before. The mod draws in steps (the fleet, one agent's band, a harness's
  charts), each a call of its own; `node scripts/herdr.ts check` runs each step on feeds the size real use makes
  (`testing/load.ts`), so a step that grows past the budget fails there, not in the app.
- **The drawing** is `view.ts`'s `Seg`/`Line`, unchanged. Claude turns them into elements, `bin/` into ANSI,
  Herdr into gpui-kit divs. A host never draws rules of its own.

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
- The band shows through `bin/band.ts` in a pane beside Codex; under Herdr the mod opens it.
- `/pace`'s commands (routed by `core/api.ts` for Codex's surfaces, ADR 0022): a `/pace` or `$pace` prompt is pace's; its answer blocks it
  (the reason shows to the user), except auto mode's start and resume, which go on with auto mode's instructions as
  `additionalContext`. Views go through Herdr first (decisions/0001-herdr-first.md), else a tmux split, a macOS
  window, or drawn into the answer. Auto mode runs at the Stop hook, synchronous with a 600-second timeout:
  the run machine's next prompt is `decision: block` with the prompt as its reason, a hold under nine minutes is waited
  out in the hook, a longer one pauses the run; an Interrupt hook pauses it. Its run lives in the feed's
  `snapshot.auto`. Warnings are `systemMessage`, once per window. Codex's hooks cannot change the model or effort
  or run `/compact`, so ultra pace, on pace mode and warm mode say so.
- Installing writes hooks to `~/.codex/config.toml` only with the user's go-ahead.

## Herdr

- Mods are plain JS and import only from their own folder, so `scripts/herdr.ts` builds `adapters/herdr/` and
  `core/` into `~/.config/herdr-app/mods/pace/`.
- The mod reads every feed (`watchFolder`, a timer as fallback) and draws: per agent, its band in a panel; and
  the fleet, every provider's quotas and pace with the agents on each, ordered by headroom.
- `/pace` opens a view beside the session (`adapters/herdr/open.ts`: focus the session's terminal, split its pane).
  Claude's shell runs the commands; the Codex hook does for a `/pace` or `$pace` prompt (adapters/codex/open.ts,
  also a command the pace skill runs), then blocks it. Codex's TUI refuses an unknown slash command, so the way in
  is the custom prompt `/prompts:pace` or the skill `$pace`, both installed by `node scripts/codex.ts install`. A pane already
  showing the view is focused instead: Herdr names no mod's pane to it, so a copy opened with a `view` prop claims
  the one pace pane not yet in the registry (`pace.panes` in Herdr's shared state, read from `shared.json`).
- One mod, three views by its props: the panel; `{view: 'band', terminal}`, one agent's band; `{view: 'pane',
  provider}`, a harness's `/pace` pane from the fleet's merged snapshot (every live session of it, no cache).
- The mod works the drawing out when the feeds change and on its clock, never in `render`: Herdr interrupts a
  render that runs long, and every agent's week of readings is real work.

## The fleet across hosts

- `core/fleet.ts`: `fleetModel({pace, ql, agents, now})`, pure. `agents` are Herdr's, each with its pane's folder
  and branch and its `ctx` label. One member per Herdr agent, joined by terminal to the newest live pace and ql feed
  of it; a live feed with no terminal is a member outside Herdr, pace's and ql's of one session together. Herdr's
  status wins over a feed's. ql's feed is read by its shape (`qlFeedOf`): pace and ql share no code.
- Providers come from `fleetOf`, each with its 5-hour and weekly use, the room left in the tighter one, its agents
  and how many work. Stale: its newest reading is older than the 5-hour window. The pick: live first, then
  headroom, then room left, then fewer agents working.
- Views: `byProvider`, `byRepo` (a clash: two agents on one repo and branch), `byUrgency`; `groupLines` and
  `memberLine` draw them with view.ts's segments.
- The mod never types into a running agent: Send work opens a new tab (`tab.new {folder, argv, task}`) after a
  second click. Codex starts as `codex --no-daemon`.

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
- **The estimate** (`core/estimate.ts`, pure): a window starts with the first prompt or spend after the last one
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
  tests that need Node: the hook and `bin/band.ts` end to end, the Herdr build, the shim.
- **Every `*.test.ts` runs on every host.** Claude Code loads each one under the repo and lets it import only
  relative files and `claude-code/testing`, so a Node-only test is a `*.node-test.ts`.
- **Herdr:** `node scripts/herdr.ts check` builds the mod and the core suite into a check-only mod and runs
  `herdr-app check` on both, so the core's tests pass inside Herdr's own JS runtime. A check renders once and
  waits for nothing async, so the suite runs synchronously and a failure throws from `render` with every test
  that failed.

## Phases

Each phase is red first and leaves every host green. All six are done.

1. **Move.** The pure modules `hooks/` → `core/`, behavior unchanged. The Claude-only parsers leave
   `quota.ts` for `hooks/usage.ts`. All 354 tests pass under `claude plugin test .`.
2. **Node.** `testing/node.ts`; the core suite green on Node.
3. **Feeds and fleet.** `PaceFeed`, `fleetOf`; the Claude adapter writes its feed.
4. **Codex.** `rollout.ts`, `hook.ts`, `bin/band.ts`.
5. **Herdr.** The build, the mod, the fleet view; the core suite green in Herdr.
6. **Docs.** README, CHANGELOG, this file's layout in `.agents/README.md`.
