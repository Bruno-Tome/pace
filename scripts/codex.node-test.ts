// Installing pace's Codex commands, in a scratch home. Run by Node: `node --test scripts/codex.node-test.ts`.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'

const root = join(import.meta.dirname, '..')

describe('node scripts/codex.ts install', () => {
  test('writes the custom prompt and the pace skill into ~/.codex, the skill running this repo\'s opener', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-install-'))
    const r = spawnSync(process.execPath, [join(root, 'scripts/codex.ts'), 'install'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: home } })
    expect(r.status).toBe(0)
    expect(readFileSync(join(home, '.codex/prompts/pace.md'), 'utf8')).toContain('/pace $ARGUMENTS')
    const skill = readFileSync(join(home, '.codex/skills/pace/SKILL.md'), 'utf8')
    expect(skill).toContain('name: pace')
    expect(skill).toContain(`node ${join(root, 'adapters/codex/open.ts')}`)
    expect(skill).not.toContain('{{')
  })

  test('prints the [mcp_servers.pace] lines to add to config.toml, and never writes that file', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-install-'))
    const r = spawnSync(process.execPath, [join(root, 'scripts/codex.ts'), 'install'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: home } })
    expect(r.stdout).toContain('[mcp_servers.pace]')
    expect(r.stdout).toContain(`args = ["${join(root, 'bin/pace-mcp.ts')}"]`)
    expect(r.stdout).toContain('PACE_MCP_KEY = "codex"')
    // The harness's mode, for pace_spawn: the approval policy of config.toml, said as the cautious one that asks until the person sets theirs
    expect(r.stdout).toContain('PACE_PERMISSION = "on-request"')
    expect(r.stdout).toContain('approval_policy')
    expect(existsSync(join(home, '.codex/config.toml'))).toBe(false)
  })

  test('prints the entry so that Codex hands the server its pane and its tmux server, and lets it call the tools under approval policy never', () => {
    const home = mkdtempSync(join(tmpdir(), 'pace-codex-install-'))
    const r = spawnSync(process.execPath, [join(root, 'scripts/codex.ts'), 'install'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: home } })
    // Codex starts an MCP server with an environment of its own: without these the agent is on the board with no pane (the hook's wake looks for it by pane), and a spawn opens its window in the default tmux server
    expect(r.stdout).toContain('env_vars = ["TMUX_PANE", "TMUX"]')
    // Under approval policy never Codex rejects a tool call that needs approval, so every pace tool would fail
    expect(r.stdout).toContain('default_tools_approval_mode = "approve"')
  })
})
