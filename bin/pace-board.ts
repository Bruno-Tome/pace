#!/usr/bin/env node
// A board tool for Claude Code (ADR 0031). Its engine cannot lock or rename a file, so a call that writes the board is answered here: stdin holds one JSON
// object {name, input, agentId?, who: {host, provider, session, pane}, cwd}, stdout one line {ok, text} (adapters/board-port.ts answers it). A call that cannot
// be read is refused with exit 1; every answer says nothing was changed when it did not change the board.

import { readFileSync } from 'node:fs'

import { boardCallOf, type ToolResult } from '../core/api.ts'
import type { HostMode } from '../core/spawn.ts'
import { answerBoardSpawn, callBoard, tellBoard, type Session } from '../adapters/board-port.ts'
import { nodeReapPort } from '../adapters/reap.ts'

const refuse = (why: string): never => {
  process.stdout.write(JSON.stringify({ ok: false, text: why + ' Nothing was changed.' } satisfies ToolResult) + '\n')
  process.exit(1)
}
const isText = (v: unknown, orNull = false): v is string => typeof v === 'string' || (orNull && v === null)

let given: Record<string, unknown>
try {
  given = JSON.parse(readFileSync(0, 'utf8'))
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Error('not an object')
} catch {
  refuse('The board call was not JSON.')
  throw new Error('unreachable')
}
const user = given.user as Record<string, unknown> | undefined
if (user !== undefined) {
  if (!isText(given.cwd) || !user || typeof user !== 'object' || (user.kind !== 'tell' && user.kind !== 'assign' && user.kind !== 'approve' && user.kind !== 'deny')) refuse("The person's words lack their kind, who they are for, their text or the folder.")
  else if (user.kind === 'approve' || user.kind === 'deny') {
    if (typeof user.spawn !== 'string' || !user.spawn) refuse("The person's answer lacks the spawn it is for.")
    const text = await answerBoardSpawn({ kind: user.kind, spawn: user.spawn as string }, given.cwd as string)
    process.stdout.write(JSON.stringify({ ok: /^(Approved|Denied) /.test(text), text }) + '\n')
    process.exit(0)
  } else if (!isText(user.to) || !isText(user.body)) refuse("The person's words lack their kind, who they are for, their text or the folder.")
  const text = await tellBoard({ kind: user.kind as 'tell' | 'assign', to: user.to as string, body: user.body as string }, given.cwd as string)
  // tellBoard answers in words; what it made starts with what it did, and a refusal is the board's own words
  process.stdout.write(JSON.stringify({ ok: /^(Said to|Answered|Handed) /.test(text), text }) + '\n')
  process.exit(0)
}
const who = given.who as Record<string, unknown> | undefined
if (!isText(given.name) || !isText(given.cwd) || !who || typeof who !== 'object' || !isText(who.host) || !isText(who.provider) || !isText(who.session, true) || !isText(who.pane, true)) {
  refuse('The board call lacks its name, its folder or who calls.')
}
const mode = given.mode
if (mode !== undefined && mode !== 'auto' && mode !== 'ask' && mode !== 'unknown') refuse('The mode of the harness is auto, ask or unknown.')
const read = boardCallOf(given.name as string, given.input ?? {}, typeof given.agentId === 'string' ? given.agentId : undefined)
if (!('call' in read)) refuse(read.result.text.replace(/ Nothing was changed\.$/, ''))
else {
  const out = await callBoard(read.call, who as Session, given.cwd as string, Date.now(), { ...(mode ? { mode: mode as HostMode } : {}), reap: nodeReapPort() })
  process.stdout.write(JSON.stringify({ ok: out.ok, text: out.text }) + '\n')
}
