import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { embedFailureOf, embedderFor } from '../src/agent/embed.ts'
import { Workspace } from '../src/files/workspace.ts'
import {
  KnowledgeEngine,
  MemoryKnowledgeStore,
  answerKnowledge,
  keptVectors,
  type KnowledgeDoc,
  type KnowledgeRequest,
  type KnowledgeResponse,
} from '../src/knowledge/engine.ts'
import { EMBEDDING_LIMITS } from '../src/knowledge/limits.ts'
import { INDEX_FORMAT } from '../src/knowledge/engine.ts'
import { TOKENIZER_ID } from '../src/knowledge/tokenize.ts'
import { EmbedError, type Embedder, type SemanticProgress } from '../src/knowledge/progress.ts'
import { fuseRankings, type Scored } from '../src/knowledge/rank.ts'
import { KnowledgeService, type KnowledgeWorkerLike } from '../src/knowledge/service.ts'
import type { ChatSource } from '../src/knowledge/sources.ts'
import { createKnowledgeTools } from '../src/knowledge/tools.ts'
import { cosine, semanticCut, textHash, unitVector } from '../src/knowledge/vectors.ts'
import {
  canEmbed,
  embeddingEstimate,
  embeddingKey,
  pickEmbeddingModel,
  resolveEmbeddingProvider,
} from '../src/models/embeddings.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import { parseQwenModels } from '../src/providers/list/qwen.ts'
import { PROVIDER_IDS } from '../src/providers/types.ts'
import { DATABASES, STORAGE } from '../src/storage.ts'

/**
 * "Search by meaning" (`knowledge/vectors.ts`, the vectors of `engine.ts` / `db.ts`, the embedding
 * loop of `service.ts`, `agent/embed.ts`, `models/embeddings.ts`): the fusion with and without a
 * semantic list, cosine, the vector store (model change, chunk change, removal, "off"), the bounds
 * of the work, off = no request, only indexed chunks are sent, a failure keeps BM25. Each guard has
 * a mutation check (the PR lists them). Neutral test data; no provider is called.
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

/** A toy embedding of concepts, not words (as the e2e's scripted model). */
const CONCEPTS = [
  /\b(invoice|payment|paid|bill|settled)\b/gi,
  /\b(plumber|pipe|pipes|leak|repair)\b/gi,
  /\b(garden|compost|beds|shed)\b/gi,
]
const toy = (text: string) => [...CONCEPTS.map((re) => (text.match(re) ?? []).length), 0.05]

const fileDoc = (path: string, text: string, updatedAt = 1): KnowledgeDoc => ({
  kind: 'file',
  key: `file:${path}`,
  sig: `${text.length}:${updatedAt}`,
  updatedAt,
  path,
  format: 'markdown',
  text,
})

const MODEL = 'google|gemini-embedding-001|768'

/** Embed every pending chunk of an engine with the toy model. */
const embedAll = async (engine: KnowledgeEngine, model = MODEL) => {
  await engine.vectorModel(model)
  for (;;) {
    const items = await engine.pending(model, 32)
    if (!items.length) return
    await engine.putVectors(
      model,
      items.map((i) => ({ id: i.id, hash: i.hash, vector: toy(i.text) })),
    )
  }
}

