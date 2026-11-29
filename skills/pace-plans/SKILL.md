---
name: pace-plans
description: How to write a good pace plan, as .pace/plan.json or as a Markdown PLAN/ROADMAP, for /pace auto or /pace ultra. Use when asked to plan, write or revise a plan or roadmap for pace, to convert a Markdown plan to JSON, to apply pace_replan, or to make a small plan that shows pace's features.
---

# Writing pace plans

Pick the form first. **Auto** wants a checklist; **ultra** wants a goal plus checks it can be verified by. For anything new prefer `.pace/plan.json` (strict, validated, checks as data). A Markdown plan still runs; `node scripts/plan.ts convert` makes the JSON from it and `render` writes a roadmap back. A plan with no goal does not start: the goal comes from the user, never invent it.

## What makes a plan good

- **The goal is checkable.** `goal.doneWhen` lines each map to a step and are verified by a check, not by your opinion. If you cannot write a command that fails when it is not done, ask the user (`pace_block`) or add a step that creates the check first.
- **Steps are small and ordered by what they need.** One turn's work, red first. Split a step you cannot tick with evidence in one turn. Use `needs` for real dependencies only.
- **Independent steps are a parallel group**: same `parallel` id, own files, so pace may hand them to subagents (at most the policy's `subagents.max`).
- **Sub-steps** when one step has parts you want ticked separately; `pace_step_done(step, substep, evidence)`.
- **`verify`** names a check id that must pass before the step ticks.
- **Steps for people are `owner: "user"`**, `kind: "observe"`. Steps for review are `kind: "review"`; put one after every few work steps.
- **Hand a step to another agent** with `agent: {where: "subagent"|"fleet", ...}`. `fleet` names a template (`use`) that must exist in the fleet file; subagents need `run.subagents.allowed`.
- **Cheap models for cheap work**: set `run.models` and `run.effort` (floor, main, ceiling) to what the plan needs, not the maximum.
- Write rules (`rules`) the run must keep, record choices in `decisions`, and log every change in `revisions` with date and who.

## plan.json shape (v 1, every key required, unknown keys are errors)

```
v:1, title, goal:{text, doneWhen[≥1], reviewers[]},
checks:[{id, command:{argv:[..]}|{shell:".."}, cwd|null, timeoutMinutes 1-60, env[], pass:{exit, contains|null},
         gate:"goal"|"step"|"none", when:"last-step"|"each-step"|"review"|"manual", retries 0-3}],
run:{mode:"auto"|"ultra", maxTurns 1-2000, finish:"pace"|"model",
     subagents:{allowed,max 0-8,model|null}, models:{floor,main,ceiling}, effort:{floor,ceiling: low..max},
     reviewEvery, checkFailLimit, burst, ignoreWeeks[], git:{commit:"none"|"per-step"|"per-group", push:"never"},
     hosts:["claude"|"codex"|"pi"|"acp"|"hermes"]},
rules[], neverAnswer[],
steps:[{id, title, detail, owner:"model"|"user", kind:"work"|"review"|"observe", needs[], parallel:id|null,
        substeps:[{id,title}], agent:null|{where,use,type,model,effort,host}, verify:id|null, tags[]}],
later[], decisions:[{at:"YYYY-MM-DD",text}], revisions:[{at,by:"user"|"model",text}]
```

`run.hosts` limits `agent.host`: a step whose agent names a host outside the list is refused when the plan is read, with the step's path; a step that names no host is unaffected. Ids match `^[a-z0-9][a-z0-9-]{0,47}$`. Always make at least one `gate: "goal"`, `when: "last-step"` check for ultra, so pace can end the run itself.

## Markdown form

```md
## Goal
<one sentence>
Done when:
- <plain bullet, never a checkbox>
Check: \`<command that exits 0 only when done>\`
Check timeout: 10m

## Steps
- [ ] <step>
- [ ] <step> (parallel)

## Revisions
```

Ticks only change `[ ]` to `[x]`; never reword a ticked step. Never put a Done-when line as a checkbox.

## How to format the files

All of pace's data files are UTF-8 JSON: 2-space indent, one trailing newline, no comments, no trailing commas, keys in the order the schemas above list them. Every key is required unless marked optional; an unknown key, a wrong type or a broken reference is refused with its path (`$.steps[3].agent.use`). Dates are `YYYY-MM-DD`. Ids are lowercase `a-z0-9-`, at most 48 characters. Use `null`, not an empty string, for "none".

| File | Who writes it | Format |
|---|---|---|
| `.pace/plan.json` | the user, or you at the start of a plan turn; afterwards only `pace_replan` | the shape above. Committed. |
| `.pace/fleet.json` | the user | repo layer: `{"v":1, ...}`, only `v` is required. It can only **tighten** the machine's file (lower numbers, fewer allowed, stricter approval) and may add `templates`, never `hosts`. |
| `~/.config/pace/fleet.json` | the user, never you | machine layer: `hosts`, `templates`, `limits`, `spawn`, `tmux`, `reap`, `view`. |
| `.pace/run.json` | pace only | sealed with a rev and a sum; a hand edit is refused. Never write or "fix" it. |
| `.pace/board.json` | pace's tools only | the board shared by every worktree of the repo: use `pace_say`, delegate, claim and report. |
| `.pace/handoff.md` | you, at the end of a turn that changes what the next one needs | Markdown with three headings: `## Done this run`, `## Next`, `## Facts`. Short lines, no secrets. |
| `.pace/roadmap.md` and `plan.json.rejected` | pace | generated or kept for you to read; do not edit. |

A fleet template (the thing `agent.use` names) looks like:

```json
{
  "v": 1,
  "templates": {
    "worker": {
      "host": "claude",
      "role": "worker",
      "model": "haiku",
      "effort": "low",
      "instructions": "What the agent does, at most 4000 characters, ending with: report with pace_report.",
      "cwd": "worktree",
      "worktree": { "branch": "worker", "from": "main" },
      "capabilities": [],
      "maxTurns": 8
    }
  }
}
```

`cwd` is `repo` or `worktree`; `worktree` is `null` when `cwd` is `repo`; `model` and `effort` may be `null` to inherit. Limits worth knowing: `limits.agents` 1-32, `spawnDepth` 0-3, `spawn.approval` one of `harness`, `always`, `never`.

A plan.json that is formatted right looks like the toy plan: one key per line, steps as objects with `substeps`, `needs`, `tags` always present even when empty (`[]`), `agent` and `verify` always present (`null` when none).

## Check before you hand it over

1. Validate: `node -e` with `planProblems` from `core/plan/planfile.ts` returns `[]`, and `readRepoFleet` from `core/fleet/fleetfile.ts` returns `ok: true` for a repo `fleet.json`.
2. Every `doneWhen` has a step and a check; every `verify` and `needs` id exists; a fleet `use` exists in the fleet file.
3. The first step is runnable now, and a run of `maxTurns` is realistic for the step count.
4. Writing a plan is a plan turn: no production code.

A small plan that shows every feature (parallel group, sub-steps, checks as data, fleet step, user step, review, `pace_replan`, pace's own finish) is `examples/toy/plan.json`.
