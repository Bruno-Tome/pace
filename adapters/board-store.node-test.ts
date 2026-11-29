// The board on disk (adapters/board-store.ts), in scratch repos: one per repo and shared by its worktrees, written under a lock with the rev compared, the last good file kept as .prev, and a hand edit refused.
// Run by Node: `node --test adapters/board-store.node-test.ts`.

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { board } from '../core/api.ts'
import { sealed } from '../core/plan/seal.ts'
import { boardFilesOf, readBoardStore, updateBoard } from './board-store.ts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.co', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })

/** A scratch repo with one commit, and a linked worktree of it */
function repo(): { root: string; main: string; linked: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-')))
  const main = join(root, 'main')
  mkdirSync(main)
  git(main, 'init', '-q')
  git(main, 'commit', '-q', '--allow-empty', '-m', 'x')
  const linked = join(root, 'linked')
  git(main, 'worktree', 'add', '-q', linked)
  return { root, main, linked }
}
const note = (body: string, from: string | null = null) => (b: board.Board) => board.say(b, { at: 1, from, to: 'all', kind: 'note', body })
const text = (path: string) => readFileSync(path, 'utf8')
const bodies = (b: board.Board) => b.messages.map(m => m.body)
const ok = (r: ReturnType<typeof updateBoard>) => {
  if (!r.ok) throw new Error(r.error)
  return r
}
/** A pid that is no process: a child that has ended */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid!

describe('where the board is', () => {
  test('is one per repo, in its git common directory, shared by every worktree of it and by no other repo', () => {
    const a = repo()
    const b = repo()
    const files = boardFilesOf(a.main)!
    expect(files.board).toBe(join(a.main, '.git', 'pace', 'board.json'))
    expect(boardFilesOf(a.linked)!.board).toBe(files.board)
    expect(boardFilesOf(join(a.linked, '.'))!.boardLock).toBe(files.boardLock)
    expect(boardFilesOf(b.main)!.board).not.toBe(files.board)
    expect(boardFilesOf(a.root)).toBe(null)
    ok(updateBoard(a.main, note('from main')))
    ok(updateBoard(a.linked, note('from the worktree')))
    const seen = readBoardStore(a.linked)
    expect(seen.state).toBe('ok')
    expect(seen.state === 'ok' ? bodies(seen.value) : []).toEqual(['from main', 'from the worktree'])
    expect(readBoardStore(b.main)).toEqual({ state: 'none' })
    expect(existsSync(join(b.main, '.git', 'pace'))).toBe(false)
  })

  test('says which repo it is: the root of its main checkout and its common directory, whichever worktree made it', () => {
    const a = repo()
    ok(updateBoard(a.linked, note('first')))
    const seen = readBoardStore(a.main)
    expect(seen.state === 'ok' ? seen.value.repo : null).toEqual({ root: a.main, commonDir: join(a.main, '.git') })
  })

  test('is in no folder that is no git repo: the update says so and makes nothing', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'pace-board-')))
    const r = updateBoard(root, note('x'))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.why).toBe('git')
    expect(readdirSync(root)).toEqual([])
  })
})