describe('cosine, unit vectors and the cut', () => {
  test('a unit vector: length one; empty, zero, not finite or too long refused', () => {
    const v = unitVector([3, 4])!
    assert.ok(Math.abs(v[0] - 0.6) < 1e-6 && Math.abs(v[1] - 0.8) < 1e-6)
    for (const bad of [[], [0, 0], [1, Number.NaN], [1, Infinity], new Array(5000).fill(1)])
      assert.equal(unitVector(bad), undefined)
  })
  test('cosine: 1 for the same direction, 0 across, 0 for sizes that differ', () => {
    const a = unitVector([1, 1])!
    assert.ok(Math.abs(cosine(a, unitVector([2, 2])!) - 1) < 1e-6)
    assert.ok(Math.abs(cosine(a, unitVector([1, -1])!)) < 1e-6)
    assert.equal(cosine(a, unitVector([1, 1, 1])!), 0)
  })
  test('the cut: only those near the best, at most the candidates', () => {
    const s = (id: string, score: number): Scored => ({ id, doc: id, score })
    assert.deepEqual(
      semanticCut([s('a', 0.9), s('b', 0.8), s('c', 0.5)]).map((x) => x.id),
      ['a', 'b'],
    )
    assert.equal(
      semanticCut(Array.from({ length: 100 }, (_, i) => s(`x${i}`, 1))).length,
      EMBEDDING_LIMITS.candidates,
    )
    assert.deepEqual(semanticCut([s('a', 0), s('b', -0.2)]), [])
  })
  test('the text hash: the same text the same, another text another', () => {
    assert.equal(textHash('one'), textHash('one'))
    assert.notEqual(textHash('one'), textHash('two'))
    assert.notEqual(textHash('ab'), textHash('ba'))
  })
})

describe('the fusion: with a semantic list and without', () => {
  const lex: Scored[] = [
    { id: 'a#0', doc: 'a', score: 7.5 },
    { id: 'b#0', doc: 'b', score: 3.1 },
  ]
  test('without one (empty), BM25 comes back as it is - its scores kept', () => {
    assert.deepEqual(fuseRankings([lex, []]), lex)
    assert.deepEqual(fuseRankings([lex]), lex)
  })
  test('with one, a chunk only meaning finds is in; one both find ranks first', () => {
    const sem: Scored[] = [
      { id: 'b#0', doc: 'b', score: 0.9 },
      { id: 'c#0', doc: 'c', score: 0.8 },
    ]
    const fused = fuseRankings([lex, sem])
    assert.equal(fused[0].id, 'b#0')
    assert.ok(fused.some((s) => s.id === 'c#0'))
  })
})

