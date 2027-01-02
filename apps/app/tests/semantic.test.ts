import assert from 'node:assert/strict'
import { createAppRuns } from '../src/agent/runs.ts'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { embedFailureOf, embedderFor } from '../src/agent/embed.ts'
import { Workspace } from '../src/files/workspace.ts'
import {
  BLOCKED,
  KnowledgeEngine,
  MemoryKnowledgeStore,
  answerKnowledge,
  keptVectors,
  type KnowledgeDoc,
  type KnowledgeRequest,
  type KnowledgeResponse,
} from '../src/knowledge/engine.ts'
import {
  DEFAULT_SEMANTIC_FLOOR,
  EMBEDDING_LIMITS,
  SEMANTIC_FLOORS,
  semanticFloor,
} from '../src/knowledge/limits.ts'
import { INDEX_FORMAT } from '../src/knowledge/engine.ts'
import { TOKENIZER_ID } from '../src/knowledge/tokenize.ts'
import { EmbedError, type Embedder, type SemanticProgress } from '../src/knowledge/progress.ts'
import { fuseRankings, type Scored } from '../src/knowledge/rank.ts'
import { KnowledgeService, type KnowledgeWorkerLike } from '../src/knowledge/service.ts'
import type { ChatSource } from '../src/knowledge/sources.ts'
import { createKnowledgeTools } from '../src/knowledge/tools.ts'
import { embeddingTokens } from '../src/knowledge/tokens.ts'
import { cosine, semanticCut, textHash, unitVector } from '../src/knowledge/vectors.ts'
import {
  canEmbed,
  embeddingEstimate,
  embeddingKey,
  keepEmbeddings,
  pickEmbeddingModel,
  resolveEmbeddingProvider,
  resolveSemantic,
  semanticOffOf,
} from '../src/models/embeddings.ts'
import { LISTING_SCHEMA } from '../src/models/tiers.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import { parseQwenModels } from '../src/providers/list/qwen.ts'
import { parseOpenRouterEmbeddingModels } from '../src/providers/list/openrouter.ts'
import { openrouterDefaultable } from '../src/providers/openrouter.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import type { ModelInfo } from '../src/providers/types.ts'
import { PROVIDER_IDS } from '../src/providers/types.ts'
import { DATABASES, STORAGE } from '../src/storage.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { IdbKnowledgeStore } from '../src/knowledge/db.ts'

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
      semanticCut([s('a', 0.9), s('b', 0.8), s('c', 0.5)], 0.1).map((x) => x.id),
      ['a', 'b'],
    )
    assert.equal(
      semanticCut(
        Array.from({ length: 100 }, (_, i) => s(`x${i}`, 1)),
        0.1,
      ).length,
      EMBEDDING_LIMITS.candidates,
    )
    assert.deepEqual(semanticCut([s('a', 0), s('b', -0.2)], 0), [])
  })
  test('the absolute floor: a best match under it finds nothing; over it, none under it', () => {
    const s = (id: string, score: number): Scored => ({ id, doc: id, score })
    // Unrelated chunks of a model whose unrelated text scores ~0.5: without a floor the best of
    // them would always be a hit.
    assert.deepEqual(semanticCut([s('a', 0.55), s('b', 0.5), s('c', 0.48)], 0.65), [])
    assert.deepEqual(
      semanticCut([s('a', 0.8), s('b', 0.66), s('c', 0.64)], 0.65).map((x) => x.id),
      ['a', 'b'],
    )
  })
  test('the floors per model: each provider its own, an unknown model the highest', () => {
    assert.equal(semanticFloor('google|gemini-embedding-001|768'), 0.65)
    assert.equal(semanticFloor('google|gemini-embedding-2|768'), 0.65)
    assert.equal(semanticFloor('openai|text-embedding-3-small|768'), 0.35)
    assert.equal(semanticFloor('openai|text-embedding-ada-002|native'), 0.8)
    assert.equal(semanticFloor('qwen|text-embedding-v4|768'), 0.5)
    assert.equal(semanticFloor('someone|new-model|512'), DEFAULT_SEMANTIC_FLOOR)
    assert.equal(semanticFloor(undefined), DEFAULT_SEMANTIC_FLOOR)
    assert.ok(SEMANTIC_FLOORS.length >= 4)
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
    // Found by meaning alone - none of the query's words: said so in the hit.
    assert.equal(hits[0].match, 'meaning')
    // Found by its words (and by meaning too): no mark.
    const both = await engine.search({
      ...req,
      query: 'pipe repair',
      semantic: { model: MODEL, vector: toy('pipe repair') },
    })
    assert.equal(both[0].match, undefined)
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
  opts: {
    store?: MemoryKnowledgeStore
    ws?: Workspace
    onSleep?: (ms: number) => void | Promise<void>
    exclusive?: <T>(signal: AbortSignal, work: () => Promise<T>) => Promise<T | undefined>
    /** A query's timeout never fires (the clock moves only for the work's waits). */
    noQueryTimeout?: boolean
    chats?: ChatSource
  } = {},
) => {
  const worker = inPage(opts.store, tamper)
  const ws = opts.ws ?? new Workspace({ memory: true })
  for (const [path, text] of Object.entries(files)) await ws.write(path, text)
  let clock = 0
  const waits: number[] = []
  const progress: SemanticProgress[] = []
  const chats = opts.chats ?? noChats
  const service = new KnowledgeService({
    worker: worker.make,
    files: ws,
    chats,
    settleMs: 0,
    startDelayMs: 0,
    now: () => clock,
    sleep: async (ms, signal) => {
      if (opts.noQueryTimeout && ms === EMBEDDING_LIMITS.queryTimeoutMs)
        return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      waits.push(ms)
      clock += ms
      await opts.onSleep?.(ms)
    },
    onProgress: (p) => progress.push(p),
    ...(opts.exclusive ? { exclusive: opts.exclusive } : {}),
  })
  const tools = createKnowledgeTools({ index: service, chats, chatOf: createAppRuns().chatOf })
  const spent: { usage: unknown; phase: unknown }[] = []
  const run = async (name: 'search_files' | 'search_chats', query: string) =>
    (await (
      tools[name] as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }
    ).execute(
      { query },
      { agentRun: { addUsage: (usage: unknown, phase: unknown) => spent.push({ usage, phase }) } },
    )) as { hits: { path?: string; chatId?: string; match?: string }[] }
  const searchFiles = async (query: string) =>
    (await run('search_files', query)) as { hits: { path: string; match?: string }[] }
  const searchChats = (query: string) => run('search_chats', query)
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
  return {
    worker,
    ws,
    service,
    waits,
    progress,
    searchFiles,
    searchChats,
    spent,
    settled,
    clock: () => clock,
  }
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
    // 70 texts of ~2,000 characters: over 30,000 tokens a minute, so it waited - never past the bounds.
    assert.ok(s.waits.length > 0, 'it waited for the minute')
    const tokens = calls.map((c) => embeddingTokens(c.texts.join('')))
    assert.ok(tokens.every((n) => n <= EMBEDDING_LIMITS.tokensPerMinute))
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

describe('the service: what the review found', () => {
  /** A setup whose embedding work is done, every chunk with its vector. */
  const built = async (
    files: Record<string, string> = { '/pipes.md': PIPES, '/garden.md': GARDEN },
  ) => {
    const s = await setup(files, undefined, { noQueryTimeout: true })
    const rec = recording()
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    return { ...s, ...rec }
  }

  test('Stopped: a search sends no query - words alone - until Resume', async () => {
    const s = await built()
    s.service.pauseSemantic()
    assert.equal(s.service.semanticState, 'paused')
    const before = s.calls.length
    const words = await s.searchFiles('compost')
    assert.deepEqual(
      words.hits.map((h) => h.path),
      ['/garden.md'],
    )
    // "plumber invoice" has no word of any file: by meaning it would be found - not while stopped.
    assert.deepEqual((await s.searchFiles('plumber invoice')).hits, [])
    assert.equal(s.calls.length, before, 'no query sent while stopped')
    s.service.resumeSemantic()
    await s.settled()
    await s.searchFiles('plumber invoice')
    assert.equal(s.calls.at(-1)?.purpose, 'query')
  })

  test('failed (no balance): a search sends no query either', async () => {
    let fail = false
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const rec = recording(() => (fail ? new EmbedError('no-balance') : undefined))
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    fail = true
    await s.ws.write('/more.md', 'Bread and soup for dinner.')
    s.service.changed('files')
    await s.settled()
    assert.equal(s.service.semanticState, 'failed')
    const before = rec.calls.length
    await s.searchFiles('plumber invoice')
    await s.searchFiles('compost')
    assert.equal(rec.calls.length, before, 'no query sent after a failure')
  })

  test('a query in flight is aborted by turning it off; its answer is not used', async () => {
    const s = await built()
    let seen: AbortSignal | undefined
    let release: () => void = () => {}
    const hanging: Embedder = {
      key: MODEL,
      embed: (texts, _purpose, signal) => {
        seen = signal
        return new Promise((resolve) => {
          release = () => resolve({ vectors: texts.map(toy) })
        })
      },
    }
    // The same model, a newer credential: the embedder is replaced, the vectors kept.
    s.service.setSemantic(hanging)
    const pending = s.searchFiles('plumber invoice')
    for (let i = 0; i < 50 && !seen; i++) await new Promise((r) => setImmediate(r))
    assert.ok(seen, 'the query was sent')
    const charged = s.spent.length
    s.service.setSemantic(undefined)
    assert.equal(seen.aborted, true, 'aborted by off')
    release()
    // Words alone: nothing of "plumber invoice" is in any file's words - and its answer not used.
    assert.deepEqual((await pending).hits, [])
    assert.equal(s.spent.length, charged, 'an aborted query is not used (nor charged)')
  })

  test('the queries count against the minute: over it, a search answers by words and sends nothing', async () => {
    const s = await built()
    const before = s.calls.length
    for (let i = 0; i < EMBEDDING_LIMITS.requestsPerMinute + 5; i++)
      await s.searchFiles(`plumber ${i}`)
    const queries = s.calls.slice(before).length
    // The minute already holds the building's requests: never more than the bound in it.
    assert.ok(queries < EMBEDDING_LIMITS.requestsPerMinute, `${queries} queries`)
    assert.ok(queries > 0)
  })

  test('not known yet: nothing sent, nothing cleared; only an explicit off clears', async () => {
    const s = await built()
    const vectors = s.worker.store.vectorsById.size
    assert.ok(vectors > 0)
    const sent = s.calls.length
    s.service.setSemantic('unknown')
    await s.ws.write('/more.md', 'Bread and soup for dinner.')
    s.service.changed('files')
    await s.service.idle()
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(s.calls.length, sent, 'nothing sent while not known')
    assert.ok(s.worker.store.vectorsById.size >= vectors, 'nothing cleared while not known')
    await s.searchFiles('plumber invoice')
    assert.equal(s.calls.length, sent, 'no query while not known')
    // Known again, the same model: the vectors are kept and only the new chunk is sent.
    const again = recording()
    s.service.setSemantic(again.embedder)
    await s.settled()
    assert.deepEqual(
      again.calls.filter((c) => c.purpose === 'document').flatMap((c) => c.texts).length,
      1,
    )
    // A fresh worker of a tab that does not know yet: the vectors on disk stay.
    const other = await setup({}, undefined, { store: s.worker.store, ws: s.ws })
    other.service.setEnabled(true)
    await other.service.idle()
    await new Promise((r) => setTimeout(r, 5))
    assert.ok(s.worker.store.vectorsById.size > 0)
    assert.equal(await s.worker.store.vectorModel(), MODEL)
    // Off, explicitly: cleared.
    s.service.setSemantic(undefined)
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(s.worker.store.vectorsById.size, 0)
  })

  test('after a 429, a change in that minute does not leave the work "waiting" for ever', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 40; i++) files[`/s${i}.md`] = `Short note ${i}.`
    let changed = false
    let s: Awaited<ReturnType<typeof setup>> | undefined
    s = await setup(files, undefined, {
      onSleep: async (ms) => {
        if (ms !== EMBEDDING_LIMITS.quotaWaitMs || changed || !s) return
        // One chat saved (here: a file written) during the minute's wait.
        changed = true
        await s.ws.write('/late.md', 'A note written while it waited.')
        s.service.changed('files')
      },
    })
    const rec = recording((n) => (n === 1 ? new EmbedError('quota') : undefined))
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.ok(changed)
    assert.equal(s.service.semanticState, 'done')
    const status = await s.worker.store.vectorsById.size
    assert.equal(status, s.worker.store.chunksById.size)
  })

  test('a batch paid for is kept when a file changes while it is in flight - nothing sent twice', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 40; i++) files[`/s${i}.md`] = `Short note ${i}.`
    const s = await setup(files)
    let wrote = false
    const rec = recording((n) => {
      if (n === 1 && !wrote) {
        wrote = true
        void s.ws
          .write('/late.md', 'A note written while the batch was out.')
          .then(() => s.service.changed('files'))
      }
      return undefined
    })
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    const sent = rec.calls.filter((c) => c.purpose === 'document').flatMap((c) => c.texts)
    assert.equal(new Set(sent).size, sent.length, 'a text sent twice')
    assert.equal(s.worker.store.vectorsById.size, s.worker.store.chunksById.size)
  })

  test('the same model with a newer credential while it works: the work goes on with it', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 100; i++) files[`/s${i}.md`] = `Short note ${i}.`
    const s = await setup(files)
    const second = recording()
    let swapped = false
    const first = recording((n) => {
      if (n === 1 && !swapped) {
        swapped = true
        s.service.setSemantic(second.embedder)
      }
      return undefined
    })
    s.service.setEnabled(true)
    s.service.setSemantic(first.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    assert.ok(second.calls.length > 0, 'the newer one sent the rest')
    assert.equal(s.worker.store.vectorsById.size, s.worker.store.chunksById.size)
    // The batch out when the credential changed was paid for: kept, never sent again.
    const sent = [...first.calls, ...second.calls].flatMap((c) => c.texts)
    assert.equal(sent.length, 100, `${sent.length} texts for 100 chunks`)
    assert.equal(new Set(sent).size, 100)
  })

  test('two tabs: "done" only when nothing waits - not when one batch was all made by the other', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 120; i++) files[`/s${i}.md`] = `Short note ${i}.`
    // B's work waits for the lock while A builds; B's worker is on the model already, empty.
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    const a = await setup(files)
    const b = await setup({}, undefined, {
      store: a.worker.store,
      ws: a.ws,
      exclusive: async (_signal, work) => {
        await gate
        return work()
      },
    })
    a.service.setEnabled(true)
    b.service.setEnabled(true)
    await a.service.idle()
    await b.service.idle()
    const recB = recording()
    b.service.setSemantic(recB.embedder)
    await new Promise((r) => setTimeout(r, 5))
    const recA = recording()
    a.service.setSemantic(recA.embedder)
    await a.settled()
    assert.equal(a.worker.store.vectorsById.size, a.worker.store.chunksById.size)
    // B goes on after A made them all: it takes them from the database, sends nothing, and says
    // "Ready" only once it holds them all - never after one batch drawn came back empty.
    open()
    await b.settled()
    assert.equal(recB.calls.length, 0)
    assert.equal(b.service.semanticState, 'done')
    const done = b.progress.filter((p) => p.state === 'done')
    assert.ok(done.length > 0)
    for (const p of done) assert.equal(p.embedded, p.chunks, `${p.embedded}/${p.chunks}`)
  })

  test('one tab at a time: the work runs under the lock', async () => {
    let held = 0
    let most = 0
    let queue: Promise<unknown> = Promise.resolve()
    const lock = <T>(_signal: AbortSignal, work: () => Promise<T>): Promise<T | undefined> => {
      const run = queue.then(async () => {
        held++
        most = Math.max(most, held)
        try {
          return await work()
        } finally {
          held--
        }
      })
      queue = run.catch(() => undefined)
      return run
    }
    const files: Record<string, string> = {}
    for (let i = 0; i < 80; i++) files[`/s${i}.md`] = `Short note ${i}.`
    const a = await setup(files, undefined, { exclusive: lock })
    const b = await setup({}, undefined, { store: a.worker.store, ws: a.ws, exclusive: lock })
    a.service.setEnabled(true)
    b.service.setEnabled(true)
    await a.service.idle()
    await b.service.idle()
    const recA = recording()
    const recB = recording()
    a.service.setSemantic(recA.embedder)
    b.service.setSemantic(recB.embedder)
    await a.settled()
    await b.settled()
    assert.equal(most, 1)
    // Between them every chunk was sent once.
    const sent = [...recA.calls, ...recB.calls].flatMap((c) => c.texts)
    assert.equal(new Set(sent).size, sent.length)
    assert.equal(b.service.semanticState, 'done')
  })

  test('the index held by another tab of an older app: searches say so; it is opened again later', async () => {
    let blocked = true
    const store = new MemoryKnowledgeStore()
    const meta = store.meta.bind(store)
    store.meta = async () => {
      if (blocked) {
        const err = new Error('held')
        err.name = BLOCKED
        throw err
      }
      return meta()
    }
    const s = await setup({ '/garden.md': GARDEN }, undefined, { store })
    s.service.setEnabled(true)
    await s.service.idle()
    assert.equal(s.service.isBlocked, true)
    const tools = createKnowledgeTools({
      index: s.service,
      chats: noChats,
      chatOf: createAppRuns().chatOf,
    })
    await assert.rejects(
      (tools.search_files as unknown as { execute: (i: unknown) => Promise<unknown> }).execute({
        query: 'compost',
      }),
      /another tab of this app that runs an older version/,
    )
    // The other tab lets go: the next open works, and so does the search by words.
    blocked = false
    const found = await s.searchFiles('compost')
    assert.deepEqual(
      found.hits.map((h) => h.path),
      ['/garden.md'],
    )
    // The same worker was asked again - none started beside it.
    assert.equal(s.service.started, 1)
    s.service.stop()
  })
})

