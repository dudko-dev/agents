// The search fixtures (fixtures/search): the app's real tokenizer, chunker and engine written down.
// Here: they are what the code gives today (`--check`), they are well formed and answer the rules
// the README states, the written-from-the-rules tokenizer (reference/search-words.ts) answers every
// word, and every plausible mistake of a port is caught by some case.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  SEARCH_WORDS_FAULTS,
  expandsAsPrefix,
  foldText,
  queryTerms,
  tokens,
  type SearchWordsFault,
} from '../reference/search-words.ts'
import { SEARCH_DIR, staleSearch } from '../scripts/search-fixtures.ts'

interface IRules {
  tokenizer: string
  maxTokenChars: number
  chunk: { targetChars: number; maxChars: number }
  query: { maxChars: number; maxTerms: number }
  prefix: { minLetters: number; maxTerms: number; weight: number }
  hits: { max: number; perSource: number }
  meaning: {
    candidates: number
    relativeCut: number
    fusionK: number
    floors: Record<string, number>
  }
}
interface IWords {
  protocolVersion: string
  rules: IRules
  words: { name?: string; text: string; folded: string; tokens: string[] }[]
  queries: { name?: string; query: string; terms: string[] }[]
  prefix: { term: string; expands: boolean }[]
}
interface IChunks {
  protocolVersion: string
  rules: IRules
  cases: {
    name: string
    format?: string
    text?: string
    messages?: { index: number; role: string; text: string }[]
    chunks: {
      from: number
      to: number
      heading: string
      text: string
      message?: number
      role?: string
    }[]
  }[]
}
interface IDoc {
  kind: 'file' | 'chat'
  key: string
  path?: string
  chatId?: string
}
interface ISearch {
  protocolVersion: string
  rules: IRules
  cases: {
    name: string
    docs: IDoc[]
    model?: string
    vectors?: Record<string, number[]>
    searches: {
      name: string
      request: {
        kind: 'file' | 'chat'
        query: string
        limit: number
        paths?: string[]
        exclude?: string[]
        semantic?: { model: string; vector: number[] }
      }
      hits: {
        chunk: string
        from: number
        to: number
        score: number
        message?: number
        role?: string
        match?: string
      }[]
    }[]
  }[]
}

const load = <T>(name: string): T => JSON.parse(readFileSync(join(SEARCH_DIR, name), 'utf8')) as T
const words = load<IWords>('words.json')
const chunks = load<IChunks>('chunks.json')
const search = load<ISearch>('search.json')

test('the fixtures are what the app code gives today (a change to it is regenerated: `pnpm --filter @dudko.dev/agent-protocol storage:search`)', async () => {
  assert.deepEqual(await staleSearch(), [])
})

test('the three files say the same rules, and they are the base rules', () => {
  assert.equal(words.protocolVersion, '1')
  assert.equal(chunks.protocolVersion, '1')
  assert.equal(search.protocolVersion, '1')
  assert.deepEqual(chunks.rules, words.rules)
  assert.deepEqual(search.rules, words.rules)
  assert.equal(words.rules.tokenizer, 't1-basic', 'the word segmenter is not part of the fixtures')
  assert.equal(words.rules.maxTokenChars, 48)
  assert.equal(words.rules.query.maxChars, 500)
  assert.equal(words.rules.query.maxTerms, 32)
  assert.equal(words.rules.prefix.minLetters, 4)
  assert.equal(words.rules.hits.max, 20)
  assert.equal(words.rules.hits.perSource, 3)
  assert.equal(words.rules.meaning.fusionK, 60)
})

test('words: the written-from-the-rules tokenizer answers every text, query and prefix', () => {
  assert.ok(words.words.length >= 40)
  for (const w of words.words) {
    assert.equal(foldText(w.text), w.folded, JSON.stringify(w.text))
    assert.deepEqual(tokens(w.text), w.tokens, JSON.stringify(w.text))
  }
  for (const q of words.queries) assert.deepEqual(queryTerms(q.query), q.terms, q.name ?? q.query)
  for (const p of words.prefix) assert.equal(expandsAsPrefix(p.term), p.expands, p.term)
})

