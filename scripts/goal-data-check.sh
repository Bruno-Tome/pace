#!/usr/bin/env sh
# The Check for PLAN-DATA.md (ultra pace runs it as written, about 3 minutes): every host's suite green, then what the plan builds is there.
# It passes only when the goal holds. Prints PASS or the first failure.
set -u
cd "$(dirname "$0")/.." || exit 1
fail() { echo "FAIL: $1"; exit 1; }

# Everything the last goal held still holds
sh scripts/goal-check.sh || fail "scripts/goal-check.sh"

# One vendored dependency, TypeBox, and no runtime dependencies in package.json
[ -d vendor/typebox ] || fail "vendor/typebox is missing"
[ -f vendor/typebox/VERSION ] || fail "vendor/typebox/VERSION is missing (version, licence, sha256)"
[ "$(ls vendor)" = "typebox" ] || fail "vendor holds more than typebox: $(ls vendor)"
grep -q '"dependencies"' package.json && fail "package.json lists runtime dependencies"

# The modules, their tests and the ADRs
for f in core/checks.ts core/schema.ts core/plan/planfile.ts core/plan/runfile.ts core/plan/planconvert.ts core/paths.ts core/fleet/fleetfile.ts core/fleet/board.ts \
  adapters/filestore.ts adapters/board-store.ts adapters/spawn.ts scripts/plan.ts \
  tests/checks.test.ts tests/schema.test.ts tests/planfile.test.ts tests/runfile.test.ts tests/fleetfile.test.ts tests/board.test.ts; do
  [ -f "$f" ] || fail "$f is missing"
done
for n in 0028 0029 0030 0031; do ls .agents/decisions/$n-*.md >/dev/null 2>&1 || fail "ADR $n is missing"; done

# The tools
for t in pace_check pace_say pace_inbox pace_delegate pace_claim pace_report pace_board pace_spawn pace_replan; do
  grep -q "$t" core/run/tools.ts || fail "$t is not in core/run/tools.ts"
done

# The Markdown roadmap is what plan.json and run.json render, and the plan is valid
node scripts/plan.ts --check || fail "node scripts/plan.ts --check"

echo PASS