describe('the service: known again, a quota wait, a batch out, the marks', () => {
  const many = (n: number) => {
    const files: Record<string, string> = {}
    for (let i = 0; i < n; i++) files[`/s${i}.md`] = `Short note ${i}.`
    return files
  }
  /** The same model as the app makes it again once it knows: a new object, the same key. */
  const again = (embedder: Embedder): Embedder => ({ ...embedder })
  const ticks = async (until: () => boolean) => {
    for (let i = 0; i < 400 && !until(); i++) await new Promise((r) => setImmediate(r))
  }

  test('not known for a moment, then the same model: Stopped stays stopped until Resume', async () => {
    const s = await setup(many(100))
    let stop: () => void = () => {}
    const rec = recording((n) => {
      if (n === 1) stop()
      return undefined
    })
    stop = () => s.service.pauseSemantic()
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'paused')
    const sent = rec.calls.length
    // The saved provider's listing read again (Models → Refresh): not known, then the same model.
    s.service.setSemantic('unknown')
    s.service.setSemantic(again(rec.embedder))
    await s.settled()
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(s.service.semanticState, 'paused')
    assert.equal(rec.calls.length, sent, 'nothing sent after Stop')
    s.service.resumeSemantic()
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
  })

  test('not known for a moment, then the same model: a failure is not retried by itself; another model starts anew', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const rec = recording(() => new EmbedError('no-balance'))
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'failed')
    s.service.setSemantic('unknown')
    s.service.setSemantic(again(rec.embedder))
    await s.settled()
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(s.service.semanticState, 'failed')
    assert.equal(rec.calls.length, 1, 'not sent again until Try again')
    // Another model after a moment not known is a new start.
    const other = recording()
    s.service.setSemantic('unknown')
    s.service.setSemantic({ ...other.embedder, key: 'openai|text-embedding-3-small|768' })
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    assert.ok(other.calls.length > 0)
  })

  test('not known for a moment during a quota wait: the wait and its count go on - three in a row at most', async () => {
    let swapped = false
    let s: Awaited<ReturnType<typeof setup>> | undefined
    const rec = recording(() => new EmbedError('quota'))
    s = await setup({ '/pipes.md': PIPES }, undefined, {
      onSleep: (ms) => {
        if (ms !== EMBEDDING_LIMITS.quotaWaitMs || swapped || !s) return
        swapped = true
        s.service.setSemantic('unknown')
        s.service.setSemantic(again(rec.embedder))
      },
    })
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.ok(swapped)
    assert.equal(s.service.semanticState, 'failed')
    assert.equal(rec.calls.length, 1 + EMBEDDING_LIMITS.maxQuotaWaits)
  })

  test('not known for a moment while a batch is out: the batch paid for is kept - nothing sent twice', async () => {
    const s = await setup(many(100))
    const rec = recording((n) => {
      if (n === 1) s.service.setSemantic('unknown')
      return undefined
    })
    s.service.setEnabled(true)
    await s.service.idle()
    s.service.setSemantic(rec.embedder)
    await ticks(() => s.worker.store.vectorsById.size >= 32)
    assert.equal(s.worker.store.vectorsById.size, 32, 'the batch out is kept')
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(rec.calls.length, 1, 'nothing more sent while not known')
    s.service.setSemantic(again(rec.embedder))
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    const sent = rec.calls.flatMap((c) => c.texts)
    assert.equal(sent.length, 100, `${sent.length} texts for 100 chunks`)
    assert.equal(new Set(sent).size, 100)
    assert.equal(s.worker.store.vectorsById.size, s.worker.store.chunksById.size)
  })

  test('…but turned off while it was out: nothing of it is kept', async () => {
    const s = await setup(many(100))
    const rec = recording((n) => {
      if (n === 1) {
        s.service.setSemantic('unknown')
        s.service.setSemantic(undefined)
      }
      return undefined
    })
    s.service.setEnabled(true)
    await s.service.idle()
    s.service.setSemantic(rec.embedder)
    await ticks(() => rec.calls.length > 0)
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(s.service.semanticState, 'off')
    assert.equal(rec.calls.length, 1)
    assert.equal(s.worker.store.vectorsById.size, 0)
    assert.equal(await s.worker.store.vectorModel(), undefined)
  })

  test('waiting after a 429: a search sends no query - words alone, as when Stopped', async () => {
    let quota = false
    let during: { state: string; queries: number; hits: string[] } | undefined
    let s: Awaited<ReturnType<typeof setup>> | undefined
    const rec = recording((n) =>
      quota && rec.calls[n - 1]?.purpose === 'document' ? new EmbedError('quota') : undefined,
    )
    s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN }, undefined, {
      noQueryTimeout: true,
      onSleep: async (ms) => {
        if (ms !== EMBEDDING_LIMITS.quotaWaitMs || during || !s) return
        quota = false
        const before = rec.calls.length
        const state = s.service.semanticState
        const found = await s.searchFiles('plumber invoice')
        during = {
          state,
          queries: rec.calls.slice(before).length,
          hits: found.hits.map((h) => h.path),
        }
      },
    })
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    quota = true
    await s.ws.write('/more.md', 'Bread and soup for dinner.')
    s.service.changed('files')
    await s.settled()
    // "plumber invoice" has none of the files' words: by meaning it would find the pipes - not now.
    assert.deepEqual(during, { state: 'waiting', queries: 0, hits: [] })
    assert.equal(s.service.semanticState, 'done')
    assert.deepEqual(
      (await s.searchFiles('plumber invoice')).hits.map((h) => h.path),
      ['/pipes.md'],
    )
  })

  test('the tools say which hits were found by meaning alone - files and chats', async () => {
    const chats: ChatSource = {
      list: async () => [{ id: 'chat-1', title: 'Friday', updatedAt: 5, messageCount: 1 }],
      get: async (id) =>
        id === 'chat-1'
          ? {
              id,
              title: 'Friday',
              updatedAt: 5,
              messages: [{ role: 'user', content: 'We paid for the pipe repair on Friday.' }],
            }
          : undefined,
    }
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN }, undefined, {
      noQueryTimeout: true,
      chats,
    })
    const rec = recording()
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    const meaning = await s.searchFiles('plumber invoice')
    assert.deepEqual(
      meaning.hits.map((h) => [h.path, h.match]),
      [['/pipes.md', 'meaning']],
    )
    // Found by its words (and by meaning too): no mark at all.
    const words = await s.searchFiles('compost')
    assert.deepEqual(
      words.hits.map((h) => h.path),
      ['/garden.md'],
    )
    assert.equal('match' in words.hits[0], false)
    const chat = await s.searchChats('plumber invoice')
    assert.deepEqual(
      chat.hits.map((h) => [h.chatId, h.match]),
      [['chat-1', 'meaning']],
    )
    assert.equal('match' in (await s.searchChats('repair')).hits[0], false)
  })
})

