# 28. Checks are data, and pace decides when the run stops

Status: accepted, 2026-11-24. Builds on [27](0027-meter-driver-tools.md), where the run is a state machine driven by tools, and
[13](0013-ultra-pace.md), where the goal is verified by a Check. Changes who claims the goal: pace does, on a pass.

## Context

Today the Check is one line of a Markdown plan (`Check:` and `Check timeout:`), captured when the run starts and run by pace on
`pace_goal`. Two things follow from that:

- **The model decides when the run is over.** It calls `pace_goal`, pace runs the Check, and a pass stops the run. A run whose
  model never claims the goal, or claims it too early, or forgets after the last tick, goes on, stalls or spends turns on a
  claim. The Check is the truth, and pace already runs it, yet the trigger is the model's.
- **A Check is a string.** There is one, it gates only the goal, it has no argv form (a shell line is the only way to say it),
  no declared pass, and no record of what plan it passed on.

## Decision

### A Check is a structured, versioned thing pace runs

A `Check` is data, in the plan: a command (an argv, or a shell line), a `cwd`, `timeoutMinutes` (up to 60), the names of the
environment it may see (never values), what counts as a pass (an exit code and, optionally, a word the output must contain),
what it gates (the `goal`, one `step`, or nothing), when it runs (`last-step`, `each-step`, `review` or `manual`) and
`retries` (up to 3). pace runs it, on pace's own timer, outside the host's permission prompts, and judges the result. The
model never runs a Check and judges it: a script the model runs is read by the model, and what it reports is what it says.
`checkOf(checks, state, now)` in `core/checks.ts` is the one owner of what a run owes its checks, pure, like `step`.

### Four results

A run of a Check ends in exactly one of:

| Result      | Meaning                                                                      | The run |
|-------------|------------------------------------------------------------------------------|---------|
| `pass`      | it started, ended inside its timeout and met its pass rule                  | counts toward done, at the plan revision it ran on |
| `fail`      | it ended inside its timeout and did not meet its rule                       | the next prompt carries the output's tail; `checkFailLimit` fails in a row park the run |
| `timeout`   | it outlasted its limit and pace stopped it                                  | not a fail: the next prompt says it took longer than the limit; it counts toward its own streak, which parks the run at `checkFailLimit` timeouts in a row, so a Check that never ends cannot loop for ever |
| `unstarted` | it could not start (no such program, no folder, no permission)              | not a fail: the prompt says why; the run is parked after two in a row, as nothing was learned |

A timeout and an unstarted Check are not a fail because neither says the goal is unmet: a fail turns into steps, the others
into a question of the Check itself.

### `run.finish`

The plan's `run.finish` is `'pace'` (the default) or `'model'`. With `'pace'`, when the last step is ticked pace starts every
`last-step` goal Check on its own, and ends the run on a pass at the current plan revision, with the closing prompt, no model
claiming it. A fail goes to the next prompt with the output's tail and the run goes on. With `'model'` the run behaves as
before: the model's `pace_goal` starts the Check. `pace_goal` keeps its name and now means "run every goal Check now", in
both modes. A `Check:` line in a Markdown plan is one such Check, `gate: 'goal'`, `when: 'last-step'`, and still works.

### A stale pass

A pass belongs to the plan revision and the ticks it ran on. A step ticked, reopened or added, or a revision of the plan,
after it started makes the pass **stale**: it no longer counts, and `checkOf` says to run it again. The run ends only on a pass
that is current, at the current revision, with every step done or skipped. This is what a human reviewer would insist on: a
green result for yesterday's code is not a result for today's.

### `pace_check` returns at once

`pace_check(check?)` starts a Check detached on pace's timer and returns a run id **at once**; the verdict (result, exit,
duration, the output's tail) wakes the session when the turn under way has ended. A tool that waited on a Check of ten
minutes would hold the turn, the host's own tool timeout and the quota's window with it, and the engine stops a child at ten
minutes. Asking for a check lifts a park on it (`pace_goal`, `pace_check`); its next fail in a row parks it again. A second call while one runs answers with the one under way; a repeat with nothing changed since the last pass answers
with that pass, so the model cannot spend a Check on a state already proven. `pace_wait` gains the item kind `check`.

## Weighed

- **Keep the model's claim, add a reminder.** The prompt already says to call `pace_goal` at the end; the failure is the model
  that does not. A rule that holds only if the model does what it is told is what [27](0027-meter-driver-tools.md) left behind.
- **Let a Check be a plugin's hook.** Hosts differ; a Check in pace's core runs the same on every host and is testable with a clock.
- **A fifth result, `flaky`.** `retries` covers it: a Check that must pass once in `retries + 1` runs says so in its data.

## Consequences

- `core/checks.ts` (pure), `PaceRun.checks` (additive, read defensively: older runs read as none), the tool `pace_check` and the wait
  kind `check` are additive to `PACE_API`, pinned by its test.
- `core/run.ts` asks `checkOf` instead of keeping its own check state; `CHECK_FAILS` becomes `checkFailLimit`.
- The Check is captured when the run starts, as today, so an agent that edits it changes nothing; with a plan file the copy is the
  plan's, which only a person or `pace_replan` changes.
- `/pace status`, the timeline and the closing report show each Check's last result and what is running.