describe('writing the board', () => {
  test('puts a sealed file in place, the rev up by one a write, and the file it replaces as .prev', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    for (const n of [1, 2, 3]) {
      const r = ok(updateBoard(main, note('m' + n)))
      expect(r.board.rev).toBe(n)
    }
    const file = JSON.parse(text(files.board))
    expect(file.rev).toBe(3)
    expect(file.sum).toMatch(/^[0-9a-f]{64}$/)
    expect(board.readBoardFile(text(files.board)).ok).toBe(true)
    const prev = JSON.parse(text(files.boardPrev))
    expect(prev.rev).toBe(2)
    expect(prev.messages.length).toBe(2)
    expect(readdirSync(files.boardDir).sort()).toEqual(['board.json', 'board.json.prev'])
  })

  test('answers with the id a call made, and writes nothing for a call that is refused or changes nothing', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    const first = ok(updateBoard(main, note('hello')))
    expect(first.id).toBe('m1')
    const before = text(files.board)
    const refused = updateBoard(main, note('hello', 'a-claude-1'))
    expect(refused).toEqual({ ok: false, why: 'refused', error: 'a-claude-1 is not on the board' })
    const same = ok(updateBoard(main, b => ({ ok: true, board: board.expire(b, 1) })))
    expect(same.board.rev).toBe(1)
    expect(text(files.board)).toBe(before)
    expect(existsSync(files.boardPrev)).toBe(false)
    // a call that changes nothing on a board that is not there makes no board
    const fresh = repo()
    ok(updateBoard(fresh.main, b => ({ ok: true, board: board.expire(b, 1) })))
    expect(existsSync(boardFilesOf(fresh.main)!.board)).toBe(false)
  })

  test('lets go of its lock after a write, a refusal and a change that throws', () => {
    const { main } = repo()
    const lock = boardFilesOf(main)!.boardLock
    ok(updateBoard(main, note('a')))
    expect(existsSync(lock)).toBe(false)
    updateBoard(main, note('b', 'a-claude-1'))
    expect(existsSync(lock)).toBe(false)
    let thrown = ''
    try {
      updateBoard(main, () => { throw new Error('boom') })
    } catch (e) {
      thrown = (e as Error).message
    }
    expect(thrown).toBe('boom')
    expect(existsSync(lock)).toBe(false)
    ok(updateBoard(main, note('c')))
  })

  test('writes the rev a change made when it made more than one transition, so that ids, which come from the rev, stay one each', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    // a caller's registration and its call in one write: the rev moves by two
    const both = (body: string) => (b: board.Board) => {
      const known = b.agents['a-claude-1']
      const h = board.heartbeat(b, { at: 1, agent: 'a-claude-1', ...(known ? {} : { info: { host: 'claude', template: null, role: 'main', provider: 'claude', pane: null, session: null, worktree: '/w', branch: null, capabilities: [], parent: null } }) })
      return h.ok ? board.say(h.board, { at: 1, from: 'a-claude-1', to: 'all', kind: 'note', body }) : h
    }
    const first = ok(updateBoard(main, both('one')))
    const second = ok(updateBoard(main, both('two')))
    expect([first.board.rev, second.board.rev]).toEqual([2, 4])
    expect([first.id, second.id]).toEqual(['m2', 'm4'])
    expect(JSON.parse(text(files.board)).rev).toBe(4)
    expect(JSON.parse(text(files.boardPrev)).rev).toBe(2)
    expect(bodies(readBoardStore(main).state === 'ok' ? (readBoardStore(main) as { value: board.Board }).value : board.emptyBoard({ root: '', commonDir: '' }))).toEqual(['one', 'two'])
  })

  test('refuses a change that took rev back, and writes nothing', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    ok(updateBoard(main, note('one')))
    ok(updateBoard(main, note('two')))
    const before = text(files.board)
    const r = updateBoard(main, b => ({ ok: true, board: { ...b, rev: b.rev - 1 } }))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.why).toBe('refused')
    expect(text(files.board)).toBe(before)
  })

  test('keeps the messages past its bound in the archive, oldest first, and the board at the bound', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    let b = board.emptyBoard({ root: main, commonDir: join(main, '.git') })
    for (let i = 0; i < board.MAX_MESSAGES; i++) b = { ...b, messages: [...b.messages, { id: 'm' + (i + 1), at: i, from: null, to: 'all', kind: 'note', body: 'old' + i, replyTo: null, task: null, readBy: [] }] }
    b = { ...b, rev: board.MAX_MESSAGES }
    mkdirSync(files.boardDir, { recursive: true })
    writeFileSync(files.board, JSON.stringify(sealed(b)))
    const r = ok(updateBoard(main, note('new1')))
    expect(r.archived).toBe(1)
    expect(r.board.messages.length).toBe(board.MAX_MESSAGES)
    ok(updateBoard(main, note('new2')))
    const lines = text(files.boardArchive).trim().split('\n').map(l => JSON.parse(l))
    expect(lines.map(m => m.body)).toEqual(['old0', 'old1'])
    expect(readdirSync(files.boardDir).filter(f => f.includes('archive'))).toEqual(['board.archive.jsonl'])
  })
})

