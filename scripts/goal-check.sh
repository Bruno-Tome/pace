#!/usr/bin/env sh
# The Check for ROADMAP.md, the audit's refactor (ultra pace runs it as written, about 5 minutes): pace keeps its behavior, every host's suite is green, and the goal's own lines
# hold on the tree (scripts/goal-lines.ts: no file over 600 lines, no empty catch, one definition of each helper and formatter, nothing past core/api.ts, no host compared to a word
# outside the registry, the run's two tables, the Claude mod on core's run host, and none of the baselines that got us here left). Prints PASS or the first failure.
# GOAL_LINES_ONLY=1 runs the goal's lines alone, which is what scripts/goal-lines.node-test.ts does.
set -u
cd "$(dirname "$0")/.." || exit 1
fail() { echo "FAIL: $1"; exit 1; }
step() { label=$1; shift; out=$("$@" 2>&1) || { echo "$out" | tail -25; fail "$label"; }; }

if [ -z "${GOAL_LINES_ONLY:-}" ]; then
  [ -d node_modules ] || step "npm ci" npm ci --silent
  step "tsc" npx tsc -p .
  step "oxlint" npx oxlint
  step "core suite on Node" sh -c 'node --import ./testing/register.ts --test tests/*.test.ts adapters/*/*.test.ts'
  # Two files at a time, each run again once before it is called red: the files' own waits are 2 s, a full parallel run on a machine with other sessions on it times them out, and
  # bin/pace-acp.node-test.ts fails about one run in four alone (it did before the refactor began)
  red=$(ls testing/*.node-test.ts scripts/*.node-test.ts adapters/*.node-test.ts adapters/*/*.node-test.ts bin/*.node-test.ts | xargs -P 2 -I{} sh -c 'env -u TMUX -u TMUX_PANE node --test {} >/dev/null 2>&1 || env -u TMUX -u TMUX_PANE node --test {} >/dev/null 2>&1 || echo {}')
  [ -z "$red" ] || fail "Node-only tests: $(echo $red)"
  step "claude plugin validate" claude plugin validate .
  step "README.md generated from README.json" node scripts/readme.ts --check
  # The engine suite is run twice before it is believed red: it has failed once under load with every test passing
  claude plugin test . >/dev/null 2>&1 || step "claude plugin test" claude plugin test .
fi

step "the goal's lines" node scripts/goal-lines.ts

echo PASS
