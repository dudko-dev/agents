// The search index with its vectors on the storage ports (`storage/vectors.ts`): the engine over it
// against the engine over a store that keeps them itself, on the contract's reference backend. The
// same beside the IndexedDB store it stands for is in the store package's
// `e2e/adapters-knowledge.spec.ts`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import {
  KnowledgeEngine,
  MemoryKnowledgeStore,
  type KnowledgeDoc,
  type KnowledgeStore,
  type StoredChunk,
  type StoredDoc,
} from '../src/knowledge/engine.ts'
import { textHash, type StoredVector } from '../src/knowledge/vectors.ts'
import type { PortBackend } from '../src/storage/ports.ts'
import { NO_VECTORS, PortKnowledgeStore, forgetVectors } from '../src/storage/vectors.ts'

const MODEL = 'google|gemini-embedding-001|768'
const OLD = 'old'
const OTHER = 'openai|text-embedding-3-small|768'
const PIPES = 'Payment for the pipe repair, settled on Friday.'
const GARDEN = 'Compost and raised beds by the shed.'

const toy = (text: string) => [/pipe|payment/i, /compost|beds/i].map((re) => +re.test(text) + 0.05)

const fileDoc = (path: string, text: string, updatedAt = 1): KnowledgeDoc => ({
  kind: 'file',
  key: `file:${path}`,
  sig: `${text.length}:${updatedAt}`,
  updatedAt,
  path,
  format: 'markdown',
  text,
})

const embedAll = async (engine: KnowledgeEngine, model = MODEL) => {
  await engine.vectorModel(model)
  let sent = 0
  for (;;) {
    const items = await engine.pending(model, 32)
    if (!items.length) return sent
    sent += items.length
    await engine.putVectors(
      model,
      items.map((i) => ({ id: i.id, hash: i.hash, vector: toy(i.text) })),
    )
  }
}

/** The vectors a backend holds, by text hash. */
const held = async (backend: PortBackend) =>
  (
    (await backend.call('vectors.list', { limit: 500 })) as { items: { textHash: string }[] }
  ).items.map((v) => v.textHash)

const hashes = (...texts: string[]) => texts.map(textHash).sort()

/** `backend`, with `before` run ahead of every call: it may throw. */
const watched = (backend: PortBackend, before: (op: string) => void): PortBackend => ({
  call: async (op, args) => {
    before(op)
    return backend.call(op, args)
  },
})

const without = (backend: PortBackend, ...ops: string[]): PortBackend =>
  watched(backend, (op) => {
    if (ops.includes(op))
      throw Object.assign(new Error(`not implemented: ${op}`), { code: 'invalid_argument' })
  })

const lacking = (backend: PortBackend) =>
  without(backend, 'vectors.forget', 'vectors.get', 'vectors.delete')

const stored = (doc: string, texts: string[]): [StoredDoc, StoredChunk[]] => [
  { key: doc, kind: 'file', sig: 's', updatedAt: 1, chars: 1, title: doc },
  texts.map((text, n) => ({
    id: `${doc}#${n}`,
    doc,
    from: 1,
    to: 1,
    heading: '',
    text,
    terms: [],
    counts: [],
    length: 0,
    title: [],
  })),
]

const vectorOf = (chunk: StoredChunk, model = MODEL): StoredVector => ({
  id: chunk.id,
  doc: chunk.doc,
  model,
  hash: textHash(chunk.text),
  v: Float32Array.of(0.6, -0.8),
})

const all = async (store: KnowledgeStore) => {
  const out: string[] = []
  await store.eachVector((v) => out.push(`${v.id} ${v.doc} ${v.model} ${[...v.v].join()}`))
  return out.sort()
}

