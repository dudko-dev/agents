// The layout of saved pipelines over `kv` (README, "Pipelines"): the writer of
// reference/pipelines.ts leaves the rows of fixtures/pipelines/rows.json, they are what
// spec/pipelines.schema.json says, a writer stopped before any of its writes leaves whole
// pipelines, and every mutant of the writer fails one of these checks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { createMemoryBackend } from '../reference/memory.ts'
import {
  createPipelines,
  PIPELINE_DOCUMENTS_NS,
  PIPELINE_ID,
  PIPELINE_NAME,
  PIPELINE_VERSIONS_NS,
  PIPELINES_FAULTS,
  PIPELINES_NS,
  type IPipelinesOptions,
  type IPipelineSave,
  type PipelinesFault,
  type PipelinesLock,
} from '../reference/pipelines.ts'
import { PAGE_MAX, StorageError, type IStorageBackend } from '../src/contract.ts'
import { FIXTURES_DIR, STORAGE_ROOT } from '../src/paths.ts'
import { createStorageContract } from '../src/validate.ts'

type Row = { key: string; json: unknown }
type Writer = ReturnType<typeof createPipelines>
type Faults = readonly PipelinesFault[]

const SCHEMA = JSON.parse(
  readFileSync(join(STORAGE_ROOT, 'spec', 'pipelines.schema.json'), 'utf8'),
) as { $defs: Record<string, { 'x-namespace'?: string; pattern?: string; maxLength?: number }> }
const FIXTURE = JSON.parse(readFileSync(join(FIXTURES_DIR, 'pipelines', 'rows.json'), 'utf8')) as {
  actions: { save?: IPipelineSave; delete?: string; answers: unknown }[]
  rows: Record<string, Row[]>
}
const NAMESPACES = [PIPELINES_NS, PIPELINE_VERSIONS_NS, PIPELINE_DOCUMENTS_NS]

const contract = createStorageContract()
// The reference, with every call of the writer held to the contract's operations.
const fresh = (): IStorageBackend => {
  const memory = createMemoryBackend()
  return {
    name: memory.name,
    call: async (op, args) => {
      assert.deepEqual(contract.args(op, args), [], `${op} arguments`)
      const result = await memory.call(op, args)
      assert.deepEqual(contract.result(op, result), [], `${op} answer`)
      return result
    },
  }
}

const rowsOf = async (backend: IStorageBackend, ns: string, owner?: string): Promise<Row[]> => {
  const page = (await backend.call('kv.list', {
    ns,
    limit: PAGE_MAX,
    ...(owner === undefined ? {} : { owner }),
  })) as { items: Row[]; next?: string }
  assert.equal(page.next, undefined)
  return page.items.map(({ key, json }) => ({ key, json }))
}

