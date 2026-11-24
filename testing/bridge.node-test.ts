// The helper that runs a bridge in the Node tests waits for the output a test expects, not for a fixed time. Run by Node: `node --test testing/bridge.node-test.ts`.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'
import { runBridge } from './bridge.ts'

/** A program that answers each line it is sent, but only after `delay` ms, and ends when its input does: a bridge on a loaded machine */
function slowBridge(delay: number): string {
  const file = join(mkdtempSync(join(tmpdir(), 'pace-slow-bridge-')), 'bridge.js')
  writeFileSync(file, `require('node:readline').createInterface({ input: process.stdin }).on('line', line => setTimeout(() => console.log(JSON.stringify({ heard: JSON.parse(line).n })), ${delay})).on('close', () => process.exit(0))\n`)
  return file
}

describe('running a bridge in a test', () => {
  test('an event can wait for what the bridge has answered so far, so a line is sent only after the one before it was handled', async () => {
    let heardFirst = -1
    const got = await runBridge(slowBridge(300), '/tmp', [
      { n: 1 },
      async ({ until, out }) => { await until(o => o.length === 1); heardFirst = out().length },
      { n: 2 },
    ], {}, out => out.length === 2)
    expect(heardFirst).toBe(1)
    expect(got).toEqual([{ heard: 1 }, { heard: 2 }])
  })

  test('waits until the output the test expects is there, however late the bridge answers', async () => {
    const got = await runBridge(slowBridge(700), '/tmp', [{ n: 1 }, { n: 2 }], {}, out => out.length === 2)
    expect(got).toEqual([{ heard: 1 }, { heard: 2 }])
  })

  test('gives up at its limit when the output never comes, and answers what there is', async () => {
    const got = await runBridge(slowBridge(10), '/tmp', [{ n: 1 }], {}, out => out.length === 2, 400)
    expect(got).toEqual([{ heard: 1 }])
  })
})