describe('the vectors in the index', () => {
  const PIPES = 'Payment for the pipe repair, settled on Friday.'
  const GARDEN = 'Compost and raised beds by the shed.'

  test('search by meaning finds what words miss; without a query vector, BM25 alone as before', async () => {
    const engine = new KnowledgeEngine(new MemoryKnowledgeStore())
    await engine.put(fileDoc('/pipes.md', PIPES))
    await engine.put(fileDoc('/garden.md', GARDEN))
    await embedAll(engine)
    const req = { kind: 'file' as const, query: 'plumber invoice', limit: 8 }
    assert.deepEqual(await engine.search(req), [])
    const hits = await engine.search({
      ...req,
      semantic: { model: MODEL, vector: toy('plumber invoice') },
    })
    assert.deepEqual(
      hits.map((h) => ('path' in h ? h.path : '')),
      ['/pipes.md'],
    )
    // Another model's vector, or another size: not used.
    for (const semantic of [
      { model: 'openai|text-embedding-3-small|768', vector: toy('plumber invoice') },
      { model: MODEL, vector: [1, 2] },
    ])
      assert.deepEqual(await engine.search({ ...req, semantic }), [])
  })

  test('another model clears every vector (on disk too); none - off - keeps nothing', async () => {
    const store = new MemoryKnowledgeStore()
    const engine = new KnowledgeEngine(store)
    await engine.put(fileDoc('/pipes.md', PIPES))
    await embedAll(engine)
    assert.equal(store.vectorsById.size, 1)
    let status = await engine.vectorModel('openai|text-embedding-3-small|768')
    assert.equal(store.vectorsById.size, 0)
    assert.equal(status.embedded, 0)
    await embedAll(engine, 'openai|text-embedding-3-small|768')
    assert.equal(store.vectorsById.size, 1)
    status = await engine.vectorModel(undefined)
    assert.equal(store.vectorsById.size, 0)
    assert.equal(await store.vectorModel(), undefined)
  })

  test('a chunk whose text changed, or that is gone, drops its vector; an unchanged one keeps it', async () => {
    const store = new MemoryKnowledgeStore()
    const engine = new KnowledgeEngine(store)
    await engine.put(fileDoc('/a.md', `# One\n\n${PIPES}\n\n# Two\n\n${GARDEN}\n`))
    await embedAll(engine)
    assert.equal(store.vectorsById.size, 2)
    // The second part changes: its vector goes, the first one's stays.
    await engine.put(fileDoc('/a.md', `# One\n\n${PIPES}\n\n# Two\n\nSomething else.\n`, 2))
    assert.deepEqual([...store.vectorsById.keys()], ['file:/a.md#0'])
    assert.equal(engine.vectorStatus().pending, 1)
    await engine.remove(['file:/a.md'])
    assert.equal(store.vectorsById.size, 0)
    assert.equal(engine.vectorStatus().embedded, 0)
  })

  test('keptVectors: the same id with the same text only', () => {
    const kept = keptVectors(
      [
        { id: 'd#0', hash: textHash('x') },
        { id: 'd#1', hash: textHash('y') },
        { id: 'd#2', hash: textHash('z') },
      ],
      [
        { id: 'd#0', text: 'x' },
        { id: 'd#1', text: 'changed' },
      ],
    )
    assert.deepEqual([...kept], ['d#0'])
  })

  test('only chunks the index holds are handed out - cut, at most the max - and only their vectors are kept', async () => {
    const store = new MemoryKnowledgeStore()
    const engine = new KnowledgeEngine(store, { random: () => 0 })
    const long = `# Long\n\n${'word '.repeat(390)}\n`
    await engine.put(fileDoc('/long.md', long))
    await engine.put(fileDoc('/pipes.md', PIPES, 2))
    await engine.vectorModel(MODEL)
    const held = new Set([...store.chunksById.values()].map((c) => c.text))
    const items = await engine.pending(MODEL, 1)
    assert.equal(items.length, 1)
    for (const i of await engine.pending(MODEL, 32)) {
      assert.ok(i.text.length <= EMBEDDING_LIMITS.maxChunkChars)
      assert.ok(
        [...held].some((t) => t.startsWith(i.text)),
        i.text,
      )
    }
    // Another model asks: nothing handed out.
    assert.deepEqual(await engine.pending('other|m|1', 32), [])
    // A vector for a chunk it does not hold, of a stale text, of another model, or not a vector: refused.
    const [one] = await engine.pending(MODEL, 1)
    assert.equal(
      await engine.putVectors(MODEL, [
        { id: 'file:/nope.md#0', hash: one.hash, vector: [1, 2, 3, 1] },
        { id: one.id, hash: textHash('older text'), vector: [1, 2, 3, 1] },
        { id: one.id, hash: one.hash, vector: [Number.NaN, 1, 1, 1] },
      ]),
      0,
    )
    assert.equal(await engine.putVectors('other|m|1', [{ ...one, vector: [1, 1, 1, 1] }]), 0)
    assert.equal(store.vectorsById.size, 0)
    assert.equal(await engine.putVectors(MODEL, [{ ...one, vector: [1, 1, 1, 1] }]), 1)
    // All of one size: another length is refused.
    const [two] = (await engine.pending(MODEL, 32)).filter((i) => i.id !== one.id)
    assert.equal(await engine.putVectors(MODEL, [{ ...two, vector: [1, 1] }]), 0)
  })

  test('a chunk longer than the bound (a stored one of another build) is handed out cut', async () => {
    const store = new MemoryKnowledgeStore({ format: INDEX_FORMAT, tokenizer: TOKENIZER_ID })
    const long = 'x'.repeat(3_000)
    store.docsByKey.set('file:/l.md', {
      key: 'file:/l.md',
      kind: 'file',
      sig: '1',
      updatedAt: 1,
      chars: long.length,
      title: '/l.md',
    })
    store.chunksById.set('file:/l.md#0', {
      id: 'file:/l.md#0',
      doc: 'file:/l.md',
      from: 1,
      to: 1,
      heading: '',
      text: long,
      terms: ['x'],
      counts: [1],
      length: 1,
      title: [],
    })
    const engine = new KnowledgeEngine(store)
    await engine.vectorModel(MODEL)
    const [item] = await engine.pending(MODEL, 32)
    assert.equal(item.text.length, EMBEDDING_LIMITS.maxChunkChars)
  })

  test('a vector another tab made is taken from the database, not sent again', async () => {
    const store = new MemoryKnowledgeStore()
    const a = new KnowledgeEngine(store)
    await a.put(fileDoc('/pipes.md', PIPES))
    await a.vectorModel(MODEL)
    const b = new KnowledgeEngine(store)
    await b.open()
    await b.vectorModel(MODEL)
    await embedAll(a)
    assert.deepEqual(await b.pending(MODEL, 32), [])
    assert.equal(b.vectorStatus().embedded, 1)
  })

  test(`at most ${EMBEDDING_LIMITS.maxVectors} vectors`, async () => {
    assert.equal(EMBEDDING_LIMITS.maxVectors, 8_000)
    const engine = new KnowledgeEngine(new MemoryKnowledgeStore())
    await engine.put(fileDoc('/pipes.md', PIPES))
    await engine.vectorModel(MODEL)
    const was = EMBEDDING_LIMITS.maxVectors
    ;(EMBEDDING_LIMITS as { maxVectors: number }).maxVectors = 0
    try {
      assert.deepEqual(await engine.pending(MODEL, 32), [])
      assert.equal(engine.vectorStatus().full, true)
    } finally {
      ;(EMBEDDING_LIMITS as { maxVectors: number }).maxVectors = was
    }
  })
})

