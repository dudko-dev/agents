// The validator (validate.ts) interprets the schemas that ajv compiles in the contract's own code;
// it must say yes and no to the same arguments. The arguments are the ones every scenario and every
// merge case sends (recorded by a backend that only watches), and for each of them dozens of
// mutations: a required key gone, a key nobody knows, a value of another type, a value out of range.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ArgsValidator, requireArgs } from '../src/validate.ts'
import { StorageError } from '../src/ports.ts'
import { fromContract, rng } from './support.ts'

type Backend = {
  name: string
  call(op: string, args: Record<string, unknown>): Promise<unknown>
  close?(): Promise<void>
}

const record = async (): Promise<{ op: string; args: Record<string, unknown> }[]> => {
  const runner = await fromContract<{
    runStorageScenarios: (make: () => Backend, scenarios: unknown[]) => Promise<{ ok: boolean }[]>
  }>('src/runner.ts')
  const paths = await fromContract<{ loadStorageScenarios: () => unknown[] }>('src/paths.ts')
  const memory = await fromContract<{ createMemoryBackend: () => Backend }>('reference/memory.ts')
  const merge = await fromContract<{ mergeCaseScenarios: () => unknown[] }>('src/merge-cases.ts')
  const calls: { op: string; args: Record<string, unknown> }[] = []
  const make = (): Backend => {
    const inner = memory.createMemoryBackend()
    return {
      name: 'recorder',
      call: (op, args) => {
        calls.push({ op, args: structuredClone(args) })
        return inner.call(op, args)
      },
      close: () => inner.close?.() ?? Promise.resolve(),
    }
  }
  const reports = await runner.runStorageScenarios(make, [
    ...paths.loadStorageScenarios(),
    ...merge.mergeCaseScenarios(),
  ])
  assert.ok(
    reports.every((r) => r.ok),
    'the reference passes its own scenarios',
  )
  return calls
}

const mutations = (
  args: Record<string, unknown>,
  next: () => number,
): Record<string, unknown>[] => {
  const out: Record<string, unknown>[] = []
  const keys = Object.keys(args)
  const clone = (): Record<string, unknown> => structuredClone(args)
  for (const k of keys) {
    const without = clone()
    delete without[k]
    out.push(without)
    for (const v of [
      null,
      1,
      -1,
      1.5,
      '',
      'x',
      true,
      [],
      {},
      'a'.repeat(3000),
      '\u0001',
      2 ** 53,
    ]) {
      const m = clone()
      m[k] = v
      out.push(m)
    }
  }
  out.push({ ...clone(), unknownKey: 1 })
  out.push({ ...clone(), owner: '' })
  out.push({ ...clone(), owner: 'o'.repeat(2000) })
  out.push({ ...clone(), owner: 7 })
  out.push({ ...clone(), limit: 0 })
  out.push({ ...clone(), limit: 501 })
  // A few random double mutations.
  for (let i = 0; i < 6 && keys.length > 0; i += 1) {
    const m = clone()
    m[keys[Math.floor(next() * keys.length)]!] = [0, 'z', null, {}][Math.floor(next() * 4)]
    m[keys[Math.floor(next() * keys.length)]!] = undefined
    out.push(JSON.parse(JSON.stringify(m)) as Record<string, unknown>)
  }
  return out
}

test('the validator and ajv give one verdict on every call of every scenario and its mutations', async () => {
  const { createStorageContract } = await fromContract<{
    createStorageContract: () => {
      args: (op: string, v: unknown) => string[]
      hasOp: (op: string) => boolean
    }
  }>('src/validate.ts')
  const contract = createStorageContract()
  const mine = new ArgsValidator()
  const calls = await record()
  assert.ok(calls.length > 800, `only ${calls.length} calls recorded`)
  const next = rng(11)
  const ops = new Set<string>()
  let checked = 0
  let refused = 0
  for (const { op, args } of calls) {
    if (!contract.hasOp(op)) continue
    ops.add(op)
    for (const candidate of [args, ...mutations(args, next)]) {
      const expected = contract.args(op, candidate).length === 0
      const got = mine.check(op, candidate).length === 0
      assert.equal(got, expected, `${op} ${JSON.stringify(candidate).slice(0, 300)}`)
      checked += 1
      if (!expected) refused += 1
    }
  }
  // Both answers happen, a lot, and every operation the scenarios use is covered.
  assert.ok(checked > 20_000 && refused > 5_000, `${checked} checked, ${refused} refused`)
  assert.ok(ops.size >= 55, `${ops.size} operations seen`)
})

test('the validator knows every operation of the contract, and its globals', async () => {
  const { loadPorts } = await fromContract<{
    loadPorts: () => { ops: Record<string, { global?: boolean }> }
  }>('src/validate.ts')
  const ports = loadPorts()
  const mine = new ArgsValidator()
  assert.deepEqual([...mine.ops].sort(), Object.keys(ports.ops).sort())
  for (const [op, spec] of Object.entries(ports.ops)) {
    assert.equal(mine.isGlobal(op), spec.global === true, op)
  }
})

test('model values are checked too (a dump of the reference is a Dump)', async () => {
  const memory = await fromContract<{ createMemoryBackend: () => Backend }>('reference/memory.ts')
  const b = memory.createMemoryBackend()
  await b.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
  await b.call('messages.put', {
    chatId: 'c',
    msgId: 'm',
    ord: 1,
    json: { id: 'm', role: 'user', content: 'x' },
    contentAt: 1,
  })
  const dump = (await b.call('conformance.dump', {})) as { tables: unknown }
  const mine = new ArgsValidator()
  assert.deepEqual(mine.checkModel('Dump', dump), [])
  assert.notDeepEqual(mine.checkModel('Dump', { tables: { chats: [{ id: 3 }] } }), [])
})

test('requireArgs raises invalid_argument, with the reasons, and for an operation nobody knows', () => {
  const v = new ArgsValidator()
  assert.throws(
    () => requireArgs(v, 'chats.get', {}),
    (e) =>
      e instanceof StorageError && e.code === 'invalid_argument' && /lacks "id"/.test(e.message),
  )
  assert.throws(
    () => requireArgs(v, 'chats.get', { id: 'a', extra: 1 }),
    (e) =>
      e instanceof StorageError && e.code === 'invalid_argument' && /not allowed/.test(e.message),
  )
  assert.throws(() => requireArgs(v, 'nothing.here', {}), /no such operation/)
  assert.throws(() => requireArgs(v, 'chats.get', null), /must be object/)
  assert.doesNotThrow(() => requireArgs(v, 'chats.get', { id: 'a' }))
})

test('a megabyte of base64 is checked by hand, not by a backtracking pattern', () => {
  const v = new ArgsValidator()
  const data = Buffer.alloc(3 * 1024 * 1024, 7).toString('base64')
  const started = Date.now()
  assert.deepEqual(v.check('blobs.putPart', { sha256: 'a'.repeat(64), index: 0, data }), [])
  assert.notDeepEqual(
    v.check('blobs.putPart', { sha256: 'a'.repeat(64), index: 0, data: data + '!' }),
    [],
  )
  assert.ok(Date.now() - started < 1000)
})
