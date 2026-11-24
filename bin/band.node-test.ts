// The band in a terminal, end to end: feeds in a scratch home, one frame out. Run by Node:
// `node --test bin/band.node-test.ts`; not a *.test.ts, which Claude Code would load and cannot.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from '../testing/node.ts'
import { feedFile, type PaceFeed } from '../core/host.ts'
import { logFile, logText } from '../core/log.ts'

const H = 3600_000
const band = join(import.meta.dirname, 'band.ts')
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')

function home(feeds: PaceFeed[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'pace-band-'))
  for (const f of feeds) {
    const path = join(dir, feedFile(f.host, f.session))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(f))
  }
  return dir
}

const codex = (now: number): PaceFeed => ({
  version: 1, host: 'codex', provider: 'codex', session: 'c1', terminal: 't7', cwd: '/work/api', at: now,
  snapshot: { samples: [{ at: now, quotas: { five_hour: { percent: 30, resetsAt: now + 2.5 * H } } }], prompts: [], cache: null, noCache: true },
  context: { tokens: 50_000, window: 200_000 },
})

const run = (dir: string, args: string[]) =>
  spawnSync(process.execPath, [band, '--once', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: dir, COLUMNS: '100' } })

describe('bin/band.ts', () => {
  test('draws a slim feed\'s history from the log, by name too', () => {
    const now = Date.now()
    const slim = { ...codex(now), snapshot: { ...codex(now).snapshot, samples: [] } }
    const dir = home([slim])
    const path = join(dir, logFile('codex', 'c1', now))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, logText({ provider: 'codex', session: 'c1' }, [{ at: now, quotas: { five_hour: { percent: 64, resetsAt: now + 2.5 * H } } }], null).text)
    expect(plain(run(dir, []).stdout)).toContain('64%')
    expect(plain(run(dir, [join(dir, feedFile('codex', 'c1'))]).stdout)).toContain('64%')
  })

  test('draws the newest feed\'s band under its agent\'s line', () => {
    const r = run(home([codex(Date.now())]), [])
    const out = plain(r.stdout)
    expect(r.status).toBe(0)
    expect(out).toContain('codex · api · t7 · ctx 25%')
    expect(out).toContain('5h')
    expect(out).toContain('30%')
    expect(out).not.toContain('cache')
  })

  test('--terminal draws that terminal\'s agent; one with no feed says so', () => {
    const dir = home([codex(Date.now())])
    expect(plain(run(dir, ['--terminal', 't7']).stdout)).toContain('codex · api')
    expect(plain(run(dir, ['--terminal', 't1']).stdout)).toContain('waiting for t1')
  })

  test('--harness draws every live session of that harness together: the sessions counted, the charts of its quota, no other harness', () => {
    const now = Date.now()
    const claude: PaceFeed = { ...codex(now), host: 'claude', provider: 'claude', session: 'k1', terminal: 't9' }
    const dir = home([codex(now), { ...codex(now), session: 'c2', terminal: 't8' }, claude])
    const out = plain(run(dir, ['--harness', 'codex']).stdout)
    expect(out).toContain('Codex · 2 sessions')
    expect(out).toContain('resets in')
    expect(out).not.toContain('Claude')
    expect(plain(run(dir, ['--harness', 'claude']).stdout)).toContain('Claude · 1 session')
  })

  test('--harness with --account draws that account\'s quota alone', () => {
    const now = Date.now()
    const a = 'aaaa1111aaaa1111'
    const b = 'bbbb2222bbbb2222'
    const dir = home([{ ...codex(now), account: a }, { ...codex(now), session: 'c2', terminal: 't8', account: a }, { ...codex(now), session: 'c3', terminal: 't6', account: b }])
    expect(plain(run(dir, ['--harness', 'codex', '--account', a]).stdout)).toContain('· 2 sessions')
    expect(plain(run(dir, ['--harness', 'codex', '--account', b]).stdout)).toContain('· 1 session')
  })

  test('--harness with no live session of it says so; a harness that is none says which there are', () => {
    const dir = home([codex(Date.now())])
    expect(plain(run(dir, ['--harness', 'claude']).stdout)).toContain('Claude · none live yet')
    expect(plain(run(dir, ['--harness', 'gemini']).stdout)).toContain('claude, codex or antigravity')
  })

  test('--pane draws the feed\'s charts, as /pace\'s pane does, for a host with no pane of its own', () => {
    const out = plain(run(home([codex(Date.now())]), ['--pane']).stdout)
    expect(out).toContain('codex · api · t7')
    expect(out).toContain('resets in')
  })
})