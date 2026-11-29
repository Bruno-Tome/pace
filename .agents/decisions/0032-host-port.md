# 32. The Host port

Status: accepted, 2026-11-29 (the audit refactor's plan); amended the same day for the other hosts' ports (below). Builds on [3](0003-pure-core-thin-adapters.md), where the core is pure and an adapter is thin, and [27](0027-meter-driver-tools.md)'s run host and its contract.

## Context

What an adapter supplies to run pace on its harness is spread over three shapes: `RunEngine` and `RunPorts` in core/run-host.ts, `RunHost` in core/run.ts, and what each adapter builds around them (the Claude mod's `engineOf` and `hostFor`, the Node hosts' own). Each host answers the same questions, how to send a prompt, set a timer, read a probe, run a Check, say a line, read the limits and guard the plan file, and each answers them in its own words. A reader cannot see what a host lacks, and a feature a host cannot do (Codex has no prompt it can send between turns) is a missing branch somewhere rather than a fact.

## Decision

core/hostport.ts has one interface, `HostPort`, of seven members: `prompt`, `tick`, `probe`, `runCheck`, `toast`, `readUsage` and `guardPlan`. Each is optional, and **a member a host lacks is a feature that is off**, never an error: `FEATURES` says what stops for each, and `featuresOf(port)` lists what is on and what is off, for a status or a doctor to say. The shapes are the ones the run's host already takes, named once.

testing/host-port-contract.ts is what every host's port must pass, written once and called by each host's test with a way to build its own port. The Claude Code mod's port, `hostPortOf` in hooks/mod/runhost.ts, is the first to pass it, in tests/claude/hostport.test.ts over a fake of the engine (the test kit's own `$` drives hooks and is not the engine a hook is given).

This decision adds the port and its contract and moves no host onto it. The steps after it do: the Claude run host runs on `engineRunHost` over the port (and its private carry-out goes), the command bus reaches a host through it, and a host registry describes each host's members as data.

## Consequences

- A new host is a port and a contract test, and what it cannot do is stated, not discovered.
- `planBaselineOf` in the Claude mod is the one baseline function, used by the port's `guardPlan` and by the run host's `baseline`.
- The port is a type in core, so nothing in core imports an adapter, and PACE_API stays 3: a host built against it needs no new version until `core/api.ts` exports it.
- The contract holds the shape, not the meaning: what a probe's reading says is still read in core/waits.ts.

## Amendment: every host has a port, and a host that lacks a member says why

The port was first the Claude mod's alone. Now pi, ACP and Hermes have one (`nodeHostPort`, adapters/run-host.ts, which `nodeRunHost` takes its Check from), Codex has one (`codexHostPort`, adapters/codex/run.ts, which `carry` sends its prompts and its lines through, and `codexProbe` reads a wait with) and Antigravity has a descriptor (`antigravityHostPort`, adapters/antigravity/feed.ts: it says a line and nothing else, having no run). A port may carry `absent`, a reason for each member it lacks, and `featuresOf` gives it as `why`: the stub that says so. testing/host-port-contract.ts, which now takes the test kit, requires a reason for every missing member, and adapters/host-ports.node-test.ts holds the four ports to it. No host gained a feature: Codex has no timer (a hook lives one event) and reads its usage into its feed from the rollout, pi, ACP and Hermes write theirs from the agent's reports, and none of them asks the host for it through the port.
