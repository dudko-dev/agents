// `@dudko.dev/agent/search` against the storage contract's search fixtures
// (packages/agent-protocol/storage/fixtures/search: written from the app's real code) and against
// that code itself (apps/app/src/knowledge).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import {
  chunkChat,
  chunkFile,
  expandsAsPrefix,
  foldText,
  queryTerms,
  SearchEngine,
  textHash,
  tokenize,
  TOKENIZER_ID,
  type ChatMessageText,
  type SearchDocument,
  type SearchHit,
  type SearchRequest,
  type TextFormat,
} from '../src/search/index.ts'

const repo = join(import.meta.dirname, '../../..')
const FIXTURES = join(repo, 'packages/agent-protocol/storage/fixtures/search')
const APP = join(repo, 'apps/app/src/knowledge')

const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as T

const words = fixture<{
  rules: { tokenizer: string }
  words: { text: string; folded: string; tokens: string[] }[]
  queries: { query: string; terms: string[] }[]
  prefix: { term: string; expands: boolean }[]
}>('words.json')

const chunks = fixture<{
  cases: {
    name: string
    format?: TextFormat
    text?: string
    messages?: ChatMessageText[]
    chunks: unknown[]
  }[]
}>('chunks.json')

interface IExpected {
  chunk: string
  from: number
  to: number
  score: number
  message?: number
  role?: string
  match?: string
}

const search = fixture<{
  cases: {
    name: string
    docs: SearchDocument[]
    model?: string
    vectors?: Record<string, number[]>
    searches: { name: string; request: SearchRequest; hits: IExpected[] }[]
  }[]
}>('search.json')

test('words: the fixtures, under the tokenizer id they are of', () => {
  assert.equal(TOKENIZER_ID, words.rules.tokenizer)
  assert.ok(words.words.length >= 40 && words.queries.length > 0 && words.prefix.length > 0)
  for (const w of words.words) {
    assert.equal(foldText(w.text), w.folded, JSON.stringify(w.text))
    assert.deepEqual(tokenize(w.text), w.tokens, JSON.stringify(w.text))
  }
  // 32: `rules.query.maxTerms`; the first 500 units are the caller's (the engine's) cut.
  for (const q of words.queries) {
    assert.deepEqual(queryTerms(q.query.slice(0, 500), 32), q.terms, q.query)
  }
  for (const p of words.prefix) assert.equal(expandsAsPrefix(p.term), p.expands, p.term)
})

test('chunks: the fixtures', () => {
  assert.ok(chunks.cases.length >= 15)
  for (const c of chunks.cases) {
    const got = c.messages ? chunkChat(c.messages) : chunkFile(c.text!, c.format!)
    assert.deepEqual(got, c.chunks, c.name)
  }
})

// The vectors of a case are given by piece id; the engine keys them by the piece's text.
const build = (c: (typeof search.cases)[number]): SearchEngine => {
  const engine = new SearchEngine()
  for (const doc of c.docs) engine.put(doc)
  if (c.model === undefined) return engine
  engine.setVectorModel(c.model)
  const byPiece = new Map<string, string>()
  for (const doc of c.docs) {
    const pieces = doc.kind === 'file' ? chunkFile(doc.text, doc.format) : chunkChat(doc.messages)
    pieces.forEach((p, n) => byPiece.set(`${doc.key}#${n}`, textHash(p.text)))
  }
  const items = Object.entries(c.vectors!).map(([id, vector]) => ({
    textHash: byPiece.get(id)!,
    vector,
  }))
  assert.equal(engine.putVectors(c.model, items), items.length, c.name)
  return engine
}

const ordered = (hits: SearchHit[]): Omit<IExpected, 'score'>[] =>
  hits.map((h) => ({
    chunk: h.chunk,
    from: h.from,
    to: h.to,
    ...(h.kind === 'chat' ? { message: h.message, role: h.role } : {}),
    ...(h.match ? { match: h.match } : {}),
  }))

test('search: the fixtures - the order exactly, the scores to a unit of the last place', () => {
  assert.ok(search.cases.length >= 12)
  for (const c of search.cases) {
    const engine = build(c)
    for (const s of c.searches) {
      const at = `${c.name} / ${s.name}`
      const hits = engine.search(s.request)
      assert.deepEqual(
        ordered(hits),
        s.hits.map(({ score: _score, ...rest }) => rest),
        at,
      )
      hits.forEach((h, i) => {
        // BM25's scores have two places, merged ones four.
        const unit = s.hits[i].score === Math.round(s.hits[i].score * 100) / 100 ? 0.01 : 0.0001
        assert.ok(Math.abs(h.score - s.hits[i].score) <= unit + 1e-9, `${at}: score of ${h.chunk}`)
      })
    }
  }
})

