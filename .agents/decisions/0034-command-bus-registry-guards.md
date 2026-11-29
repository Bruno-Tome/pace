# 34. One command bus, one host registry, and the guards that hold them

Status: accepted, 2026-11-29 (the audit refactor's plan). Builds on [18](0018-core-api-acp-ports.md), [22](0022-surfaces-not-harnesses.md), [32](0032-host-port.md) and [33](0033-policy-fields.md).

## Context

Each host had grown its own parse of a `/pace` line, its own comparisons with a host's name (`kind === 'codex'`, a list of five names in six files), and its own copies of the helpers that write and read pace's files. Each was right where it stood, and a new host, or a change to one of them, meant finding all of them. The refactor's first measurements were baselines of what stood; each step took a baseline to nothing and left a test that fails on the next one.

## Decision

- **One command bus.** A host forwards the raw `/pace` string and `actionOf` (core/run/route.ts) parses and routes it once into a typed `PaceAction`; `goesToModel` says whether the command goes on to the model once pace has answered it; `startOf` and `resumeOf` (core/run/driver.ts) read the plan and the stored run and say what a start or a resume comes to, or why it is refused. No host parses or routes a command (testing/command-bus.node-test.ts). A host's run is core's shared run host (core/run/run-host.ts) through its Host port ([32](0032-host-port.md)).
- **One host registry.** core/pacing/hosts.ts has a row per host: how its permission setting reads, the argv that loosens or holds it to asking, its gear flags, and the facts adapters used to test by name (a pane's aliases, the cache TTL, an MCP key's host, the command that names a provider, how Send work starts it). The lists of hosts (`FEED_HOSTS`, `PROVIDERS`, `AGENT_HOSTS`, `SEND_HOSTS`) and their types (`PaceHost`, `PaceProvider`, `AgentHost`, `SendHost`) are the table's keys, in its order, so a new host is a row. `acp` is a row with `feed: false`: a bridge's feed names the host it bridges.
- **Helpers live once.** `writeAtomically`, `withLock` and `readJson` in adapters/fsutil.ts, `writeWhole` where the engine has no Node fs (hooks/mod/feed.ts), `writeFeed` in adapters/log.ts, the formatters in core/format.ts, the account files' names in core/paths.ts, and what a key and an accounts file are in core/pacing/account.ts.
- **The guards are tests of the tree, not of a list.** scripts/goal-lines.ts, run by scripts/goal-check.sh, reads the source and fails on: a file over 600 lines; an import of the core but core/api.ts from hooks, adapters, bin or the host installers, in any spelling (testing/imports.ts); a host named in a branch or a list outside the registry (testing/hostwords.ts, whose words are the registry's rows); a second definition of a helper; a rename, a move, an exclusive create or a JSON read by hand outside the helpers, and money, time or a count made into text by hand outside core/format.ts (testing/copies.ts); and an error dropped by a promise handler that does nothing or an empty catch. There is no baseline file of any of them.
- **A line that is its own says so, with its reason, in a comment the guard accepts**, on the line or the one above: `host-word:` (a line about one host's own logic, not a branch on a host's kind), `own-write:`, `own-lock:`, `own-read:` (a rename, an exclusive create or a read that is not what the helper is for), `own-format:` (a number that is no text of money or time) and `swallowed:` (why dropping this error is right). A marker with no reason is not one.
- **What fails where no one waits is told.** A failed prompt submit, a failed end-of-Check emit and a failed task-check emit are a toast through the run's engine, and the wait is freed as before; a plan that could not be put back says so.

## Consequences

- A change that adds a host-name branch, a copy of a helper or a swallowed error fails the Check at the line, until it is a row, a call or a comment with a reason.
- Behavior does not change, but `run.hosts` is read ([33](0033-policy-fields.md)), the Claude mod's account reading filters an accounts file as the Node adapters did, a failed checkpoint temp write counts as not folded, and Node writes use a temp file of their own (`<path>.<pid>.<n>.tmp`).
- Deferred, not decided: the uncommented `catch` blocks that return a fallback, the run table's guard (a substring match, not a mutation per row), and the entries of testing/core-layers.baseline.json.
