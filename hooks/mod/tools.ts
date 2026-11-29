// The run tools and the board tools, and the wake poll
import type { EngineInterface as Engine } from 'claude-code'
import { isBoardTool, callOf, NO_RUN, planState, clearedBy, boardCallOf, type RunEngine, boardtools, board as boards, type BoardToolCall } from '../../core/api.ts'
import { hostModeOf, type HostMode } from '../../core/spawn.ts'
import { BOARD_FILE, PREV_SUFFIX } from '../../core/paths.ts'
import { sealedText, sealedState } from '../../core/sealedfile.ts'
import { planIO, reportedAgents, runnerOf, storedAutoOf } from './runhost.ts'
import { terminalOf } from './feed.ts'
import { MIN } from './state.ts'
import { nodeOf } from './panes.ts'
import { feedSt, runhostSt, toolsSt } from './state.ts'

/** What one of the seven tools answers the model: the contract's refusals, the run's own, or the machine's answer to the call (core/tools.ts, core/run.ts) */
export async function paceTool($: Engine, name: string, e: Record<string, unknown>): Promise<{ result: string } | { deny: string }> {
  // The board is the repo's: a board call works with no run on
  if (isBoardTool(name)) return boardTool($, name, e)
  const { tool: _tool, tool_use_id: _id, consent: _consent, agentId, ...input } = e
  const read = callOf(name, input, typeof agentId === 'string' ? agentId : undefined)
  if ('result' in read) return { deny: read.result.text }
  const auto = await storedAutoOf($)
  if (!auto) return { deny: NO_RUN.text }
  const now = await planState(planIO($), auto.plan)
  const r = await runnerOf($)
  const effects = await r.dispatch({ at: await $.clock.now(), kind: 'tool', call: read.call, steps: now.steps, revision: now.revision, ticks: now.ticks, ...(now.refused ? { refused: now.refused } : {}) })
  // A subagent that reported before the wait was set has nothing more to say
  const set = r.state().wait
  if (read.call.tool === 'pace_wait' && set) {
    for (const [index, item] of set.items.entries()) if (item.kind === 'subagent' && reportedAgents.has(item.agent)) await r.dispatch({ at: await $.clock.now(), kind: 'wait.item', id: set.id, index, text: clearedBy(item, { kind: 'subagent', agent: item.agent })! })
  }
  const answer = effects.find(x => x.kind === 'answer')
  if (!answer || answer.kind !== 'answer') return { result: '' }
  return answer.result.ok ? { result: answer.result.text } : { deny: answer.result.text }
}

/** What a board tool answers the model, a refusal saying nothing was changed (the board's own refusals say it, core/boardtools.ts) */
export const refusedBoard = (words: string): { ok: boolean; text: string } => ({ ok: false, text: words + ' Nothing was changed.' })

/**
 * One of the board's seven tools (ADR 0031), answered with or without a run, for the main conversation only. The board is the repo's, kept in its git
 * common directory: a read (pace_board) is made here from the file, a write by bin/pace-board.ts, since the engine can neither lock nor rename a file.
 */
export async function boardTool($: Engine, name: string, e: Record<string, unknown>): Promise<{ result: string } | { deny: string }> {
  // The permission mode the call came in is the harness's own word on whether it asks: told to the bin as the mode, and not an argument of the tool
  const { tool: _tool, tool_use_id: _id, consent: _consent, agentId, permission_mode: permission, permissionMode: camel, ...input } = e
  const mode = hostModeOf('claude', typeof permission === 'string' ? permission : typeof camel === 'string' ? camel : undefined)
  const read = boardCallOf(name, input, typeof agentId === 'string' ? agentId : undefined)
  if ('result' in read) return { deny: read.result.text }
  const who = { host: 'claude', provider: 'claude', session: await $.session.id().catch(() => null), pane: (await terminalOf($)) ?? null }
  const answer = !runhostSt.cwd ? refusedBoard("The session's folder is not known, and the board is the repo's.") : read.call.tool === 'pace_board' ? await boardRead($, read.call, who) : await boardWrite($, name, input, who, mode)
  return answer.ok ? { result: answer.text } : { deny: answer.text }
}