const document = (name: string, nodes: number): Record<string, unknown> => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name,
  nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}` })),
  edges: [],
})

const save = (id: string, name: string, nodes: number, savedAt: number): IPipelineSave => ({
  id,
  name,
  nodes,
  savedAt,
  document: document(name, nodes),
})

// A backend whose writer dies before its write number `at` (from 1).
const dying = (backend: IStorageBackend, at: number) => {
  let writes = 0
  const state = { died: false }
  const call = async (op: string, args: Record<string, unknown>): Promise<unknown> => {
    if (op === 'kv.put' || op === 'kv.delete') writes += 1
    if (state.died || writes === at) {
      state.died = true
      throw new StorageError('crashed', `stopped before write ${at}`)
    }
    return backend.call(op, args)
  }
  return { state, backend: { name: backend.name, call } }
}

/** What is wrong with what a reader sees: each listed pipeline whole, as `saved` has it. */
const notWhole = async (writer: Writer, saved: IPipelineSave[]): Promise<string[]> => {
  const out: string[] = []
  const all = await writer.list()
  if (new Set(all.map((p) => p.name)).size !== all.length) out.push('two pipelines of one name')
  for (const p of all) {
    const versions = await writer.versions(p.id)
    const numbers = versions.map((v) => v.version)
    const want = Array.from({ length: p.latest }, (_, i) => p.latest - i)
    if (!isDeepStrictEqual(numbers, want)) out.push(`${p.name}: versions ${numbers.join()}`)
    for (const v of versions) {
      const got = await writer.document(p.id, v.version)
      const known = saved.some((s) => s.name === p.name && isDeepStrictEqual(s.document, got))
      if (!known) out.push(`${p.name}: version ${v.version} has no document that was saved`)
    }
  }
  return out
}

/** Rows of pipelines that are not listed: none are left after a sweep. */
const orphans = async (backend: IStorageBackend): Promise<string[]> => {
  const there = new Set((await rowsOf(backend, PIPELINES_NS)).map((r) => r.key))
  const out: string[] = []
  for (const ns of [PIPELINE_VERSIONS_NS, PIPELINE_DOCUMENTS_NS]) {
    for (const { key } of await rowsOf(backend, ns)) {
      if (!there.has(key.slice(0, key.lastIndexOf('/')))) out.push(`${ns} ${key}`)
    }
  }
  return out
}

// ---- the checks: each answers what failed

const fixtureRows = async (faults: Faults): Promise<string[]> => {
  const backend = fresh()
  const writer = createPipelines(backend, { faults })
  const out: string[] = []
  for (const [i, action] of FIXTURE.actions.entries()) {
    const got = action.save
      ? await writer.save(action.save)
      : await writer.delete(action.delete as string)
    if (!isDeepStrictEqual(got, action.answers)) out.push(`action ${i} answered ${String(got)}`)
  }
  for (const ns of NAMESPACES) {
    const got = await rowsOf(backend, ns)
    if (!isDeepStrictEqual(got, FIXTURE.rows[ns])) out.push(`${ns}: ${JSON.stringify(got)}`)
  }
  return out
}

const manyVersions = async (faults: Faults): Promise<string[]> => {
  const writer = createPipelines(fresh(), { faults })
  // `a` and `ab`: ids that begin alike.
  const saved = [save('ab', 'longer', 1, 1)]
  for (let v = 1; v <= 11; v += 1) saved.push(save('a', 'many', v, v + 1))
  for (const s of saved) await writer.save(s)
  const out = await notWhole(writer, saved)
  if ((await writer.document('a', 12)) !== null) out.push('a version past the latest was read')
  return out
}

// Two saves and a delete, the writer stopped before each of its writes in turn.
const crashes = async (faults: Faults): Promise<string[]> => {
  const first = save('p', 'one', 1, 1)
  const second = save('p', 'one', 2, 2)
  const third = save('p', 'one', 3, 3)
  const steps: { before: IPipelineSave[]; run: (w: Writer) => Promise<unknown> }[] = [
    { before: [], run: (w) => w.save(first) },
    { before: [first], run: (w) => w.save(second) },
    { before: [first, second], run: (w) => w.delete('p') },
  ]
  const out: string[] = []
  for (const [step, { before, run }] of steps.entries()) {
    for (let at = 1; ; at += 1) {
      const backend = fresh()
      const writer = createPipelines(backend, { faults })
      for (const s of before) await writer.save(s)
      const crash = dying(backend, at)
      await run(createPipelines(crash.backend, { faults })).catch((e: unknown) => {
        if (!crash.state.died) throw e
      })
      if (!crash.state.died) break
      const where = `step ${step}, write ${at}`
      const saved = [first, second, third]
      out.push(...(await notWhole(writer, saved)).map((f) => `${where}: ${f}`))
      await writer.sweep()
      out.push(...(await orphans(backend)).map((f) => `${where}, after a sweep: ${f}`))
      // The next save goes through, and what it leaves is whole.
      await writer.save(third)
      out.push(...(await notWhole(writer, saved)).map((f) => `${where}, then a save: ${f}`))
    }
  }
  return out
}

const sharedLock = (): PipelinesLock => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const out = last.then(job)
    last = out.catch(() => undefined)
    return out
  }
}

// A backend whose first header write is held up, with `meanwhile` started there: whatever does not
// wait for the writer's lock runs to its end before the header is written.
const heldAtHeader = (backend: IStorageBackend, meanwhile: () => Promise<unknown>) => {
  let other: Promise<unknown> | undefined
  const call = async (op: string, args: Record<string, unknown>): Promise<unknown> => {
    if (op === 'kv.put' && args.ns === PIPELINES_NS && other === undefined) {
      other = meanwhile()
      await new Promise((done) => setTimeout(done, 10))
    }
    return backend.call(op, args)
  }
  return { done: async () => void (await other), backend: { name: backend.name, call } }
}

// Two writers (two tabs) of one store and one lock.
const twoWriters = async (faults: Faults): Promise<string[]> => {
  const out: string[] = []
  const options = (): IPipelinesOptions => ({ faults, lock: sharedLock() })

  // Both save a new name at once.
  {
    const backend = fresh()
    const both = options()
    const [a, b] = [createPipelines(backend, both), createPipelines(backend, both)]
    const saved = [save('a', 'same', 1, 1), save('b', 'same', 2, 2)]
    await Promise.all([a.save(saved[0]!), b.save(saved[1]!)])
    out.push(...(await notWhole(a, saved)).map((f) => `two saves: ${f}`))
    if ((await a.list())[0]?.latest !== 2) out.push('two saves: a version was lost')
  }

  // A sweep while a new pipeline is being saved.
  {
    const backend = fresh()
    const both = options()
    const b = createPipelines(backend, both)
    const held = heldAtHeader(backend, () => b.sweep())
    const first = save('a', 'new', 1, 1)
    await createPipelines(held.backend, both).save(first)
    await held.done()
    out.push(...(await notWhole(b, [first])).map((f) => `sweep during a save: ${f}`))
  }

  // A delete while a version is being saved.
  {
    const backend = fresh()
    const both = options()
    const b = createPipelines(backend, both)
    const first = save('a', 'gone', 1, 1)
    const second = save('a', 'gone', 2, 2)
    await b.save(first)
    const held = heldAtHeader(backend, () => b.delete('a'))
    await createPipelines(held.backend, both).save(second)
    await held.done()
    out.push(...(await notWhole(b, [first, second])).map((f) => `delete during a save: ${f}`))
  }
  return out
}

const CHECKS = { fixtureRows, manyVersions, crashes, twoWriters }

for (const [name, check] of Object.entries(CHECKS)) {
  test(`saved pipelines: ${name}`, async () => {
    assert.deepEqual(await check([]), [])
  })
}

test('every mutant of the writer of pipelines fails a check', async () => {
  for (const fault of PIPELINES_FAULTS) {
    const failed: string[] = []
    for (const check of Object.values(CHECKS)) failed.push(...(await check([fault])))
    assert.notDeepEqual(failed, [], `${fault} went unnoticed`)
  }
})

test('the rows of the fixture are what the schema says', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true })
  ajv.addSchema(SCHEMA, 'pipelines.schema.json')
  const holds = (def: string, value: unknown): boolean =>
    ajv.validate(`pipelines.schema.json#/$defs/${def}`, value)
  const defs = Object.entries(SCHEMA.$defs).filter(([, d]) => d['x-namespace'] !== undefined)
  assert.deepEqual(
    defs.map(([, d]) => d['x-namespace']),
    NAMESPACES,
  )
  for (const [def, d] of defs) {
    const rows = FIXTURE.rows[d['x-namespace']!]!
    assert.ok(rows.length > 0)
    for (const { key, json } of rows) {
      assert.ok(holds(def, json), `${key}: ${ajv.errorsText()}`)
      assert.ok(holds(def === 'Header' ? 'Id' : 'VersionKey', key), key)
    }
  }
  // The writer and the schema take the same names and ids.
  assert.equal(PIPELINE_NAME.source, SCHEMA.$defs.Name!.pattern)
  for (const id of ['p', 'a b', 'a/b', '', 'x'.repeat(200), 'x'.repeat(201), 'a\n']) {
    assert.equal(PIPELINE_ID.test(id), holds('Id', id), JSON.stringify(id))
  }
})

test('saved pipelines are the owner’s own', async () => {
  const backend = fresh()
  const mine = createPipelines(backend)
  const theirs = createPipelines(backend, { owner: 'other' })
  await mine.save(save('p', 'one', 1, 1))
  assert.deepEqual(await theirs.list(), [])
  assert.equal(await theirs.delete('p'), false)
  assert.deepEqual(await theirs.save(save('q', 'one', 1, 1)), { id: 'q', version: 1 })
  assert.equal((await rowsOf(backend, PIPELINES_NS)).length, 1)
  assert.equal((await rowsOf(backend, PIPELINES_NS, 'other')).length, 1)
})
