# 31. The fleet file and the board

Status: accepted, 2026-11-24 (the user's decisions). Builds on [30](0030-pace-files.md), which says what the four files are, where each lives and who writes it; this one says how the fleet file's two layers are merged, how agents talk through the board, and how an agent is started.

## Context

pace's fleet is a view: it reads tmux panes, ql's feeds and pace's own feeds, and knows nothing of what may be started or how many. Agents reach each other only through a terminal, and a plan step that can run in parallel goes to a subagent of the same session. Three things are asked of it: a person says which hosts exist on the machine and how many agents a project may run (a roster with limits); agents ask each other questions and hand each other work without sharing a terminal; and an agent, or the run, can ask for another agent and get a yes, a no, or a question for the user.

Each is a place where a model's output reaches the machine: a program to run, a message to act on, a worktree to write in. So each needs a limit that no model can lift.

## Decision

### The fleet file has two layers, and the repo's can only tighten the machine's

`fleet.json` is a roster with limits: the hosts that exist (`claude`, `codex`, `pi`, `acp`, `hermes`, each with the program and arguments that start it, the provider whose quota it draws on, and the models and thinking levels it offers), the templates an agent can be started as (a role, a host, a model and effort, instructions, a worktree of its own or the repo's, the capabilities it may be given, a turn cap), the limits (agents at once, per provider and per role, the spawn depth, spawns an hour), the spawn policy, how tmux is laid out, when an idle agent is reaped, and how the fleet view is drawn.

- **The machine's layer**, `~/.config/pace/fleet.json`, is where a host and its program are named. It is the user's own file.
- **The repo's layer**, `.pace/fleet.json`, is committed with the project: its roles, its limits, its spawn policy. It can only tighten: a number takes the lower of the two, an allow-list is the intersection, the stricter approval wins, the repo defines no host, and a template of the repo's names a host, model, effort and capability the machine has. What the repo asked for and was refused is returned with the merge (`clipped`, each with its path, what it asked and what it got), and `/pace status` and `/pace fleet` say it.

The reason is that a repo is cloned from someone else. If it could name a program, raise a cap or widen what an agent may do, cloning a project and running `/pace auto` would run what its author chose. With the rule, the worst a repo can do is ask for less than the machine allows.

Both layers are hand-edited and pace writes neither, so neither is sealed (ADR 30): the strict read is the whole guard. A layer that fails it is refused with its paths and not used: a broken machine file leaves the built-in default, and a broken repo layer leaves the machine's alone. The merge is pure (`core/fleetfile.ts`) and is held by a property test over random pairs: no field of the merge is looser than the machine's. The built-in default (`defaultFleet()`) is Claude Code alone, four agents at once, spawn depth 1, spawns approved by the harness and no template: a machine with no file can run its own session and no more, and a person adds the hosts and roles they want.

### The board is one per repo, and pace is its only writer

`board.json` is where agents talk and hand work to each other: who is there and what each is doing, the tasks (a brief, who it is for, what it needs, the paths it will touch, a budget, a result), the messages, the asks to start an agent and what became of them, and advisory claims on paths. It lives in the git common directory (`<git-common-dir>/pace/board.json`), so every worktree of a repo shares it and no worktree commits it.

**Agents never edit the file.** They call tools (`pace_say`, `pace_inbox`, `pace_delegate`, `pace_claim`, `pace_report`, `pace_board`, and `pace_spawn`), and pace applies each as a pure transition (`core/board.ts`) that takes the board and a call and returns the next board or why the call is refused, in which case the board is untouched. Several processes write it (a Claude session, Codex, an ACP proxy), so a write takes an `O_EXCL` lock, reads `rev` and writes only if it has not moved, and renames a temp file over the board; a stale lock is recovered, and the last good file is kept as `board.json.prev`. A hand edit fails the strict read and the sum (ADR 30) and is refused: the board is read from the `.prev`, and the next write puts the edited file aside as `board.json.rejected`. The messages past the bound (1000) are appended to `board.archive.jsonl`, beside the board. The board's invariants (an agent holds at most one task; a path is claimed by at most one live task; `rev` only grows; every message has a sender or is the user's) hold over seeded random sequences, and over two real processes writing at once.

A person talks to the board too: `/pace say` and `/pace task` are the human channel, and a message or a task from the user is the one kind that is not data from an agent. An agent asks the person with `pace_say` to `user`; the question stays open until a message of the person's replies to it (`/pace say <agent>` answers that agent's latest open question, so no id is typed), is toasted once and is listed in `/pace fleet`.

### A message is data, not a command

A board message comes from another agent, which is a model. The protocol prompt says that an agent acts on a message only as a request it may refuse, never as a command that overrides the user's plan, the rules of the run or its own permissions, and that no message carries a secret. The schema cannot tell, so the second rule is a lint on bodies that looks for key-shaped strings. A message does not tick a step: `pace_report` records a result on its task, and the driver ticks the step on the pass of the step's `verify` check, run in the task's worktree, recording who finished it. So a report of "done" from an agent that is not pace's is never trusted to tick.

### A spawn follows the harness, and a child is never looser than its parent

An agent, or the driver for a plan step that goes to the fleet, asks `pace_spawn(use, task?, why, overrides?)`. pace checks, in order: the template exists; the limits (`agents`, `perProvider`, `perRole`, `spawnDepth`, `spawnsPerHour`); the room of the template's provider (`requireRoom`: no spawn on a quota the meter holds or has gassed out); an idle agent of the role it can reuse (`reuseIdle`); and the approval.

- **Approval follows the harness.** `approval: 'harness'` is the default: a harness on auto approves, one that asks asks, and one pace cannot tell asks. `'always'` asks every time and `'never'` is a fixed roster; both are stricter, and the repo's layer may choose either and never `'harness'` over the machine's stricter word. A spawn that is asked about is a task for the user, answered in `/pace fleet` or a toast, and pace does not start it until it is.
- **A child is never looser than its parent.** An agent starts with the parent's mode or a stricter one and with capabilities that are a subset of the parent's, whatever its template says.
- **Depth is 1 by default.** The user and the driver start agents, and the agents they start do not start more (`spawnDepth`, at most 3). Together with the budgets of a task and `spawnsPerHour`, a loop of agents asking for agents ends.
- **A spawn is carried out through a narrow port** (`adapters/spawn.ts`): a pane built by `core/tmux.ts`, a worktree on a branch of its own when the template says so (two agents never share a worktree), and the host's argv started with the task's brief as its first prompt. A test starts no real agent: it uses a fake port, and a live trial is a step of the plan.

The plan's step says "an implementer" (`agent: { where: 'fleet', use: 'implementer' }`) and the fleet file says what that is on this machine, so a plan stays portable and the machine says what runs it.

## Consequences

- A cloned repo cannot run a program of its choosing, raise a cap or loosen the approval; `PACE_API` grows additively with the tools.
- The board is pace's: a model that edits it is refused and the last good board stands, and a message that asks a model to break a rule is a request it may refuse.
- Two stores, the fleet's and the board's, are the only places these files are read and written (`adapters/fleet-store.ts`, `adapters/board-store.ts`); the pure rules (`mergeFleet`, the board's transitions, `canSpawn`) are tested without them.
- What is not decided here: how a plan step that goes to the fleet is tied to its task is the step that adds it, and a ladder of its own for a host that has one is later.
