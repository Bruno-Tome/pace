import { describe, expect, test } from 'claude-code/testing'

import { keysFile, planFeedFile, stateFile, viewFile } from '../hooks/files.ts'

describe('the files pace writes for a session', () => {
  const each = [stateFile, viewFile, keysFile, planFeedFile]

  test('keep to ~/.claude whatever the session id holds: a path in an id is made plain', () => {
    for (const file of each) {
      const name = file('../../.ssh/x')
      expect(name.startsWith('.claude/pace-')).toBe(true)
      expect(name.slice('.claude/'.length)).not.toContain('/')
      expect(name).not.toContain('..')
    }
  })

  test('an id Claude Code gives (letters, digits, hyphens) is the name as it was', () => {
    expect(stateFile('0b2f4c1e-9a77-4c0e-8e7d-5d1f2a3b4c5d')).toBe('.claude/pace-state-0b2f4c1e-9a77-4c0e-8e7d-5d1f2a3b4c5d.json')
  })
})