describe('the index database held by another tab of the older app', () => {
  test('while it stays blocked, an open asked again waits for the ONE request - none piles up', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const g = globalThis as { indexedDB?: unknown }
    const before = g.indexedDB
    const requests: Record<string, unknown>[] = []
    // A stand-in that reports every open as blocked (the other tab never lets go) until told.
    g.indexedDB = {
      open: () => {
        const req: Record<string, unknown> = {}
        requests.push(req)
        queueMicrotask(() => (req.onblocked as (() => void) | undefined)?.())
        return req
      },
    }
    const flush = () => new Promise<void>((r) => setImmediate(r))
    try {
      const store = new IdbKnowledgeStore(() => {})
      const open = () => (store as unknown as { db(): Promise<unknown> }).db()
      for (let i = 0; i < 4; i++) {
        const asked = open()
        asked.catch(() => undefined)
        await flush()
        t.mock.timers.tick(EMBEDDING_LIMITS.blockedWaitMs)
        await assert.rejects(asked, (err: Error) => err.name === BLOCKED)
        await flush()
      }
      assert.equal(requests.length, 1, `${requests.length} open requests`)
      // The other tab lets go: that same request opens, and its connection is the one used.
      const db = { objectStoreNames: { contains: () => true }, close: () => {} }
      requests[0].result = db
      ;(requests[0].onsuccess as () => void)()
      assert.equal(await open(), db)
      assert.equal(requests.length, 1)
    } finally {
      g.indexedDB = before
      t.mock.timers.reset()
    }
  })
})