export type BoardCaller = { host: string; provider: string; session: string | null; pane: string | null }

export async function boardReading($: Engine): Promise<Awaited<ReturnType<NonNullable<RunEngine['board']>>>> {
  try {
    if (!runhostSt.cwd) return null
    const git = async (...args: string[]) => {
      const r = await $.process.run(['git', '-C', runhostSt.cwd, ...args]).catch(() => null)
      return r?.exitCode === 0 ? r.stdout.trim() : ''
    }
    if (!toolsSt.boardAt) {
      if (Date.now() < toolsSt.noRepoUntil) return null
      const dir = await git('rev-parse', '--path-format=absolute', '--git-common-dir')
      if (!dir) { toolsSt.noRepoUntil = Date.now() + 5 * MIN; return null }
      toolsSt.boardAt = { dir, worktree: (await git('rev-parse', '--show-toplevel')) || runhostSt.cwd }
    }
    const { dir, worktree } = toolsSt.boardAt
    // A session id that was not there at the first poll is asked again, not kept as none
    if (!toolsSt.boardSession) toolsSt.boardSession = await $.session.id().catch(() => null)
    const who = { host: 'claude', session: toolsSt.boardSession, pane: (await terminalOf($)) ?? null, worktree }
    const io = { read: (p: string) => $.fs.read(p).catch(() => ''), exists: (p: string) => $.fs.exists(p).catch(() => false) }
    const file = `${dir}/${BOARD_FILE}`
    // Most sessions have no board, and one look says so: that is all the poll costs them. A board that was there is read at once, with no look first, and what a read gives is the same text
    // as the last one's, it is the same reading. The .prev is read only for a board that fails
    const current = toolsSt.boardKnown || (await io.exists(file)) ? await sealedText(io, file) : null
    toolsSt.boardKnown = current !== null
    if (current === null) { toolsSt.boardSeen = undefined; return boardtools.readingOf(boards.emptyBoard({ root: worktree, commonDir: dir }), who) }
    const asked = JSON.stringify(who)
    if (toolsSt.boardSeen && toolsSt.boardSeen.text === current && toolsSt.boardSeen.who === asked) return toolsSt.boardSeen.reading
    let loaded = sealedState(current, null, boards.readBoardFile)
    if (loaded.state === 'refused') loaded = sealedState(current, await sealedText(io, file + PREV_SUFFIX), boards.readBoardFile)
    if (loaded.state === 'refused') return null
    const reading = boardtools.readingOf(loaded.state === 'none' ? boards.emptyBoard({ root: worktree, commonDir: dir }) : loaded.value, who)
    toolsSt.boardSeen = { text: current, who: asked, reading }
    return reading
  } catch { return null }
}

/** A message on the board wakes the session by itself, once, when no turn is under way: the wake says who wrote and never what */
export async function wakeCheck($: Engine): Promise<void> {
  // A turn, a command or a prompt of the run on its way is what the wake waits for: the next poll, or the turn's end, asks again
  const busy = () => feedSt.working || runhostSt.inCommand || runhostSt.currentRun.sent
  if (toolsSt.waking) return
  toolsSt.waking = true
  try {
    const reading = await boardReading($)
    // What an agent asked the person is told whatever the session is doing: it is the person's to hear, not a turn's to wait for
    const q = boardtools.askOf(reading, toolsSt.askTold)
    toolsSt.askTold = q.told
    if (q.text !== null) $.ui.toast(q.text)
    if (busy()) return
    const w = boardtools.wakeOf(reading, toolsSt.wakeTold)
    if (w.text === null) { toolsSt.wakeTold = w.told; return }
    if (busy()) return
    const was = toolsSt.wakeTold
    toolsSt.wakeTold = w.told
    try { await $.prompt.submit({ text: w.text }) } catch { toolsSt.wakeTold = was }
  } catch { /* the board may be unreadable or the wake unsent; the next poll asks again */ } finally { toolsSt.waking = false }
}

/** The poll that wakes, one for the session: started where the session starts (or at its first turn, after a reload), ended with it */
export function startWake($: Engine): void {
  toolsSt.wakeTimer?.cancel()
  toolsSt.wakeTimer = $.clock.every(15_000, () => { void wakeCheck($).catch(() => {}) })
}

