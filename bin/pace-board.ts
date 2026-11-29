#!/usr/bin/env node
// A board tool for Claude Code (ADR 0031). Its engine cannot lock or rename a file, so a call that writes the board is answered here: stdin holds one JSON
// object {name, input, agentId?, who: {host, provider, session, pane}, cwd}, stdout one line {ok, text} (adapters/board-port.ts answers it). A call that cannot
// be read is refused with exit 1; every answer says nothing was changed when it did not change the board.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { boardCallOf, type ToolResult, readsTranscriptMode } from '../core/api.ts'
import { hostModeOf, type HostMode } from '../core/spawn.ts'
import { transcriptModeOf } from '../adapters/claude-mode.ts'
import { answerBoardSpawn, assignBoard, callBoard, closeBoard, tellBoard, type Session } from '../adapters/board-port.ts'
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
/** Claude Code's tool call carries no mode (the live trial), so every spawn from it would wait for the person, in auto too: its session's transcript says the mode it is under */
const claudeModeOf = (mode: HostMode | undefined, caller: Session, cwd: string): HostMode | undefined => {
  if ((mode === undefined || mode === 'unknown') && readsTranscriptMode(caller.host) && typeof caller.session === 'string') {
    const said = hostModeOf('claude', transcriptModeOf({ claudeDir: process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), cwd, session: caller.session }))
    if (said !== 'unknown') return said
  }
  return mode
}
const assign = given.assign as Record<string, unknown> | undefined
if (assign !== undefined) {
  // A plan step for the fleet, from the run of a host that cannot lock the board (adapters/board-port.ts's assignBoard): the answer says what came of it, in assigned
  if (!isText(given.cwd) || !who || typeof who !== 'object' || !isText(who.host) || !isText(who.provider) || !isText(who.session, true) || !isText(who.pane, true)) refuse('The plan step lacks its folder or who asks.')
  if (!assign || typeof assign !== 'object' || !['plan', 'id', 'title', 'brief', 'use'].every(k => isText(assign[k]))) refuse('The plan step lacks its plan, id, title, brief or template.')
  const mode = given.mode
  if (mode !== undefined && mode !== 'auto' && mode !== 'ask' && mode !== 'unknown') refuse('The mode of the harness is auto, ask or unknown.')
  const harness = claudeModeOf(mode as HostMode | undefined, who as Session, given.cwd as string)
  const step = assign as { plan: string; id: string; title: string; brief: string; use: string }
  const assigned = await assignBoard(step, who as Session, given.cwd as string, Date.now(), { ...(harness ? { mode: harness } : {}), reap: nodeReapPort() })
  const text = 'refused' in assigned ? 'The plan step could not go to the fleet: ' + assigned.refused + '. Nothing was changed.' : assigned.spawn !== undefined ? 'The plan step is the task ' + assigned.task + ', and waits for the person to approve ' + assigned.spawn + '.' : 'The plan step is the task ' + assigned.task + '.'
  process.stdout.write(JSON.stringify({ ok: !('refused' in assigned), text, assigned }) + '\n')
  process.exit(0)
}
const close = given.close as Record<string, unknown> | undefined
if (close !== undefined) {
  // The task a plan step went as is done, its check having passed (adapters/board-port.ts's closeBoard): the session that delegated it closes it
  if (!isText(given.cwd) || !who || typeof who !== 'object' || !isText(who.host) || !isText(who.provider) || !isText(who.session, true) || !isText(who.pane, true)) refuse('The close lacks its folder or who closes.')
  if (!close || typeof close !== 'object' || !isText(close.task)) refuse('The close lacks its task.')
  const task = close.task as string
  const closed = await closeBoard(task, who as Session, given.cwd as string)
  process.stdout.write(JSON.stringify({ ok: closed.ok, text: closed.ok ? 'The task ' + task + ' is done.' : 'The task ' + task + ' could not be closed: ' + closed.why + '. Nothing was changed.' }) + '\n')
  process.exit(0)
}
if (!isText(given.name) || !isText(given.cwd) || !who || typeof who !== 'object' || !isText(who.host) || !isText(who.provider) || !isText(who.session, true) || !isText(who.pane, true)) {
  refuse('The board call lacks its name, its folder or who calls.')
}
const mode = given.mode
if (mode !== undefined && mode !== 'auto' && mode !== 'ask' && mode !== 'unknown') refuse('The mode of the harness is auto, ask or unknown.')
const read = boardCallOf(given.name as string, given.input ?? {}, typeof given.agentId === 'string' ? given.agentId : undefined)
if (!('call' in read)) refuse(read.result.text.replace(/ Nothing was changed\.$/, ''))
else {
  const caller = who as Session
  const harness = given.name === 'pace_spawn' ? claudeModeOf(mode as HostMode | undefined, caller, given.cwd as string) : (mode as HostMode | undefined)
  const out = await callBoard(read.call, caller, given.cwd as string, Date.now(), { ...(harness ? { mode: harness } : {}), reap: nodeReapPort() })
  process.stdout.write(JSON.stringify({ ok: out.ok, text: out.text }) + '\n')
}