test('words: every plausible mistake of a port is caught by a case', () => {
  for (const fault of SEARCH_WORDS_FAULTS) {
    const faults: SearchWordsFault[] = [fault]
    const caught =
      words.words.some(
        (w) =>
          foldText(w.text, faults) !== w.folded ||
          JSON.stringify(tokens(w.text, faults)) !== JSON.stringify(w.tokens),
      ) ||
      words.queries.some(
        (q) => JSON.stringify(queryTerms(q.query, faults)) !== JSON.stringify(q.terms),
      ) ||
      words.prefix.some((p) => expandsAsPrefix(p.term, faults) !== p.expands)
    assert.ok(caught, `no case catches "${fault}"`)
  }
})

test('words: names and texts are unique', () => {
  const texts = words.words.map((w) => w.text)
  assert.equal(new Set(texts).size, texts.length)
  const queries = words.queries.map((q) => q.query)
  assert.equal(new Set(queries).size, queries.length)
  const terms = words.prefix.map((p) => p.term)
  assert.equal(new Set(terms).size, terms.length)
})

test('chunks: the pieces keep to the rules', () => {
  const names = chunks.cases.map((c) => c.name)
  assert.equal(new Set(names).size, names.length)
  assert.ok(
    chunks.cases.some((c) => c.chunks.length === 0),
    'a text with no piece',
  )
  assert.ok(
    chunks.cases.some((c) => c.messages),
    'a chat',
  )
  const formats = new Set(chunks.cases.map((c) => c.format))
  for (const f of ['markdown', 'csv', 'html', 'text', 'json']) assert.ok(formats.has(f), f)
  for (const c of chunks.cases) {
    let prev: (typeof c.chunks)[number] | undefined
    for (const piece of c.chunks) {
      assert.ok(piece.from >= 1 && piece.to >= piece.from, `${c.name}: lines`)
      assert.ok(piece.text.trim().length > 0, `${c.name}: a piece has text`)
      assert.ok(
        piece.text.length <= chunks.rules.chunk.maxChars,
        `${c.name}: a piece of ${piece.text.length}`,
      )
      assert.ok([...piece.heading].length <= 200, `${c.name}: heading`)
      assert.equal(piece.message !== undefined, c.messages !== undefined, `${c.name}: message`)
      assert.equal(piece.role !== undefined, c.messages !== undefined, `${c.name}: role`)
      // Pieces go in order: of a text by line, of a chat by message and then by line.
      if (prev && piece.message === prev.message)
        assert.ok(piece.from >= prev.from, `${c.name}: order`)
      if (prev && piece.message !== undefined)
        assert.ok(piece.message >= prev.message!, `${c.name}: order`)
      prev = piece
    }
  }
  // The long ones: a line that is cut and a text that is closed at a blank line.
  const long = chunks.cases.find((c) => c.name.includes('a longer line is cut at 2000'))
  assert.ok(long && long.chunks.some((p) => p.text.length === chunks.rules.chunk.maxChars))
})

test('search: every case is well formed', () => {
  const names = search.cases.map((c) => c.name)
  assert.equal(new Set(names).size, names.length)
  for (const c of search.cases) {
    const keys = c.docs.map((d) => d.key)
    assert.equal(new Set(keys).size, keys.length, `${c.name}: document keys`)
    const searchNames = c.searches.map((s) => s.name + JSON.stringify(s.request))
    assert.equal(new Set(searchNames).size, searchNames.length, `${c.name}: searches are distinct`)
    for (const id of Object.keys(c.vectors ?? {})) {
      assert.ok(keys.includes(id.slice(0, id.lastIndexOf('#'))), `${c.name}: vector of ${id}`)
    }
  }
})

