import { describe, expect, test } from 'claude-code/testing'

import { AGENT_HOSTS, cacheTtlOf, DEFAULT_HOST, FEED_HOSTS, hostOfApp, hostOfMcpKey, PROVIDERS, providerOfCommand, SEND_HOSTS } from '../core/pacing/hosts.ts'

// What the code used to test by a host's name, and the lists of hosts it kept, are the registry's (the audit's refactor): a row says them, and a test of each holds the answers the
// branches gave.
describe('the facts the host registry holds in place of a branch on a name', () => {
  test('the lists of hosts are the table\'s, in the order the adapters have always named them', () => {
    expect([...FEED_HOSTS]).toEqual(['claude', 'codex', 'pi', 'antigravity', 'hermes'])
    expect([...PROVIDERS]).toEqual(['claude', 'codex', 'antigravity'])
    expect([...AGENT_HOSTS]).toEqual(['claude', 'codex', 'pi', 'acp', 'hermes'])
    expect([...SEND_HOSTS]).toEqual(['claude', 'codex'])
    expect(DEFAULT_HOST).toBe('claude')
  })

  test('the host an agent\'s pane names: an alias is its host, any other app is itself', () => {
    expect(['claude-code', 'claude', 'codex', 'agent-x'].map(hostOfApp)).toEqual(['claude', 'claude', 'codex', 'agent-x'])
  })

  test('how long a provider keeps a prompt cached: five minutes for Claude, an hour for any other', () => {
    expect(['claude', 'codex', 'antigravity', 'mcp'].map(cacheTtlOf)).toEqual(['5m', '1h', '1h', '1h'])
  })

  test('the host an MCP session\'s key names: codex and hermes by the key, ACP by its prefix, else mcp', () => {
    expect(['codex', 'hermes', 'claude', 'pi', 'acp-fast', 'acp-', 'mcp', ''].map(hostOfMcpKey)).toEqual(['codex', 'hermes', 'mcp', 'mcp', 'acp', 'acp', 'mcp', 'mcp'])
  })

  test('the provider an agent\'s command names: agy is Antigravity, a name with codex in it is Codex, any other is none', () => {
    expect(['agy', 'codex', 'codex-acp', 'mycodex', 'claude', 'agy2', ''].map(providerOfCommand)).toEqual(['antigravity', 'codex', 'codex', 'codex', null, null, null])
  })
})