describe('PortKnowledgeStore', () => {
  test('the engine answers over the ports as over a store that keeps its own vectors', async () => {
    const run = async (store: KnowledgeStore) => {
      const engine = new KnowledgeEngine(store, { random: () => 0 })
      const said: unknown[] = []
      const note = async (label: string) => {
        const hits = await engine.search({
          kind: 'file',
          query: 'plumber invoice',
          limit: 8,
          semantic: { model: MODEL, vector: toy(PIPES) },
        })
        // A second engine reads what is stored, as the next visit does.
        const next = new KnowledgeEngine(store)
        await next.open()
        said.push([label, engine.vectorStatus(), hits, next.vectorStatus()])
      }
      await engine.put(fileDoc('/a.md', `# One\n\n${PIPES}\n\n# Two\n\n${GARDEN}\n`))
      await engine.put(fileDoc('/b.md', 'Something else entirely.'))
      await embedAll(engine)
      await note('embedded')
      await engine.put(fileDoc('/a.md', `# One\n\n${PIPES}\n\n# Two\n\nChanged.\n`, 2))
      await note('a part changed')
      await embedAll(engine)
      await engine.remove(['file:/b.md'])
      await note('a document removed')
      await engine.vectorModel(OTHER)
      await note('another model')
      await embedAll(engine, OTHER)
      await note('embedded again')
      await engine.vectorModel(undefined)
      await note('off')
      return said
    }
    const own = await run(new MemoryKnowledgeStore())
    const ports = await run(
      new PortKnowledgeStore(new MemoryKnowledgeStore(), createMemoryBackend()),
    )
    assert.deepEqual(ports, own)
  })

  test('a text in two places has one vector, kept until the last of them goes', async () => {
    const backend = createMemoryBackend()
    const store = new PortKnowledgeStore(new MemoryKnowledgeStore(), backend)
    const engine = new KnowledgeEngine(store)
    await engine.put(fileDoc('/a.md', PIPES))
    await engine.put(fileDoc('/copy.md', PIPES))
    await engine.put(fileDoc('/garden.md', GARDEN))
    await embedAll(engine)
    assert.deepEqual((await held(backend)).sort(), hashes(PIPES, GARDEN))
    assert.equal(engine.vectorStatus().embedded, 3)
    await engine.remove(['file:/copy.md', 'file:/copy.md'])
    assert.deepEqual((await held(backend)).sort(), hashes(PIPES, GARDEN))
    await engine.remove(['file:/a.md'])
    assert.deepEqual(await held(backend), hashes(GARDEN))
    await engine.put(fileDoc('/garden.md', 'Changed.', 2))
    assert.deepEqual(await held(backend), [])
  })

  test('what leaves is read from the disk: another worker wrote the same document since', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    const mine = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await mine.put(fileDoc('/a.md', PIPES))
    await embedAll(mine)
    // Another tab's worker reads the index, and writes the file's next text and its vector.
    const other = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await other.put(fileDoc('/a.md', GARDEN, 2))
    await embedAll(other)
    assert.deepEqual(await held(backend), hashes(GARDEN))
    await mine.remove(['file:/a.md'])
    assert.deepEqual(await held(backend), [])
  })

  test('a later visit knows what each chunk holds before it removes anything', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    const first = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await first.put(fileDoc('/a.md', PIPES))
    await first.put(fileDoc('/copy.md', PIPES))
    await first.put(fileDoc('/garden.md', GARDEN))
    await embedAll(first)
    // The store itself, with nothing read yet.
    const next = new PortKnowledgeStore(disk, backend)
    await next.remove(['file:/copy.md', 'file:/garden.md'])
    assert.deepEqual(await held(backend), hashes(PIPES))
  })

  test('the vectors go before the text: a failure between leaves no vector without it', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    let fail = ''
    const store = new PortKnowledgeStore(
      disk,
      watched(backend, (op) => {
        if (op === fail) throw new Error('lost')
      }),
    )
    const engine = new KnowledgeEngine(store)
    await engine.put(fileDoc('/a.md', PIPES))
    await embedAll(engine)
    fail = 'vectors.delete'
    await assert.rejects(engine.remove(['file:/a.md']), /lost/)
    await assert.rejects(engine.put(fileDoc('/a.md', GARDEN, 2)), /lost/)
    assert.equal([...disk.chunksById.values()][0]!.text, PIPES)
    fail = ''
    const replace = disk.replace.bind(disk)
    disk.replace = async () => {
      throw new Error('full')
    }
    await assert.rejects(engine.put(fileDoc('/a.md', GARDEN, 2)), /full/)
    assert.deepEqual(await held(backend), [])
    // The text stayed: it is embedded again.
    disk.replace = replace
    assert.equal(await embedAll(new KnowledgeEngine(store)), 1)
  })

  test('more chunks than one call takes are read and removed in batches', async () => {
    const calls: [string, number][] = []
    const memory = createMemoryBackend()
    const backend: PortBackend = {
      call: (op, args) => {
        if (Array.isArray(args.hashes)) calls.push([op, args.hashes.length])
        return memory.call(op, args)
      },
    }
    const store = new PortKnowledgeStore(new MemoryKnowledgeStore(), backend)
    const [doc, chunks] = stored(
      'file:/big',
      Array.from({ length: 1201 }, (_, i) => `piece ${i}`),
    )
    await store.replace(doc, chunks)
    await store.resetVectors(MODEL)
    assert.equal(
      await store.putVectors(
        MODEL,
        chunks.map((c) => vectorOf(c)),
      ),
      true,
    )
    calls.length = 0
    assert.equal((await all(store)).length, 1201)
    assert.equal((await store.vectorsOf(chunks.map((c) => c.id))).length, 1201)
    await store.remove([doc.key])
    assert.deepEqual(
      calls.map(([op, n]) => `${op} ${n}`),
      ['get', 'get', 'delete'].flatMap((op) => [500, 500, 201].map((n) => `vectors.${op} ${n}`)),
    )
    assert.deepEqual(await held(memory), [])
  })

  test('off in one tab while another has a batch out: forgotten, and the batch is refused', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    const a = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await a.put(fileDoc('/a.md', PIPES))
    await a.put(fileDoc('/b.md', GARDEN))
    await a.vectorModel(MODEL)
    const [one, two] = await a.pending(MODEL, 2)
    await a.putVectors(MODEL, [{ id: one!.id, hash: one!.hash, vector: toy(one!.text) }])
    // The page of another tab turns it off.
    await forgetVectors(backend)
    assert.equal(
      await a.putVectors(MODEL, [{ id: two!.id, hash: two!.hash, vector: toy(two!.text) }]),
      0,
    )
    assert.deepEqual(await held(backend), [])
    assert.deepEqual(await backend.call('vectors.model', {}), { model: null })
    assert.equal(a.vectorStatus().model, undefined)
    assert.deepEqual(await a.pending(MODEL, 2), [])
  })

  test('the model already current keeps its vectors (the old store cleared them)', async () => {
    const backend = createMemoryBackend()
    const store = new PortKnowledgeStore(new MemoryKnowledgeStore(), backend)
    const [doc, chunks] = stored('file:/a', [PIPES])
    await store.replace(doc, chunks)
    await store.resetVectors(MODEL)
    await store.putVectors(MODEL, [vectorOf(chunks[0]!)])
    await store.resetVectors(MODEL)
    assert.deepEqual(await held(backend), hashes(PIPES))
  })

  test('an index built anew keeps the vectors: only a changed text is embedded again', async () => {
    // With the model told before the documents come back, as the service does, or after.
    for (const told of ['before', 'after']) {
      const backend = createMemoryBackend()
      const disk = new MemoryKnowledgeStore()
      const engine = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
      await engine.put(fileDoc('/a.md', PIPES))
      await engine.put(fileDoc('/garden.md', GARDEN))
      await embedAll(engine)
      const rebuilt = new KnowledgeEngine(new PortKnowledgeStore(disk, backend), {
        tokenizer: 'new',
      })
      assert.deepEqual(await rebuilt.open(), { rebuilt: true })
      assert.equal(disk.chunksById.size, 0)
      assert.deepEqual((await held(backend)).sort(), hashes(PIPES, GARDEN))
      if (told === 'before') await rebuilt.vectorModel(MODEL)
      await rebuilt.put(fileDoc('/a.md', PIPES))
      await rebuilt.put(fileDoc('/garden.md', 'Changed.', 2))
      if (told === 'after') await rebuilt.vectorModel(MODEL)
      else assert.equal(rebuilt.vectorStatus().pending, 1, 'told before: known at once')
      assert.equal(await embedAll(rebuilt), 1, told)
      assert.equal(rebuilt.vectorStatus().pending, 0)
    }
  })

  test('turned off after a rebuild, with none read here yet, they are forgotten', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    const engine = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await engine.put(fileDoc('/a.md', PIPES))
    await embedAll(engine)
    const rebuilt = new KnowledgeEngine(new PortKnowledgeStore(disk, backend), { tokenizer: 'new' })
    await rebuilt.open()
    await rebuilt.vectorModel(undefined)
    assert.deepEqual(await held(backend), [])
    assert.deepEqual(await backend.call('vectors.model', {}), { model: null })
  })

  test('another model after a rebuild empties them, the same one keeps them', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    const engine = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await engine.put(fileDoc('/a.md', PIPES))
    await embedAll(engine)
    const rebuilt = new KnowledgeEngine(new PortKnowledgeStore(disk, backend), { tokenizer: 'new' })
    await rebuilt.vectorModel(MODEL)
    assert.deepEqual(await held(backend), hashes(PIPES))
    await rebuilt.vectorModel(OTHER)
    assert.deepEqual(await held(backend), [])
  })

  test('text no document holds is removed only once every document is in the index', async () => {
    const backend = createMemoryBackend()
    const disk = new MemoryKnowledgeStore()
    const first = new KnowledgeEngine(new PortKnowledgeStore(disk, backend))
    await first.put(fileDoc('/a.md', PIPES))
    await first.put(fileDoc('/garden.md', GARDEN))
    await first.put(fileDoc('/gone.md', 'Deleted since.'))
    await embedAll(first)
    const store = new PortKnowledgeStore(disk, backend)
    const engine = new KnowledgeEngine(store, { tokenizer: 'new' })
    const all = ['file:/a.md', 'file:/garden.md']
    await engine.put(fileDoc('/a.md', PIPES))
    assert.equal(await store.keepIndexed(all), false)
    assert.equal((await held(backend)).length, 3)
    await engine.put(fileDoc('/garden.md', GARDEN))
    // A document with no text at all is in the index all the same.
    await engine.put(fileDoc('/empty.md', ''))
    assert.equal(await store.keepIndexed([...all, 'file:/empty.md']), true)
    assert.deepEqual((await held(backend)).sort(), hashes(PIPES, GARDEN))
    // What another worker put since is held too.
    const other = new KnowledgeEngine(new PortKnowledgeStore(disk, backend), { tokenizer: 'new' })
    await other.put(fileDoc('/theirs.md', 'Put by the other tab.'))
    await embedAll(other)
    assert.equal(await store.keepIndexed(all), true)
    assert.deepEqual((await held(backend)).sort(), hashes(PIPES, GARDEN, 'Put by the other tab.'))
  })

  test('a backend without the three: no search by meaning, with a reason; words as ever', async () => {
    const memory = createMemoryBackend()
    // What an earlier backend of the person's left.
    await memory.call('vectors.setModel', { model: MODEL })
    await memory.call('vectors.put', {
      model: MODEL,
      items: [{ textHash: OLD, dim: 1, vec: 'AACAPw==' }],
    })
    const calls: string[] = []
    const backend = lacking(watched(memory, (op) => calls.push(op)))
    const store = new PortKnowledgeStore(new MemoryKnowledgeStore(), backend)
    assert.equal(await store.unsupported(), NO_VECTORS)
    const engine = new KnowledgeEngine(store)
    await engine.put(fileDoc('/a.md', PIPES))
    await assert.rejects(engine.vectorModel(MODEL), {
      name: 'VectorsUnsupported',
      message: NO_VECTORS,
    })
    assert.equal(engine.vectorStatus().model, undefined)
    assert.deepEqual(await engine.pending(MODEL, 8), [])
    assert.equal(await store.vectorModel(), undefined)
    const [doc, chunks] = stored('file:/b', [GARDEN])
    await store.replace(doc, chunks)
    assert.equal(await store.putVectors(MODEL, [vectorOf(chunks[0]!)]), false)
    assert.deepEqual(await all(store), [])
    await engine.remove(['file:/a.md'])
    assert.equal((await engine.search({ kind: 'file', query: 'payment', limit: 8 })).length, 0)
    await engine.put(fileDoc('/a.md', PIPES))
    assert.equal((await engine.search({ kind: 'file', query: 'payment', limit: 8 })).length, 1)
    assert.equal(await store.keepIndexed([]), false)
    // None of the calls it does have is made instead: nothing is listed, cleared or written.
    assert.deepEqual(
      calls.filter((op) => op.startsWith('vectors.')),
      [],
    )
    // Turned off by the page: what there was is cleared (the name cannot be forgotten there).
    assert.deepEqual(await held(memory), [OLD])
    await forgetVectors(backend)
    assert.deepEqual(await held(memory), [])
  })

  test('all three or none: one of them missing is no search by meaning', async () => {
    for (const op of ['vectors.get', 'vectors.delete', 'vectors.forget']) {
      const store = new PortKnowledgeStore(
        new MemoryKnowledgeStore(),
        without(createMemoryBackend(), op),
      )
      assert.equal(await store.unsupported(), NO_VECTORS, op)
    }
  })

  test('asking what a backend can do changes nothing in it', async () => {
    const backend = createMemoryBackend()
    await backend.call('vectors.setModel', { model: MODEL })
    const before = await backend.call('conformance.dump', {})
    const store = new PortKnowledgeStore(new MemoryKnowledgeStore(), backend)
    assert.equal(await store.unsupported(), undefined)
    assert.deepEqual(await backend.call('conformance.dump', {}), before)
  })

  test('a probe that failed for another reason is made again', async () => {
    let fail = true
    const store = new PortKnowledgeStore(
      new MemoryKnowledgeStore(),
      watched(createMemoryBackend(), (op) => {
        if (op === 'vectors.get' && fail) throw new Error('lost')
      }),
    )
    await assert.rejects(store.vectorModel(), /lost/)
    fail = false
    assert.equal(await store.unsupported(), undefined)
  })
})
