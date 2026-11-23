// README.json is the README's source (core/readme.ts): it is a document, and it renders to README.md byte for byte. Run by Node: `node --test scripts/readme.node-test.ts`.

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { render, validate } from '../core/readme.ts'

const root = join(import.meta.dirname, '..')
const doc = () => JSON.parse(readFileSync(join(root, 'README.json'), 'utf8')) as unknown

describe('README.json', () => {
  test('is a valid document', () => {
    expect(validate(doc())).toEqual([])
  })

  test('renders to README.md byte for byte', () => {
    const rendered = render(doc() as Parameters<typeof render>[0])
    const written = readFileSync(join(root, 'README.md'), 'utf8')
    if (rendered !== written) {
      // Name the first line that differs, for whoever edits one and not the other
      const a = rendered.split('\n')
      const b = written.split('\n')
      const at = a.findIndex((l, i) => l !== b[i])
      throw new Error(`README.json renders differently from README.md at line ${at + 1}:\n  rendered: ${a[at]}\n  written:  ${b[at]}`)
    }
    expect(rendered).toBe(written)
  })
})

/** A scratch folder with this repo's README.json in it, for the script to work on */
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pace-readme-'))
  copyFileSync(join(root, 'README.json'), join(dir, 'README.json'))
  return dir
}
const script = (dir: string, ...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts/readme.ts'), ...args, '--dir', dir], { encoding: 'utf8' })

describe('node scripts/readme.ts', () => {
  test('writes README.md from README.json, its first line saying it is generated and from what', () => {
    const dir = scratch()
    const r = script(dir)
    expect(r.status).toBe(0)
    const md = readFileSync(join(dir, 'README.md'), 'utf8')
    expect(md.split('\n')[0]).toMatch(/^<!-- generated from README\.json by scripts\/readme\.ts: do not edit/)
    expect(md).toBe(render(JSON.parse(readFileSync(join(dir, 'README.json'), 'utf8'))))
  })

  test('--check passes on a README.md just written, and fails on a stale one, saying how to fix it', () => {
    const dir = scratch()
    script(dir)
    expect(script(dir, '--check').status).toBe(0)
    writeFileSync(join(dir, 'README.md'), readFileSync(join(dir, 'README.md'), 'utf8').replace('# pace', '# pace (edited by hand)'))
    const stale = script(dir, '--check')
    expect(stale.status).toBe(1)
    expect(stale.stderr).toContain('README.md is not what README.json renders')
    expect(stale.stderr).toContain('node scripts/readme.ts')
  })

  test('--check fails when README.md is missing, and writes nothing', () => {
    const dir = scratch()
    const r = script(dir, '--check')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('README.md is not what README.json renders')
    expect(existsSync(join(dir, 'README.md'))).toBe(false)
  })

  test('a README.json that is not a document names what is wrong and writes nothing', () => {
    const dir = scratch()
    const doc = JSON.parse(readFileSync(join(dir, 'README.json'), 'utf8'))
    doc.sections[1].blocks.push({ type: 'table', columns: ['a', 'b'], rows: [['only one']] })
    writeFileSync(join(dir, 'README.json'), JSON.stringify(doc))
    for (const args of [[], ['--check']]) {
      const r = script(dir, ...args)
      expect(r.status).toBe(1)
      expect(r.stderr).toMatch(/README\.json: sections\[1\]\.blocks\[\d+\]\.rows\[0\]: has 1 cell, the table has 2 columns/)
    }
    expect(existsSync(join(dir, 'README.md'))).toBe(false)
  })

  test('this repo\'s README.md is what its README.json renders', () => {
    const r = spawnSync(process.execPath, [join(root, 'scripts/readme.ts'), '--check'], { encoding: 'utf8' })
    expect(r.status).toBe(0)
  })
})
