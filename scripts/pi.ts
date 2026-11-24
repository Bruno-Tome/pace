// Installs pace's pi extension: ~/.pi/agent/extensions/pace.ts, one line that loads adapters/pi/extension.ts from
// this repo, so pulling the repo updates it. pi picks it up on its next start, or on /reload.
//
//   node scripts/pi.ts install

import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

/** The extension's file: one line loading the repo's, its path a JavaScript string whatever the path holds */
export const extensionText = (repo: string): string =>
  `// pace: the band and the quotas in pi. Installed by node scripts/pi.ts install.\nexport { default } from ${JSON.stringify(join(repo, 'adapters/pi/extension.ts'))}\n`

function install(): void {
  const dir = join(homedir(), '.pi', 'agent', 'extensions')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pace.ts'), extensionText(root))
  process.stdout.write(`✔ pace installed in ${dir}: restart pi, or /reload\n`)
}

// Run as the installer; imported by a test, for its text builders, it installs nothing
if (import.meta.main) {
  if (process.argv[2] === 'install') {
    install()
  } else {
    process.stderr.write('usage: node scripts/pi.ts install\n')
    process.exitCode = 2
  }
}
