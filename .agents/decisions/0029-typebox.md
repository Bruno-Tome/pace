# 29. TypeBox is the one validator

Status: accepted, 2026-11-24 (the user's decision). Amends the rule *No new dependencies* in [the contributor guide](../README.md) with one exception.
Builds on [28](0028-checks-first-class.md), where a Check is data, and [27](0027-meter-driver-tools.md), where the tools take typed inputs.

## Context

Pace is about to keep its state in four files (the plan, the run, the fleet and the board, [30](0030-pace-files.md)) and to take a Check, a plan patch and a
board message as data from a model. Each is read from disk or from a call, and each has to be refused, with a path, when it is wrong: an unknown key, a wrong type,
a missing key, a broken reference. What exists today is hand-written, once per shape:

- `core/prefs.ts` reads a stored run field by field and drops what does not parse; `checkStateOf` there is forty lines for one small shape.
- `core/tools.ts` has its own small JSON Schema checker (`problems`) for the tools' inputs, which the hosts also register as their schemas.
- `core/board.ts` carries a strict reader of about forty lines that exists only because no schema library does.

Three readers that each say "unknown key" in their own words, and a fourth and a fifth to come, are four places to be wrong. The tools already speak JSON Schema,
so a shape written once could be both the tool's input and the file's.

## Decision

**TypeBox validates every JSON pace reads**: `plan.json`, `run.json`, `fleet.json`, `board.json` and the tools' inputs. A shape is written once, as a TypeBox schema:

- **It is JSON Schema.** The tools' inputs are the schemas the hosts register, so the model and the validator read the same text, and `core/tools.ts` stops keeping its own checker.
- **Strict.** `core/schema.ts` closes every object (`additionalProperties: false`, recursively) and reads with no coercion, no defaults and no clamping: what is on disk is
  what runs. A test walks every schema the core exports and fails any object left open.
- **Errors name their path.** `validate(schema, value)` returns the value or `[{ path, message }]`; a reader that fails keeps the last good file and says where.
- **Types are inferred.** `Static<typeof Plan>` is the type, so a field is added in one place.
- **The interpreter, not the compiler.** Only TypeBox's value-checking functions are used. Its compiler builds code with `new Function`, which the engine may refuse, and a
  schema checked in place needs no compiling.

### The exception to *No new dependencies*

pace runs on the engine and Node's standard library, and `package.json` lists dev tools only. TypeBox is the one thing outside them, and it is **vendored**, not installed:

- `vendor/typebox/` holds the current release bundled to one ES module that uses no Node API, so Claude Code's engine loads it as it loads pace's own files, and a user still needs no `npm install`.
- `vendor/typebox/VERSION` records its version, its licence and the sha256 of the file; a test reads them back, so a changed file is seen.
- `package.json` stays dev tools only, and nothing else is vendored: the check that ends the run fails if `vendor/` holds anything but `typebox`.
- The rule in `.agents/README.md` says so, and links this decision.

If the engine cannot load the vendored file, the work stops and the user is handed a task: nothing is worked around with a hand-written reader.

## Weighed

- **Zod** (the draft's first recommendation): the best known, but its schemas are not JSON Schema until converted, which is a second thing to keep equal to the tools' pin; it is also larger.
- **Valibot**: small and tree-shakable, with the same gap: its own schema language, converted to JSON Schema by another package.
- **A hand-written validator**: what pace has now. It works, but each shape costs forty lines and says "unknown key" its own way; the plan files are too many shapes for that.
- **Ajv**: JSON Schema, and fast, but it compiles schemas to code with `new Function`, and it is a package to install or a large file to vendor.

## Consequences

- `vendor/typebox/`, `core/schema.ts` and a schema per file (`core/planfile.ts`, `core/runfile.ts`, `core/fleetfile.ts`, `core/board.ts`) come in group B and C; the hand-written readers go as their schemas arrive.
- `core/tools.ts` builds its inputs from TypeBox and the schemas it produces equal the pinned ones ([PACE_API](../../core/api.ts), `tests/tools.test.ts`): the pin stays as it was.
- The README's requirements still say pace needs no `npm install`, which stays true.
- A later change of the file is a new vendoring with a new hash, in its own commit.
