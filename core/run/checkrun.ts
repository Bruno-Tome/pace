// A Check run as data (ADR 0028): the argv or shell line it runs, the folder it runs in (inside the worktree), the environment it may see (the names it lists, with the basics a command
// needs) and, in core/run/run-host.ts, the rule that judges how it ended. What is decided here is pure; the hosts start the process, Claude Code through `$.process.spawn` and Node through
// `child_process`. A Check on a Markdown plan, the `Check:` line, is the legacy shape and keeps the whole environment: the hosts confine only a Check that came from a plan file.

import type { Check } from '../checks.ts'
import { inside, resolveFrom } from '../paths.ts'

/** What every Check sees of the environment, so a command is found and behaves: the names a shell and its tools read first. Anything else a Check needs, it lists */
export const BASE_ENV: readonly string[] = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'SHELL']

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The command a Check runs, as an argv: its own, each element one word whatever it holds, or `sh -c` of its line */
export const checkArgv = (c: Check): string[] => ('argv' in c.command ? [...c.command.argv] : ['sh', '-c', c.command.shell])

/**
 * Where and how a Check starts: its argv, the folder (the worktree, or one inside it: judged after . and .. are folded away, so a sibling that shares the name is outside; a link that leads out is
 * not followed here) and the names of the environment it sees. Refused, with why, when its folder leaves the worktree or a name it lists is not a variable's: it would be part of a script.
 */
export function checkStart(c: Check, worktree: string): { ok: true; argv: string[]; cwd: string; env: string[] } | { ok: false; why: string } {
  const root = resolveFrom('/', worktree)
  const cwd = c.cwd === null ? root : resolveFrom(root, c.cwd)
  if (!inside(root, cwd)) return { ok: false, why: `its folder ${c.cwd} leaves the worktree` }
  const bad = c.env.find(n => !VARIABLE.test(n))
  if (bad !== undefined) return { ok: false, why: `${JSON.stringify(bad)} is not the name of an environment variable` }
  return { ok: true, argv: checkArgv(c), cwd, env: [...BASE_ENV, ...new Set(c.env.filter(n => !BASE_ENV.includes(n)))] }
}

/**
 * The argv for a host that cannot clear its own environment: `sh` starts the command under `env -i` with each name taken from its own environment, when it is set there. The names are variables'
 * (`checkStart` says so) and the command comes after as the script's arguments, never inside its text.
 */
export function confinedArgv(env: readonly string[], argv: readonly string[]): string[] {
  const names = env.map(n => `\${${n}+"${n}=$${n}"}`).join(' ')
  return ['sh', '-c', `exec env -i ${names} "$@"`, 'sh', ...argv]
}
