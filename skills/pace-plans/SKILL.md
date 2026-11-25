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

Ids match `^[a-z0-9][a-z0-9-]{0,47}$`. Always make at least one `gate: "goal"`, `when: "last-step"` check for ultra, so pace can end the run itself.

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

## Check before you hand it over

1. Validate: `node -e` with `planProblems` from `core/planfile.ts` returns `[]`.
2. Every `doneWhen` has a step and a check; every `verify` and `needs` id exists; a fleet `use` exists in the fleet file.
3. The first step is runnable now, and a run of `maxTurns` is realistic for the step count.
4. Writing a plan is a plan turn: no production code.

A small plan that shows every feature (parallel group, sub-steps, checks as data, fleet step, user step, review, `pace_replan`, pace's own finish) is `examples/toy/plan.json`.
