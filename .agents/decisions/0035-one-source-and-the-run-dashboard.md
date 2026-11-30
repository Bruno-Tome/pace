# 35. One source for plans, and the run dashboard

Status: accepted, 2026-11-30 (the audit refactor's plan). Builds on [34](0034-command-bus-registry-guards.md).

## Context

A plan could live in two places: the plan file (`.pace/plan.json`, with `.pace/run.json` for the run) and a Markdown plan (ROADMAP.md, PLAN.md, checkboxes). Pace converted one to the other, rendered the roadmap, and read an older stored run beside the new one. Each path needed its own reader and its own tests, and the two drifted. The `PACE:` markers a model ended its turn with were a third way to move a run.

The window also said little about a run. The band, `/pace status`, the fleet view and `bin/fleet.ts` each drew the run in their own words, and the window had no place for the plan's goal, its steps, or the config a run began with.

## Decision

- **The plan file is the only plan.** `.pace/plan.json` with `.pace/run.json` is the one source. Markdown plans, the checkbox reader, convert and render, and the rendered roadmap are gone, and a Markdown plan is refused at every start. No legacy reader is kept: a stored run of an older shape is dropped and said once. The `PACE:` markers are gone too; a run moves on pace's tool calls alone. `scripts/goal-lines.ts` fails on the next Markdown plan or legacy reader.
- **The run dashboard is a view over the feed's run.** `core/view/rundash.ts` draws the window's run summary from what the feed already carries: the state, the goal (or why the run is not moving), the steps, the gear and the checks line. It is five lines at every width.
- **State is said in words, with a glyph, never by color alone.** A run reads "running", "paused", "waiting", "held" or "parked", and a glyph goes beside the word.
- **One line for a run.** `runLine` says a run in one line. The band, `/pace status`, the window's fleet view and `bin/fleet.ts` all use it. In the fleet each agent carries its run, the "By run" tab groups agents by what a run needs from you (parked, held, paused, waiting, running, done, no run), and a count line under the tabs says how many need you.
- **Two keys in the window, no new /pace command.** `c` shows the config a run captured at its start, and `e` shows the steps with their owner, agent and commit. `s` stays burst. There is no new /pace command: the keys belong to the window, and the command bus ([34](0034-command-bus-registry-guards.md)) is unchanged.
- **One field joins the feed.** The plan's entry carries its title, goal and revisions (the last five, newest first, each with its date and who made it). `PACE_API` stays 3, because a reader that does not know the field ignores it.

## Consequences

- One plan means one reader and one set of tests. A repo with only a Markdown plan must write the plan file; pace says so and does not guess.
- A stored run of an older shape is lost, once and said, instead of read by code that has to be kept.
- The window, the band, `/pace status` and the fleet cannot say a run in different words, because they call the same function.
- The feed grew by one field, typed as `PacePlanSection` in `types/index.d.ts`. A change to it is a change to that type.
- The guards in `scripts/goal-lines.ts` make a new Markdown plan or legacy reader a red test, not a review comment.
