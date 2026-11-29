import { describe, expect, test } from 'claude-code/testing'

import { agentNameOf, askFlags, feedHasPane, HOSTS, hasSubLadder, hookModeOf, hostModeOf, loosening, modeOfSession, needsCsrfToken, ownsFeed, providerOfHost, readsTranscriptMode } from '../core/pacing/hosts.ts'

describe('the host registry', () => {
  test('every host is a row, and a host that is none is read as having nothing', () => {
    expect(Object.keys(HOSTS).sort()).toEqual(['acp', 'antigravity', 'claude', 'codex', 'hermes', 'pi'])
    expect(hostModeOf('mcp', 'never')).toBe('unknown')
    expect(loosening('mcp', ['--yolo'])).toBeNull()
    expect(askFlags('mcp', [])).toBeNull()
  })

  test('a permission setting reads in the host\'s own words', () => {
    expect([hostModeOf('claude', 'bypassPermissions'), hostModeOf('claude', 'plan'), hostModeOf('claude', 'never')]).toEqual(['auto', 'ask', 'unknown'])
    expect([hostModeOf('codex', 'never'), hostModeOf('codex', 'on-request'), hostModeOf('codex', 'plan')]).toEqual(['auto', 'ask', 'unknown'])
    expect([hostModeOf('pi', 'never'), hostModeOf('acp', 'auto')]).toEqual(['unknown', 'unknown'])
  })

  test('Codex\'s hook speaks Claude\'s words, and no other host\'s hook is read', () => {
    expect(hookModeOf('codex', 'bypassPermissions')).toBe('auto')
    expect(hookModeOf('codex', 'default')).toBe('ask')
    expect(hookModeOf('claude', 'bypassPermissions')).toBe('unknown')
    expect(modeOfSession('codex', 'default', 'never')).toBe('ask')
    expect(modeOfSession('codex', undefined, 'never')).toBe('auto')
    expect(modeOfSession('claude', 'bypassPermissions', 'plan')).toBe('ask')
  })

  test('an argv that runs without asking is found, and one that asks is held to it', () => {
    expect(loosening('claude', ['claude', '--dangerously-skip-permissions'])).toBe('--dangerously-skip-permissions')
    expect(loosening('claude', ['claude', '--permission-mode=acceptEdits'])).toBe('--permission-mode=acceptEdits')
    expect(loosening('codex', ['codex', '-c', 'approval_policy="never"'])).toBe('-c approval_policy="never"')
    expect(loosening('codex', ['codex', '-a', 'on-request'])).toBeNull()
    expect(askFlags('claude', ['claude'])).toEqual(['--permission-mode', 'default'])
    expect(askFlags('claude', ['claude', '--permission-mode', 'plan'])).toEqual([])
    expect(askFlags('codex', ['codex'])).toEqual(['--ask-for-approval', 'on-request'])
    expect(askFlags('pi', ['pi'])).toBeNull()
  })

  test('gear goes on the command line in the host\'s flags, and ACP and Hermes take no first prompt', () => {
    expect(HOSTS.claude!.gear('opus', 'high')).toEqual(['--model', 'opus', '--effort', 'high'])
    expect(HOSTS.codex!.gear('gpt', 'high')).toEqual(['-m', 'gpt', '-c', 'model_reasoning_effort="high"'])
    expect(HOSTS.pi!.gear('m', 'high')).toEqual(['--model', 'm'])
    expect(HOSTS.claude!.gear(null, null)).toEqual([])
    expect(['claude', 'codex', 'pi'].map(h => HOSTS[h]!.firstPrompt)).toEqual([true, true, true])
    expect(['acp', 'hermes'].map(h => HOSTS[h]!.firstPrompt)).toEqual([false, false])
  })

  test('what the adapters tested by name is a fact of a row', () => {
    expect([providerOfHost('claude'), providerOfHost('codex'), providerOfHost('antigravity'), providerOfHost('pi'), providerOfHost('mcp')]).toEqual(['claude', 'codex', 'antigravity', null, null])
    expect([hasSubLadder('claude'), hasSubLadder('codex')]).toEqual([true, false])
    expect([feedHasPane('codex'), feedHasPane('claude')]).toEqual([true, false])
    expect([readsTranscriptMode('claude'), readsTranscriptMode('codex')]).toEqual([true, false])
    expect([needsCsrfToken('antigravity'), needsCsrfToken('claude')]).toEqual([true, false])
    expect([agentNameOf('antigravity'), agentNameOf('hermes')]).toEqual(['Antigravity', 'this hermes agent'])
    expect([ownsFeed('codex', { host: 'codex' }), ownsFeed('codex', { host: 'pi' })]).toEqual([true, false])
  })
})
