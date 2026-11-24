// Where pace's files are: the plan, the run, the fleet and the note in the worktree's .pace/ folder, the board in the repo's git common directory (one for every worktree of a repo),
// the machine's fleet in the home folder. Names only: nothing here reads or writes a file.

import { describe, expect, test } from 'claude-code/testing'

import { BOARD_FILE, FLEET_FILE, HANDOFF_FILE, MACHINE_FLEET_FILE, PLAN_FILE, ROADMAP_FILE, RUN_FILE, inside, paceFiles, resolveFrom } from '../core/paths.ts'

describe('the names', () => {
  test('are the ones the decision on the four files gives', () => {
    expect([PLAN_FILE, RUN_FILE, FLEET_FILE, HANDOFF_FILE]).toEqual(['.pace/plan.json', '.pace/run.json', '.pace/fleet.json', '.pace/handoff.md'])
    expect(ROADMAP_FILE).toBe('.pace/roadmap.md')
    expect(BOARD_FILE).toBe('pace/board.json')
    expect(MACHINE_FLEET_FILE).toBe('.config/pace/fleet.json')
  })
})

describe('paceFiles', () => {
  const where = { worktree: '/work/pace-data', home: '/home/u', gitCommonDir: '/work/pace/.git' }

  test('puts the plan, the run, the fleet and the note in the worktree, the board in the common directory and the machine\'s fleet in the home', () => {
    expect(paceFiles(where)).toEqual({
      dir: '/work/pace-data/.pace',
      plan: '/work/pace-data/.pace/plan.json',
      run: '/work/pace-data/.pace/run.json',
      runPrev: '/work/pace-data/.pace/run.json.prev',
      fleet: '/work/pace-data/.pace/fleet.json',
      handoff: '/work/pace-data/.pace/handoff.md',
      boardDir: '/work/pace/.git/pace',
      board: '/work/pace/.git/pace/board.json',
      boardPrev: '/work/pace/.git/pace/board.json.prev',
      boardArchive: '/work/pace/.git/pace/board.archive.jsonl',
      boardLock: '/work/pace/.git/pace/board.lock',
      machineFleet: '/home/u/.config/pace/fleet.json',
    })
  })

  test('reads the common directory as git prints it: relative to the worktree, with a trailing slash or not', () => {
    // The main checkout prints .git; a linked worktree can print a path that climbs out of its own folder
    expect(paceFiles({ ...where, worktree: '/work/pace', gitCommonDir: '.git' }).board).toBe('/work/pace/.git/pace/board.json')
    expect(paceFiles({ ...where, gitCommonDir: '../pace/.git' }).board).toBe('/work/pace/.git/pace/board.json')
    expect(paceFiles({ ...where, gitCommonDir: '/work/pace/.git/' }).board).toBe('/work/pace/.git/pace/board.json')
    expect(paceFiles({ ...where, worktree: '/work/pace-data/', home: '/home/u/' }).run).toBe('/work/pace-data/.pace/run.json')
  })

  test('gives two worktrees of one repo the same board and their own run, and two repos two boards', () => {
    const main = paceFiles({ worktree: '/work/pace', home: '/home/u', gitCommonDir: '.git' })
    const linked = paceFiles({ worktree: '/work/pace-data', home: '/home/u', gitCommonDir: '/work/pace/.git' })
    const other = paceFiles({ worktree: '/work/other', home: '/home/u', gitCommonDir: '.git' })
    expect(linked.board).toBe(main.board)
    expect(linked.boardPrev).toBe(main.boardPrev)
    expect(linked.boardArchive).toBe(main.boardArchive)
    expect(linked.boardLock).toBe(main.boardLock)
    expect(linked.run).not.toBe(main.run)
    expect(other.board).not.toBe(main.board)
    expect(other.machineFleet).toBe(main.machineFleet)
  })
})

describe('resolveFrom', () => {
  test('keeps an absolute path and joins a relative one to its base, with . and .. folded away', () => {
    expect(resolveFrom('/a/b', '/c/d')).toBe('/c/d')
    expect(resolveFrom('/a/b', 'c')).toBe('/a/b/c')
    expect(resolveFrom('/a/b', './c/./d/')).toBe('/a/b/c/d')
    expect(resolveFrom('/a/b', '../c')).toBe('/a/c')
    expect(resolveFrom('/a/b', '../../../c')).toBe('/c')
    expect(resolveFrom('/a/b/', '.')).toBe('/a/b')
  })
})

describe('inside', () => {
  test('is true for a folder and what is under it, judged after . and .. are folded, and false for a sibling that shares a prefix', () => {
    expect(inside('/a/b', '/a/b')).toBe(true)
    expect(inside('/a/b', '/a/b/c/d.json')).toBe(true)
    expect(inside('/a/b', '/a/bc')).toBe(false)
    expect(inside('/a/b', '/a/b/../c')).toBe(false)
    expect(inside('/a/b', '/a/b/c/../d')).toBe(true)
    expect(inside('/a/b/', '/a/b/c')).toBe(true)
    expect(inside('/a/b', '/')).toBe(false)
  })
})