describe('a hand edit', () => {
  test('that leaves the board valid fails its sum: it is read as the .prev and said, and the next write puts it aside as .rejected', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    ok(updateBoard(main, note('one')))
    ok(updateBoard(main, note('two')))
    const edited = JSON.parse(text(files.board))
    edited.messages[0].body = 'forged'
    writeFileSync(files.board, JSON.stringify(edited, null, 2))
    const seen = readBoardStore(main)
    expect(seen.state).toBe('prev')
    expect(seen.state === 'prev' ? bodies(seen.value) : []).toEqual(['one'])
    expect(seen.state === 'prev' ? seen.refused.map(p => p.path) : []).toEqual(['$.sum'])
    const r = ok(updateBoard(main, note('three')))
    expect(bodies(r.board)).toEqual(['one', 'three'])
    expect(r.refused.map(p => p.path)).toEqual(['$.sum'])
    expect(JSON.parse(text(files.board + '.rejected')).messages[0].body).toBe('forged')
    expect(readBoardStore(main).state).toBe('ok')
  })

  test('that breaks the shape with nothing to stand in for it is refused and never written over', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    mkdirSync(files.boardDir, { recursive: true })
    for (const bad of ['{', JSON.stringify({ v: 1, rev: 1, extra: true }), '']) {
      writeFileSync(files.board, bad)
      const seen = readBoardStore(main)
      expect(seen.state).toBe('refused')
      const r = updateBoard(main, note('x'))
      expect(r.ok).toBe(false)
      expect(!r.ok && r.why).toBe('unreadable')
      expect(text(files.board)).toBe(bad)
      expect(existsSync(files.boardPrev)).toBe(false)
    }
  })
})

describe('a write that is cut short or crossed', () => {
  test('a crash between the temp write and the rename leaves the board as it was, and the next write clears the litter of a process that is gone', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    ok(updateBoard(main, note('safe')))
    const dead = join(files.boardDir, 'board.json.' + deadPid() + '.0.tmp')
    const mine = join(files.boardDir, 'board.json.' + process.pid + '.9999.tmp')
    writeFileSync(dead, '{"v":1,"rev":99,"half')
    writeFileSync(mine, 'a write of this process, under way')
    const seen = readBoardStore(main)
    expect(seen.state === 'ok' ? bodies(seen.value) : []).toEqual(['safe'])
    ok(updateBoard(main, note('next')))
    expect(existsSync(dead)).toBe(false)
    expect(existsSync(mine)).toBe(true)
    expect(readBoardStore(main).state).toBe('ok')
  })

  test('a stale lock is recovered: its process is gone, or it is older than the limit', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    mkdirSync(files.boardDir, { recursive: true })
    writeFileSync(files.boardLock, deadPid() + ':abc')
    ok(updateBoard(main, note('after a dead holder')))
    expect(existsSync(files.boardLock)).toBe(false)
    writeFileSync(files.boardLock, process.pid + ':old')
    const long = new Date(Date.now() - 60_000)
    utimesSync(files.boardLock, long, long)
    ok(updateBoard(main, note('after an old lock'), { staleMs: 30_000 }))
    expect(existsSync(files.boardLock)).toBe(false)
    expect(readdirSync(files.boardDir).filter(f => f.includes('stale'))).toEqual([])
  })

  test('a lock held by a live process is waited for and then given up: nothing is written', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    ok(updateBoard(main, note('one')))
    writeFileSync(files.boardLock, process.pid + ':live')
    const before = text(files.board)
    const started = Date.now()
    const r = updateBoard(main, note('two'), { lockWaitMs: 300 })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.why).toBe('busy')
    expect(Date.now() - started).toBeGreaterThanOrEqual(250)
    expect(text(files.board)).toBe(before)
    expect(text(files.boardLock)).toBe(process.pid + ':live')
  })

  test('a write that finds the rev moved under it, as a writer that broke the rules would make it, is made again on what is there', () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    ok(updateBoard(main, note('base')))
    let calls = 0
    const r = ok(updateBoard(main, b => {
      calls++
      if (calls === 1) {
        const rogue = board.say(b, { at: 2, from: null, to: 'all', kind: 'note', body: 'rogue' })
        if (!rogue.ok) throw new Error(rogue.error)
        writeFileSync(files.board, JSON.stringify(sealed(rogue.board)))
      }
      return board.say(b.rev === 1 ? b : readBoardStore(main).state === 'ok' ? (readBoardStore(main) as { value: board.Board }).value : b, { at: 3, from: null, to: 'all', kind: 'note', body: 'mine' })
    }))
    expect(calls).toBe(2)
    expect(bodies(r.board)).toEqual(['base', 'rogue', 'mine'])
    expect(r.board.rev).toBe(3)
  })
})