// ── the service ─────────────────────────────────────────────────────────────────────────────────

const inPage = (
  store = new MemoryKnowledgeStore(),
  tamper: (res: KnowledgeResponse) => KnowledgeResponse = (r) => r,
) => {
  let queue: Promise<unknown> = Promise.resolve()
  const make = (): KnowledgeWorkerLike => {
    const engine = new KnowledgeEngine(store)
    const own = new Map<string, ((e: { data: unknown }) => void)[]>()
    let ended = false
    return {
      postMessage: (req: KnowledgeRequest) => {
        queue = queue.then(async () => {
          const res: KnowledgeResponse = tamper(await answerKnowledge(engine, req))
          if (!ended) for (const l of own.get('message') ?? []) l({ data: res })
        })
      },
      addEventListener: (type: string, l: (e: { data: unknown }) => void) =>
        own.set(type, [...(own.get(type) ?? []), l]),
      terminate: () => {
        ended = true
      },
    } as unknown as KnowledgeWorkerLike
  }
  return { make, store }
}

const noChats: ChatSource = { list: async () => [], get: async () => undefined }

/** An embedder that records every request, answering the toy vectors or failing as asked. */
const recording = (fail?: (n: number) => EmbedError | undefined, maxPerCall?: number) => {
  const calls: { texts: string[]; purpose: string }[] = []
  const embedder: Embedder = {
    key: MODEL,
    ...(maxPerCall ? { maxPerCall } : {}),
    embed: async (texts, purpose) => {
      calls.push({ texts, purpose })
      const err = fail?.(calls.length)
      if (err) throw err
      return { vectors: texts.map(toy), tokens: texts.join('').length }
    },
  }
  return { embedder, calls }
}

const setup = async (
  files: Record<string, string>,
  tamper?: (res: KnowledgeResponse) => KnowledgeResponse,
) => {
  const worker = inPage(undefined, tamper)
  const ws = new Workspace({ memory: true })
  for (const [path, text] of Object.entries(files)) await ws.write(path, text)
  let clock = 0
  const waits: number[] = []
  const progress: SemanticProgress[] = []
  const service = new KnowledgeService({
    worker: worker.make,
    files: ws,
    chats: noChats,
    settleMs: 0,
    startDelayMs: 0,
    now: () => clock,
    sleep: async (ms) => {
      waits.push(ms)
      clock += ms
    },
    onProgress: (p) => progress.push(p),
  })
  const tools = createKnowledgeTools({
    index: service,
    chats: noChats,
    currentChat: () => undefined,
  })
  const spent: { usage: unknown; phase: unknown }[] = []
  const searchFiles = async (query: string) =>
    (await (
      tools.search_files as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }
    ).execute(
      { query },
      { agentRun: { addUsage: (usage: unknown, phase: unknown) => spent.push({ usage, phase }) } },
    )) as { hits: { path: string }[] }
  /** Until the work settles (built, failed, stopped). */
  const settled = async () => {
    for (let i = 0; i < 400; i++) {
      await service.idle()
      await new Promise((r) => setImmediate(r))
      if (!['starting', 'building', 'waiting'].includes(service.semanticState)) {
        await new Promise((r) => setImmediate(r))
        if (!['starting', 'building', 'waiting'].includes(service.semanticState)) return
      }
    }
    throw new Error(`still ${service.semanticState}`)
  }
  return { worker, service, waits, progress, searchFiles, spent, settled, clock: () => clock }
}

