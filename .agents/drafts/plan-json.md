# Draft: pace as data: the plan, the run, the fleet and the board

Status: draft for review, nothing built. Four files (§1b); names are provisional, see the questions. Edit it freely; the questions at the end are the ones I could not settle alone.
Today's reader is `core/plan.ts` (a Markdown checklist read by regex); today's run state is `PaceRun` (`types/index.d.ts:186`)
in prefs. This replaces both with two strict, validated files and lets the fleet see and serve runs.

## 0. Decisions (the user, 2026-11-24)

TypeBox validates every JSON, strictly (replaces the Zod recommendation in §2). The plan changes only through `pace_replan`. `run.json` lives in the worktree, in a `.pace/`
folder with pace's other files (`plan.json`, `run.json`, `fleet.json`, `handoff.md`); the board is one per repo in the git common directory, shared by every worktree; what should be
shared is shared by default. Spawn approval follows the harness's mode. The repo's fleet file may only tighten the machine's (the merge is in §7's note). Agents may start agents
(default depth 1). Sub-steps are ticked individually. The board has a human channel. `run.finish: 'pace'` by default; a check may be an argv or a shell line. Order: checks, the plan, the
fleet file and the board, then spawning. The build plan is `PLAN-DATA.md`. Machine fleet file: `~/.config/pace/fleet.json` (not `~/.pace`).

## 1. The idea in one picture

```
 you / the model (via pace_replan)          pace only
          │ writes                               │ writes
          ▼                                      ▼
   plan.json  ── what to do, how ──▶  run.json ── where it stands ──▶ the fleet, the band, /pace status,
   (authored, versioned, reviewed)    (state, history, leases)         the next session, the next worktree
          │ render                               │ render
          ▼                                      ▼
     ROADMAP.md (generated, for people)    nothing: read it with /pace status
```

- **plan.json** is the contract: goal, Check, the run's policy (subagents, models, effort, git), and the steps with
  their sub-steps, order and parallelism. Strict: an unknown key, a wrong type or a broken reference is an error that
  names its path. It changes by a person, or by the model through `pace_replan` (which carries a patch pace validates
  and logs), never by a tick.
- **run.json** is the memory: which step is done, by whom, with what evidence and commit, what the run waits on, the
  history. Pace is its only writer (atomic write: temp file and rename; a `planSha` guard says which plan it belongs to).
  Because a tick lives here, no tick touches `plan.json`, so the lock that tells a branch checkout from a model's edit
  stops being needed for ticks, and a checkout that rewrites the plan is just a new `sha`.
- Both live in the worktree (`.pace/plan.json`, `.pace/run.json`), so a run follows its worktree across sessions.

## 1b. Four files, four jobs

| File | Says | Written by | Scope |
| --- | --- | --- | --- |
| `plan.json` | what to do, and how the run is allowed to do it | you, or the model through `pace_replan` | one plan, in the worktree |
| `run.json` | where the run stands: ticks, waits, history | pace's driver only | one run, in the worktree |
| `fleet.json` | who can be started and how many: hosts, roles, limits, spawn policy | you | machine layer, then repo layer |
| `board.json` | who is working on what right now, what they said to each other, what was asked of whom | pace only, on the agents' tool calls | one repo, shared by all its worktrees |

Naming for consistency: `pace.plan.json`, `pace.run.json`, `pace.fleet.json`, `pace.board.json` (your two names, and the same
prefix on the other two). Everywhere below, `plan.json` means `pace.plan.json`, and so on.

One truth per fact: only `run.json` says a step is done; `board.json` says who holds it and what they reported, and the driver
ticks on that report after the step's `verify`. The board never ticks, and the plan never records progress.

## 2. The validator (superseded: TypeBox, §0; the Zod snippets below show the shapes, which become TypeBox `Type.Object` with `additionalProperties: false`)

Wanted: strict, TypeScript-first, one schema for the type and the check, a JSON Schema for the MCP tools.
**Recommendation: Zod 4, vendored** as one bundled file in `vendor/` (MIT, no `npm install` for a user, so
the README's "no dependencies, no install" stays true in effect), recorded as an ADR that amends the "no new
dependencies" rule. `z.strictObject` everywhere, no coercion, no defaults at read (a missing key is an error, so what
is on disk is what runs), `z.toJSONSchema` feeds `core/run/tools.ts` so the tools' inputs and the plan share one source.
Not yet tried: that Claude Code's engine loads the vendored file (it uses no Node API, but nothing has proved it here);
the first step of the plan is that probe. Fallback if it fails: the same schemas on a ~150-line strict combinator in
`core/schema.ts`, which is what `core/readme.ts`'s `validate` already is in spirit.

