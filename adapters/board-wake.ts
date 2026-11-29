// The idle poll that wakes a session for what is on the board, for the persistent Node hosts (pi, ACP, Hermes): every so often it reads the board for the session (adapters/board-port.ts), asks core/fleet/boardtools.ts's
// `wakeOf` whether there is something to tell it, and, when the session is idle, tells it once. A session that is busy is told when it is idle, not before: the message waits on the board, unread, and nothing is lost.
// Pure of any host: the host says whether its session is idle and how it is spoken to.

import { boardtools } from '../core/api.ts'
import { boardWatch, type Session } from './board-port.ts'

export type BoardWake = {
  who: Session
  cwd: string
  /** Whether the session can be spoken to now: no turn is under way */
  idle(): boolean
  /** Speaks to the session: a prompt, once the turn is over */
  wake(text: string): unknown
  /** Tells the person that an agent asked them something, at once whatever the session is doing (a toast): once for the questions open, and again for a new one */
  ask?(text: string): unknown
  /** How often the board is read, in ms (15 s) */
  every?: number
}

/** Starts the poll; `check` reads the board now (a host calls it as a turn ends) and says whether it woke the session; `stop` ends the poll for good */
export function startBoardWake(o: BoardWake): { check(): Promise<boolean>; stop(): void } {
  let told = ''
  let toldAsk = ''
  let stopped = false
  let reading = false
  const read = boardWatch(o.who, o.cwd)
  const check = async (): Promise<boolean> => {
    if (stopped || reading) return false
    reading = true
    try {
      const board = read()
      if (o.ask) {
        const a = boardtools.askOf(board, toldAsk)
        // A toast that fails is given again at the next check, and does not hold the wake back
        try {
          if (a.text !== null) await o.ask(a.text)
          toldAsk = a.told
        } catch { /* the toast is given again at the next check */ }
      }
      const r = boardtools.wakeOf(board, told)
      if (r.text === null) { told = r.told; return false }
      // Not told while the session is busy: it is told when it is idle, and what it was not told is still unread
      if (!o.idle()) return false
      // A wake that fails told nothing: the same messages are told again at the next check
      await o.wake(r.text)
      told = r.told
      return true
    } catch {
      return false
    } finally {
      reading = false
    }
  }
  const timer = setInterval(() => { void check() }, o.every ?? 15_000)
  // The host's own loop holds the process, not this timer
  timer.unref()
  return { check, stop: () => { stopped = true; clearInterval(timer) } }
}
