# 30. Four files, one truth per fact

Status: accepted, 2026-11-24 (the user's decisions). Builds on [28](0028-checks-first-class.md), where a Check is data pace runs, and [29](0029-typebox.md), where every JSON pace reads is validated strictly. ADR 31 (the fleet file and the board) takes two of the four further.

## Context

A run's state has been spread over places that each know a part of it: the roadmap's Markdown (the steps, and a tick as `[x]` that the model edits by hand), `PaceRun` in the session's preferences (the phase, the waits, the checks), and the pace feed (a summary for the views). That has three costs:

- **A tick rewrites the plan.** The plan's text moves on every step, so it cannot be held still, reviewed or shared while a run goes on, and `core/run.ts` locks the plan to its branch to tell a checkout from the model's own edit.
- **A run belongs to a session, not to a worktree.** A new session or a second host cannot pick it up, and nothing says who drives it.
- **Agents have nowhere to talk.** One reaches another only through its terminal.

Putting each fact in a file makes it a field. The risk is the same fact in two files, written by two writers, disagreeing. This decision says which file owns which fact, where each lives, and how pace tells its own write from someone else's.

## Decision

**Four files, four jobs.**

| File | Says | Lives | Written by |
| --- | --- | --- | --- |
| `plan.json` | what to do, and how the run may do it: the goal, the checks, the run's policy, the steps with their sub-steps, needs and groups, the revisions | `.pace/plan.json` in the worktree, committed | a person, or the model through `pace_replan` |
| `run.json` | where the run stands: each step's state, who finished it and how, the waits, the checks' results, the log | `.pace/run.json` in the worktree, not committed | pace's driver, only |
| `fleet.json` | who may be started and how many: hosts, templates, limits, the spawn policy | the machine's layer `~/.config/pace/fleet.json`, and the repo's `.pace/fleet.json`, committed, which can only tighten the machine's | a person |
| `board.json` | who is doing what, what they said, what was asked of whom | `<git-common-dir>/pace/board.json`: one per repo, shared by every worktree of it, never committed | pace, on the agents' tool calls |

`.pace/handoff.md` is the one other file in the folder: not data, the note a session leaves for the next. It has no schema, and it is not committed.

### One truth per fact

A fact has one home. Anywhere else it is a reference that is checked when it is read, or a rendering.

| Fact | Its home | Elsewhere it is |
| --- | --- | --- |
| what the steps are, their order, their needs and groups, the policy, the checks' definitions | `plan.json` | `run.json` names the plan it follows by path, sha256 and revision, and holds no step text |
| a step is done: when, with what evidence and commit, by whom | `run.json` | the roadmap's `[x]` is rendered from it; the feed's `run?` and `/pace status` read it |
| why the plan changed | `plan.json`'s `revisions`, which only grow | `run.json` holds the revision it follows, so a plan that moved is seen |
| a check's last result, the waits, the holds, the log | `run.json` | the views read them |
| who may be started, and how many | `fleet.json` (the two layers, merged on read, never written back) | the board's spawns record what was decided |
| who is working on what, a message, a claim on a path | `board.json` | the fleet view shows it |

Four consequences:

- **A tick goes to `run.json`, never to `plan.json`:** only `run.json` says a step is done, so the plan's text is whole when the run ends, and the lock that told a checkout from a model's edit is not needed for a JSON plan.
- **The plan changes on purpose.** A person edits it, and an edit that is valid is accepted between turns and refused, with its paths, when it is not. The model changes it only through `pace_replan` with a validated patch; a direct edit of it is refused where the host has a hook before a tool runs and detected where it has none (the step that adds the tool).
- **The fleet file holds no state and the board holds no policy.** What was started is on the board; what may be started is in the fleet file. How a plan step that goes to the fleet is tied to its task is ADR 31's.
- **The feed is not a fifth file.** It stays the quota's live state (ADR 6, 24) and gains a summary of the run read from `run.json`; nothing is written to the feed that a reader cannot rebuild.

What is volatile stays in memory and is rebuilt as `rearm` does: a turn under way, the prompt sent and the last one, a timer that is armed.

### How a hand edit is told

`plan.json` and `fleet.json` are a person's: a hand edit is how they are written, and the strict read (ADR 29) is the whole guard, with the plan's sha256 and revision in `run.json` to say it moved. `run.json` and `board.json` are pace's, and an edit by hand is refused even when it is valid, which a schema cannot see. Each carries two fields that pace writes:

- `rev`: an integer, 1 at the first write and one more at each write after it. It only grows.
- `sum`: the sha256, in hex, of the file's canonical JSON without `sum` (keys sorted at every level, no whitespace, UTF-8). The hash is the pure one in `core/account.ts`.

A write is atomic: the new file is written beside the old one and renamed over it. Before it replaces a file that verifies, pace keeps that file as `run.json.prev` or `board.json.prev`.

A read checks the schema, then `rev` and `sum`. A file that fails either is **refused**, and the last good file stands:

- pace answers from the `.prev` file when it verifies, and says which file it refused and why: the paths of the schema's faults, or that the `sum` does not match, so the file was edited by hand. It says so where the host says things (a toast, a pane), not in the conversation (ADR 5).
- The next write by pace puts the good state back. An edit that was meant goes through the tool for it (`pace_step_done`, `pace_replan`, `/pace say`, `/pace task`).
- A file that does not verify and has no `.prev` is never written over: pace says so, and the run or the board does not start from it.

A `sum` is no secret. Anyone can work it out again, so it tells a casual edit from pace's own write, and it is no defence against someone who means to forge it. It does not claim to be.

### The plan a person edits

The plan file is a person's: pace never seals it, and an edit that is valid is accepted between turns (during a turn the model changes it only through `pace_replan`). The run file is read against the plan as it stands. A file that is pace's own (its shape and its `sum` hold) and that only the plan has moved from, a step added or dropped, a revision logged, a sub-step added to a step that was done, is followed to the plan when it is read (`readRunFileOn`, `reseedRun`): what is done and still a step stays done, a new step starts open, a dropped step's record goes to the log, a done step given a sub-step is reopened, and the count of ticks grows with each drop and reopening. A read writes nothing: the next write by pace carries the change, and says it in the log (`plan changed`). What pace writes is held to the plan exactly, so a state the plan does not allow (a run that is done while a step is open) is not written. A file edited by hand is still refused, plan edited or not.

The model's own edit is refused where the host can: in Claude Code a `tool.call` handler denies Edit, Write, MultiEdit and NotebookEdit of the plan file of a run that is on, with `pace_replan` to use. A change made any other way (a shell command) is seen when the turn ends: the plan's text as the turn began (a person's edit between turns is its baseline, and what pace itself wrote moved it) is put back, the edit is kept in `plan.json.rejected` beside it (a person who edited while the turn ran loses nothing), it is said, and the next review says to use `pace_replan`. The other hosts do the same, each as far as it can: pi refuses an edit before it runs (its `tool_call` event), and pi, ACP, Hermes and Codex put back what a shell changed when the turn ends, with the baseline taken as the turn begins and moved when pace writes the plan (`adapters/plan-guard.ts`; Codex, which lives one event at a time, keeps its baseline in a file between hook calls). ACP, Hermes and Codex cannot refuse a call before it runs, and say it through the review.

A plan that is not valid is refused with its paths (`PlanState.refused` names the plan file). A step cannot be ticked in it: a step done is answered with the refusal, and the host says it once. No copy of the plan is kept for the run to go on with, since a copy is written on each read or kept by one process and lost by the next (Codex runs one process for each event), and the plan the run is told to follow is the one in the file: the run's progress is in its file and the steps wait for a plan that is valid again.

### The run's memory

A run on a plan file is kept in `run.json` (`core/runstore.ts`): the host saves the durable part of the run after each change that moves it, and a run is read back from the file alone. What is in the file but not the run, the steps and their ticks, the count of ticks, the lease and the log, a save keeps as it was; a save of a run that has not changed writes nothing, so `rev` counts changes. The prefs Claude Code keeps are a mirror of it for the views and the hooks that read them; on `/pace auto resume` the file is the run when the prefs hold none (a new session) and when the two differ. A Markdown plan has no run file, and its run stays in the prefs. A file that is refused is not written over: the host says so once, with the file and why, and the run goes on in memory until it is put right (a hand edit is undone by restoring the `.prev`).

The run also carries the plan's checks as data, captured at its start (`planChecks`), and the plan's revision and ticks as it last saw them (`seen`): the plan's definitions stay the plan's (every id in `planChecks` is a check of the plan), and the run keeps what it ran, as it keeps the `Check:` line of a Markdown plan, so an edit of the plan changes nothing of what that run runs.

The plan's policy (`run` in the plan file) is read once, at the start, by `core/policy.ts`: what the start needs comes back for the host, and what the run reads as it goes is kept in the run (`policy`), captured like the checks. A flag of the command that started the run overrides the plan's value, and the override is said in the answer and logged in the run file. A Markdown plan has no policy and the defaults stand.

The count of ticks (`ticks`) grows with each step ticked, reopened or dropped, and a Check notes it when it starts, so a pass is stale once a step moved though as many are done. A Markdown plan has no count and the steps done stand in.

A run is done when every step is, and an ultra run also when each goal check passed on the plan's revision (auto mode runs no check). On a plan file the plan's own Check does not end a run with steps left, which a claim on a Markdown plan does (ADR 28): a plan file's run is done only as its file says.

## Weighed

- **One file for the plan and the run, a tick in the plan.** It is what the Markdown plan does. The plan moves on every tick, which is what the branch lock exists to untangle, and a plan cannot be shared while a run changes it.
- **The run kept in the session's preferences, as now.** It cannot follow the worktree to a new session or another host, and nothing says who drives it.
- **`run.json` committed.** It is one run's state, would conflict between branches, and carries sessions' ids into history. What is shared is the plan and the fleet.
- **A board for each worktree.** Delegation across worktrees is the point, so they must share one. The git common directory is shared by every worktree of a repo and by no other repo, and it is never committed.
- **A signature (an HMAC) in place of `sum`.** It needs a secret kept on a machine where the person who edits the file and the process that writes it are the same user, so it would claim more than it gives.
- **A database.** The engine has none, and a file a person can read and diff is the point.
- **The schema alone telling a hand edit.** An edit that is valid passes it. Only a seal says the file was not pace's.

## Consequences

- `core/paths.ts` names the files and `adapters/filestore.ts` writes them atomically and reads them strictly, with `.prev`; `RunFile` gains `rev` and `sum` there. No run file has been written yet, so its `v` stays 1.
- The board's store (group C) takes a lock and compares `rev` before the rename; ADR 31 says how, with the fleet file's two layers.
- `.gitignore` stops ignoring `.pace/` as a whole: the plan and the fleet are shared, `run.json` and `handoff.md` are not. The README's *what pace stores* section names the paths, and its test ties it to them.
- The Markdown plan was dropped (2026-11-30): pace had one user, so nothing was kept for it. A Markdown name is refused at every start with where a plan lives; the parser, the checkbox tick, the lock, the conversion and the rendered roadmap went with it. `core/plan/seed.ts` writes a plan file from its steps (`planText`), the ids of its steps (`idFor`) and the run file it starts with (`seedRun`), and `scripts/plan.ts` is `--check` alone.
- This decision has no code of its own. The steps that follow add their lines to the changelog.
- `lease` and `sessions` of the run file are retired: no code set them, so they said a driver was held and sessions were kept when neither was. The schema keeps them optional for a file written before, which is read and ignored, and a write leaves them out (its seal still holds). A lease, when a use for one comes, is a new field with a test.