## 3. plan.json: the shape

```ts
const Id      = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/)        // stable, never reused; what pace_step_done names
const Effort  = z.enum(['low', 'medium', 'high', 'xhigh', 'max'])    // other hosts' levels: Host section below
const Minutes = z.number().int().min(1).max(60)

export const Plan = z.strictObject({
  v: z.literal(1),
  title: z.string().min(1),

  goal: z.strictObject({
    text: z.string().min(1),
    doneWhen: z.array(z.string().min(1)).min(1),              // today's "Done when" lines
    reviewers: z.array(z.string()),                           // subagent types that keep their model (today's Reviewers:)
  }),

  checks: z.array(Check),                                     // pace's own: what 'done' means, run by pace, never by the model (§3b)

  run: z.strictObject({                                       // the run's policy: today's flags and the gear, in the plan
    mode: z.enum(['auto', 'ultra']),
    maxTurns: z.number().int().min(1).max(2000),              // today's "300"
    subagents: z.strictObject({ allowed: z.boolean(), max: z.number().int().min(0).max(8), model: z.string().nullable() }),
    models: z.strictObject({ floor: z.string(), ceiling: z.string(), main: z.string() }),   // ultra's bounds
    effort: z.strictObject({ floor: Effort, ceiling: Effort }),
    reviewEvery: z.number().int().min(1),                     // today: 5
    checkFailLimit: z.number().int().min(1),                  // today: 3
    burst: z.boolean(),
    ignoreWeeks: z.array(z.string()),                         // today's /pace auto ignore <model>
    git: z.strictObject({ commit: z.enum(['none', 'per-step', 'per-group']), push: z.literal('never') }),
    hosts: z.array(z.enum(['claude', 'codex', 'pi', 'acp', 'hermes'])).min(1),
  }),

  rules: z.array(z.string()),                                 // "Rules for this run", one per item
  neverAnswer: z.array(z.string()),                           // questions pace must not answer (today's neverAutoAnswerOf)

  steps: z.array(Step).min(1),
  later: z.array(z.string()),
  decisions: z.array(z.strictObject({ at: z.iso.date(), text: z.string() })),
  revisions: z.array(z.strictObject({ at: z.iso.date(), by: z.enum(['user', 'model']), text: z.string() })),  // append-only
})

const Step = z.strictObject({
  id: Id,
  title: z.string().min(1),
  detail: z.string(),                                         // the step's markdown body, as the Markdown plan's indented text
  owner: z.enum(['model', 'user']),                           // 'user' = hand over with pace_block and go on
  kind: z.enum(['work', 'review', 'observe']),                // review = a quality gate; observe = writes a finding, not code
  needs: z.array(Id),                                         // runs after these are done
  parallel: Id.nullable(),                                    // a group: members with no `needs` between them may run at once
  substeps: z.array(z.strictObject({ id: Id, title: z.string().min(1) })),   // ticked inside the step; the step is done when all are
  agent: z.strictObject({                                     // who does it, when not the main thread
    where: z.enum(['subagent', 'fleet']),                     // a subagent in this session, or another agent from the fleet (§6)
    type: z.string().nullable(), model: z.string().nullable(), effort: Effort.nullable(),
    host: z.enum(['claude', 'codex', 'pi', 'acp', 'hermes']).nullable(),
  }).nullable(),
  verify: Id.nullable(),                                      // a check (by id) that must pass before the step may be ticked
  tags: z.array(z.string()),
})
```

