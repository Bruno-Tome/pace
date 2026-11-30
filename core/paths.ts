// Where pace's files are, by name: the plan, the run, the fleet and the note in the worktree's .pace/ folder, the board in the repo's git common directory (one for every worktree of a
// repo, never committed) and the machine's fleet in the home folder (ADR 0030). Names only: nothing here reads or writes a file. Paths are POSIX. Pure.

/** The folder of pace's files in a worktree, and the files in it, relative to the worktree */
export const PACE_DIR = '.pace'
export const PLAN_FILE = '.pace/plan.json'

/** What every host says to a start on anything but the plan file: the plan file is the only plan */
export const NOT_A_PLAN_FILE = `A plan is the plan file, ${PLAN_FILE}: a Markdown plan is not read. Write the plan file (the pace-plans skill says how) and start the run on it`
/** What a start with no name says when there is no plan file */
export const NO_PLAN_FILE = `There is no plan file: write ${PLAN_FILE} (the pace-plans skill says how), then start the run`
export const RUN_FILE = '.pace/run.json'
export const FLEET_FILE = '.pace/fleet.json'
/** The note a run's agent leaves for its next session: prose, not data, and not committed */
export const HANDOFF_FILE = '.pace/handoff.md'
/** The Markdown roadmap rendered from the plan and the run, for people to read: generated, never edited */
export const ROADMAP_FILE = '.pace/roadmap.md'
/** The board, relative to the git common directory */
export const BOARD_FILE = 'pace/board.json'
/** The messages the board let go of past its bound, one JSON line each, relative to the git common directory */
export const BOARD_ARCHIVE_FILE = 'pace/board.archive.jsonl'
/** Who is writing the board now, relative to the git common directory */
export const BOARD_LOCK_FILE = 'pace/board.lock'
/** The machine's fleet, relative to the home folder */
export const MACHINE_FLEET_FILE = '.config/pace/fleet.json'
/** The last good copy of a file only pace writes (`run.json`, `board.json`) */
export const PREV_SUFFIX = '.prev'
/** pace's key for hashing account emails, and the accounts numbered as first seen, relative to the home directory (adapters/account.ts and the Claude mod's feed write the same two) */
export const KEY_FILE = '.local/state/pace/key'
export const ACCOUNTS_FILE = '.local/state/pace/accounts.json'

/** Whether a plan is a plan file: its path ends in .json; any other is a Markdown plan */
export const isJsonPlan = (plan: string): boolean => /\.json$/i.test(plan)

/** Every file pace keeps for a run in a worktree, as absolute paths */
export type PaceFiles = {
  dir: string
  plan: string
  run: string
  runPrev: string
  fleet: string
  handoff: string
  boardDir: string
  board: string
  boardPrev: string
  boardArchive: string
  boardLock: string
  machineFleet: string
}

/** A path with its . and .. folded away and no trailing slash; a relative one is taken from `base`, and .. at the root stays at the root */
export function resolveFrom(base: string, path: string): string {
  const parts: string[] = []
  for (const part of (path.startsWith('/') ? path : `${base}/${path}`).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `/${parts.join('/')}`
}

const at = (root: string, relative: string) => (root === '/' ? '' : root) + '/' + relative

/** Whether `path` is `root` or under it, judged after . and .. are folded away: a sibling that shares a prefix is not */
export function inside(root: string, path: string): boolean {
  const r = resolveFrom('/', root)
  const p = resolveFrom('/', path)
  return p === r || p.startsWith(r === '/' ? '/' : `${r}/`)
}

/**
 * Where each file is, for a worktree, a home folder and the git common directory as `git rev-parse --git-common-dir` prints it (relative to the worktree, or absolute):
 * two worktrees of one repo get one board, and two repos two
 */
export function paceFiles(where: { worktree: string; home: string; gitCommonDir: string }): PaceFiles {
  const worktree = resolveFrom('/', where.worktree)
  const home = resolveFrom('/', where.home)
  const common = resolveFrom(worktree, where.gitCommonDir)
  const board = at(common, BOARD_FILE)
  const run = at(worktree, RUN_FILE)
  return {
    dir: at(worktree, PACE_DIR),
    plan: at(worktree, PLAN_FILE),
    run,
    runPrev: run + PREV_SUFFIX,
    fleet: at(worktree, FLEET_FILE),
    handoff: at(worktree, HANDOFF_FILE),
    boardDir: at(common, 'pace'),
    board,
    boardPrev: board + PREV_SUFFIX,
    boardArchive: at(common, BOARD_ARCHIVE_FILE),
    boardLock: at(common, BOARD_LOCK_FILE),
    machineFleet: at(home, MACHINE_FLEET_FILE),
  }
}
