// A program of pace's run as in a terminal, for the Node tests: its output read as frames (each starts by homing the cursor), its keys and clicks sent by the
// test, and what must happen waited for up to a generous limit so a loaded machine slows a test and never fails it. Ended by `stop`, or by a limit of its own
// (a child left running is no one's to find later). Node-only: a *.node-test.ts imports it.

import { spawn } from 'node:child_process'

const plain = (s: string) => s.replace(/\x1b\[[0-9;?<]*[a-zA-Z]/g, '')

/** `script` started with `env` as a terminal would start it */
export function live(script: string, env: Record<string, string>, args: string[] = []) {
  const child = spawn(process.execPath, [script, ...args], { env })
  const guard = setTimeout(() => child.kill(), 90_000)
  let text = ''
  let exited = false
  child.stdout.on('data', d => { text += d })
  child.on('exit', () => { exited = true })
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  /** Frames drawn so far */
  const frames = () => text.split('\x1b[H').length - 1
  /** The last frame as the screen shows it, a line each */
  const last = () => plain(text.split('\x1b[H').at(-1) ?? '').split('\n')
  /** Waits (at most fifteen seconds) until `done` holds */
  const until = async (done: () => boolean) => { for (let t = 0; t < 300 && !done(); t++) await sleep(50) }
  /** Keys or a click sent, and the next frame waited for */
  const send = async (keys: string) => {
    const before = frames()
    child.stdin.write(keys)
    await until(() => frames() > before)
  }
  /** Keys sent with no frame waited for: for what should change nothing */
  const write = (keys: string) => { child.stdin.write(keys) }
  return {
    frames, last, until, send, write, sleep,
    text: () => text,
    exited: () => exited,
    stop: () => { clearTimeout(guard); child.kill() },
  }
}
