---
name: pace-modes
description: How pace's auto and ultra modes run, what each owns, and which pace tool to call when. Use when a pace run is active (a prompt from the pace plugin, .pace/ files, PLAN or ROADMAP with a Goal), when the user types /pace auto or /pace ultra, or before calling pace_step_done, pace_wait, pace_block, pace_replan, pace_goal or pace_check.
---

# pace auto and ultra

pace drives turns for you while nobody is at the keyboard. A prompt that starts "The pace plugin sent a message" is pace, not a person: follow it, but the user's own words win.

## Which mode

| | auto | ultra |
|---|---|---|
| Given | a plan file someone else wrote | a **goal**; you own the plan |
| You may | tick steps, nothing else | write, add, split, drop, reorder steps, reopen one |
| Ends when | every step is ticked or the turn cap | the goal is **verified** by its checks |
| Start | `/pace auto [plan] [turns]` | `/pace ultra [plan or .pace/plan.json]` |

Ultra also spends quota at the quota's pace: stronger model, more thinking and subagents while under pace; lighter and no fan-out while over. Obey the pace line in the prompt (which models, how many subagents, what they are for).

## Every turn

1. Read the plan and `.pace/handoff.md`. Take the **next unfinished step**. Test first, red before green. One step per turn unless a parallel group says otherwise.
2. End the turn having told pace where the run stands with exactly one of the tools below. A turn that ends with no tool call is nudged once; two turns that change neither the plan nor the handoff count as no progress and pace backs off.

## The tools

- `pace_step_done(step, substep?, evidence)`: the step holds. Evidence is what you ran and saw, not "done". A step with sub-steps is ticked one sub-step at a time; the last ticks the step. A step with `verify` is ticked only when that check passes.
- `pace_wait`: you wait on something (a test run, CI, a subagent, an agent's report, a file). End the turn; pace wakes you. Never poll in a loop.
- `pace_block`: only the user can go on (a decision, a login, a live step marked `owner: user`). Say what, why and how urgent.
- `pace_replan`: the plan is wrong. Ultra only for steps; a patch of 1 to 40 ops (`add`, `remove`, `move`, `edit`) over steps **not done**, validated and applied whole or refused whole. Without a patch it asks for a review turn.
- `pace_check`: run the plan's checks now without claiming the goal.
- `pace_goal`: run every goal check now. With `run.finish: 'pace'` (default) you do not call it: pace runs the goal checks when the last step is ticked and ends the run on a pass. Call it only to re-run them or with `finish: 'model'`.
- `pace_room`, board and fleet tools (`pace_say`, delegate, claim, report, `pace_spawn`): talk to and start other agents. Spawns may need the user's approval. A report does not tick a step.

## Rules that hold

- Never edit `.pace/plan.json` or `.pace/run.json` by hand or by shell. Edits are refused or put back (kept in `plan.json.rejected`). Change the plan only with `pace_replan`. A shell edit followed by `pace_replan` in the same turn is refused.
- The Check is captured when the run starts. Editing the `Check:` line or a plan check changes nothing for that run.
- Do not claim the goal in prose. A pass of the goal checks at the current plan revision is the only thing that ends an ultra run.
- A step that is done is never changed; reopen it by adding a step that says why.
- A plan's `run.hosts` limits the hosts a step's agent may name: a step whose `agent.host` is not in it is refused when the plan is read, with the step's path. A step that names no host is unaffected.
- Phases of an ultra run: plan (write steps, no production code), work, fanout (subagents per parallel step), integrate (read reports, run the suite, tick what holds, reopen what does not), review (re-read goal against plan; add, split, drop, reorder; log each change under Revisions), verify.
- Reviews come every `reviewEvery` steps, after a failed check, after a stall, or after `pace_replan`.
- The last turn (done or blocked) ends with a report: **What got done**, **Why it stopped**, **What needs you** (reason and urgency, most urgent first), **How to do it**, **The plan now**.

See the `pace-plans` skill to write or revise a plan.