// The pure modules are the app's, byte for byte: change both.
test('search: the chunker, the ranking, the vectors and the limits are the app’s', () => {
  for (const file of ['chunk.ts', 'rank.ts', 'vectors.ts', 'limits.ts']) {
    assert.equal(
      readFileSync(join(import.meta.dirname, '../src/search', file), 'utf8'),
      readFileSync(join(APP, file), 'utf8'),
      file,
    )
  }
})

// Imported by a path in a variable, so the compiler does not take the app's sources for its own.
const appModule = async <T>(file: string): Promise<T> =>
  (await import(pathToFileURL(join(APP, file)).href)) as T

test('words: the app’s own tokenizer without its segmenter gives the same, on random text', async () => {
  const app = await appModule<{
    tokenize: (text: string, withSegmenter: boolean) => string[]
    foldText: (text: string) => string
    expandsAsPrefix: (term: string) => boolean
  }>('tokenize.ts')
  const alphabet = [
    ...'aAbzZß ẞæœøđłıİþħςΣ éÉё Ё ½²ﬁＡ１ 0123 .,;:!?_-/\'’ʼ‘`´ "()[]{}',
    ...'京都東한글ひらカターーไทยลาວខ្មែរမြန် أحمدمُـ שָׁל दिल्ली 𝐀𠮷😀',
    '\u200b',
    '\u00ad',
    '\u200d',
    '\u0301',
    '\n',
    '\t',
    ' ',
    ' ',
    ' ',
    'x'.repeat(30),
  ]
  let seed = 7
  const random = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return (seed >>> 8) % n
  }
  for (let i = 0; i < 3000; i++) {
    let text = ''
    for (let j = random(40); j > 0; j--) text += alphabet[random(alphabet.length)]
    assert.deepEqual(tokenize(text), app.tokenize(text, false), JSON.stringify(text))
    assert.equal(foldText(text), app.foldText(text), JSON.stringify(text))
    for (const t of tokenize(text)) assert.equal(expandsAsPrefix(t), app.expandsAsPrefix(t), t)
  }
})

const file = (key: string, text: string, path = `/${key}.txt`): SearchDocument => ({
  kind: 'file',
  key,
  path,
  format: 'text',
  text,
})
const find = (engine: SearchEngine, query: string, extra: Partial<SearchRequest> = {}): string[] =>
  engine.search({ kind: 'file', query, ...extra }).map((h) => h.chunk)

test('engine: a document put again replaces its pieces, one removed is gone', () => {
  const engine = new SearchEngine()
  assert.equal(engine.put(file('a', 'walnut tree')), 1)
  assert.equal(engine.put(file('a', 'hazel bush')), 1)
  assert.equal(engine.size, 1)
  assert.deepEqual(find(engine, 'walnut'), [])
  assert.deepEqual(find(engine, 'hazel'), ['a#0'])
  assert.equal(engine.remove('a'), true)
  assert.equal(engine.remove('a'), false)
  assert.equal(engine.size, 0)
  assert.deepEqual(find(engine, 'hazel'), [])
})

test('engine: 8 results unless asked, and a chat says whose words they are', () => {
  const engine = new SearchEngine()
  for (let i = 0; i < 12; i++) engine.put(file(`d${i}`, 'plum jam'))
  assert.equal(find(engine, 'plum').length, 8)
  assert.equal(find(engine, 'plum', { limit: 100 }).length, 12)
  engine.put({
    kind: 'chat',
    key: 'chat:c',
    chatId: 'c',
    title: 'Jam',
    updatedAt: 5,
    messages: [{ index: 3, role: 'assistant', text: 'plum jam' }],
  })
  const [hit] = engine.search({ kind: 'chat', query: 'plum' })
  assert.deepEqual(
    { ...hit, score: 0 },
    {
      kind: 'chat',
      chunk: 'chat:c#0',
      doc: 'chat:c',
      chatId: 'c',
      title: 'Jam',
      updatedAt: 5,
      message: 3,
      role: 'assistant',
      from: 1,
      to: 1,
      heading: '',
      text: 'plum jam',
      score: 0,
    },
  )
})

const MODEL = 'test|model|2'