describe('processes writing at once', () => {
  test('lose no write, and the rev rises by one for each', async () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    const WRITERS = 4
    const EACH = 25
    const script = (who: number) => `
      import { updateBoard } from ${JSON.stringify(join(import.meta.dirname, 'board-store.ts'))}
      import { say } from ${JSON.stringify(join(import.meta.dirname, '..', 'core', 'fleet', 'board.ts'))}
      for (let i = 0; i < ${EACH}; i++) {
        const r = updateBoard(${JSON.stringify(main)}, b => say(b, { at: 1, from: null, to: 'all', kind: 'note', body: '${who}:' + i }))
        if (!r.ok) { console.error(r.error); process.exit(1) }
      }`
    const runs = Array.from({ length: WRITERS }, (_, who) => new Promise<number>(resolve => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script(who)], { stdio: ['ignore', 'ignore', 'inherit'] })
      child.on('exit', code => resolve(code ?? -1))
    }))
    expect(await Promise.all(runs)).toEqual(Array(WRITERS).fill(0))
    const seen = readBoardStore(main)
    expect(seen.state).toBe('ok')
    if (seen.state !== 'ok') return
    expect(seen.value.rev).toBe(WRITERS * EACH)
    expect(seen.value.messages.length).toBe(WRITERS * EACH)
    expect(new Set(seen.value.messages.map(m => m.id)).size).toBe(WRITERS * EACH)
    for (let who = 0; who < WRITERS; who++) expect(bodies(seen.value).filter(b => b.startsWith(who + ':'))).toEqual(Array.from({ length: EACH }, (_, i) => who + ':' + i))
    expect(JSON.parse(text(files.boardPrev)).rev).toBe(WRITERS * EACH - 1)
    expect(readdirSync(files.boardDir).sort()).toEqual(['board.json', 'board.json.prev'])
    expect(statSync(files.board).size).toBeGreaterThan(0)
    rmSync(files.boardDir, { recursive: true, force: true })
  })
})

describe('processes claiming at once', () => {
  test('exactly one of two agents gets the open task, and the board reads ok', async () => {
    const { main } = repo()
    const files = boardFilesOf(main)!
    const info = (role: string) => ({ host: 'claude', template: null, role, provider: 'anthropic', pane: null, session: null, worktree: main, branch: null, capabilities: [], parent: null })
    ok(updateBoard(main, b => board.heartbeat(b, { at: 1, agent: 'a-claude-1', info: info('implementer') })))
    ok(updateBoard(main, b => board.heartbeat(b, { at: 1, agent: 'a-claude-2', info: info('implementer') })))
    const made = ok(updateBoard(main, b => board.delegate(b, { at: 2, from: null, title: 't', brief: 'b', role: 'implementer', files: ['x.ts'] })))
    const task = (made as unknown as { id: string }).id
    const script = (agent: string) => `
      import { updateBoard } from ${JSON.stringify(join(import.meta.dirname, 'board-store.ts'))}
      import { claim } from ${JSON.stringify(join(import.meta.dirname, '..', 'core', 'fleet', 'board.ts'))}
      let won = 0
      for (let i = 0; i < 20; i++) {
        const r = updateBoard(${JSON.stringify(main)}, b => claim(b, { at: 3 + i, agent: '${agent}', task: '${task}' }))
        if (r.ok) won++
      }
      console.log(won)`
    const runs = ['a-claude-1', 'a-claude-2'].map(who => new Promise<{ code: number; won: number }>(resolve => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script(who)], { stdio: ['ignore', 'pipe', 'inherit'] })
      let out = ''
      child.stdout.on('data', d => { out += d })
      child.on('exit', code => resolve({ code: code ?? -1, won: Number(out.trim()) }))
    }))
    const done = await Promise.all(runs)
    expect(done.map(d => d.code)).toEqual([0, 0])
    expect(done.map(d => d.won).sort()).toEqual([0, 1])
    const seen = readBoardStore(main)
    expect(seen.state).toBe('ok')
    if (seen.state !== 'ok') return
    expect(seen.value.tasks[task]!.state).toBe('claimed')
    expect(seen.value.claims.length).toBe(1)
    expect(board.invariants(seen.value)).toEqual([])
    rmSync(files.boardDir, { recursive: true, force: true })
  })
})
