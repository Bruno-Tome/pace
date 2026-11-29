# 33. A policy field is used, or it is not there

Status: accepted, 2026-11-29 (the audit refactor's plan). Builds on [30](0030-pace-files.md), where the plan file's `run` block is pace's policy, and [32](0032-host-port.md).

## Context

The audit of the plan file's `run` block found four fields that were read nowhere, or whose value could not change anything: `subagents.max` and `subagents.model` (said to cap the fan-out), `git.push`, and `hosts`. A field a plan can set and the run ignores is a promise pace does not keep.

## Decision

- **`subagents.max` and `subagents.model` were used all along.** `clampGear` holds the gear to them and the fan-out sends out no more subagents than the gear has, on the plan's model; nothing was missing but a test of it from the plan to the effect. tests/dead-fields.test.ts is that test: three parallel steps under `max: 2` send two, `allowed: false` sends none.
- **`git.push` has one value, `never`, and stays.** pace pushes nothing, on any host; a plan says so, in a field a person can read, and the prompt says it back. A second value would need a host that pushes and a reason to let it, which is a decision of its own, so the field is the literal `'never'` in both schemas and the prompt has no branch for another. The branch that read `push as the plan says` is gone.
- **`hosts` is now used.** It lists the hosts a plan's agents may be on: a step whose `agent.host` is not in it is refused when the plan is read (`planProblems`), with the step's path. A step that names no host is unaffected.
- **A feed is kept eight days, and the README says so.** The log's pruning deletes a feed not written for eight days (adapters/log.ts), a day's raw log lines after nine (ADR 0025); the README said neither of the feeds, and a comment in core/log.ts said eight of the folders. They now say what the code does, and testing/dead-fields.node-test.ts holds the README to the constant.

## Consequences

- A plan with a step for a host outside its `hosts` that was valid before is refused now, with the path. None of the repo's plans has one.
- To let a plan push, or to cap the fan-out by something else, is a new ADR.
