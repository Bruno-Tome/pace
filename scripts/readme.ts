// Writes README.md from README.json (core/readme.ts): the README is data, edited by section, and README.md, which GitHub, npm and the marketplace render, is what it
// renders to. `node scripts/readme.ts` writes it; `node scripts/readme.ts --check` fails when it is stale (a README.md edited by hand, a README.json edited and not written),
// which is one of the checks every change passes. `--dir <folder>` names the folder holding README.json and README.md (this repo's root otherwise).

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { render, validate, type Doc } from '../core/readme.ts'

const args = process.argv.slice(2)
const at = args.indexOf('--dir')
const dir = at >= 0 && args[at + 1] ? args[at + 1]! : join(import.meta.dirname, '..')
const check = args.includes('--check')

let doc: unknown
try {
  doc = JSON.parse(readFileSync(join(dir, 'README.json'), 'utf8'))
} catch (e) {
  process.stderr.write(`README.json: cannot be read: ${(e as Error).message}\n`)
  process.exit(1)
}
const problems = validate(doc)
if (problems.length) {
  process.stderr.write(problems.map(p => `README.json: ${p}\n`).join(''))
  process.exit(1)
}

const rendered = render(doc as Doc)
const path = join(dir, 'README.md')
if (check) {
  let written = ''
  try { written = readFileSync(path, 'utf8') } catch { /* a README.md that is not there reads as empty, which differs from what renders */ }
  if (written !== rendered) {
    process.stderr.write('README.md is not what README.json renders: edit README.json, then run `node scripts/readme.ts`\n')
    process.exit(1)
  }
} else {
  writeFileSync(path, rendered)
  process.stdout.write('README.md written from README.json\n')
}
