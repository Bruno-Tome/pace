# The run dashboard: design draft

Status: draft, for the user to approve before any step goes in ROADMAP.md. Nothing is built.

## What is there, and what is missing

The window's run block (`modesBlock`, core/view/screen.ts) draws four things: mode and state, `plan · turn n/max`, the goal, the gear with its model floor and ceiling, the phase, and the Check. Everything else the run knows is already in the feed (`PaceAuto.run`: `phase`, `done`/`total`/`step`, `wait`, `block`, `hold`, `check`, `checks`, `policy`, `reviews`, `stalls`, `fleet`, `parallel`) and none of it is drawn. So the dashboard needs **no change to the feed or the Claude mod**: it is a view over data that is already written. The plan's `policy` (subagents, models, effort, reviewEvery, checkFailLimit, git, hosts, finish) is captured at the start of the run, so it can be shown as what the run is actually using.

The fleet (`core/view/fleet.ts`, `bin/fleet.ts`) draws an agent as `host · folder · pane · ctx · age · status`. It does not know that an agent is under a pace run, which step it is on, or what it waits for, though the feeds that name the agent carry it.

## Layout rules used (ui-ux-pro-max; a terminal is a dense, keyboard-first dashboard)

- **Status is a word and a glyph, never color alone** (accessibility: color-only, high severity). `▶ running`, `⏳ waiting`, `⏸ held`, `■ parked`, `⏸ paused`, `✓ done`; the color only adds to it.
- **The current value and its state beside it** (real-time dashboards): progress is `12/31`, a bar and the phase, not a bar alone.
- **Progress against a target is a bullet bar** (charts: performance vs target): ticked steps against the plan, turns against `max`, Check failures against `checkFailLimit`.
- **Progressive disclosure**: four lines by default (the summary), `c` opens the config, `w` the wait and the Check. Nothing the run does not use is drawn (no `fleet` row for a run with no fleet step).
- **Empty state with the action**: no run says what starts one (`a` auto, `u` ultra, a plan path), not a blank.
- **Reserve space, no jumping**: the summary is a fixed number of lines per width, so the charts under it do not move when a state changes.
- **Same three widths the window already has**: under 70 columns one column and labels short; 70 to 109 one column with the full labels; 110 and up two columns (state and progress left, config and checks right), as `planBlock` already pairs the plans.
- **One theme's colors** (the Seg colors the other views use), no raw color; the contrast is the theme's.

## The dashboard, by state

Summary (always, 4 lines, 70+ columns):

```
ultra pace  ▶ running · ROADMAP.md · rev 7                         turn 28/300
steps       ████████████████████░░░░  26/31 · now: One atomic write, one lock…
gear        high · opus 5.5 · 2 subagents on sonnet · fan-out            phase work
check       goal check last passed at rev 6 · 0 of 3 failures · review in 2 turns
```

Waiting (a `pace_wait` is set; replaces the `now:` hint, no nudges are sent):

```
ultra pace  ⏳ waiting · ROADMAP.md · rev 7                        turn 28/300
steps       ████████████████████░░░░  26/31
waiting     PR #412 checks · 4m of 30m · or task s7 reports · stalls 0
```

Held on a quota, parked on a block, paused (each says why and what clears it):

```
auto mode   ⏸ held until 14:20 · the 5h window is at 92% · turn 9/80   [r resume]
auto mode   ■ parked · step "migrate" asked: which schema? · turn 9/80  [r resume] [x stop]
ultra pace  ⏸ paused · turn cap 300 reached                             [r resume] [x stop]
```

Done (kept on screen until the next run, with the closing numbers):

```
ultra pace  ✓ done · 31/31 steps · 84 turns · 3 reviews · goal check passed at rev 9
```

No run (the empty state):

```
No run.   a auto mode    u ultra pace    plan: ROADMAP.md · .pace/plan.json
```

Config (key `c`, from the run's captured `policy`; each line has its source):

```
config      captured at the start of the run (a plan edit changes nothing for it)
  models    floor sonnet · main opus 5.5 · ceiling opus 5.5     effort high..max
  subagents up to 2 on sonnet                      finish: pace, on a pass of the goal check
  reviews   every 5 work turns · after 3 failed checks a review is owed
  git       commit per step · push never          hosts: claude · codex · pi
  checks    goal ✓ rev 6 · tests ✓ · lint ✗ (failed 1×)
```

Steps (key `s`, the plan block's timeline, with parallel steps and each step's agent):

```
  ✓ 25  Docs say the new shape              you         b977276
  ▶ 26  One atomic write…                   you
  ◌ 27  Money, clock and duration…          s7 (codex)  verifying
```

## The fleet

The fleet's agent line gains its run, from the feeds the fleet already joins (the feed's `auto.run` by session), only for an agent that has one:

```
claude · pace-audit · %3   ctx 41%   ▶ ultra 26/31 · work · turn 28
codex  · quoting   · %7   ctx 62%   ⏳ auto 5/12 · waiting on CI 4m
pi     · backend   · %9   ctx 18%   ■ auto parked · asks: which schema?
```

- A new tab, **run**, groups the fleet by state, urgent first: parked and held (they need you) above waiting above running above done. It is the `urgency` tab's rule applied to runs.
- A parked or held run shows its reason in the line; `enter` goes to its pane as it does now.
- The fleet's header gets one count line: `3 runs · 1 needs you · 1 waiting · 1 running`. It is the answer to "do I have to look at anything?", which is what the person who babysits less wants.

## What it costs, and the order to build it

No new feed fields and no change to the Claude mod. Each step is red first on a drawn feed (`screenOf` and `fleetScreen` are pure, so a test draws a feed and reads the lines):

1. **Run summary**: the four lines above for every state, at the three widths, with the status word and glyph. Tests: one per state and per width; a seeded feed with no `run` draws the empty state.
2. **Waiting, held, parked, paused, done lines** with their reasons (the data is `wait`, `hold`, `block`, `phase`). Test: each reason is in the text.
3. **Config view** (`c`): from `run.policy` and `ultra` bounds; a Markdown plan has no policy, and says "defaults" with the defaults, not nothing.
4. **Checks line**: from `run.checks`, `reviews`, `checkFails`, `due`.
5. **Fleet: the run on an agent's line, the run tab, the count line**. Test: a feed with and without a run on the fleet's agents.
6. **Docs**: README's window section, the changelog, a screenshot-by-text in the README.

Open questions for the user:
- Is `c` / `s` / `w` the right keys, or should the dashboard be its own view (`/pace run`) beside `pace`, `plan` and `fleet`?
- Show the run summary in the band and the status line too (one line), or only in the window?
- The roadmap section: the ROADMAP.md checklist plus its Revisions log, newest first, under the run; or only the checklist?