const PIPES = 'Payment for the pipe repair, settled on Friday.'
const GARDEN = 'Compost and raised beds by the shed.'

describe('the service: off sends nothing; on, only what the index holds, within the bounds', () => {
  test('off (the default): the index is built and searched - and the embedder is never called', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const { embedder, calls } = recording()
    s.service.setEnabled(true)
    await s.service.idle()
    assert.equal(s.service.semanticState, 'off')
    const hits = await s.searchFiles('plumber invoice')
    assert.deepEqual(hits.hits, [])
    assert.equal(calls.length, 0)
    // On, then off again: nothing more is sent, and the vectors are gone.
    s.service.setSemantic(embedder)
    await s.settled()
    const sent = calls.length
    assert.ok(sent > 0)
    s.service.setSemantic(undefined)
    await s.service.idle()
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(s.worker.store.vectorsById.size, 0)
    await s.searchFiles('plumber invoice')
    assert.equal(calls.length, sent)
  })

  test('on: every text sent is a chunk the index holds; the query once; its tokens charged as a search', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const { embedder, calls } = recording()
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    const held = new Set([...s.worker.store.chunksById.values()].map((c) => c.text))
    const docs = calls.filter((c) => c.purpose === 'document')
    for (const c of docs) for (const t of c.texts) assert.ok(held.has(t), t)
    assert.equal(s.worker.store.vectorsById.size, held.size)
    const found = await s.searchFiles('plumber invoice')
    assert.deepEqual(
      found.hits.map((h) => h.path),
      ['/pipes.md'],
    )
    assert.deepEqual(
      calls.filter((c) => c.purpose === 'query').map((c) => c.texts),
      [['plumber invoice']],
    )
    assert.deepEqual(s.spent, [
      {
        usage: { inputTokens: 15, outputTokens: 0, totalTokens: 15 },
        phase: 'search',
      },
    ])
  })

  test('the bounds: texts per request (the provider’s and ours), characters per text, requests and characters per minute', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 70; i++) files[`/n${i}.md`] = `Note ${i}: ${'garden '.repeat(300)}`
    const s = await setup(files)
    const { embedder, calls } = recording(undefined, 10)
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    for (const c of calls) {
      assert.ok(c.texts.length <= 10, `${c.texts.length} texts`)
      for (const t of c.texts) assert.ok(t.length <= EMBEDDING_LIMITS.maxChunkChars)
    }
    // 70 texts of ~2,100 characters: over 120,000 a minute, so it waited - never past the bounds.
    assert.ok(s.waits.length > 0, 'it waited for the minute')
    const chars = calls.map((c) => c.texts.join('').length)
    assert.ok(chars.every((n) => n <= EMBEDDING_LIMITS.charsPerMinute))
    assert.ok(s.clock() >= 60_000)
  })

  test('the page cuts every text again, whatever the worker handed out', async () => {
    const s = await setup({ '/pipes.md': PIPES }, (res) =>
      res.op === 'pending'
        ? { ...res, items: res.items.map((i) => ({ ...i, text: i.text + 'y'.repeat(3_000) })) }
        : res,
    )
    const { embedder, calls } = recording()
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.ok(calls.length > 0)
    for (const c of calls)
      for (const t of c.texts) assert.ok(t.length <= EMBEDDING_LIMITS.maxChunkChars, `${t.length}`)
  })

  test('at most 32 texts a request whatever the provider takes, and 20 requests a minute', async () => {
    assert.equal(EMBEDDING_LIMITS.perRequest, 32)
    assert.equal(EMBEDDING_LIMITS.requestsPerMinute, 20)
    const files: Record<string, string> = {}
    for (let i = 0; i < 700; i++) files[`/s${i}.md`] = `Short note ${i}.`
    const s = await setup(files)
    const { embedder, calls } = recording(undefined, 2048)
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.ok(calls.every((c) => c.texts.length <= 32))
    assert.equal(calls.length, Math.ceil(700 / 32))
    // 22 requests: the 21st waited for the minute.
    assert.equal(s.waits.length, 1)
  })

  test('a quota answer waits a minute, three times at most, then stops and says so', async () => {
    const s = await setup({ '/pipes.md': PIPES })
    const { embedder, calls } = recording(() => new EmbedError('quota'))
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'failed')
    assert.equal(calls.length, 1 + EMBEDDING_LIMITS.maxQuotaWaits)
    assert.deepEqual(
      s.waits.filter((w) => w === EMBEDDING_LIMITS.quotaWaitMs).length,
      EMBEDDING_LIMITS.maxQuotaWaits,
    )
    assert.equal(s.progress.at(-1)?.failure, 'quota')
  })

  test('a failure (the key refused) stops at once - one request - and search by words goes on', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const { embedder, calls } = recording(() => new EmbedError('refused'))
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'failed')
    assert.equal(calls.length, 1)
    assert.equal(s.progress.at(-1)?.failure, 'refused')
    const words = await s.searchFiles('compost')
    assert.deepEqual(
      words.hits.map((h) => h.path),
      ['/garden.md'],
    )
    // No vectors: the query is not embedded.
    assert.equal(calls.length, 1)
    // Try again: sends again.
    s.service.retrySemantic()
    await s.settled()
    assert.equal(calls.length, 2)
  })

  test('a query that cannot be embedded: BM25 alone, the same hits as off, said in Settings', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const { embedder, calls } = recording((n) => (n > 1 ? new EmbedError('network') : undefined))
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    const found = await s.searchFiles('compost')
    assert.deepEqual(
      found.hits.map((h) => h.path),
      ['/garden.md'],
    )
    assert.equal(calls.at(-1)?.purpose, 'query')
    assert.equal(s.progress.at(-1)?.queryFailed, true)
  })

  test('Stop: nothing more is sent until Resume', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 100; i++) files[`/s${i}.md`] = `Short note ${i}.`
    const s = await setup(files)
    let stop: () => void = () => {}
    const { embedder, calls } = recording((n) => {
      if (n === 1) stop()
      return undefined
    })
    stop = () => s.service.pauseSemantic()
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'paused')
    assert.equal(calls.length, 1)
    s.service.resumeSemantic()
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    assert.ok(calls.length > 1)
  })
})

