# 26. tmux is the surface: Herdr leaves

Status: accepted, 2026-11-23. Supersedes [1](0001-herdr-first.md). Builds on [19](0019-acp-adapter.md) and [22](0022-surfaces-not-harnesses.md).

## Context

[1](0001-herdr-first.md) made Herdr the first surface of every command: the terminal that wraps the harnesses could open a
view beside any of them, and pace built a mod for it (`adapters/herdr/`, `scripts/herdr.ts`, the charts, the band, activity,
the fleet and *Send work*). It cost more than it gave once pace was meant to be shared:

- a second runtime. The mod runs in Herdr's own JS, which has no `node:` and no packages, so every module it builds from is
  restricted to relative `.ts` imports, the tests have a second harness (`testing/herdr.ts`) and a check that needs `herdr-app`
  installed, and the build step has to be run;
- a dependency nobody else has. `herdr-app` is one person's terminal; tmux is what most people who run agents in a terminal
  already use, and it can do everything the mod did: split, window, pane options, listing panes, focusing one;
- a gap for agents pace proxies. An ACP agent has no way to draw; the views of its session still have to open somewhere.

A tmux client such as brnt, which shows a session's panes and the agents in them, then shows pace's views for free.

## Decision

pace's views open in tmux, and nothing else is asked of the terminal. Herdr goes: its code, its build, its check, its
environment variable.

- **Every view is a tmux pane or window.** `/pace`, `split`, `pane`, `window`, `band`, `fleet`, activity, a harness's pane and
  a plan's timeline open with `split-window` or `new-window`, built in one place (`core/tmux.ts`). The pane is marked with the
  pane option `@pace_view`; the next `/pace` finds it with `list-panes` and focuses it instead of opening another, and a pane
  that is gone is opened again.
- **A terminal is `$TMUX_PANE`.** It is the feed's `terminal` field, where Herdr's `HC_TERMINAL_ID` was. A feed already on disk
  with a Herdr id still parses and matches no pane: it ages out.
- **The fleet reads tmux.** Its agents come from `tmux list-panes -a`, each pane once (a window linked into two sessions lists
  twice), and their status from the pane option `@brnt_agent` when something sets it (a `key=value` list joined by `:`, such
  as `state=done:app=claude-code`; unknown keys are ignored, and nothing is kept of a host), else from the agent's own feed:
  working while a turn runs, idle after. pace has no dependency on brnt; the option is the whole of the contract. A click or
  Enter on an agent focuses its pane (`select-window`, `select-pane`, `switch-client`).
- **Send work is a pane, not a popup.** `display-popup` is local to one client, so a client that mirrors the session cannot
  show it. The form opens in a tmux pane, asks before it starts, starts the work in a new tmux window in the chosen folder and
  clears for the next task.
- **ACP agents' views open in tmux too.** ACP has no way to draw, so an ACP session's views are the same panes every other
  host opens; the proxy's own work is the session, the prompts and the tools (`bin/pace-mcp.ts`).
- **Outside tmux** each harness uses its own UI or draws into its answer, as [1](0001-herdr-first.md)'s table listed under
  *Outside Herdr*; that column is now the rule, with tmux as the first surface where the session is in it. Claude Code's pane,
  pi's overlays, a macOS terminal window and Codex's answer text stay.
- **The context in the fleet comes from the feeds.** The `ctx=` label some other tool wrote is not read.

## What goes

`adapters/herdr/`, `scripts/herdr.ts` and its test, `testing/herdr.ts`, the `herdr` surface of the core API and its routing,
`HC_TERMINAL_ID`, the `herdr-app` requirement and `node scripts/herdr.ts check`. What is left of the load check (each view's work on
feeds the size real use makes, within a budget) runs on Node, for the Node views and the band's client.

## Consequences

- One path for every view on every host: the hosts differ in how they carry out a command, not in where a view opens.
- Tests put a fake `tmux` on the `PATH` and read the commands it was given; nothing in them touches a real session, and no
  fixture names a real host.
- `core/tmux.ts` is pure, so the commands pace runs, the format it asks `list-panes` for and the parse of what comes back are
  unit-tested on made-up values.
- [1](0001-herdr-first.md) stays as the record of why Herdr came first; its table of commands by host is still the account of
  what each harness does outside a terminal that opens views for it.
