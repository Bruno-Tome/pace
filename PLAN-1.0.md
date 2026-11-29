# Plan: pace 1.0.0: tried live, CI that runs everything, and the release ready

Run from the main checkout: `/pace ultra PLAN-1.0.md 300` (or `/pace auto PLAN-1.0.md 300`). The plan before this one is
`ROADMAP.md` (87 steps, all done). Steps marked *(you)* need the user: the run hands them over as a task and goes on.

## Goal

The hardening run's open items are closed: pace is tried in a real Claude Code session and on a real ACP agent, CI runs
the Node suites and `tsc`, `ql` is described (or dropped), and 1.0.0 is ready to tag, with nothing pushed by the run.

Done when:
- A live Claude Code session loads the plugin from the main checkout, registers the six `pace_*` tools, and finishes a
  small ultra pace run (a throwaway plan in a scratch repo) with `pace_goal` and a passing Check
- `/pace fleet`, `/pace band` and `/pace activity` open in a real tmux and are found again on the next call
- Ultra pace's gear on one real ACP agent (and pi, if installed) is observed, and what it does is written down; a
  ladder from that host's own models is added only if the observation shows the name matching is wrong
- `npm install` and `npm run typecheck` pass in a fresh copy of the tree
- CI runs the Node suites and `tsc` and is green on Linux, or the README and CI say which suites are macOS-only
- The band can always show every quota the host reports (the 5-hour window, the model's own week and the all-models week) and the
  prompt cache, whatever the width, by a setting stored in prefs and read back safely from older prefs
- The README says what `ql` is, or the integration is gone
- `CHANGELOG.md` has a 1.0.0 section, `plugin.json` says 1.0.0, and the tag and push are the user's

Check: `sh scripts/goal-check.sh`
Check timeout: 10m

## Rules for this run

- Red first, as `.agents/README.md` says; a step that is only observation writes its result in the log below, not code.
- Commit on the current branch after each green step; never push, tag, merge or open a PR.
- Nothing leaves the machine: a live trial uses a scratch repo and a scratch `CLAUDE_CONFIG_DIR`.
- A step that needs a live session, an agent or a decision is *(you)*: hand it over with `pace_block` and go on.

## Steps

### A. Tried in practice

- [ ] **A live session loads the plugin** *(you)*. Start a new Claude Code session with the main checkout in
  `CLAUDE_CODE_PLUGIN_DIRS`; confirm the six `pace_*` tools are listed and `/pace status` answers. Write what you saw in the log.
- [ ] **A small ultra run, live** *(you)*. In a scratch repo, a three-step plan with a `Check:` line; run
  `/pace ultra plan.md 300`. Expected: steps ticked by `pace_step_done`, a wait through `pace_wait`, the run ending on a
  passing Check. Note any step where pace nudged, stalled or asked.
- [ ] **A compaction and an interrupt mid-run** *(you)*. During that run, `/compact` once and press Esc once; the run
  must resume where it was, never replan. Any miss becomes a red test.
- [ ] **The views in a real tmux** *(you)*. `/pace fleet`, `/pace band`, `/pace activity`, twice each (the second must focus,
  not split), then Send work on an agent's pane.
- [ ] **Fix what the trial found.** One step per finding, red first, each reproduced as a test; none found means this
  step is ticked with a line saying so.

### B. Other hosts

- [ ] **Ultra's gear on a real ACP agent** *(you)*. Run `bin/pace-acp.ts` over one agent you have, on a plan of two steps;
  record which models the gear picked at each level and whether the names matched.
- [ ] **A ladder from the host's own models.** Only if the observation shows a wrong match: a host sets `run.gear.ladder`
  through `ladderFor` (`core/pacing/gears.ts`). Red: a test with that host's model list. Otherwise ticked, with the observation as the reason.
- [ ] **pi, if installed** *(you)*. The same two-step plan through the extension; record what `/pace status` and the widget say.

### C. Tooling and docs

- [ ] **The band always shows every week and the cache, by a setting.** Today `bandRows` (`core/pacing/model.ts:61`) drops the week with
  the most room below 85 columns, and the cache row (`bandLines`, `core/view.ts:224`) is left out on a host with no prompt cache.
  Add an additive `PacePrefs.bandShows?: { weeks: 'fit' | 'all'; cache: 'fit' | 'always' }` (`types/index.d.ts:74`; absent reads
  as `fit`, today's behavior, so older prefs read back unchanged; written strictly, as the other prefs are) and a `/pace` command to set it
  (spelling to be chosen against `USAGE` and the README's command table, which a test compares: e.g. `/pace show weeks all`,
  `/pace show cache always`, and `fit` to undo). `weeks: 'all'` keeps the 5-hour window, the model's own week where it has one
  and the all-models week at any width, so `bandRows(rows, model, cols, shows)` skips the drop and `bandLines`, `statusRow` and the pane
  shrink the bars and words instead of dropping a row; `cache: 'always'` keeps the cache row (and, on a host with no cache, says so
  in a dim row rather than leaving a gap). It never invents a row a host does not report: Codex's band stays its 5-hour window and
  week. Red first, each reading the wrong value the old code gives: `tests/model.test.ts` (`bandRows` at 70 columns with `all` returns
  three rows, with `fit` two), `tests/view.test.ts` at 120 and 70 columns (three quota rows and the cache row drawn, nothing
  cut off), a `tests/claude/` band test through the engine (set the setting, mount the band, read it), the prefs read-back,
  `/pace`'s parse, and the README table test. Update `README.json` (the band's section and the command table) and
  `CHANGELOG.md`, then `node scripts/readme.ts`. Try it live in a 70-column pane and say what you saw in the log.
- [ ] **A fresh copy installs and type-checks.** `rsync` the tree to a scratch folder without `node_modules`; `npm install`,
  `npm run typecheck`, `npm run lint`. Fix what fails (README's contributor section included), red first where it is code.
- [ ] **CI runs the Node suites.** Add the core suite and the `*.node-test.ts` files to `.github/workflows/ci.yml`
  (and `tsc` if the types can be laid in CI). The run cannot see Linux: open the workflow, run the same commands in a
  clean Linux container if `docker` is there, and list every failure; mark macOS-only suites by a name check, not by deleting them.
- [ ] **What `ql` is** *(you)*. Decide: describe it in the README as an optional companion (default), leave it
  undocumented, or drop the integration. The run writes the default if you do not answer.
- [ ] **Does `ROADMAP.md` ship** *(you)*. Archive it as `.agents/roadmap-1.0.md` (default, as 0.x was) or leave it out of the repo.

### D. The release

- [ ] **1.0.0 prepared.** `plugin.json` to 1.0.0, *Unreleased* moved under `## 1.0.0` with its summary kept, the install line
  and the README's version checked by a test. No tag, no push.
- [ ] **Closing review.** Check the goal against every *Done when* line and the log; ledger what is left.
- [ ] **Tag and push 1.0.0** *(you)*. `git tag v1.0.0`, `git push --follow-tags`, after you have read the log.

## Log

- 2026-11-24 · the plan written from the open items of ROADMAP.md's closing report.
- 2026-11-24 · added *The band always shows every week and the cache, by a setting* (the user's), first in group C.