/** pace_board, read here: the board file and its .prev under the repo's common directory, as a sealed file is read; nothing is written */
export async function boardRead($: Engine, call: BoardToolCall, who: BoardCaller): Promise<{ ok: boolean; text: string }> {
  const git = async (...args: string[]) => {
    const r = await $.process.run(['git', '-C', runhostSt.cwd, ...args]).catch(() => null)
    return r?.exitCode === 0 ? r.stdout.trim() : ''
  }
  const dir = await git('rev-parse', '--path-format=absolute', '--git-common-dir')
  if (!dir) return refusedBoard('Not in a git repository: the board is kept in its common directory.')
  const io = { read: (p: string) => $.fs.read(p).catch(() => ''), exists: (p: string) => $.fs.exists(p).catch(() => false) }
  const file = `${dir}/${BOARD_FILE}`
  const port: boardtools.BoardPort = {
    update: () => ({ ok: false, why: 'read-only', error: 'pace_board only reads' }),
    read: async () => sealedState(await sealedText(io, file), await sealedText(io, file + PREV_SUFFIX), boards.readBoardFile),
  }
  const worktree = (await git('rev-parse', '--show-toplevel')) || runhostSt.cwd
  return boardtools.boardTool(call, { ...who, worktree, branch: (await git('symbolic-ref', '-q', '--short', 'HEAD')) || null, now: await $.clock.now() }, port)
}

/** Any other board tool, written by the Node bin: it answers the whole call (adapters/board-port.ts) as one JSON line, {ok, text} */
export async function boardWrite($: Engine, name: string, input: Record<string, unknown>, who: BoardCaller, mode: HostMode = 'unknown'): Promise<{ ok: boolean; text: string }> {
  return viaBoardBin($, { name, input, who, cwd: runhostSt.cwd, ...(mode === 'unknown' ? {} : { mode }) })
}

/** The person's say or task (/pace say, /pace task), written by the same bin as the person's: its answer is what the person is told */
export async function tellViaBin($: Engine, a: { kind: 'tell' | 'assign'; to: string; body: string }): Promise<string> {
  if (!runhostSt.cwd) return refusedBoard("The session's folder is not known, and the board is the repo's.").text
  return (await viaBoardBin($, { user: { kind: a.kind, to: a.to, body: a.body }, cwd: runhostSt.cwd })).text
}

/** The person's approval or denial of a spawn (/pace approve, /pace deny), carried out by the same bin: it starts the agent, which the engine cannot */
export async function answerViaBin($: Engine, a: { kind: 'approve' | 'deny'; spawn: string }): Promise<string> {
  if (!runhostSt.cwd) return refusedBoard("The session's folder is not known, and the board is the repo's.").text
  return (await viaBoardBin($, { user: { kind: a.kind, spawn: a.spawn }, cwd: runhostSt.cwd })).text
}

export async function viaBoardBin($: Engine, payload: Record<string, unknown>): Promise<{ ok: boolean; text: string; assigned?: boardtools.Assigned }> {
  const node = await nodeOf($)
  if (!node) return refusedBoard('The board needs Node on the PATH to write, and none was found.')
  const ran = await $.process.run([node, `${$.plugin.root}/bin/pace-board.ts`], { cwd: runhostSt.cwd, stdin: JSON.stringify(payload), timeoutMs: 15_000 }).catch((err: unknown) => ({ exitCode: null, stdout: '', stderr: err instanceof Error ? err.message : String(err) }))
  try {
    const out = JSON.parse(ran.stdout.trim().split('\n').at(-1) ?? '')
    if (typeof out?.ok === 'boolean' && typeof out.text === 'string') return { ok: out.ok, text: out.text, ...(out.assigned ? { assigned: out.assigned as boardtools.Assigned } : {}) }
  } catch { /* the bin may have printed no JSON; the failure is reported below from its stderr */ }
  const why = ran.stderr.trim().split('\n').at(-1)
  return refusedBoard(`The board's Node tool did not answer (exit ${ran.exitCode ?? 'none'}${why ? ': ' + why.slice(0, 200) : ''}).`)
}