describe('the providers that embed, and the call', () => {
  test('Google, OpenAI and Qwen embed; Anthropic, DeepSeek, Kimi and OpenRouter do not', () => {
    assert.deepEqual(PROVIDER_IDS.filter(canEmbed), ['google', 'openai', 'qwen'])
  })
  test('the picks from the recorded listings, the person’s choice on top', () => {
    const google = parseGoogleModels(fixture('google-models.json'))
    assert.equal(pickEmbeddingModel('google', google)?.model.id, 'gemini-embedding-001')
    assert.equal(
      pickEmbeddingModel('google', google, 'gemini-embedding-2')?.model.id,
      'gemini-embedding-2',
    )
    // A chat model is never an embedding model.
    assert.equal(pickEmbeddingModel('google', google, 'gemini-3.8-flash')?.chosen, false)
    const openai = parseOpenAIModels(fixture('openai-models.json'))
    assert.match(pickEmbeddingModel('openai', openai)?.model.id ?? '', /^text-embedding-3-/)
    const qwen = parseQwenModels(fixture('qwen-models.json'))
    assert.equal(pickEmbeddingModel('qwen', qwen)?.model.id, 'text-embedding-v4')
    assert.equal(pickEmbeddingModel('anthropic', google), undefined)
  })
  test('who embeds: the choice while connected and able, else the chat’s, else the first', () => {
    const connected = ['anthropic', 'openai', 'google'] as const
    assert.equal(
      resolveEmbeddingProvider({ chosen: 'google', operator: 'openai', connected: [...connected] }),
      'google',
    )
    assert.equal(
      resolveEmbeddingProvider({
        chosen: 'qwen',
        operator: 'anthropic',
        connected: [...connected],
      }),
      'openai',
    )
    assert.equal(
      resolveEmbeddingProvider({
        chosen: undefined,
        operator: 'anthropic',
        connected: ['anthropic'],
      }),
      undefined,
    )
  })
  test('the key of the vectors names the model and its size; the estimate', () => {
    assert.equal(embeddingKey('google', 'gemini-embedding-001'), MODEL)
    assert.equal(
      embeddingKey('openai', 'text-embedding-ada-002'),
      'openai|text-embedding-ada-002|native',
    )
    const e = embeddingEstimate('openai', 'text-embedding-3-small', 4_000_000)
    assert.equal(e.tokens, 1_000_000)
    assert.ok(Math.abs((e.usd ?? 0) - 0.02) < 1e-9)
  })
  test('what a failed call is - never the provider’s text', () => {
    const call = (statusCode: number, body: unknown = {}) => ({ statusCode, body })
    assert.equal(embedFailureOf('openai', undefined), 'network')
    assert.equal(embedFailureOf('openai', call(401)), 'refused')
    assert.equal(embedFailureOf('openai', call(429)), 'quota')
    assert.equal(embedFailureOf('openai', call(402)), 'no-balance')
    assert.equal(embedFailureOf('openai', call(404)), 'not-offered')
    assert.equal(embedFailureOf('qwen', call(400, { error: { code: 'Arrearage' } })), 'no-balance')
    assert.equal(
      embedFailureOf('google', call(400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } })),
      'refused',
    )
    assert.equal(embedFailureOf('openai', call(500)), 'failed')
  })
  test('the embedder: one request of at most the provider’s and our bound, no key - refused', async () => {
    const e = embedderFor(
      { provider: 'qwen', modelId: 'text-embedding-v4', key: 'k' },
      { credential: async () => undefined },
    )!
    assert.equal(e.maxPerCall, 10)
    assert.equal(
      embedderFor(
        { provider: 'openai', modelId: 'text-embedding-3-small', key: 'k' },
        { credential: async () => undefined },
      )!.maxPerCall,
      EMBEDDING_LIMITS.perRequest,
    )
    await assert.rejects(
      e.embed(['x'], 'document', new AbortController().signal),
      (err) => err instanceof EmbedError && err.kind === 'refused',
    )
    assert.equal(
      embedderFor(
        { provider: 'anthropic', modelId: 'x', key: 'k' },
        { credential: async () => ({}) },
      ),
      undefined,
    )
  })
})