test('engine: the texts that wait for a vector, and what of a batch is taken', () => {
  const engine = new SearchEngine()
  engine.put(file('a', 'walnut tree'))
  engine.put(file('b', 'walnut tree'))
  engine.put(file('c', 'hazel bush'))
  assert.deepEqual(engine.pending(), [], 'no model, nothing to embed')
  engine.setVectorModel(MODEL)
  const waiting = engine.pending()
  // One text in two documents is embedded once.
  assert.deepEqual(
    waiting.map((p) => p.text),
    ['walnut tree', 'hazel bush'],
  )
  assert.equal(engine.pending(1).length, 1)
  const [walnut, hazel] = waiting
  const put = (textHash: string, vector: number[]) =>
    engine.putVectors(MODEL, [{ textHash, vector }])
  assert.equal(engine.putVectors('other|model|2', [{ ...walnut, vector: [1, 0] }]), 0)
  assert.equal(put('no-such-text', [1, 0]), 0)
  assert.equal(put(walnut.textHash, [0, 0]), 0)
  assert.equal(put(walnut.textHash, [Number.NaN, 1]), 0)
  assert.equal(put(walnut.textHash, []), 0)
  assert.equal(put(walnut.textHash, [1, 0]), 1)
  assert.equal(put(hazel.textHash, [1, 0, 0]), 0, 'another length than those held')
  assert.deepEqual(engine.pending(), [hazel])
  // Both documents of the text are found by its vector.
  const semantic = { model: MODEL, vector: [1, 0] }
  assert.deepEqual(find(engine, 'zzz', { semantic }), ['a#0', 'b#0'])
})

test('engine: a vector lasts as long as its text is in the index, and as its model', () => {
  const engine = new SearchEngine()
  const semantic = { model: MODEL, vector: [1, 0] }
  engine.setVectorModel(MODEL)
  engine.put(file('a', 'walnut tree'))
  engine.putVectors(MODEL, [{ textHash: textHash('walnut tree'), vector: [1, 0] }])
  // Put again with the same text: kept. A new document with that text has it too.
  engine.put(file('a', 'walnut tree', '/renamed.txt'))
  engine.put(file('b', 'walnut tree'))
  assert.deepEqual(find(engine, 'zzz', { semantic }), ['a#0', 'b#0'])
  assert.deepEqual(engine.pending(), [])
  engine.remove('b')
  assert.deepEqual(find(engine, 'zzz', { semantic }), ['a#0'])
  // Another text in its place, then the old one again: it waits anew.
  engine.put(file('a', 'hazel bush'))
  assert.deepEqual(find(engine, 'zzz', { semantic }), [])
  engine.put(file('a', 'walnut tree'))
  assert.deepEqual(find(engine, 'zzz', { semantic }), [])
  assert.equal(engine.pending().length, 1)
  engine.putVectors(
    MODEL,
    engine.pending().map((p) => ({ ...p, vector: [1, 0] })),
  )
  engine.setVectorModel(MODEL)
  assert.deepEqual(engine.pending(), [], 'the same model keeps them')
  engine.setVectorModel('test|other|2')
  assert.equal(engine.pending().length, 1)
  assert.deepEqual(find(engine, 'zzz', { semantic }), [])
  engine.setVectorModel(MODEL)
  assert.equal(engine.pending().length, 1, 'dropped with the change')
  engine.setVectorModel(undefined)
  assert.equal(engine.vectorModel, undefined)
  assert.deepEqual(engine.pending(), [])
})

test('engine: a query is its first 500 UTF-16 units, at most 32 distinct words', () => {
  const engine = new SearchEngine()
  engine.put(file('a', 'walnut'))
  // An astral letter is two units: 250 of them fill the 500, 240 leave room for the word.
  assert.deepEqual(find(engine, `${'\u{1d431}'.repeat(250)} walnut`), [])
  assert.deepEqual(find(engine, `${'\u{1d431}'.repeat(240)} walnut`), ['a#0'])
  const others = Array.from({ length: 32 }, (_, i) => `w${i}`).join(' ')
  assert.deepEqual(find(engine, `${others} walnut`), [])
  assert.deepEqual(find(engine, `walnut ${others}`), ['a#0'])
})

// The contract's fixtures do not tell these apart (a port with 1,000, or with 0.65, passes them).
test('chunks: a piece is closed at a blank line from 1,200 characters on', () => {
  const pieces = (first: number) => chunkFile(`${'x'.repeat(first)}\n\nnext`, 'text').length
  assert.equal(pieces(1198), 1)
  assert.equal(pieces(1199), 2)
})

test('engine: meaning finds nothing under the floor of the vectors’ model', () => {
  const at = (model: string, similarity: number): string[] => {
    const engine = new SearchEngine()
    engine.setVectorModel(model)
    engine.put(file('a', 'walnut'))
    engine.putVectors(model, [{ textHash: textHash('walnut'), vector: [1, 0] }])
    const vector = [similarity, Math.sqrt(1 - similarity * similarity)]
    return find(engine, 'zzz', { semantic: { model, vector } })
  }
  const ada = 'openai|text-embedding-ada-002|native'
  assert.deepEqual(at(ada, 0.79), [])
  assert.deepEqual(at(ada, 0.81), ['a#0'])
  assert.deepEqual(at('openai|text-embedding-3-small|native', 0.36), ['a#0'])
  assert.deepEqual(at('unknown|model|2', 0.64), [])
  assert.deepEqual(at('unknown|model|2', 0.66), ['a#0'])
})
