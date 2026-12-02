# 36. A plan may let the run push its branch and merge into a ref

Status: accepted, 2026-12-02. Supersedes the `git.push` paragraph of [33](0033-policy-fields.md), which kept `push` at one value, `never`, until a host that pushes and a reason to let it were decided.

## Context

A plan's git policy let a run commit and nothing more: `git.push` was the literal `never`, and the prompt said "never push". A long unattended run (ultra) therefore ended with its work on a local branch, and the person had to push it, open the pull request and merge it by hand. The user decided a plan may allow that, per plan, and that the ref to merge into is the plan's to name, not a fixed one (not necessarily `main`), and that the pull request may be merged on the remote too.

## Decision

- `run.git.push` is `never` or `branch`. `branch` lets the run push its own branch, and only that.
- `run.git.merge` is absent or `{ "into": "<ref>" }`. Present, it lets the run merge into that ref, locally and, with `push: branch`, by merging the branch's pull request on the remote. `into` is any non-empty ref; the object is closed.
- The defaults are the old behavior: `push: never`, no `merge`. A plan, or a stored run, written before this reads as it did, and the prompt for it is the same words as before.
- The permission lives in the plan file, captured in the run's policy when it starts like the rest. No flag of a command turns it on, and `overrides` does not carry it. The run dashboard's config says it (`commit … · push branch · merge into <ref>`).
- `gitNote` states it in the prompt: "push the run's branch" for `branch`, and "merge into <ref>" with where it may happen. A plan with neither says only what it said.
- pace itself runs no git command for this: the permission is stated to the agent, as the commit rule is. Both schemas, the stored-run reader (`core/prefs.ts`), the types and the pace-plans skill carry the same fields.

## Consequences

- A tag, a force push, a push of another branch and the deletion of a branch stay outside what a plan can allow.
- A plan that allows a merge into a shared ref hands that ref to the run: the plan's author owns the choice, and it is visible in the plan and the dashboard.