describe('where the vectors live', () => {
  test('in the index’s own database (the reserved name), which "Delete everything" deletes', () => {
    const db = readFileSync(new URL('../src/knowledge/db.ts', import.meta.url), 'utf8')
    assert.match(db, /const DB = STORAGE\.knowledge/)
    assert.match(db, /const VECTORS = 'vectors'/)
    assert.ok((DATABASES as readonly string[]).includes(STORAGE.knowledge))
  })
  test('never in a backup: nothing of the backup names the vectors or the index', () => {
    for (const f of ['format.ts', 'write.ts', 'read.ts', 'restore.ts', 'app-io.ts']) {
      const text = readFileSync(new URL(`../src/backup/${f}`, import.meta.url), 'utf8')
      assert.doesNotMatch(text, /vector|STORAGE\.knowledge|knowledge\//i, f)
    }
  })
  test('the worker makes no request: the vectors come from the page, the key never reaches it', () => {
    for (const f of ['vectors.ts', 'engine.ts', 'db.ts', 'knowledge.worker.ts']) {
      const text = readFileSync(new URL(`../src/knowledge/${f}`, import.meta.url), 'utf8')
      assert.doesNotMatch(text, /fetch\(|credential|apiKey|embedMany|from 'ai'/, f)
    }
  })
})