test('search: the results keep to the rules', () => {
  const R = search.rules
  for (const c of search.cases) {
    const docOf = (chunk: string): IDoc => {
      const d = c.docs.find((x) => x.key === chunk.slice(0, chunk.lastIndexOf('#')))
      assert.ok(d, `${c.name}: the document of ${chunk}`)
      return d
    }
    for (const s of c.searches) {
      const label = `${c.name} / ${s.name}`
      const hits = s.hits
      assert.ok(
        hits.length <= Math.min(Math.max(s.request.limit, 1), R.hits.max),
        `${label}: count`,
      )
      const perDoc = new Map<string, number>()
      hits.forEach((h, i) => {
        const doc = docOf(h.chunk)
        assert.equal(doc.kind, s.request.kind, `${label}: kind`)
        assert.ok(!s.request.exclude?.includes(doc.key), `${label}: excluded`)
        perDoc.set(doc.key, (perDoc.get(doc.key) ?? 0) + 1)
        if (i > 0) assert.ok(h.score <= hits[i - 1]!.score, `${label}: scores go down`)
        assert.equal(h.message !== undefined, doc.kind === 'chat', `${label}: message`)
        if (h.match !== undefined) {
          assert.equal(h.match, 'meaning', label)
          assert.ok(s.request.semantic, `${label}: a match by meaning needs a vector`)
        }
        if (s.request.paths && doc.kind === 'file') {
          const ok = s.request.paths.some((p) => {
            const base = p.endsWith('/') ? p : `${p}/`
            return doc.path === p || doc.path!.startsWith(base)
          })
          assert.ok(ok, `${label}: ${doc.path} is outside the paths`)
        }
      })
      for (const [key, n] of perDoc) assert.ok(n <= R.hits.perSource, `${label}: ${n} of ${key}`)
    }
  }
})

test('search: the cases show what a port gets wrong first', () => {
  const all = search.cases.flatMap((c) => c.searches.map((s) => ({ c, s })))
  // An empty answer, a word's weight in a path, a prefix, a limit of 1, a path filter.
  assert.ok(all.some(({ s }) => s.hits.length === 0 && s.request.query.length > 0))
  assert.ok(
    all.some(({ s }) => s.request.limit === 0 && s.hits.length === 1),
    'a limit under 1 is 1',
  )
  assert.ok(all.some(({ s }) => s.request.paths && s.hits.length > 0))
  assert.ok(all.some(({ s }) => s.request.exclude && s.hits.length > 0))
  assert.ok(
    all.some(({ s }) => s.hits.length === search.rules.hits.max),
    'the most results',
  )
  assert.ok(
    all.some(({ s }) => s.hits.some((h) => h.match === 'meaning')),
    'a result by meaning alone',
  )
  assert.ok(
    all.some(({ s }) => s.request.semantic && s.hits.length === 0),
    'meaning below the floor finds nothing',
  )
  assert.ok(
    all.some(({ s }) => s.request.semantic && s.request.semantic.vector.length !== 2),
    'a vector of another length is ignored',
  )
  // The prefix list is cut at 24 words of the index (`stem23` is the 24th).
  const cap = search.cases.find((c) => c.name === 'prefix-cap')!
  const found = (path: string): number =>
    cap.searches.find((s) => s.request.paths?.[0] === path)!.hits.length
  assert.deepEqual([found('/p/00.md'), found('/p/23.md'), found('/p/24.md')], [1, 1, 0])
  // Equal scores go by the id as text: `#10` comes before `#2` (a number order would show `#2`).
  const ties = search.cases.find((c) => c.name === 'ties-and-caps')!
  const ids = ties.searches[0]!.hits.map((h) => h.chunk)
  assert.ok(ids.includes('file:/a.md#10') && !ids.includes('file:/a.md#2'))
  // ... as UTF-16 units, as the app compares: an astral character before U+FF5E.
  const utf16 = search.cases.find((c) => c.name === 'ties-by-text-of-the-id')!
  assert.deepEqual(
    utf16.searches[0]!.hits.map((h) => h.chunk),
    ['file:/z.md#0', 'file:/\u{1F600}.md#0', 'file:/\uFF5E.md#0'],
  )
})
