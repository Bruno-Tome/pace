// The rules for a file only pace writes (ADR 0030), as decisions on the text of the file and of its .prev, and carried out over a port of three calls, so a host with no Node can keep
// run.json too: the first save is rev 1, a later one keeps the file it replaces as .prev, a file that fails its reader is answered from the .prev and never written over when there is none.

import { describe, expect, test } from 'claude-code/testing'

import { loadSealedVia, saveSealedVia, sealedSave, sealedState, type SealedIO } from '../core/plan/sealedfile.ts'
import { Type, readStrict, strict, type Checked, type Static } from '../core/schema.ts'
import { sealProblem, sealed } from '../core/plan/seal.ts'

const Tiny = strict(Type.Object({ v: Type.Literal(1), rev: Type.Integer({ minimum: 1 }), n: Type.Integer(), sum: Type.String({ pattern: '^[0-9a-f]{64}$' }) }))
type Tiny = Static<typeof Tiny>
const read = (text: string): Checked<Tiny> => {
  const r = readStrict(Tiny, text)
  if (!r.ok) return r
  const unsealed = sealProblem(r.value)
  return unsealed ? { ok: false, problems: [unsealed] } : r
}
const make = (n: number) => (rev: number): Tiny => sealed({ v: 1 as const, rev, n })
const text = (n: number, rev: number) => JSON.stringify(make(n)(rev), null, 2) + '\n'
const edited = (n: number, rev: number) => JSON.stringify({ ...make(n)(rev), n: 999 }, null, 2)

describe('the state of a sealed file, from its text and its .prev\'s', () => {
  test('is none with no file, the file when it holds, the .prev when it does not and that one does, and refused when neither does', () => {
    expect(sealedState(null, null, read)).toEqual({ state: 'none' })
    expect(sealedState(text(1, 2), text(0, 1), read).state).toBe('ok')
    const prev = sealedState(edited(1, 2), text(0, 1), read)
    expect(prev.state).toBe('prev')
    expect(prev.state === 'prev' && [prev.value.n, prev.value.rev, prev.refused.map(p => p.path)]).toEqual([0, 1, ['$.sum']])
    expect(sealedState(edited(1, 2), null, read).state).toBe('refused')
    expect(sealedState('{ not json', edited(0, 1), read).state).toBe('refused')
  })

  test('a .prev is not looked at while the file holds', () => {
    expect(sealedState(text(1, 2), '{ not json', read).state).toBe('ok')
  })
})

describe('what the next save writes', () => {
  test('the first is rev 1, keeps nothing as .prev and has none to drop but an old one', () => {
    const s = sealedSave(null, null, read, make(10))
    expect(s.ok && [s.value.rev, s.keepAsPrev, s.dropPrev]).toEqual([1, null, true])
  })

  test('a later one is one rev up, keeps the file it replaces byte for byte, and hands the make the file it replaces', () => {
    const was = text(10, 3)
    let seen: Tiny | null = null
    const s = sealedSave(was, null, read, (rev, w) => { seen = w; return make(20)(rev) })
    expect(s.ok && [s.value.rev, s.keepAsPrev, s.dropPrev]).toEqual([4, was, false])
    expect(seen).toEqual(JSON.parse(was))
  })

  test('after a refused file with a .prev to fall back on, goes one above that .prev and keeps it as it is', () => {
    const s = sealedSave(edited(20, 2), text(10, 1), read, make(30))
    expect(s.ok && [s.value.rev, s.keepAsPrev, s.dropPrev]).toEqual([2, null, false])
  })

  test('with a file that fails and no .prev writes nothing and says why; and refuses to write what its reader would refuse', () => {
    const none = sealedSave(edited(20, 2), null, read, make(30))
    expect(none.ok ? [] : none.problems.map(p => p.path)).toEqual(['$.sum'])
    const bad = sealedSave(null, null, read, rev => ({ ...make(1)(rev), extra: true }) as Tiny)
    expect(bad.ok).toBe(false)
  })
})

/** A port over a map of files: '' is a file that is not there */
const memory = (files: Record<string, string> = {}, withRemove = true): { io: SealedIO; files: Record<string, string>; writes: string[] } => {
  const writes: string[] = []
  const io: SealedIO = {
    read: async path => files[path] ?? '',
    write: async (path, t) => { writes.push(path); files[path] = t },
    ...(withRemove ? { remove: async (path: string) => { delete files[path] } } : {}),
  }
  return { io, files, writes }
}

