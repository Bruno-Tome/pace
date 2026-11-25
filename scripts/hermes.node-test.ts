// The Hermes installer, in a scratch home with a fake `hermes` on the PATH. Run by Node.

import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'

const SCRIPT = join(import.meta.dirname, 'hermes.ts')

function home() {
  const dir = mkdtempSync(join(tmpdir(), 'pace-hermes-install-'))
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin', 'hermes'), `#!/bin/sh\necho "$*" >> "${dir}/hermes.log"\n`)
  chmodSync(join(dir, 'bin', 'hermes'), 0o755)
  return dir
}

const install = (dir: string) => spawnSync(process.execPath, [SCRIPT, 'install'], { env: { ...process.env, HOME: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` }, encoding: 'utf8' })

describe('installing pace in Hermes', () => {
  test('puts the plugin in ~/.hermes/plugins/pace, pointed at this repo\'s bridge with the node that installed it, and enables it', () => {
    const dir = home()
    const r = install(dir)
    expect(r.status).toBe(0)
    const plugin = join(dir, '.hermes/plugins/pace')
    expect(existsSync(join(plugin, '__init__.py'))).toBe(true)
    expect(existsSync(join(plugin, 'plugin.yaml'))).toBe(true)
    expect(JSON.parse(readFileSync(join(plugin, 'pace.json'), 'utf8'))).toEqual({ node: process.execPath, bridge: join(import.meta.dirname, '../bin/pace-hermes.ts') })
    expect(readFileSync(join(dir, 'hermes.log'), 'utf8').trim()).toBe('plugins enable pace')
  })

  test('prints the mcp_servers lines that give Hermes pace\'s tools, and never writes its config', () => {
    const dir = home()
    const r = install(dir)
    expect(r.stdout).toContain('mcp_servers:')
    expect(r.stdout).toContain('pace:')
    expect(r.stdout).toContain(join(import.meta.dirname, '../bin/pace-mcp.ts'))
    expect(r.stdout).toContain('PACE_MCP_KEY: hermes')
    expect(existsSync(join(dir, '.hermes/config.yaml'))).toBe(false)
  })

  test('prints the entry so that Hermes hands the server its pane and its tmux server, which it does not do of its own', () => {
    const r = install(home())
    // Hermes starts an MCP server with HOME, PATH and a few more and the entry's own env, and expands ${VAR} in an entry's env: without these the agent is on the board with no pane, and a spawn opens its window in the default tmux server
    expect(r.stdout).toContain('TMUX_PANE: "${TMUX_PANE}"')
    expect(r.stdout).toContain('TMUX: "${TMUX}"')
  })

  test('installs again over itself', () => {
    const dir = home()
    install(dir)
    expect(install(dir).status).toBe(0)
  })
})
