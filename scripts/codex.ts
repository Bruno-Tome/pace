// Installs pace's Codex commands into ~/.codex: the custom prompt `/prompts:pace` (adapters/codex/pace.md) and the
// pace skill `$pace` (adapters/codex/skill/SKILL.md), the skill pointed at this repo's opener. The hooks they rely
// on, and pace's tools as an MCP server, are in ~/.codex/config.toml, which this never writes: the README has the
// hook lines to add, and this prints the server's.
//
//   node scripts/codex.ts install

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { shellWord } from '../core/fleet/tmux.ts'

const root = join(import.meta.dirname, '..')

/** The skill with `{{PACE_ROOT}}` the repo's path, written as one word for the shell that reads the skill's command: quoted where the path holds a quote, a space or a backslash */
export const skillText = (template: string, repo: string): string => template.replaceAll('{{PACE_ROOT}}', () => shellWord(repo))

/** What to add to config.toml for pace's tools as an MCP server: the path a TOML string, whatever it holds */
export const mcpLines = (codex: string, repo: string): string =>
  `\nTo let Codex call pace's tools, add this to ${join(codex, 'config.toml')}:\n\n[mcp_servers.pace]\ncommand = "node"\nargs = [${JSON.stringify(join(repo, 'bin/pace-mcp.ts'))}]\nenv = { PACE_MCP_KEY = "codex", PACE_PERMISSION = "on-request" }\nenv_vars = ["TMUX_PANE", "TMUX"]\ndefault_tools_approval_mode = "approve"\n\nPACE_PERMISSION is the approval_policy of that file: with "never" pace_spawn starts an agent at once, with any other it asks you first (/pace approve s7, /pace deny s7). It is your word and Codex does not pass its own, so keep the two the same.\nenv_vars hands the server the pane and the tmux server Codex runs in (Codex starts it with an environment of its own): without them the agent is on the board with no pane, so a message cannot find it, and a spawn opens its window in the default tmux server.\ndefault_tools_approval_mode lets Codex call pace's tools without asking each time; under approval_policy "never" it rejects them otherwise.\n`

function install(): void {
  const codex = join(homedir(), '.codex')
  mkdirSync(join(codex, 'prompts'), { recursive: true })
  mkdirSync(join(codex, 'skills', 'pace'), { recursive: true })
  writeFileSync(join(codex, 'prompts', 'pace.md'), readFileSync(join(root, 'adapters/codex/pace.md'), 'utf8'))
  const skill = readFileSync(join(root, 'adapters/codex/skill/SKILL.md'), 'utf8')
  writeFileSync(join(codex, 'skills', 'pace', 'SKILL.md'), skillText(skill, root))
  process.stdout.write(`✔ /prompts:pace and $pace installed in ${codex}\n`)
  // The agent's way to tell a run where it stands: pace's tools as an MCP server. Added by hand; this never writes config.toml
  process.stdout.write(mcpLines(codex, root))
}

// Run as the installer; imported by a test, for its text builders, it installs nothing
if (import.meta.main) {
  if (process.argv[2] === 'install') {
    install()
  } else {
    process.stderr.write('usage: node scripts/codex.ts install\n')
    process.exitCode = 2
  }
}
