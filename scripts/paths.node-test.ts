// What the install scripts write about the repo's path, for a path that holds a quote, a space or a backslash (a home with an apostrophe in a name): each text names the path
// in the language it is written in, so the file or the command is read as the path says. Run by Node: `node --test scripts/paths.node-test.ts`.

import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { shellWords } from '../testing/shell.ts'
import { hooksJson } from './antigravity.ts'
import { mcpLines as codexMcp, skillText } from './codex.ts'
import { mcpLines as hermesMcp } from './hermes.ts'
import { extensionText } from './pi.ts'

const ROOT = "/home/it's \"here\" \\now"

describe('the install scripts, for a repo whose path holds a quote, a space and a backslash', () => {
  test('pi\'s extension names the repo\'s file as a JavaScript string', () => {
    const specifier = /from ("[^\n]*")\n/.exec(extensionText(ROOT))?.[1]
    expect(JSON.parse(specifier!)).toBe(join(ROOT, 'adapters/pi/extension.ts'))
  })

  test('Codex\'s skill runs the opener as a shell reads it: one word for the path', () => {
    const line = skillText('run:\n   node {{PACE_ROOT}}/adapters/codex/open.ts <argument>\n', ROOT).split('\n').find(l => l.includes('open.ts'))!
    expect(shellWords(line.replace(' <argument>', '').trim())).toEqual(['node', join(ROOT, 'adapters/codex/open.ts')])
  })

  test('the lines for Codex\'s config.toml name the server as a TOML string', () => {
    const args = /args = (\[[^\n]*\])/.exec(codexMcp('/home/u/.codex', ROOT))?.[1]
    expect(JSON.parse(args!)).toEqual([join(ROOT, 'bin/pace-mcp.ts')])
  })

  test('the lines for Hermes\'s config.yaml name the server as a YAML string, the node too', () => {
    const lines = hermesMcp("/opt/it's node/bin/node", ROOT)
    expect(JSON.parse(/args: (\[[^\n]*\])/.exec(lines)![1]!)).toEqual([join(ROOT, 'bin/pace-mcp.ts')])
    expect(JSON.parse(/command: ("[^\n]*")/.exec(lines)![1]!)).toBe("/opt/it's node/bin/node")
  })

  test('Antigravity\'s hooks run the node and the hook as a shell reads them: one word each', () => {
    const hooks = hooksJson("/opt/it's node/bin/node", ROOT) as { pace: { PreInvocation: { command: string }[] } }
    expect(shellWords(hooks.pace.PreInvocation[0]!.command)).toEqual(["/opt/it's node/bin/node", join(ROOT, 'adapters/antigravity/hook.ts'), 'PreInvocation'])
  })
})
