# Ultra pace

The design behind *6. Ultra pace* in [`roadmap-1.0.md`](roadmap-1.0.md). Read [`README.md`](README.md) first: every rule
there applies here, above all the pure core, decisions not actions, and one rule with one owner.

## What it is

Auto mode works through a checklist someone else wrote. Ultra pace is given a **goal** instead and owns the plan:
it writes the steps, revises them, adds, splits, drops and reorders them, reopens a step when it has to, and stops
only when the goal is **verified**. On top of that it **spends the quota at the pace the quota allows**: a stronger
model, more thinking and parallel subagents while a quota is under pace; a lighter model, less thinking and no
fan-out while one is over.

## The plan file

```md
## Goal
pace ships 1.0 with CI green.
Done when:
- CI runs tsc, validate and test on every push
- CHANGELOG has a 1.0.0 section
Check: `tsc -p . && claude plugin validate . && claude plugin test .`
Check timeout: 20m (the Check runs in about 12 minutes on this machine)

## Steps
- [x] Write the CI workflow
- [ ] Pin Node in CI
- [ ] Bump plugin.json (parallel)
- [ ] Move Unreleased under 1.0.0 (parallel)

## Revisions
- turn 7 · added "Pin Node in CI": the workflow failed on Node 20
- turn 9 · reopened "Write the CI workflow": the check failed on the cache key
```

- *Done when* lines are plain bullets, never checkboxes, so they never count as steps. `stepsOf` skips the `Goal`
  and `Revisions` sections.
- `Reviewers:` names the subagent types that are quality gates (`code-reviewer`, `security-review`; a plugin's agent by its
  short name too). pace lets them run on the model they ask for and leaves them out of the gear's subagent count (at the
  ease gear that is one, on haiku, and the reviews used to run inline); the work prompt names them. Captured at the start.
- `Check timeout:` is how long the Check may run (`20m`, `1h`, `90s`; words after it are ignored): 10 minutes when the
  line is missing, 60 at most. It is captured at the start with the check, and the planner times the Check and sets it.