describe('the vectors and the other tabs', () => {
  test('a vector is never written once another tab turned it off (none recorded) or changed the model', async () => {
    const store = new MemoryKnowledgeStore()
    const engine = new KnowledgeEngine(store)
    await engine.put(fileDoc('/pipes.md', 'Payment for the pipe repair, settled on Friday.'))
    await engine.vectorModel(MODEL)
    const items = await engine.pending(MODEL, 32)
    assert.equal(items.length, 1)
    // Another tab turns it off (its worker, or the page's direct clear: no model recorded).
    await store.resetVectors(undefined)
    const kept = await engine.putVectors(
      MODEL,
      items.map((i) => ({ id: i.id, hash: i.hash, vector: toy(i.text) })),
    )
    assert.equal(kept, 0)
    assert.equal(store.vectorsById.size, 0)
    assert.equal(engine.vectorStatus().model, undefined)
    // And nothing more is handed out to send.
    assert.deepEqual(await engine.pending(MODEL, 32), [])
    // Another model, the same.
    await engine.vectorModel(MODEL)
    const again = await engine.pending(MODEL, 32)
    await store.resetVectors('openai|text-embedding-3-small|768')
    assert.deepEqual(await engine.pending(MODEL, 32), [])
    assert.equal(
      await engine.putVectors(
        MODEL,
        again.map((i) => ({ id: i.id, hash: i.hash, vector: toy(i.text) })),
      ),
      0,
    )
    assert.equal(store.vectorsById.size, 0)
  })

  test('a search by meaning can find nothing: a query that means nothing in the index gets no hit', async () => {
    const engine = new KnowledgeEngine(new MemoryKnowledgeStore())
    await engine.put(fileDoc('/pipes.md', 'Payment for the pipe repair, settled on Friday.'))
    await engine.put(fileDoc('/garden.md', 'Compost and raised beds by the shed.'))
    await embedAll(engine)
    const hits = await engine.search({
      kind: 'file',
      query: 'zebra 4417',
      limit: 8,
      semantic: { model: MODEL, vector: toy('zebra 4417') },
    })
    assert.deepEqual(hits, [])
  })

  test('the estimate counts a script’s real cost: Cyrillic and CJK more than 4 characters a token', () => {
    const en = 'The invoice from the plumber was paid on Friday.'
    const ru = 'Счёт от сантехника оплачен в пятницу, всё в порядке.'
    const zh = '水管工的发票已经在星期五付清了。'
    assert.ok(embeddingTokens(en) >= Math.ceil(en.length / 4))
    assert.ok(embeddingTokens(ru) >= Math.ceil(ru.length / 2), `${embeddingTokens(ru)}`)
    assert.ok(embeddingTokens(zh) >= zh.length, `${embeddingTokens(zh)}`)
  })

  test('the minute’s bound is in estimated tokens: a Cyrillic index waits sooner than an English one', async () => {
    const make = async (text: string) => {
      const files: Record<string, string> = {}
      for (let i = 0; i < 120; i++) files[`/n${i}.md`] = `${i} ${text.repeat(70)}`
      const s = await setup(files)
      const rec = recording(undefined, 8)
      s.service.setEnabled(true)
      s.service.setSemantic(rec.embedder)
      await s.settled()
      return { waits: s.waits.length, calls: rec.calls }
    }
    const ru = await make('Сантехник починил трубу. ')
    for (const c of ru.calls)
      assert.ok(
        embeddingTokens(c.texts.join('')) <= EMBEDDING_LIMITS.tokensPerMinute ||
          c.texts.length === 1,
      )
    const en = await make('The plumber fixed a pipe. ')
    assert.ok(ru.waits > en.waits, `ru ${ru.waits}, en ${en.waits}`)
  })
})

