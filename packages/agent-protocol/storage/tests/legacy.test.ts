// Legacy keys: the id a key of an older store gets where it breaks the rules of an id. The
// expected ids are fixtures made apart from the reference (fixtures/legacy/ids.json), so a port
// in another language can be held to the same list.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createMemoryBackend } from '../reference/memory.ts'
import { ID_MAX_CHARS, legacyId } from '../src/contract.ts'
import { checkInvariants, type Tables } from '../src/invariants.ts'
import { FIXTURES_DIR } from '../src/paths.ts'
import { createStorageContract } from '../src/validate.ts'

interface ICase {
  note: string
  key?: string
  id?: string
  keyParts?: [string, number][]
  idParts?: [string, number][]
}

const cases = (
  JSON.parse(readFileSync(join(FIXTURES_DIR, 'legacy/ids.json'), 'utf8')) as { cases: ICase[] }
).cases.map((c) => {
  const text = (whole: string | undefined, parts: [string, number][] | undefined): string =>
    whole ?? parts!.map(([s, n]) => s.repeat(n)).join('')
  return { note: c.note, key: text(c.key, c.keyParts), id: text(c.id, c.idParts) }
})

const length = (s: string): number => [...s].length
const breaksARule = (key: string): boolean =>
  key === '' || length(key) > ID_MAX_CHARS || /[\u0000-\u001f\u007f%]/.test(key)

test('every key of the fixture list has the id the list gives', () => {
  assert.ok(cases.length >= 20)
  for (const c of cases) assert.equal(legacyId(c.key), c.id, c.note)
})

test('an id is an id of the model: no control characters, 1..1024 characters', () => {
  const contract = createStorageContract()
  for (const c of cases) {
    assert.ok(length(c.id) >= 1 && length(c.id) <= ID_MAX_CHARS, c.note)
    assert.deepEqual(contract.args('kv.get', { ns: 'legacy', key: c.id }), [], c.note)
  }
})

test('a key that breaks no rule is its own id; one with a `%` is not (so no two keys meet)', () => {
  assert.equal(legacyId('plain/path.txt'), 'plain/path.txt')
  assert.equal(legacyId('é日本語😀'), 'é日本語😀')
  assert.equal(legacyId('100%'), '100%25')
  assert.notEqual(legacyId('%0A'), legacyId('\n'))
})

test('different keys never get one id (a few thousand keys made of the awkward characters)', () => {
  let seed = 424242
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return (seed >> 12) % n
  }
  const alphabet = [
    'a',
    'Z',
    '0',
    'A',
    '%',
    '~',
    '\n',
    '\t',
    '\u0000',
    '\u007f',
    '\u0085',
    '😀',
    'é',
  ]
  const keys = new Set<string>(cases.map((c) => c.key))
  for (let i = 0; i < 4000; i += 1) {
    keys.add(Array.from({ length: 2 + next(8) }, () => alphabet[next(alphabet.length)]!).join(''))
  }
  const seen = new Map<string, string>()
  for (const key of keys) {
    const id = legacyId(key)
    assert.ok(length(id) >= 1 && length(id) <= ID_MAX_CHARS)
    assert.ok(!/[\u0000-\u001f\u007f]/.test(id))
    assert.equal(seen.get(id), undefined, `${JSON.stringify(key)} and the key before it`)
    seen.set(id, key)
    assert.equal(id === key, !breaksARule(key), JSON.stringify(key))
  }
  assert.ok(keys.size > 2000, `${keys.size} keys`)
})

test('the same long key always gets the same id, and two long keys that share a start do not', () => {
  const a = 'k'.repeat(2000)
  assert.equal(legacyId(a), legacyId(a))
  assert.notEqual(legacyId(a), legacyId(`${a}x`))
  assert.notEqual(legacyId(a), legacyId(`${a.slice(1)}x`))
})

test('a store keeps the key beside its id, gives it back, and keeps it through a later write', async () => {
  const store = createMemoryBackend()
  await store.call('clock.set', { now: 1000 })
  for (const c of cases) {
    const legacyKey = c.key === c.id ? undefined : c.key
    await store.call('kv.put', {
      ns: 'legacy',
      key: c.id,
      json: c.note,
      ...(legacyKey === undefined ? {} : { legacyKey }),
    })
    const got = (await store.call('kv.get', { ns: 'legacy', key: c.id })) as {
      key: string
      legacyKey: string | null
    }
    assert.equal(got.key, c.id, c.note)
    assert.equal(got.legacyKey, legacyKey ?? null, c.note)
    // A write that does not name it leaves it where it is.
    await store.call('kv.put', { ns: 'legacy', key: c.id, json: 'again' })
    const again = (await store.call('kv.get', { ns: 'legacy', key: c.id })) as {
      legacyKey: string | null
    }
    assert.equal(again.legacyKey, legacyKey ?? null, c.note)
  }
  const { tables } = (await store.call('conformance.dump', {})) as { tables: Tables }
  assert.deepEqual(checkInvariants(tables), [])
  assert.equal(
    tables.kv!.filter((r) => r.legacyKey !== null).length,
    cases.filter((c) => c.key !== c.id).length,
  )
})

test('a legacy key that is not the one the id was made from is refused', async () => {
  const store = createMemoryBackend()
  await assert.rejects(
    store.call('kv.put', { ns: 'n', key: 'x', json: 1, legacyKey: 'y\n' }),
    (e: { code?: string }) => e.code === 'invalid_argument',
  )
  await assert.rejects(
    store.call('chats.put', { id: 'c%0A', title: 't', createdAt: 1, contentAt: 1, legacyKey: 'c' }),
    (e: { code?: string }) => e.code === 'invalid_argument',
  )
  assert.equal(await store.call('kv.get', { ns: 'n', key: 'x' }), null)
})