describe('saving through a port', () => {
  test('the first save is rev 1 with no .prev; the second is rev 2 and .prev holds the first; a load answers with the second', async () => {
    const m = memory()
    const one = await saveSealedVia(m.io, 'run.json', read, make(10))
    expect(one.ok && one.value.rev).toBe(1)
    expect('run.json.prev' in m.files).toBe(false)
    const first = m.files['run.json']
    const two = await saveSealedVia(m.io, 'run.json', read, make(20))
    expect(two.ok && two.value.rev).toBe(2)
    expect(m.files['run.json.prev']).toBe(first)
    const loaded = await loadSealedVia(m.io, 'run.json', read)
    expect(loaded.state === 'ok' && loaded.value.n).toBe(20)
  })

  test('a file edited by hand is answered from .prev, and with no .prev is never written over', async () => {
    const m = memory()
    await saveSealed2(m.io)
    m.files['run.json'] = edited(20, 2)
    const loaded = await loadSealedVia(m.io, 'run.json', read)
    expect(loaded.state).toBe('prev')
    // Put right by the next save, a rev above the .prev's
    const saved = await saveSealedVia(m.io, 'run.json', read, make(30))
    expect(saved.ok && saved.value.rev).toBe(2)
    const alone = memory({ 'run.json': edited(1, 1) })
    const refused = await saveSealedVia(alone.io, 'run.json', read, make(30))
    expect(refused.ok).toBe(false)
    expect(alone.writes).toEqual([])
  })

  test('a file taken away and started again does not fall back on the old run\'s .prev, with a port that can remove or one that cannot', async () => {
    for (const withRemove of [true, false]) {
      const m = memory({ 'run.json.prev': text(10, 1) }, withRemove)
      const again = await saveSealedVia(m.io, 'run.json', read, make(30))
      expect(again.ok && again.value.rev).toBe(1)
      expect(m.files['run.json.prev'] ?? '').toBe('')
      m.files['run.json'] = edited(1, 1)
      expect((await loadSealedVia(m.io, 'run.json', read)).state).toBe('refused')
    }
  })

  test('leaves a .prev alone that is not there: no write to make it empty', async () => {
    const m = memory({}, false)
    await saveSealedVia(m.io, 'run.json', read, make(1))
    expect(m.writes).toEqual(['run.json'])
  })
})

async function saveSealed2(io: SealedIO): Promise<void> {
  await saveSealedVia(io, 'run.json', read, make(10))
  await saveSealedVia(io, 'run.json', read, make(20))
}

describe('a file that is there but empty', () => {
  /** A port that can say a file is there, as the hosts' ports do: a file a crash cut short is there and holds nothing */
  const onDisk = (files: Record<string, string>) => {
    const m = memory(files)
    return { ...m, io: { ...m.io, exists: async (path: string) => Object.hasOwn(m.files, path) } }
  }

  test('is a file that fails, not one that is not there: the .prev answers for it, and with none it is refused and nothing is written', async () => {
    const withPrev = onDisk({ 'run.json': '', 'run.json.prev': text(10, 1) })
    const loaded = await loadSealedVia(withPrev.io, 'run.json', read)
    expect(loaded.state === 'prev' && loaded.value.n).toBe(10)
    const alone = onDisk({ 'run.json': '' })
    expect((await loadSealedVia(alone.io, 'run.json', read)).state).toBe('refused')
    const saved = await saveSealedVia(alone.io, 'run.json', read, make(20))
    expect(saved.ok).toBe(false)
    expect(alone.writes).toEqual([])
    expect(alone.files).toEqual({ 'run.json': '' })
  })

  test('is saved over from the .prev: one rev above it, and that .prev kept as it was', async () => {
    const m = onDisk({ 'run.json': '', 'run.json.prev': text(10, 1) })
    const saved = await saveSealedVia(m.io, 'run.json', read, make(20))
    expect(saved.ok && saved.value.rev).toBe(2)
    expect(m.files['run.json.prev']).toBe(text(10, 1))
  })

  test('on a port that cannot say a file is there, an empty read is a file that is not there', async () => {
    const m = memory({ 'run.json': '' })
    expect((await loadSealedVia(m.io, 'run.json', read)).state).toBe('none')
  })
})
