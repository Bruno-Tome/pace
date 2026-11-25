// The permission mode of a Claude Code session, read from its transcript: the tool call and the events the plugin gets carry none (the live trial of 2026-11-25).
// Run by Node: `node --test adapters/claude-mode.node-test.ts`.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { permissionModeOf, transcriptModeOf } from './claude-mode.ts'

const line = (o: object) => JSON.stringify(o)
const MODE = (permissionMode: string) => line({ type: 'permission-mode', permissionMode, sessionId: 's1' })
const USER = (permissionMode: string) => line({ type: 'user', permissionMode, message: { role: 'user', content: 'go' } })
const WORK = line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } })

describe('the permission mode in the tail of a transcript', () => {
  test('is the last one an entry carries: the entry that sets it and the prompt that runs under it', () => {
    expect(permissionModeOf([MODE('auto'), USER('auto'), WORK, MODE('acceptEdits'), WORK].join('\n'))).toBe('acceptEdits')
    expect(permissionModeOf([MODE('default'), WORK, USER('bypassPermissions'), WORK].join('\n'))).toBe('bypassPermissions')
  })

  test('is none where no entry carries one', () => {
    expect(permissionModeOf('')).toBeUndefined()
    expect(permissionModeOf([WORK, WORK].join('\n'))).toBeUndefined()
  })

  test('skips a line the tail cut in two and one that is not JSON, and keeps the entries around them', () => {
    const cut = MODE('auto').slice(8)
    expect(permissionModeOf([cut, MODE('default'), WORK].join('\n'))).toBe('default')
    expect(permissionModeOf([cut, WORK].join('\n'))).toBeUndefined()
    expect(permissionModeOf([MODE('plan'), 'not json {', WORK].join('\n'))).toBe('plan')
  })

  test('is what an entry says of itself, not what any text in the transcript says of a mode', () => {
    const quoted = line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '"permissionMode":"auto" is what the entry says' }] } })
    expect(permissionModeOf([MODE('acceptEdits'), quoted].join('\n'))).toBe('acceptEdits')
    expect(permissionModeOf(quoted)).toBeUndefined()
  })

  test('is the main conversation\'s: an entry of a subagent\'s side, and a value that is no word, do not count', () => {
    const side = line({ type: 'user', isSidechain: true, permissionMode: 'bypassPermissions', message: { role: 'user', content: 'x' } })
    expect(permissionModeOf([MODE('acceptEdits'), side].join('\n'))).toBe('acceptEdits')
    expect(permissionModeOf([MODE('acceptEdits'), line({ type: 'permission-mode', permissionMode: 7 }), line({ type: 'permission-mode', permissionMode: '' })].join('\n'))).toBe('acceptEdits')
  })
})

describe('the permission mode of a session, from where Claude Code keeps its transcript', () => {
  const claude = () => realpathSync(mkdtempSync(join(tmpdir(), 'pace-claude-')))
  const keep = (dir: string, folder: string, session: string, text: string) => {
    mkdirSync(join(dir, 'projects', folder), { recursive: true })
    writeFileSync(join(dir, 'projects', folder, session + '.jsonl'), text)
  }

  test('is read from <folder with each character that is not a letter or a digit as ->/<session>.jsonl', () => {
    const dir = claude()
    keep(dir, '-work-my-app-v1-2', 's1', [MODE('auto'), WORK].join('\n') + '\n')
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/work/my_app/v1.2', session: 's1' })).toBe('auto')
  })

  test('is the last of a long transcript, which is read from its end: what is past the tail is not read', () => {
    const dir = claude()
    const filler = Array.from({ length: 400 }, () => WORK).join('\n')
    keep(dir, '-w', 's1', [MODE('auto'), filler, MODE('acceptEdits'), WORK].join('\n') + '\n')
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/w', session: 's1' })).toBe('acceptEdits')
    // A mode set long before the tail starts is not known: the caller treats none as a harness that cannot say
    keep(dir, '-w', 's2', [MODE('auto'), filler].join('\n') + '\n')
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/w', session: 's2', maxBytes: 2000 })).toBeUndefined()
  })

  test('is looked for by session in every folder when the one the folder names has none', () => {
    const dir = claude()
    keep(dir, '-somewhere-else', 's1', MODE('plan') + '\n')
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/w', session: 's1' })).toBe('plan')
  })

  test('is none for a session that has no transcript, no session, or a transcript that says nothing', () => {
    const dir = claude()
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/w', session: 's1' })).toBeUndefined()
    expect(transcriptModeOf({ claudeDir: join(dir, 'nowhere'), cwd: '/w', session: 's1' })).toBeUndefined()
    keep(dir, '-w', 's1', WORK + '\n')
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/w', session: 's1' })).toBeUndefined()
    expect(transcriptModeOf({ claudeDir: dir, cwd: '/w', session: '../s1' })).toBeUndefined()
  })
})