Cross-field rules (a `superRefine`, each failing with the path): ids unique across steps and sub-steps; every `needs`
names an earlier step (so no cycle can be written); a `parallel` group's members do not `need` one another; an
`owner: 'user'` step has no `agent`; `run.subagents.allowed: false` forbids any step with `agent.where: 'subagent'`;
`models.floor ≤ main ≤ ceiling` on the ladder; `checks` has at least one `gate: 'goal'` check in `mode: 'ultra'` (auto mode may have none); every `verify` and `needs` names something that exists; `revisions` may only grow
(checked against the previous file's hash when pace re-reads it).

### Sketch

```json
{
  "v": 1,
  "title": "pace 1.0.0",
  "goal": { "text": "The open items are closed", "doneWhen": ["CI runs the Node suites"], "check": { "command": "sh scripts/goal-check.sh", "timeoutMinutes": 10 }, "reviewers": [] },
  "run": { "mode": "ultra", "maxTurns": 300, "subagents": { "allowed": true, "max": 3, "model": "sonnet" },
           "models": { "floor": "haiku", "main": "opus", "ceiling": "opus" }, "effort": { "floor": "medium", "ceiling": "high" },
           "reviewEvery": 5, "checkFailLimit": 3, "burst": false, "ignoreWeeks": [],
           "git": { "commit": "per-step", "push": "never" }, "hosts": ["claude"] },
  "rules": ["Red first", "Never push"],
  "neverAnswer": [],
  "steps": [
    { "id": "fresh-copy", "title": "A fresh copy installs and type-checks", "detail": "", "owner": "model", "kind": "work",
      "needs": [], "parallel": "tooling", "substeps": [{ "id": "install", "title": "npm install" }, { "id": "typecheck", "title": "npm run typecheck" }],
      "agent": null, "verify": "npm run typecheck", "tags": [] },
    { "id": "ci-node", "title": "CI runs the Node suites", "detail": "", "owner": "model", "kind": "work",
      "needs": [], "parallel": "tooling", "substeps": [], "agent": { "where": "subagent", "type": null, "model": "sonnet", "effort": "medium", "host": null },
      "verify": null, "tags": ["ci"] },
    { "id": "live-session", "title": "A live session loads the plugin", "detail": "", "owner": "user", "kind": "observe",
      "needs": [], "parallel": null, "substeps": [], "agent": null, "verify": null, "tags": [] }
  ],
  "later": [], "decisions": [], "revisions": []
}
```

## 3b. Checks are first-class: pace owns "done"

Today the Check is a `Check:` shell line that `pace_goal` runs once the model says the goal holds. Pace already spawns it and reads
its verdict, but the plan only has a free string, the model decides when to claim, and there is one Check. Here a check is data, pace
runs it, and **pace decides when the run stops**, not the model.

```ts
const Check = z.strictObject({
  id: Id,
  title: z.string().min(1),
  run: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('argv'), argv: z.array(z.string()).min(1) }),     // preferred: no shell, nothing to quote
    z.strictObject({ kind: z.literal('shell'), line: z.string().min(1) }),            // today's `sh -c`; shown to you when a run starts
  ]),
  cwd: z.enum(['worktree', 'repo']),
  timeoutMinutes: Minutes,                                    // pace's own timer, as today; a timeout is not a fail (the four results stay)
  env: z.array(z.string()),                                   // names of variables passed through; nothing else leaks in
  pass: z.strictObject({ exit: z.number().int(), output: z.string().nullable() }),   // exit 0; optionally the output must hold a word (today's PASS)
  gate: z.enum(['goal', 'step', 'none']),                     // goal: the run is done only when it passes; step: a step's verify; none: on demand
  when: z.enum(['last-step', 'each-step', 'review', 'manual']),   // 'last-step': pace starts it itself when the last step is ticked
  retries: z.number().int().min(0).max(3),                    // a flaky check, rerun before it counts as a fail (each run logged)
  needsRoom: z.boolean(),                                     // wait for the meter's room, or run even on a hold: a check costs CPU, not quota
})
```

**Who decides to stop.** `run.finish: 'pace' | 'model'` (default `'pace'`): when the last step is ticked, pace starts every
`when: 'last-step'` goal check on its own, needs no `pace_goal`, and ends the run on a pass at the current plan revision (writing the
closing report prompt as today). On a fail it says why in the next prompt (the output's tail, as `due.tail` does) and the run goes on; after
`checkFailLimit` fails in a row it parks. A step that is ticked after a pass makes the pass stale, so it runs again (today's rule, now from the file).
`'model'` keeps today's behavior (the model's `pace_goal`), for a plan with no checks that can be automated.

**The tool.** `pace_check(check?, wait?)` is the seventh pace tool (additive in `PACE_API`). The model, or any agent on the board, can run a check
at any time: pace spawns it detached on its own timer, **returns at once** with a run id (never blocks, like `pace_wait`), and wakes the session with
the verdict (`pass` / `fail` / `timeout` / `unstarted`, the exit code, the duration and the output's tail) once the turn under way has ended. It is
a wait item kind `check`, so it composes with the rest of `pace_wait`. A second call while one runs answers with the one under way; a repeated call
with nothing changed since the last pass answers with that pass (the check's `planRevision` and the tree's state, cheap: `git rev-parse HEAD` and a dirty flag).
`pace_goal` stays as the old way to say "I think I am done": it now means "run every goal check now".

**Why a tool and not a script.** The model cannot decide the verdict, cannot skip a check, cannot run it with a different command, and cannot
mistake a stale pass for a current one: the file names the command, pace runs it and stores `last` in `run.json`. A check's result also
reaches the fleet and the board as data: `pace_report` on a delegated task does not tick the step; the driver runs the step's `verify` check
in the task's worktree and ticks on its pass.



Only what must survive a restart or be read by another session. What is volatile (a turn under way, `sent`, armed timers)
stays in memory and is rebuilt on resume, as `rearm` does today.

```ts
export const RunFile = z.strictObject({
  v: z.literal(1),
  plan: z.strictObject({ path: z.string(), sha256: z.string().length(64), revision: z.number().int().min(0) }),
  lease: z.strictObject({ session: z.string(), host: z.string(), pid: z.number().int(), at: z.number() }).nullable(),  // one driver at a time
  mode: z.enum(['auto', 'ultra']),
  phase: z.enum(['idle', 'running', 'waiting', 'held', 'parked', 'paused', 'done']),
  turns: z.number().int().min(0),
  steps: z.record(Id, z.strictObject({
    state: z.enum(['todo', 'now', 'done', 'blocked', 'skipped']),
    substeps: z.record(Id, z.enum(['todo', 'done'])),
    attempts: z.number().int().min(0),
    done: z.strictObject({ at: z.number(), evidence: z.string(), commit: z.string().nullable(), by: Actor }).nullable(),
    assignee: Actor.nullable(),                               // who holds it now (§6)
  })),
  waits: z.array(WaitRecord),                                 // today's PaceRun.wait, kept as a list: one per step
  block: z.strictObject({ step: Id, task: z.string(), why: z.string() }).nullable(),
  hold: z.strictObject({ until: z.number(), why: z.string() }).nullable(),
  checks: z.record(Id, z.strictObject({                      // one entry per plan check (§3b)
    running: z.strictObject({ pid: z.number().int(), since: z.number(), planRevision: z.number() }).nullable(),
    last: z.strictObject({ at: z.number(), result: z.enum(['pass', 'fail', 'timeout', 'unstarted']), exit: z.number().int().nullable(), durationMs: z.number(), planRevision: z.number(), tail: z.string().max(4000) }).nullable(),
    runs: z.number().int().min(0), fails: z.number().int().min(0),
  })),
  reviews: z.strictObject({ count: z.number(), due: z.strictObject({ reason: z.string(), tail: z.string().nullable() }).nullable() }),
  gear: z.strictObject({ model: z.string(), effort: z.string(), streak: z.number() }).nullable(),
  sessions: z.array(z.strictObject({ id: z.string(), host: z.string(), worktree: z.string(), branch: z.string().nullable(), startedAt: z.number() })),
  log: z.array(z.strictObject({ at: z.number(), event: z.string(), step: Id.nullable(), detail: z.string() })).max(500),  // bounded, newest last
})
const Actor = z.strictObject({ session: z.string(), host: z.string(), model: z.string().nullable(), agent: z.string().nullable() })
```

Rules: `steps` keys are exactly the plan's ids (a read that finds an id the plan lacks says so and offers to drop it);
the run is `done` only when every `gate: 'goal'` check's `last` is a pass at the plan's current revision and every step is `done` or `skipped` (today's
invariant, now checked from the file); the file is stored before the effects that follow it (today's rule).

## 5. How today maps onto it

| Today | Becomes |
| --- | --- |
| `## Goal`, "Done when", `Reviewers:` | `goal` |
| `Check:` (a shell line), `Check timeout:` | `checks[]`, structured (§3b) |
| `/pace ultra plan 300`, `burst`, `ignore`, the gear's bounds, "3 subagents on sonnet" | `run` (flags still override, and the override is logged) |
| `- [ ]` step, `(parallel)` | `steps[]`, `parallel` group, `needs` |
| a step's indented text | `detail`; its sub-bullets with boxes → `substeps` |
| `## Revisions`, the lock | `revisions` (append-only) and the plan's `sha256`; ticks never touch the plan |
| `PaceRun` in prefs | `run.json` (durable part) plus memory (volatile part) |
| `.pace/handoff.md` | stays a prompt; `run.json`'s `log` is its record, and the handoff can be rendered from it |
| `ROADMAP.md` | rendered from `plan.json` and `run.json` like the README, with the ticks |
| `planLacks` string checks | the schema, plus the cross-field rules |

## 6. The fleet and the runs

Today the fleet reads agents from `tmux list-panes`, brnt's `@brnt_agent` and the feeds, and knows nothing of runs. The
runs know nothing of the fleet: a parallel step goes to a subagent in the same session. Four joins, each additive:

1. **A run on every row.** The pace feed gains an optional `run: { plan, phase, done, total, step }`, read from
   `run.json`. `FleetMember` shows it (`"pace 1.0.0 · 4/13 · ci-node · waiting"`), and `/pace fleet`'s repo tab groups a plan's sessions
   under its worktree. Nothing new is read for an agent with no run.
2. **An agent is something to wait on.** `pace_wait` gains an item kind `agent` (a fleet member by pane or key; its
   `@brnt_agent` state `done` or `blocked` clears it), so a run can hand a step to another agent and sleep until it finishes.
3. **A step can go to the fleet.** `agent.where: 'fleet'` makes the run use Send work: pick an idle agent (the fleet's
   quota rows already say which provider has room, `recommendLine`), or open a new pane in a worktree on a branch of its own, send it the step's brief,
   and record it as `assignee`. Its report is the next `pace_step_done` or the pane going `done`. This is where `parallel`
   grows from subagents of one session to agents across sessions and hosts.
4. **One room per provider.** `roomOf` is per snapshot today. For a run across the fleet it is asked per assignee's
   provider: a hold on Claude's week need not hold a step that sits on Codex. The run's `hold` stays one value; the per-provider
   holds are derived, not stored.

Guards: one driver per plan (`lease`, taken at start, renewed each turn, stolen only when its pid is gone); a step has one
`assignee`; two runs never share a worktree; a fleet agent that is not pace's (no feed) can be sent a step but is never
trusted to tick it: pace ticks on its report and the step's `verify`.

## 7. pace.fleet.json: the fleet's configuration

Today the fleet is only a view (`core/fleet/fleet.ts`) with a few constants (`CONTEXT_FULL = 80`, the tabs). This file makes it a roster
with limits, so a run or an agent can ask for another agent and pace can say yes, no or "ask the user".

Two layers, merged by pace with the repo's file **only able to tighten** the machine's (a repo cannot raise a cap or add a host
command, so a cloned repo cannot make pace run a program of its choosing):
- machine: `~/.pace/fleet.json`: the hosts that exist on this computer (the command, the models and levels they offer, their provider)
- repo: `pace.fleet.json`: this project's roles (templates), limits and spawn policy

```ts
const Host = z.strictObject({
  kind: z.enum(['claude', 'codex', 'pi', 'acp', 'hermes']),
  argv: z.array(z.string()).min(1),                         // the program and its arguments, never a shell string (core/fleet/tmux.ts quotes it)
  provider: z.string(),                                     // whose quotas it draws on: how the room is asked
  models: z.array(z.string()), efforts: z.array(z.string()),// its ladder (core/pacing/gears.ts ladderFor), lightest first
})

const Template = z.strictObject({                           // a role an agent can be started as
  host: z.string(),                                         // a key of hosts
  role: z.string(),                                         // 'implementer', 'reviewer', 'researcher'...
  model: z.string().nullable(), effort: z.string().nullable(),
  instructions: z.string().max(4000),                       // added to its protocol prompt
  cwd: z.enum(['repo', 'worktree']),                        // worktree: its own branch, so two agents never share files
  worktree: z.strictObject({ branch: z.string(), from: z.string() }).nullable(),   // 'agent/{id}' from 'HEAD'
  capabilities: z.array(z.string()),                        // what it may be given: 'edit', 'test', 'review', 'web'
  maxTurns: z.number().int().min(1),
})

export const Fleet = z.strictObject({
  v: z.literal(1),
  hosts: z.record(z.string(), Host),                        // machine layer only
  templates: z.record(z.string(), Template),
  limits: z.strictObject({
    agents: z.number().int().min(1).max(32),                // at once, all providers
    perProvider: z.record(z.string(), z.number().int().min(0)),
    perRole: z.record(z.string(), z.number().int().min(0)),
    spawnDepth: z.number().int().min(0).max(3),             // agents started by agents started by...: 0 means only you and the driver spawn
    spawnsPerHour: z.number().int().min(0),
  }),
  spawn: z.strictObject({
    approval: z.enum(['harness', 'always', 'never']),       // 'harness' (default): follows the harness's mode (auto approves, ask asks, unknown asks); 'always' is stricter; a child is never looser than its parent
    requireRoom: z.boolean(),                               // no spawn on a provider the meter holds or has gassed out
    reuseIdle: z.boolean(),                                 // an idle agent of the role gets the task before a new one starts
  }),
  tmux: z.strictObject({ session: z.string().nullable(), layout: z.enum(['tiled', 'even-horizontal', 'even-vertical']), keepPaneOnExit: z.boolean() }),
  reap: z.strictObject({ idleMinutes: z.number().int().min(1).nullable(), onDone: z.enum(['keep', 'close']) }),
  view: z.strictObject({ tab: z.enum(['provider', 'repo', 'urgency']), contextFullPercent: z.number().int().min(1).max(100),
                         band: z.strictObject({ weeks: z.enum(['fit', 'all']), cache: z.enum(['fit', 'always']) }) }),   // the band's setting; prefs hold it until this file exists
})
```

Cross-field rules: every `template.host` is a host; `model` and `effort` are on that host's ladder; `perProvider` keys are providers of
some host; `spawnDepth: 0` with `approval: 'never'` is allowed and means a fixed roster; the plan's `agent.use` (below) must name a template.
Hosts that pace does not drive (a person's own terminal) still show on the fleet; they have no template and cannot be spawned.

## 8. pace.board.json: coordination between agents

The board is where agents talk and hand work to each other. It is **shared by every worktree of a repo**, so it lives in
the git common directory (`<git-common-dir>/pace/board.json`, never committed), not in a worktree.

**Agents never edit the file.** They call tools; pace validates each change against the schema and applies it under a lock
(`O_EXCL` lockfile, `rev` compare-and-swap, temp file and rename). Several host processes write it (a Claude session, Codex, an ACP
proxy), so a plain file two models edit would corrupt or lose writes; a model that edits it by hand fails the strict read and is
refused, and the last good revision is kept as `board.json.prev`.

```ts
const AgentId = z.string().regex(/^a-[a-z0-9]+-\d+$/)       // a-claude-3
const To = z.union([AgentId, z.literal('all'), z.string().regex(/^role:[a-z0-9-]+$/)])

export const Board = z.strictObject({
  v: z.literal(1),
  rev: z.number().int().min(0),                              // bumped on every write; a write that read an older rev retries
  repo: z.strictObject({ root: z.string(), commonDir: z.string() }),

  agents: z.record(AgentId, z.strictObject({
    host: z.string(), template: z.string().nullable(), role: z.string(), provider: z.string(),
    pane: z.string().nullable(), session: z.string().nullable(), worktree: z.string(), branch: z.string().nullable(),
    status: z.enum(['idle', 'working', 'blocked', 'gone']),
    task: TaskId.nullable(), parent: AgentId.nullable(),     // parent: who spawned it (the depth limit)
    capabilities: z.array(z.string()), seen: z.number(),     // a heartbeat: gone after a minute of silence and no pane
  })),

  tasks: z.record(TaskId, z.strictObject({
    title: z.string().min(1), brief: z.string().max(16000),
    from: AgentId.nullable(),                                // null: from you
    to: AgentId.nullable(), role: z.string().nullable(),     // addressed to one agent, or open for any of a role to claim
    step: z.strictObject({ plan: z.string(), id: Id }).nullable(),   // the plan's step it carries out, when it does
    needs: z.array(TaskId),
    state: z.enum(['open', 'claimed', 'running', 'review', 'done', 'failed', 'cancelled']),
    worktree: z.strictObject({ path: z.string(), branch: z.string() }).nullable(),
    files: z.array(z.string()),                              // the paths it will touch: a second task on one waits or is refused
    budget: z.strictObject({ turns: z.number().int(), minutes: z.number().int() }).nullable(),
    result: z.strictObject({ summary: z.string(), evidence: z.string(), commit: z.string().nullable(), artifacts: z.array(z.string()) }).nullable(),
    at: z.strictObject({ created: z.number(), claimed: z.number().nullable(), finished: z.number().nullable() }),
  })),

  messages: z.array(z.strictObject({                         // bounded at 1000; older ones archived to a .jsonl beside it
    id: z.string(), at: z.number(), from: AgentId.nullable(), to: To,
    kind: z.enum(['note', 'question', 'answer', 'handoff', 'alert']),
    body: z.string().max(8000), replyTo: z.string().nullable(), task: TaskId.nullable(), readBy: z.array(AgentId),
  })).max(1000),

  spawns: z.record(SpawnId, z.strictObject({                 // asks to start an agent, and what became of them
    by: AgentId.nullable(), use: z.string(),                 // a fleet template
    task: TaskId.nullable(), why: z.string(), overrides: z.strictObject({ model: z.string().nullable(), effort: z.string().nullable() }),
    state: z.enum(['pending', 'approved', 'denied', 'started', 'failed']),
    approvedBy: z.enum(['policy', 'user']).nullable(), agent: AgentId.nullable(), at: z.number(),
  })),

  claims: z.array(z.strictObject({ path: z.string(), by: AgentId, task: TaskId, at: z.number() })),   // advisory locks on paths
})
```

**The tools** (additive to `PACE_API`, built from `core/run/tools.ts` like the other six, so every host has them):
`pace_say(to, kind, body, replyTo?)`, `pace_inbox()`, `pace_delegate(brief, to | role, step?, needs?, files?)`,
`pace_claim(task)`, `pace_report(task, state, result)`, `pace_spawn(use, task?, why, overrides?)`, `pace_board()` (a trimmed read:
who is idle, what is open, what is mine). `pace_wait` gains the item kinds `message` (an answer to what I asked), `task` (until a task is
`done`/`failed`) and `agent` (until an agent is idle or gone). A message to a session wakes it once the turn under way
has ended, the same wake a cleared wait uses today.

**Spawning**, end to end: an agent (or the driver, for a `where: 'fleet'` step) calls `pace_spawn` → pace checks, in order: the template exists;
the limits (`agents`, `perProvider`, `perRole`, `spawnDepth`, `spawnsPerHour`); the room of that provider (`requireRoom`); an idle agent of
that role it can reuse; the approval policy (a `pending` spawn raises a task for you, answered by `/pace fleet` or a toast).
When approved it builds the pane with `core/fleet/tmux.ts` (a worktree from the template if asked), starts the host's argv with the task's brief as
its first prompt, registers the agent, and answers the caller with the agent's id and a `wait` it can sleep on.

**Trust.** A board message is data from another agent, not an instruction from you: the protocol prompt says an agent acts on a
message only as a request it may refuse, never as a command that overrides your plan, the rules or its own permissions, and no message
may carry a secret (the schema cannot tell, so the rule is in the prompt and a lint on bodies looks for key-shaped strings).
Delegation is bounded by `spawnDepth`, budgets per task and `spawnsPerHour`, so a loop of agents asking for agents ends.

## 9. How the four fit

```
plan.step "ci-node" { agent: { where: 'fleet', use: 'implementer' } }
   │ the driver reaches it, calls the board as a person would:
   ▼
board.spawns s7 { use: implementer, task: t4 } ──(fleet limits, room, approval)──▶ a pane, a worktree, agent a-codex-2
board.tasks t4 { step: ci-node, to: a-codex-2, state: running }
   │ a-codex-2 works, asks a-claude-1 a question (pace_say), is answered, calls pace_report(t4, 'review', { commit })
   ▼
the driver runs the step's verify, then pace_step_done → run.steps["ci-node"].done = { evidence, commit, by: a-codex-2 }
   │
   ▼ the fleet view draws it all from the three files and the tmux panes: row, task, plan progress, who waits on whom
```

`plan.json`'s `step.agent` becomes `{ where: 'subagent' | 'fleet', use: <template name> | null, ...overrides }`: the host, model and
effort come from the template, so a plan says "an implementer" and the fleet file says what that is on this machine. The plan stays
portable across machines; the machine says what runs it.

The fleet's four joins (§6) are the board's consumers: the row's run, the `agent` wait, a step that goes to the fleet, and the per-provider room.

## 10. What the draft changes elsewhere (the plan that would build it)

0. `core/checks.ts` first, because it is useful before the rest: the `Check` schema, a pure `checkOf(plan, run, now)` returning what is owed ("start `ci`", "stale", "done"), `pace_check`, and `run.finish: 'pace'` on today's Markdown plan (a `Check:` line converts to one shell check): red first on the existing run scenarios.
1. Probe: Zod 4 vendored loads in Claude Code's engine and Node. ADR amending "no new dependencies".
2. `core/plan/planfile.ts`: the plan and run schemas, cross-field rules, strict read (red: one test per rule, naming its path).
3. A converter from today's Markdown plan to `pace.plan.json`, round-trip tested on `ROADMAP.md` (87 steps) and `PLAN-1.0.md`.
4. `ROADMAP.md` rendered from the two files; a check like `readme.ts --check`.
5. `core/run.ts` reads steps from the plan and ticks into `run.json`; `pace_replan` carries a patch (additive in `PACE_API`).
6. Hosts move onto the files through `core/api.ts`; the Markdown plan stays readable for a release, then goes.
7. `core/fleet/fleetfile.ts`: the fleet schema, the two layers merged with "the repo may only tighten", the limits as pure functions (`canSpawn`), red first.
8. `core/fleet/board.ts`: the schema, the pure transitions (`say`, `delegate`, `claim`, `report`, `spawn`) as `step`-style functions returning the next board, and invariants on seeded random sequences like the run's (an agent holds at most one task; a path is claimed by at most one live task; a spawn never exceeds a limit; `rev` only grows; every message has a sender or is yours).
9. `adapters/board-store.ts`: the lock, compare-and-swap and recovery from a stale lock and a crashed writer; tested with two real processes writing at once.
10. The six board tools in `core/run/tools.ts`, the three new wait kinds, the contract suite on every host.
11. Spawn: `core/fleet/tmux.ts` builds the pane, `adapters/spawn.ts` carries it out through a narrow port, with a fake in tests; approvals as a task for the user.
12. The fleet view reads the board and the run (rows, tasks, who waits on whom); the four joins in order, each red first.
13. A live trial with two real agents (yours: it needs two hosts and quota).

## 11. Questions for you

1. Zod vendored (recommended), or the hand-written strict combinator from the start?
2. May the model edit `plan.json` directly during a run, or only through `pace_replan` with a patch? I recommend only through the tool.
3. `run.json` in the worktree (travels with it) or in pace's folder keyed by the plan's hash? I lean worktree.
4. The board in the git common directory (shared by every worktree, never committed): right? The alternative is per worktree, which makes cross-worktree delegation impossible.
5. Spawn approval defaults to `always` (every new agent asks you) until you loosen it in `fleet.json`: agree, since an agent costs quota and can run code?
6. The repo's fleet file may only tighten the machine's: agree? It is what stops a cloned repo from naming a program to run.
7. Should agents be able to start agents (`spawnDepth` above 0) at all in the first version? I would ship it at 0 and raise it after a live trial.
8. Sub-steps ticked by `pace_step_done(step, substep, evidence)`, or informational only?
9. Do you want a human channel on the board (you send a message or a task from `/pace fleet` to an agent, and answers to your questions come back there)? It fits with almost no cost, and I would include it.
10. Checks (§3b): is `run.finish: 'pace'` as the default right, so a run ends when the last step is ticked and the goal checks pass without the model claiming it? And is `kind: 'shell'` acceptable next to `argv`, or should a plan be argv only?
11. Which of §10 belongs in the first plan? My cut: 0 (checks, which stand alone), then 1-6 (the plan as data), then 7-10 (fleet file and the board without spawning), then 11-13.
