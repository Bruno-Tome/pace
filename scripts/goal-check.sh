#!/usr/bin/env sh
# The Check for ROADMAP.md (ultra pace runs it as written, about 2 minutes): every host's suite green, and no Herdr
# left outside the history (CHANGELOG.md, the decisions, the roadmap). Prints PASS or the first failure.
set -u
cd "$(dirname "$0")/.." || exit 1
fail() { echo "FAIL: $1"; exit 1; }
step() { label=$1; shift; out=$("$@" 2>&1) || { echo "$out" | tail -25; fail "$label"; }; }

[ -d node_modules ] || step "npm ci" npm ci --silent
step "tsc" npx tsc -p .
step "oxlint" npx oxlint
step "core suite on Node" sh -c 'node --import ./testing/register.ts --test tests/*.test.ts adapters/*/*.test.ts'
# Two files at a time: the files' own waits are 2 s, and a full parallel run on a machine with other sessions on it times them out
step "Node-only tests" sh -c 'env -u TMUX -u TMUX_PANE node --test --test-concurrency=2 testing/*.node-test.ts scripts/*.node-test.ts adapters/*.node-test.ts adapters/*/*.node-test.ts bin/*.node-test.ts'
step "claude plugin validate" claude plugin validate .
step "README.md generated from README.json" node scripts/readme.ts --check
# The engine suite is run twice before it is believed red: it has failed once under load with every test passing
claude plugin test . >/dev/null 2>&1 || step "claude plugin test" claude plugin test .

# No Herdr outside the history: tracked files, and new ones not yet added
history=":!CHANGELOG.md :!.agents/decisions/ :!.agents/review-*.md :!ROADMAP.md :!.agents/roadmap-*.md :!scripts/goal-check.sh"
left=$(git grep -il herdr -- . $history; git ls-files -o --exclude-standard -z -- . $history | xargs -0 grep -il herdr 2>/dev/null)
[ -z "$left" ] || fail "Herdr is still named in: $(echo $left)"

# What replaces it is there
for f in README.json core/readme.ts scripts/readme.ts core/fleet/tmux.ts bin/fleet.ts core/run.ts core/run/tools.ts core/run/waits.ts bin/pace-mcp.ts testing/seams.node-test.ts tests/run-invariants.test.ts testing/run-contract.ts; do [ -f "$f" ] || fail "$f is missing"; done
for n in 0026 0027; do ls .agents/decisions/$n-*.md >/dev/null 2>&1 || fail "ADR $n is missing"; done
grep -qi "superseded" .agents/decisions/0001-*.md || fail "ADR 0001 does not say it is superseded"

# Every host's run goes through core/run.ts
hosts=$(grep -lE "\\b(decide|decideUltra)\\(" hooks/register.tsx bin/*.ts adapters/*/*.ts 2>/dev/null | grep -v test)
[ -z "$hosts" ] || fail "still deciding outside core/run.ts: $(echo $hosts)"

echo PASS