describe('the providers that embed, and the call', () => {
  test('Google, OpenAI, OpenRouter, Qwen and the gateway embed; Anthropic, DeepSeek and Kimi do not', () => {
    assert.deepEqual(PROVIDER_IDS.filter(canEmbed), [
      'google',
      'openai',
      'openrouter',
      'qwen',
      'cloudflare-gateway',
    ])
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
  test('off, Settings only SUGGESTS: the pick while connected and able, else the chat’s, else the first', () => {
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

  test('on with no provider saved (a record from before it was saved): off, and Settings is told why', () => {
    const gone = resolveSemantic({
      on: true,
      provider: undefined,
      model: undefined,
      connectionsKnown: true,
      connected: ['google', 'openai'],
      listing: undefined,
      refreshing: false,
    })
    assert.deepEqual(gone, { kind: 'gone', reason: 'unsaved' })
    assert.ok(gone.kind === 'gone')
    const off = semanticOffOf(gone)
    assert.deepEqual(off, { reason: 'unsaved' })
    // Kept in the settings and read back as it was - Settings says it (`ks.semOffUnsaved`).
    const read = (semanticOff: unknown) =>
      parseSettings(JSON.stringify({ ...DEFAULT_SETTINGS, semanticOff })).semanticOff
    assert.deepEqual(read(off), { reason: 'unsaved' })
    // The others name the provider (and the model) as before; one without its provider is none.
    const provider = { kind: 'gone', reason: 'model', provider: 'google', model: 'm-1' } as const
    assert.deepEqual(semanticOffOf(provider), { reason: 'model', provider: 'google', model: 'm-1' })
    assert.deepEqual(read(semanticOffOf(provider)), {
      reason: 'model',
      provider: 'google',
      model: 'm-1',
    })
    assert.equal(read({ reason: 'provider' }), undefined)
  })

  test('on, ONLY the saved provider and model embed: the chat’s provider, a new key or a removed one never move it', () => {
    const google = parseGoogleModels(fixture('google-models.json'))
    const listing = {
      provider: 'google' as const,
      models: google,
      fetchedAt: 1,
      schema: LISTING_SCHEMA,
    }
    const saved = {
      on: true,
      provider: 'google' as const,
      model: { provider: 'google' as const, id: 'gemini-embedding-001' },
      connectionsKnown: true,
      listing,
      refreshing: false,
    }
    // Google and OpenAI connected, the chat on Google: Google.
    assert.deepEqual(resolveSemantic({ ...saved, connected: ['google', 'openai'] }), {
      kind: 'on',
      provider: 'google',
      modelId: 'gemini-embedding-001',
    })
    // The chat moves to OpenAI (its suggestion would now be OpenAI): still Google - the chat's
    // provider is not an input at all.
    assert.equal(
      resolveEmbeddingProvider({
        chosen: undefined,
        operator: 'openai',
        connected: ['openai', 'google'],
      }),
      'openai',
    )
    assert.deepEqual(resolveSemantic({ ...saved, connected: ['openai', 'google', 'qwen'] }), {
      kind: 'on',
      provider: 'google',
      modelId: 'gemini-embedding-001',
    })
    // The Google key removed: OFF, never OpenAI.
    assert.deepEqual(resolveSemantic({ ...saved, connected: ['openai', 'qwen'] }), {
      kind: 'gone',
      reason: 'provider',
      provider: 'google',
      model: 'gemini-embedding-001',
    })
    // The saved model no longer listed: OFF, never the provider's other model.
    const without = { ...listing, models: google.filter((m) => m.id !== 'gemini-embedding-001') }
    assert.ok(pickEmbeddingModel('google', without.models), 'another model is there')
    assert.deepEqual(resolveSemantic({ ...saved, connected: ['google'], listing: without }), {
      kind: 'gone',
      reason: 'model',
      provider: 'google',
      model: 'gemini-embedding-001',
    })
    // Off: off, whatever is saved.
    assert.deepEqual(resolveSemantic({ ...saved, on: false, connected: ['google'] }), {
      kind: 'off',
    })
  })

  test('not known yet is not "gone": the vault unread or failed, the listing unread, outdated or being read', () => {
    const google = parseGoogleModels(fixture('google-models.json'))
    const listing = {
      provider: 'google' as const,
      models: google,
      fetchedAt: 1,
      schema: LISTING_SCHEMA,
    }
    const saved = {
      on: true,
      provider: 'google' as const,
      model: { provider: 'google' as const, id: 'gemini-embedding-001' },
      connectionsKnown: true,
      connected: ['google' as const],
      listing,
      refreshing: false,
    }
    const unknown = { kind: 'unknown' }
    // A vault read that failed reads as no provider at all: not known - not "the key is gone".
    assert.deepEqual(resolveSemantic({ ...saved, connectionsKnown: false, connected: [] }), unknown)
    assert.deepEqual(resolveSemantic({ ...saved, listing: undefined }), unknown)
    // A listing stored before the embedding models were kept (#159's schema): read again first.
    const old = {
      ...listing,
      schema: LISTING_SCHEMA - 1,
      models: google.filter((m) => !m.embedding),
    }
    assert.deepEqual(resolveSemantic({ ...saved, listing: old }), unknown)
    assert.deepEqual(resolveSemantic({ ...saved, listing: { ...listing, fetchedAt: 0 } }), unknown)
    assert.deepEqual(resolveSemantic({ ...saved, refreshing: true }), unknown)
    // On with the provider and no model of it saved: the one shown is saved first.
    assert.deepEqual(resolveSemantic({ ...saved, model: undefined }), {
      kind: 'save',
      provider: 'google',
      modelId: 'gemini-embedding-001',
    })
  })
  test('the key of the vectors names the model and its size; the estimate has no price', () => {
    assert.equal(embeddingKey('google', 'gemini-embedding-001'), MODEL)
    assert.equal(
      embeddingKey('openai', 'text-embedding-ada-002'),
      'openai|text-embedding-ada-002|native',
    )
    // A listing with no price (OpenAI's): the volume alone - the app compiles no price in.
    const listed = { id: 'text-embedding-3-small', label: 'text-embedding-3-small', tools: false }
    assert.deepEqual(embeddingEstimate(1_000_000, listed), { tokens: 1_000_000, usd: undefined })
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

describe('OpenRouter embeds (its embedding models, recorded live 2026-11-30)', () => {
  const listed = parseOpenRouterEmbeddingModels(fixture('openrouter-embeddings.json'))
  const model = (id: string, price?: number, contextWindow?: number): ModelInfo => ({
    id,
    label: id,
    tools: false,
    embedding: true,
    ...(price === undefined ? {} : { price: { input: price, output: 0 } }),
    ...(contextWindow === undefined ? {} : { contextWindow }),
  })
  /** English-only by their model cards: never a default (`openrouterDefaultable`). */
  const ENGLISH_ONLY =
    /^(?:sentence-transformers\/|thenlper\/gte-|intfloat\/e5-|baai\/bge-(?:base|large|small)-en)/

  test('the listing: every model an embedding model, `:batch` left out, its price per million, the smaller window', () => {
    assert.equal(listed.length, 40)
    assert.ok(listed.every((m) => m.embedding === true && m.tools === false))
    assert.ok(!listed.some((m) => m.id.endsWith(':batch')))
    const by = (id: string) => listed.find((m) => m.id === id)
    assert.deepEqual(by('openai/text-embedding-3-small')?.price, { input: 0.02, output: 0 })
    assert.deepEqual(by('baai/bge-m3')?.price, { input: 0.01, output: 0 })
    assert.deepEqual(by('nvidia/nemotron-3.5-embed-8b:free')?.price, { input: 0, output: 0 })
    assert.equal(by('baai/bge-m3')?.label, 'BAAI: bge-m3')
    assert.equal(by('baai/bge-m3')?.contextWindow, 8_194)
    // Qwen3-Embedding-8B: 40,960 for the model, 32,768 at its top provider - the smaller.
    assert.equal(by('qwen/qwen3-embedding-8b')?.contextWindow, 32_768)
    assert.equal(by('intfloat/multilingual-e5-large')?.contextWindow, 512)
  })

  test('the listing is read field by field: a field that does not fit is unknown, never the model left out', () => {
    const one = (extra: Record<string, unknown>) =>
      parseOpenRouterEmbeddingModels({
        data: [
          {
            id: 'baai/bge-m3',
            architecture: { output_modalities: ['embeddings'] },
            ...extra,
          },
        ],
      })
    // Each of these would have dropped the model - and a model dropped turns a choice of it off.
    for (const extra of [
      { context_length: 0 },
      { context_length: 'long' },
      { pricing: null },
      { pricing: { prompt: 2e-8 } },
      { pricing: { prompt: '' } },
      { created: 1.5 },
      { name: '' },
      { name: 'x'.repeat(500) },
      { top_provider: 'x' },
      { canonical_slug: 7, description: { $$typeof: 'react.element' }, new_field: [1, 2] },
    ]) {
      const got = one(extra)
      assert.equal(got.length, 1, JSON.stringify(extra))
      assert.equal(got[0].id, 'baai/bge-m3')
      assert.equal(got[0].embedding, true)
    }
    // What does not fit is unknown: no window, no price (an empty price is not "free"), the id
    // as its label.
    assert.equal(one({ context_length: 0 })[0].contextWindow, undefined)
    assert.equal(one({ pricing: { prompt: '' } })[0].price, undefined)
    assert.equal(one({ pricing: { prompt: '  ' } })[0].price, undefined)
    assert.equal(one({ pricing: { prompt: 'abc' } })[0].price, undefined)
    assert.equal(one({ pricing: { prompt: '-1' } })[0].price, undefined)
    assert.equal(one({ name: '' })[0].label, 'baai/bge-m3')
    // Only the id must hold; only a model that outputs embeddings is one; never `:batch`.
    assert.deepEqual(
      parseOpenRouterEmbeddingModels({
        data: [
          { id: 42, architecture: { output_modalities: ['embeddings'] } },
          { id: 'openai/gpt-5', architecture: { output_modalities: ['text'] } },
          { id: 'x/no-architecture' },
          {
            id: 'google/gemini-embedding-2:batch',
            architecture: { output_modalities: ['embeddings'] },
          },
        ],
      }),
      [],
    )
    assert.throws(() => parseOpenRouterEmbeddingModels({ data: 'x' }), { code: 'bad-response' })
  })

  test('the default on the recorded listing: bge-m3 - multilingual, priced, the cheapest, its window big enough', () => {
    assert.equal(pickEmbeddingModel('openrouter', listed)?.model.id, 'baai/bge-m3')
    const defaults = listed.filter(openrouterDefaultable).map((m) => m.id)
    // Never an English-only one, though they are the cheapest (0.004-0.005 per million).
    const english = listed.filter((m) => ENGLISH_ONLY.test(m.id)).map((m) => m.id)
    assert.equal(english.length, 11)
    for (const id of english) assert.ok(!defaults.includes(id), id)
    // Never one the docs do not call multilingual (pplx-embed-v1-0.6b: the cheapest of all).
    assert.ok(!defaults.includes('perplexity/pplx-embed-v1-0.6b'))
    // Never a preview (the regex is anchored), a free one, or one with a 512-token window.
    assert.ok(!defaults.includes('google/gemini-embedding-2-preview'))
    assert.ok(!defaults.some((id) => id.endsWith(':free')))
    assert.ok(!defaults.includes('intfloat/multilingual-e5-large'))
    assert.deepEqual(defaults.sort(), [
      'baai/bge-m3',
      'cohere/embed-5-fast',
      'cohere/embed-5-pro',
      'google/gemini-embedding-2',
      'mongodb/voyage-4',
      'mongodb/voyage-4-large',
      'qwen/qwen3-embedding-4b',
      'qwen/qwen3-embedding-8b',
    ])
    // The person may still pick any, an English-only one included.
    assert.equal(
      pickEmbeddingModel('openrouter', listed, 'thenlper/gte-base')?.model.id,
      'thenlper/gte-base',
    )
  })

  test('the rule: multilingual, not free, a window for the longest part; priced before unknown, the cheapest', () => {
    const pick = (models: ModelInfo[]) => pickEmbeddingModel('openrouter', models)?.model.id
    // English-only or not documented multilingual: no default at all (the person chooses).
    assert.equal(
      pick([model('thenlper/gte-base', 0.004), model('perplexity/pplx-embed-v1-0.6b', 0.004)]),
      undefined,
    )
    // The cheapest documented multilingual one; ties by id.
    assert.equal(
      pick([
        model('thenlper/gte-base', 0.004),
        model('qwen/qwen3-embedding-8b', 0.02),
        model('baai/bge-m3', 0.03),
      ]),
      'qwen/qwen3-embedding-8b',
    )
    assert.equal(
      pick([model('qwen/qwen3-embedding-8b', 0.01), model('baai/bge-m3', 0.01)]),
      'baai/bge-m3',
    )
    // Priced before unknown.
    assert.equal(pick([model('baai/bge-m3'), model('mongodb/voyage-4', 0.06)]), 'mongodb/voyage-4')
    assert.equal(pick([model('baai/bge-m3')]), 'baai/bge-m3')
    // Never a free one - a `:free` variant, or one listed at 0 - whatever else there is.
    assert.equal(
      pick([model('qwen/qwen3-embedding-8b:free', 0), model('baai/bge-m3')]),
      'baai/bge-m3',
    )
    assert.equal(pick([model('qwen/qwen3-embedding-8b:free')]), undefined)
    assert.equal(pick([model('cohere/embed-5-fast', 0)]), undefined)
    // A window under the longest part (2,000 characters, as estimated at worst): not a default,
    // however cheap; one that names no window is not refused for it.
    assert.equal(
      pick([
        model('intfloat/multilingual-e5-large', 0.001, 512),
        model('baai/bge-m3', 0.01, 8_194),
      ]),
      'baai/bge-m3',
    )
    assert.equal(pick([model('intfloat/multilingual-e5-large', 0.001, 512)]), undefined)
    assert.equal(
      pick([model('baai/bge-m3', 0.01, EMBEDDING_LIMITS.chunkTokensWorst)]),
      'baai/bge-m3',
    )
    assert.equal(
      pick([model('baai/bge-m3', 0.01, EMBEDDING_LIMITS.chunkTokensWorst - 1)]),
      undefined,
    )
    // Whole ids: a preview or a longer name of a family is not the model the docs named.
    assert.equal(pick([model('google/gemini-embedding-2-preview', 0.2)]), undefined)
    assert.equal(pick([model('baai/bge-m3-unsupervised', 0.01)]), undefined)
  })

  test('the longest part, as estimated at worst, is the bound a default must take', () => {
    const n = EMBEDDING_LIMITS.maxChunkChars
    // Every kind of character the estimate knows, a whole part of it: none over the bound...
    for (const ch of ['.', '7', '中', 'я', 'a', ' ', '\n', '😀'])
      assert.ok(embeddingTokens(ch.repeat(n).slice(0, n)) <= EMBEDDING_LIMITS.chunkTokensWorst, ch)
    // ...and the dearest reaches it: the bound is the estimate's, not a guess.
    assert.equal(embeddingTokens('.'.repeat(n)), EMBEDDING_LIMITS.chunkTokensWorst)
  })

  test('no `dimensions` for any OpenRouter model: none declares it - every one at its own size', () => {
    for (const m of listed) {
      assert.equal(PROVIDERS.openrouter.embeddings?.dimensions(m.id), undefined, m.id)
      assert.equal(embeddingKey('openrouter', m.id), `openrouter|${m.id}|native`)
    }
  })

  test('the floors: by the model behind OpenRouter, the same as the vendor’s own; any other the default', () => {
    assert.equal(semanticFloor('openrouter|openai/text-embedding-3-small|native'), 0.35)
    assert.equal(semanticFloor('openrouter|openai/text-embedding-3-large|native'), 0.35)
    assert.equal(semanticFloor('openrouter|openai/text-embedding-ada-002|native'), 0.8)
    assert.equal(semanticFloor('openrouter|google/gemini-embedding-2|native'), 0.65)
    assert.equal(semanticFloor('openrouter|baai/bge-m3|native'), 0.55)
    assert.equal(semanticFloor('openrouter|intfloat/multilingual-e5-large|native'), 0.8)
    assert.equal(semanticFloor('openrouter|intfloat/e5-base-v2|native'), 0.8)
    assert.equal(semanticFloor('openrouter|qwen/qwen3-embedding-8b|native'), 0.5)
    assert.equal(semanticFloor('openrouter|mongodb/voyage-4|native'), DEFAULT_SEMANTIC_FLOOR)
    // The vendor's own provider is matched as before, never by the OpenRouter entries.
    assert.equal(semanticFloor('openai|text-embedding-3-small|768'), 0.35)
    // Each floor the default leaves aside (bge-m3, e5, Qwen3) names a vendor of the listing.
    for (const f of SEMANTIC_FLOORS.filter((f) => f.match.source.startsWith('^openrouter')))
      assert.ok(
        listed.some((m) => f.match.test(`openrouter|${m.id}|native`)),
        f.match.source,
      )
  })

  test('the cost is the listing’s own price', () => {
    const m = model('baai/bge-m3', 0.01)
    assert.ok(Math.abs((embeddingEstimate(2_000_000, m).usd ?? 0) - 0.02) < 1e-9)
    assert.equal(embeddingEstimate(10, model('baai/bge-m3')).usd, undefined)
    assert.equal(embeddingEstimate(10).usd, undefined)
  })

  /** The embedder against a scripted endpoint (the page's fetch replaced): what it sends. */
  const call = async (modelId: string, answer: (body: unknown) => Response) => {
    const sent: { url: string; init: RequestInit; body: Record<string, unknown> }[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'))
      sent.push({ url: String(input), init: init ?? {}, body })
      return answer(body)
    }) as typeof fetch
    try {
      const e = embedderFor(
        { provider: 'openrouter', modelId, key: embeddingKey('openrouter', modelId) },
        { credential: async () => ({ apiKey: 'sk-or-embed-test' }) },
      )!
      const out = await e.embed(
        ['Счёт за ремонт труб', 'the plumber'],
        'document',
        new AbortController().signal,
      )
      return { sent, out, maxPerCall: e.maxPerCall }
    } finally {
      globalThis.fetch = realFetch
    }
  }
  const ok = (dims: number) => (body: unknown) =>
    new Response(
      JSON.stringify({
        id: 'gen-1',
        object: 'list',
        model: (body as { model: string }).model,
        provider: 'OpenAI',
        data: (body as { input: string[] }).input.map((_, index) => ({
          object: 'embedding',
          index,
          embedding: Array.from({ length: dims }, (_, i) => (i === index ? 1 : 0)),
        })),
        usage: { prompt_tokens: 15, total_tokens: 15, cost: 3e-7 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )

  test('the request: POST openrouter.ai/api/v1/embeddings, the key in a header, the texts - no `dimensions`', async () => {
    const { sent, out, maxPerCall } = await call('openai/text-embedding-3-small', ok(1536))
    assert.equal(sent.length, 1)
    assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/embeddings')
    assert.equal(sent[0].init.method, 'POST')
    assert.equal(sent[0].init.redirect, 'error')
    const headers = new Headers(sent[0].init.headers)
    assert.equal(headers.get('authorization'), 'Bearer sk-or-embed-test')
    assert.deepEqual(sent[0].body, {
      model: 'openai/text-embedding-3-small',
      input: ['Счёт за ремонт труб', 'the plumber'],
    })
    assert.ok(!sent[0].url.includes('sk-or-embed-test'))
    assert.equal(out.vectors.length, 2)
    assert.equal(out.vectors[0].length, 1536)
    assert.equal(out.tokens, 15)
    assert.equal(maxPerCall, EMBEDDING_LIMITS.perRequest)
  })

  test('another model: no `dimensions` - its own size', async () => {
    const { sent, out } = await call('baai/bge-m3', ok(1024))
    assert.deepEqual(sent[0].body, {
      model: 'baai/bge-m3',
      input: ['Счёт за ремонт труб', 'the plumber'],
    })
    assert.equal(out.vectors[0].length, 1024)
  })

  test('failures are kinds, one request each, never the provider’s text: 401, 402 no balance, 429', async () => {
    for (const [status, kind] of [
      [401, 'refused'],
      [402, 'no-balance'],
      [429, 'quota'],
      [404, 'not-offered'],
      [500, 'failed'],
    ] as const) {
      let n = 0
      await assert.rejects(
        call('baai/bge-m3', () => {
          n++
          return new Response(
            JSON.stringify({ error: { code: status, message: 'sk-or-embed-test is wrong' } }),
            { status, headers: { 'content-type': 'application/json' } },
          )
        }),
        (err) => {
          assert.ok(err instanceof EmbedError, String(status))
          assert.equal(err.kind, kind, String(status))
          assert.doesNotMatch(err.message, /sk-or-embed-test/)
          return true
        },
      )
      assert.equal(n, 1, `${status}: not retried`)
    }
  })
})

describe('OpenRouter: what is known of its embedding models, and who turns it off', () => {
  const embeddings = parseOpenRouterEmbeddingModels(fixture('openrouter-embeddings.json'))
  const chat = [{ id: 'openai/gpt-5', label: 'GPT-5', tools: true }]
  const read = {
    provider: 'openrouter' as const,
    models: [...chat, ...embeddings],
    fetchedAt: 1,
    schema: LISTING_SCHEMA,
  }
  const unread = {
    provider: 'openrouter' as const,
    models: chat,
    fetchedAt: 2,
    embeddingsUnread: true as const,
  }
  const saved = {
    on: true,
    provider: 'openrouter' as const,
    model: { provider: 'openrouter' as const, id: 'baai/bge-m3' },
    connectionsKnown: true,
    connected: ['openrouter' as const],
    listing: read,
    refreshing: false,
  }

  test('on with its saved model: on; the model left the listing: OFF - never another model', () => {
    assert.deepEqual(resolveSemantic(saved), {
      kind: 'on',
      provider: 'openrouter',
      modelId: 'baai/bge-m3',
    })
    const without = { ...read, models: read.models.filter((m) => m.id !== 'baai/bge-m3') }
    assert.ok(pickEmbeddingModel('openrouter', without.models), 'another default is there')
    assert.deepEqual(resolveSemantic({ ...saved, listing: without }), {
      kind: 'gone',
      reason: 'model',
      provider: 'openrouter',
      model: 'baai/bge-m3',
    })
  })

  test('its embedding models not read: not known - nothing sent, nothing cleared - never "gone"', () => {
    assert.deepEqual(
      resolveSemantic({ ...saved, listing: { ...unread, schema: LISTING_SCHEMA } }),
      {
        kind: 'unknown',
      },
    )
  })

  test('a listing stored before OpenRouter’s embedding models were kept (schema 4): not known, never "gone"', () => {
    const old = { ...read, models: chat, schema: 4 }
    assert.deepEqual(resolveSemantic({ ...saved, listing: old }), { kind: 'unknown' })
    // The same listing at the current schema - a listing that has no embedding models - is "gone".
    assert.deepEqual(resolveSemantic({ ...saved, listing: { ...old, schema: LISTING_SCHEMA } }), {
      kind: 'gone',
      reason: 'model',
      provider: 'openrouter',
      model: 'baai/bge-m3',
    })
  })

  test('connected but unable to embed in this build (a tab of another version): not known; not connected: OFF', () => {
    const other = {
      ...saved,
      provider: 'anthropic' as const,
      model: { provider: 'anthropic' as const, id: 'some-embedding-model' },
      connected: ['anthropic' as const],
      listing: { provider: 'anthropic' as const, models: [], fetchedAt: 1, schema: LISTING_SCHEMA },
    }
    assert.equal(canEmbed('anthropic'), false)
    assert.deepEqual(resolveSemantic(other), { kind: 'unknown' })
    assert.deepEqual(resolveSemantic({ ...other, connected: [] }), {
      kind: 'gone',
      reason: 'provider',
      provider: 'anthropic',
      model: 'some-embedding-model',
    })
  })

  test('a listing whose embedding models were not read keeps the stored ones (the store, `keepEmbeddings`)', () => {
    const stored = { ...read }
    const next = keepEmbeddings(unread, stored)
    assert.equal(next.embeddingsUnread, undefined)
    assert.deepEqual(
      next.models.filter((m) => m.embedding).map((m) => m.id),
      embeddings.map((m) => m.id),
    )
    assert.equal(next.fetchedAt, 2, 'the chat models are the new ones')
    // With them kept, the choice is still on.
    assert.equal(
      resolveSemantic({ ...saved, listing: { ...next, schema: LISTING_SCHEMA } }).kind,
      'on',
    )
    // Nothing to keep - none stored, another provider's, an older schema's: still unread.
    for (const before of [
      undefined,
      { ...read, provider: 'google' as const },
      { ...read, schema: 4 },
      { ...read, models: chat },
    ])
      assert.equal(keepEmbeddings(unread, before).embeddingsUnread, true)
    // A listing that read them is stored as it is - the stored ones never come back over it.
    const fresh = { ...read, models: [...chat, embeddings[0]], fetchedAt: 3 }
    assert.equal(keepEmbeddings(fresh, stored), fresh)
  })
})

describe('a vector that cannot be kept stops the work - never sent again and again', () => {
  test('the engine says why a vector was not kept: its chunk changed or went (stale), or the vector itself (unusable)', async () => {
    const engine = new KnowledgeEngine(new MemoryKnowledgeStore())
    await engine.put(fileDoc('/pipes.md', PIPES))
    await engine.put(fileDoc('/garden.md', GARDEN))
    await engine.vectorModel(MODEL)
    const [one, two] = await engine.pending(MODEL, 32)
    assert.deepEqual(
      await engine.storeVectors(MODEL, [
        { ...one, vector: [1, 0, 0, 0] },
        { ...two, vector: [1, 0] },
      ]),
      { kept: 1, stale: 0, unusable: 1 },
    )
    assert.deepEqual(
      await engine.storeVectors(MODEL, [
        { ...two, hash: 'another text', vector: [1, 0, 0, 0] },
        { ...two, vector: [Number.NaN, 0, 0, 0] },
      ]),
      { kept: 0, stale: 1, unusable: 1 },
    )
  })

  const garden = (t: string) => t.includes('Compost')
  test('one vector of another length: the work stops, said - one request; the batch’s good vectors kept', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN })
    const calls: string[][] = []
    const embedder: Embedder = {
      key: MODEL,
      // The garden's text always comes back two numbers long; the rest four.
      embed: async (texts) => {
        calls.push(texts)
        return { vectors: texts.map((t) => (garden(t) ? [1, 2] : toy(t))) }
      },
    }
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'failed')
    assert.equal(s.progress.at(-1)?.failure, 'unusable')
    assert.equal(calls.length, 1, 'not sent again')
    assert.equal(s.progress.at(-1)?.embedded, 1)
    // Nothing more goes out by itself; Try again is one more request, and stops again.
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.length, 1)
    s.service.retrySemantic()
    await s.settled()
    assert.equal(calls.length, 2)
    assert.equal(s.service.semanticState, 'failed')
  })

  test('a batch of which nothing was kept, though no part changed: the work stops, said', async () => {
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN }, (res) =>
      res.op === 'vectors' && res.kept !== undefined
        ? { ...res, kept: 0, stale: 0, unusable: 0 }
        : res,
    )
    const { embedder, calls } = recording()
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'failed')
    assert.equal(s.progress.at(-1)?.failure, 'unusable')
    assert.equal(calls.length, 1)
  })

  test('a batch whose parts all changed while it was out is not a failure: the work goes on', async () => {
    // The worker's answer to the first batch: none kept, both parts changed meanwhile (stale).
    let first = true
    const s = await setup({ '/pipes.md': PIPES, '/garden.md': GARDEN }, (res) => {
      if (res.op !== 'vectors' || res.kept === undefined || !first) return res
      first = false
      return { ...res, kept: 0, stale: 2, unusable: 0 }
    })
    const { embedder } = recording()
    s.service.setEnabled(true)
    s.service.setSemantic(embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
  })

  test('the embedder: a size asked for (`dimensions`) and a vector of another length - unusable, one request', async () => {
    let n = 0
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      n++
      const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[]; model: string }
      return new Response(
        JSON.stringify({
          object: 'list',
          model: body.model,
          data: body.input.map((_, index) => ({
            object: 'embedding',
            index,
            embedding: Array.from({ length: 1536 }, (_, i) => (i === index ? 1 : 0)),
          })),
          usage: { prompt_tokens: 4, total_tokens: 4 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    try {
      const e = embedderFor(
        {
          provider: 'openai',
          modelId: 'text-embedding-3-small',
          key: embeddingKey('openai', 'text-embedding-3-small'),
        },
        { credential: async () => ({ apiKey: 'sk-test' }) },
      )!
      assert.equal(
        embeddingKey('openai', 'text-embedding-3-small'),
        'openai|text-embedding-3-small|768',
      )
      await assert.rejects(
        e.embed(['a', 'b'], 'document', new AbortController().signal),
        (err) => err instanceof EmbedError && err.kind === 'unusable',
      )
      assert.equal(n, 1)
    } finally {
      globalThis.fetch = realFetch
    }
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

describe('search by meaning on this device (a local embedder)', () => {
  const local = () => {
    const calls: string[][] = []
    const embedder: Embedder = {
      key: MODEL,
      local: true,
      maxPerCall: 1,
      embed: async (texts) => {
        calls.push(texts)
        return { vectors: texts.map(toy), tokens: 0 }
      },
    }
    return { embedder, calls }
  }

  test('no per-minute bound: more requests than a minute allows go without a wait, and nothing is counted or charged', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < EMBEDDING_LIMITS.requestsPerMinute + 5; i++)
      files[`/note-${i}.md`] = `${PIPES} Note ${i}.`
    const s = await setup(files, undefined, { noQueryTimeout: true })
    const rec = local()
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.equal(s.service.semanticState, 'done')
    assert.ok(rec.calls.length > EMBEDDING_LIMITS.requestsPerMinute, `${rec.calls.length} calls`)
    // A provider's embedder would have waited out the minute here (`throttle`).
    assert.ok(!s.waits.some((ms) => ms >= 1_000), `waited ${s.waits.join(', ')}`)
    assert.equal(s.progress.at(-1)?.sentTokens, 0)
    assert.equal(s.progress.at(-1)?.estimated, false)
    // Queries too: over the minute's count, each search still embeds its query, and none is charged.
    const before = rec.calls.length
    for (let i = 0; i < EMBEDDING_LIMITS.requestsPerMinute + 5; i++)
      await s.searchFiles(`plumber ${i}`)
    assert.equal(rec.calls.length - before, EMBEDDING_LIMITS.requestsPerMinute + 5)
    assert.deepEqual(s.spent, [])
  })

  test('a provider embedder (not local) still keeps the minute', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < EMBEDDING_LIMITS.requestsPerMinute + 5; i++)
      files[`/note-${i}.md`] = `${PIPES} Note ${i}.`
    const s = await setup(files, undefined, { noQueryTimeout: true })
    const rec = recording(undefined, 1)
    s.service.setEnabled(true)
    s.service.setSemantic(rec.embedder)
    await s.settled()
    assert.ok(
      s.waits.some((ms) => ms >= 1_000),
      'the minute was waited out',
    )
  })
})
