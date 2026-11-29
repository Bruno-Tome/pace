import { describe, expect, test } from 'claude-code/testing'

import { accountsOf, isKey } from '../core/pacing/account.ts'

// The two halves of the account code, the Node adapters' (adapters/account.ts) and the Claude mod's on the engine's $ (hooks/mod/feed.ts), read the same two files, so what is a key and
// what is an accounts file is said once, in the core.
describe('the key and the accounts file, as the core reads them', () => {
  test('a key is 64 lower-case hex digits and nothing else', () => {
    expect([isKey('0123456789abcdef'.repeat(4)), isKey('0123456789ABCDEF'.repeat(4)), isKey('0123456789abcdef'.repeat(4).slice(1)), isKey(''), isKey('0123456789abcdef'.repeat(4) + '0')]).toEqual([true, false, false, false, false])
  })

  test('what parses of an accounts file: a list of strings per provider, and nothing from a file that is not an object', () => {
    expect(accountsOf({ claude: ['a1', 'a2'], codex: 'x', pi: [1, 'c', null] })).toEqual({ claude: ['a1', 'a2'], codex: [], pi: ['c'] })
    expect([null, [], 'text', 3, undefined].map(accountsOf)).toEqual([{}, {}, {}, {}, {}])
  })
})