- `(parallel)` marks a step that does not depend on its neighbours and touches its own files: pace may hand it to a
  subagent (see [Fan-out](#fan-out)).
- **The check command is captured when the user starts the run.** On a Markdown plan it is kept in the prefs; on a plan
  file the run keeps the plan's checks as data (`planChecks` in run.json). pace runs only that copy, outside
  Claude Code's permission prompts, so an agent that edits the `Check:` line, or a check in the plan, changes nothing
  of what that run runs; pace says so.
- A plan with no `## Goal` does not start. The goal comes from the user.

### The plan as a file

A plan can also be a plan file, `.pace/plan.json`, strict and validated (core/plan/planfile.ts, [ADR 0029](decisions/0029-typebox.md),
[ADR 0030](decisions/0030-pace-files.md)). It holds what to do and how the run may do it: the goal, the
checks as data, the run's policy, and the steps with their sub-steps and parallel groups. Where the run stands is in
`.pace/run.json` (core/plan/runfile.ts): sealed with a `rev` and a sum, one record per step with who ticked it and with what
evidence. A tick goes to run.json and never into plan.json.

- **A Check is data.** An argv or a shell line, a timeout (60 minutes at most), what counts as a pass (an exit, and
  optionally a word in the output), what it gates (`goal`, `step`, `none`), when it runs (`last-step`, `each-step`,
  `review`, `manual`) and how many times it is run again at once after a fail (3 at most). A `Check:` line is the same
  Check with the goal gate, run at the last step, with no retries.
- **The policy sets the numbers** (core/plan/policy.ts): `maxTurns`, `reviewEvery`, `checkFailLimit`, the models and effort the
  run may use, `subagents`, `burst`, `ignoreWeeks` and the git commit policy. `run.finish` says who ends the run: with
  `'pace'`, pace starts the goal checks at the last tick and a pass at the current revision ends it; with `'model'` it
  waits for `pace_goal`. A Markdown plan has fixed defaults: a review every 5 steps, 3 failed checks in a row, 3 reviews
  in a row with no new step done.
- **The plan changes only through `pace_replan`** with a patch of ops (`add`, `remove`, `move`, `edit`) over the steps that
  are not done (core/plan/planpatch.ts). pace validates it, applies it to a copy and either takes it whole or refuses it
  whole, and logs it as a revision. A model's Edit of the plan file is refused in Claude Code and pi. Where a host cannot
  refuse (ACP, Hermes, Codex), the change is seen when the turn ends, the plan is put back and the edit is kept in
  `plan.json.rejected` (adapters/plan-guard.ts). A person's edit of plan.json between turns is followed; an edit of
  run.json is refused, and the file is not written over.
- **Sub-steps.** A step may have sub-steps. `pace_step_done` takes an optional `substep`; a step with sub-steps is ticked
  one sub-step at a time, and the last one ticks the step.
- A Markdown plan still works. `node scripts/plan.ts convert` makes the two files from it, and `render` (with `--check`)
  writes a Markdown roadmap from them.

## Phases

`step` in `core/run.ts` (pure, [ADR 0027](decisions/0027-meter-driver-tools.md)) first settles what both modes own: an interrupt,
a gassed-out quota or a rate that would gas one out (the meter's room), a wait, a handoff, the turn cap. Then:

| Phase       | The turn's prompt asks for                                                       | Next |
|-------------|----------------------------------------------------------------------------------|------|
| `plan`      | Read the goal; write or revise the steps; log it. No production code.            | `work` |
| `work`      | One step, red first, then tick it.                                               | `work`, `fanout` or `review` |
| `fanout`    | (pace spawns subagents, no turn) one subagent per `(parallel)` step the gear allows | `integrate` once they report |
| `integrate` | Read each subagent's report, run the suite, tick what holds, reopen what does not. | `work` |
| `review`    | Re-read the goal and the plan; add, split, drop or reorder; log each change.     | `work` |
| `verify`    | (no check command) Each *Done when* line against the code, with evidence.        | stop on a second `GOAL`, else `work` |

**Review triggers:** every `reviewEvery` steps done (the plan's policy; `REVIEW_EVERY = 5` on a Markdown plan), a failed check, a stall (auto mode's count), `pace_replan`,
a broken lock.

**Tools:** `pace_goal` asks for the goal check now; `pace_check` runs it without claiming the goal; `pace_replan` asks for a review, and may carry a patch that pace applies to the plan file (a step that is done is never changed); `pace_step_done`, `pace_wait`, `pace_block` and `pace_room` as in auto mode (core/run/tools.ts, [ADR 0027](decisions/0027-meter-driver-tools.md)). The `PACE:` last lines are a deprecated fallback that `markerEvents` (core/run.ts) maps onto the same events: `GOAL` is `pace_goal`, `REPLAN` is `pace_replan`, and in ultra pace `DONE` reads as `GOAL`.

**The goal check:** pace starts the goal Check itself when the last step is ticked (`finish: 'pace'`, the default; `'model'` waits for `pace_goal`), and on `pace_goal` or `pace_check` now. `checkOf` (core/checks.ts, [ADR 0028](decisions/0028-checks-first-class.md)) says what is owed: a pass belongs to the plan revision it ran on, and a revision logged while it ran makes it **stale**, so it runs again; a failure, a timeout and a Check that could not start are told apart. `step` (core/run.ts) emits a `check` effect. The host runs the stored command
as a spawned child (`$.process.spawn`, not `$.process.run`, which the engine stops at ten minutes) on pace's own timer
at the plan's limit, and the run steps again on `check.finished`: a pass stops with *Goal reached*; a failure starts a `review`
whose prompt carries the last ~40 lines of output, so the failure becomes steps. A Check that outlasts its limit is
stopped (the loop over the child is left, which kills it) and the review says it took longer than the limit; one that
could not start says why.

A run the model asked for with `pace_check` is kept as the check's last run, wakes the session with its verdict (how it ended, the exit, how long it took, the end of its output) and counts for nothing against the guards; with every step ticked, its pass is still the goal reached.

**Guards,** each a stop with its reason: `checkFailLimit` failed checks in a row (3 on a Markdown plan), the same number of timeouts in a row or 2 Checks that could not start; 3 reviews in a row with no new tick; the turn cap
(`maxTurns` in the plan's policy, `ULTRA_TURNS = 80` on a Markdown plan; `/pace ultra resume` extends it).

## The lock

Ticked steps are locked. `planChanges(before, after)` in `plan.ts` returns `{ added, dropped, reopened,
rewrittenDone }` between the plan before and after a turn (the shell keeps the before in `progressMark`). A ticked
step unticked, rewritten or removed with no new line under `Revisions` breaks the lock: the next turn is a `review`
naming the step, to restore it or log why.

## The throttle: spend what the pace allows

The point is to end each window close to its quota, not under it and never gassed out. Under pace is quota you will
lose at the reset; over pace is quota you will run out of before it.

### Headroom → gear

`hooks/throttle.ts` (pure) owns the rule. `headroomOf(snap, model, burst, ignore)` reads the quotas the session's model draws on
(`forModel`) and takes the **tightest**: the one with the least room. It is the same verdict every other surface
reads (status from `quota.ts`, rate level from `rateOf`), never a second opinion.

| Headroom  | When (the tightest quota)                        | Gear |
|-----------|--------------------------------------------------|------|
| `push`    | status `early` or `under`, rate `idle` or `ok`   | ceiling model, effort `xhigh`, up to 3 subagents on `sonnet`, fan-out on |
| `cruise`  | `onPace`, or rate `brisk`                        | the user's model and effort, up to 2 subagents on `sonnet`, fan-out off |
| `ease`    | `over`, or rate `burst`                          | floor model, effort one lighter, 1 subagent on `haiku`, fan-out off |
| `hold`    | rate `fast`, or `gassedOut`                      | nothing: the room's hold already holds |

**Burst.** With `/pace auto burst` on, `quotaRoom(quota, burst)` is `push` for every quota but one `gassedOut`, which holds:
the rate is the person's call, as for auto mode's own holds.

**The room.** `roomOf(snap, model, run)` (`core/pacing/throttle.ts`, ADR 0027) is the one answer the meter gives the driver: the headroom, the gear it
allows within the run's bounds and its subagents, a hold and its why (`holdOf`), the context's fill and the cache (`fillOf`), and the pacing notes
(`pacingNote`). `run` is `burst`, `ignore` and ultra pace's bounds; the weeks of other models and ignored ones are in none of it.

**Ignored weeks.** With `/pace auto ignore <model>` the run's `ignore` names models whose own week (`seven_day_<family>`) is left
out: `forModel(snap, model, ignore)` drops it, so `headroomOf`, auto mode's holds and the prompts' pacing notes never
see it. The 5-hour window and the all-models week stay, and the band still draws the week and says it is ignored.

`gearFor(headroom, bounds, current)` returns a `PaceGear = { model, effort, subagents, subagentModel, fanout }`.

- **Bounds are the user's.** `models: { floor, ceiling }` defaults to `sonnet` up to the model the session runs at
  start: ultra pace never climbs above what you chose unless you say so (`/pace ultra plan.md 80 sonnet..opus`).
- **Hysteresis.** A gear changes only after the new headroom has held for 2 decisions in a row, and goes up at most
  one notch per decision; it goes down at once on `ease`. Flapping costs more than either gear.
- **A model switch only where the cache is cold.** Switching the main model rewrites the prompt cache. The gear's
  model applies at the next handoff (`/clear`), or when the cache has lapsed (`secondsLeft === 0`). Until then only
  effort and subagents move. On pace mode's rule (a lighter effort, not a lighter model) stays true for a warm
  cache.

### Where the gear is applied

- **The main thread:** the `turn.step` hook rewrites `model` (cold cache only) and `effort` on main-loop requests from
  the gear. This replaces `effortFor` while ultra pace runs; `effortFor` stays on pace mode's rule.
- **The Agent tool:** the `agent.spawn` hook sets the subagent's `model` to the gear's `subagentModel` when the
  caller gave none or a heavier one, and denies a spawn beyond `subagents` running (counted with `$.agent.list()`),
  with a reason telling the agent to wait or do it inline.
- **The prompt:** each continue, review or handoff prompt says the gear in one line ("Pace allows 3 subagents on
  sonnet: delegate searches, reads and independent steps"), next to `pacingNote`. Never the system prompt, which
  stays cached.

### Fan-out

In `push`, when the next unticked steps include `(parallel)` ones and the main thread has just finished a step,
`step` emits a `fanout` effect with the steps, up to `gear.subagents`. The host calls `$.agent.spawn` for each,
in the background, with a prompt that holds the goal, that step alone, the rule to touch only the files the step needs,
red first, and to write a report to `.pace/fanout/<n>.md` without ticking the plan. The main thread does not sit idle
waiting: the decision is `wait` until every subagent has reported (a subagent ending starts a turn), then an
`integrate` turn. Only the main thread ticks the plan, so the lock and the revision log stay in one hand.

### Contract

`PaceAuto` gains `ultra?: PaceUltra`, additive and read defensively (older prefs read as plain auto mode). On a plan file the run's state is in `.pace/run.json` and the prefs hold a mirror of it for the views and the hooks; on a Markdown plan the run stays in the prefs (ADR 0030):

```ts
type PaceGear = { model: string; effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; subagents: number; subagentModel: string; fanout: boolean }
type PaceUltra = {
  goal: string; check: string | null
  phase: 'plan' | 'work' | 'fanout' | 'integrate' | 'review' | 'verify'
  sinceReview: number; quietReviews: number; checkFails: number
  models: { floor: string; ceiling: string }
  gear: PaceGear; headroomStreak: number
  fanout?: { agentIds: string[]; steps: string[] }
}
```

`snapshot().modes.auto.ultra` exposes it to other plugins.

## Surfaces

- The timeline: the goal on the first line, the phase beside the step under way, dropped steps dimmed, steps out on
  subagents marked.
- The band and the status line: `ultra · push · opus xhigh · 3 agents`, `ultra · ease · sonnet medium`,
  `ultra · check failed 2×`. Calm colors; only `ease` and a failed check use `warning`.
