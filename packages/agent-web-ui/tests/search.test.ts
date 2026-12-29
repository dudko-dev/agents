import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chatHitOf,
  findTerms,
  foldText,
  highlightParts,
  searchChats,
  searchFiles,
  searchTerms,
  snippetOf,
  visibleTextOf,
  SearchUnreadError,
  type ChatRecord,
  type ChatSearchHit,
  type FileSearchHit,
} from '../dist/index.js'

/** What is marked in `text` for `query`, as the pieces of the ORIGINAL string. */
const marked = (text: string, query: string): string[] =>
  findTerms(text, searchTerms(query)).ranges.map(([s, e]) => text.slice(s, e))

test('folding: case, full-width forms, ligatures and left-out accents', () => {
  assert.equal(foldText('ВЕКТОР'), 'вектор')
  assert.equal(foldText('Ёлка'), 'елка')
  assert.equal(foldText('Crème Brûlée'), 'creme brulee')
  assert.equal(foldText('ＡＢＣ　１２３'), 'abc 123')
  assert.equal(foldText('ﬁle'), 'file')
  assert.equal(foldText('STRASSE Straße'), 'strasse strasse')
  assert.equal(foldText('İstanbul ŁÓDŹ Øre'), 'istanbul lodz ore')
  assert.equal(foldText('ΟΔΟΣ οδός'), 'οδοσ οδοσ')
  // Stress marks on a Cyrillic vowel are left out; Arabic and Hebrew points too.
  assert.equal(foldText('за́мок'), 'замок')
  assert.equal(foldText('مَرْحَبًا'), 'مرحبا')
})

test('folding keeps the marks that make another letter', () => {
  assert.deepEqual(marked('мой дом', 'мои'), [])
  assert.deepEqual(marked('мои дела', 'мой'), [])
  assert.deepEqual(marked('мой дом', 'МОЙ'), ['мой'])
  assert.deepEqual(marked('мой дом (NFD)'.normalize('NFD'), 'мой'), ['мой'.normalize('NFD')])
  assert.deepEqual(marked('їжак', 'іжак'), [])
  // Kana with a voiced mark is another kana; a half-width one is the same.
  assert.deepEqual(marked('がいこく', 'か'), [])
  assert.deepEqual(marked('ｶﾞｲﾄﾞ', 'ガイド'), ['ｶﾞｲﾄﾞ'])
  // Indic vowel signs stay: the consonant alone is a part of the syllable, another vowel is not.
  assert.deepEqual(marked('की', 'का'), [])
  assert.deepEqual(marked('की', 'क'), ['क'])
  // A syllable being typed (its first jamo) is found in the whole one.
  assert.equal(marked('한국', 'ㅎ').length, 1)
})

test('ranges are of the original string, also where folding changes the length', () => {
  assert.deepEqual(marked('Die Straße ist lang', 'strasse'), ['Straße'])
  assert.deepEqual(marked('Die STRASSE', 'straße'), ['STRASSE'])
  assert.deepEqual(marked('ﬁnal ﬁx', 'fi'), ['ﬁ', 'ﬁ'])
  assert.deepEqual(marked('a cafe\u0301 au lait', 'café'), ['cafe\u0301'])
  assert.deepEqual(marked('ＳＶＧ-файл', 'svg'), ['ＳＶＧ'])
  assert.deepEqual(marked('🚲 велосипед 🚲', 'вело'), ['вело'])
  assert.deepEqual(marked('x\u00adylophone', 'xylo'), ['x\u00adylo'])
  assert.deepEqual(marked('İzmir', 'izm'), ['İzm'])
})

test('several words: each is reported, overlaps are one mark', () => {
  const { ranges, found } = findTerms('vector vectors', searchTerms('vect  VECTOR nothing'))
  assert.deepEqual(found, [true, true, false])
  assert.deepEqual(ranges, [
    [0, 6],
    [7, 13],
  ])
  assert.deepEqual(searchTerms('  '), [])
  assert.deepEqual(searchTerms('a A á'), ['a'])
})

test('a word found thousands of times does not hide a rarer one', () => {
  const text = 'a '.repeat(3000) + 'zebra'
  const { found, ranges } = findTerms(text, searchTerms('a zebra'))
  assert.deepEqual(found, [true, true])
  assert.deepEqual(ranges.at(-1), [6000, 6005])
})

test('highlightParts splits a text, never loses a character', () => {
  const parts = highlightParts('abcdef', [
    [1, 3],
    [4, 99],
  ])
  assert.deepEqual(parts, [
    { text: 'a', mark: false },
    { text: 'bc', mark: true },
    { text: 'd', mark: false },
    { text: 'ef', mark: true },
  ])
})

test('the snippet: around the first match, one line, its ranges its own', () => {
  const text = `${'слово '.repeat(30)}могу сделать из картинки\n\n  векторный SVG, чтобы ${'ещё '.repeat(40)}`
  const snippet = snippetOf(text, findTerms(text, searchTerms('вектор')).ranges)
  assert.match(snippet.text, /^….*картинки векторный SVG, чтобы.*…$/u)
  assert.ok(snippet.text.length < 130, snippet.text)
  assert.ok(!/\s\s|\n/.test(snippet.text))
  assert.deepEqual(
    snippet.ranges.map(([s, e]) => snippet.text.slice(s, e)),
    ['вектор'],
  )
  // A short text is shown whole.
  assert.deepEqual(snippetOf('один вектор', [[5, 11]]), { text: 'один вектор', ranges: [[5, 11]] })
  // A cut never splits a character.
  const emoji = `${'😀'.repeat(40)} needle ${'😀'.repeat(60)}`
  const cut = snippetOf(emoji, findTerms(emoji, ['needle']).ranges)
  assert.ok(cut.text.isWellFormed(), cut.text)
  assert.equal(cut.text.slice(...cut.ranges[0]!), 'needle')
})

test('visibleTextOf: the words of a Markdown answer, not its marks or addresses', () => {
  const text = visibleTextOf(
    '# Title\n\nSome **bo**ld and `code` [a link](https://hidden.example/secret).\n\n```js\nconst x = 1\n```\n\n- one\n- two\n\n| a | b |\n|---|---|\n| c | d |',
  )
  assert.match(text, /Title/)
  assert.match(text, /Some bold and code a link\./)
  assert.match(text, /const x = 1/)
  assert.ok(!text.includes('hidden.example'), text)
  assert.ok(!text.includes('**'), text)
  assert.match(text, /^Title$/m)
  assert.match(text, /^one$/m)
  assert.match(text, /c\s+d/)
  assert.ok(!text.includes('---'), text)
  // What is not shaping stays.
  assert.equal(
    visibleTextOf('2*3 = 6, snake_case_name, a * b, `**x**`'),
    '2*3 = 6, snake_case_name, a * b, **x**',
  )
  assert.equal(visibleTextOf('*em* _also_ ~~gone~~ \\* star'), 'em also gone * star')
})

const record = (id: string, title: string, messages: [string, string][], at = 1): ChatRecord => ({
  id,
  title,
  createdAt: at,
  updatedAt: at,
  messages: messages.map(([role, content], i) => ({
    id: `${id}-${i}`,
    role: role as 'user' | 'assistant',
    content,
    pending: false,
  })),
})

test('a chat hit: the message with all the words, the matches counted, hidden parts skipped', () => {
  const chat = record('1', 'Reports', [
    ['user', 'vector please'],
    ['assistant', 'Here is a **vector** SVG of a bicycle'],
  ])
  const hit = chatHitOf(chat, searchTerms('vector svg'))!
  assert.equal(hit.found, 'messages')
  assert.equal(hit.messageId, '1-1')
  assert.equal(hit.matches, 3)
  assert.equal(hit.snippet!.text, 'Here is a vector SVG of a bicycle')
  // A word of the title counts.
  assert.equal(chatHitOf(chat, searchTerms('reports bicycle'))!.messageId, '1-1')
  assert.equal(chatHitOf(chat, searchTerms('vector nothing')), undefined)

  // Thoughts, tool arguments and results, reasoning: not searched.
  const hidden = record('2', 't', [['assistant', 'visible']])
  Object.assign(hidden.messages[0]!, {
    reasoning: 'SECRET-reasoning',
    steps: [{ id: 's', thought: 'SECRET-thought', toolCalls: [{ input: 'SECRET-argument' }] }],
  })
  assert.equal(chatHitOf(hidden, searchTerms('secret')), undefined)
})

const storeOf = (records: ChatRecord[], broken: string[] = []) => {
  const reads: string[] = []
  return {
    reads,
    list: async () =>
      records.map(({ messages, ...rest }) => ({ ...rest, messageCount: messages.length })),
    get: async (id: string) => {
      reads.push(id)
      if (broken.includes(id)) throw new Error('unreadable')
      return records.find((r) => r.id === id)
    },
  }
}

const collect = async <T>(results: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = []
  for await (const hit of results) out.push(hit)
  return out
}

test('searchChats: titles first, then messages, one chat read at a time', async () => {
  const store = storeOf([
    record('a', 'Dinosaur', [['assistant', 'a vector picture']]),
    record('b', 'Vectorizer', [['user', 'open it']]),
    record('c', 'Nothing', [['user', 'no']]),
  ])
  const hits = await collect<ChatSearchHit>(
    searchChats(store, 'vector', new AbortController().signal),
  )
  assert.deepEqual(
    hits.map((h) => [h.id, h.found]),
    [
      ['b', 'title'],
      ['a', 'messages'],
    ],
  )
  // A title hit is not read at all.
  assert.deepEqual(store.reads, ['a', 'c'])
})

test('searchChats: peek is preferred; an abort stops the reading', async () => {
  const store = storeOf([record('a', 'x', []), record('b', 'y', [])])
  const peeked: string[] = []
  await collect(
    searchChats(
      { ...store, peek: async (id: string) => (peeked.push(id), undefined) },
      'q',
      new AbortController().signal,
    ),
  )
  assert.deepEqual(peeked, ['a', 'b'])
  assert.deepEqual(store.reads, [])

  const abort = new AbortController()
  const slow = storeOf([record('a', 'x', []), record('b', 'y', [])])
  const get = slow.get
  slow.get = async (id: string) => {
    abort.abort()
    return get(id)
  }
  await collect(searchChats(slow, 'q', abort.signal))
  assert.deepEqual(slow.reads, ['a'])
})

test('searchChats: what cannot be read is said, after what was found', async () => {
  const store = storeOf([record('a', 'x', []), record('b', 'y', [['user', 'needle']])], ['a'])
  const found: string[] = []
  await assert.rejects(
    async () => {
      for await (const hit of searchChats(store, 'needle', new AbortController().signal)) {
        found.push(hit.id)
      }
    },
    (error) => error instanceof SearchUnreadError && error.unread === 1,
  )
  assert.deepEqual(found, ['b'])
  await assert.rejects(
    () =>
      collect(
        searchChats(
          {
            list: async () => {
              throw new Error('no database')
            },
            get: async () => undefined,
          },
          'needle',
          new AbortController().signal,
        ),
      ),
    SearchUnreadError,
  )
})

test('searchFiles: names first, then text; binary and large files by name only', async () => {
  const contents: Record<string, { content: string; encoding: 'utf8' | 'base64' }> = {
    '/media/bicycle.svg': { content: '<svg/>', encoding: 'utf8' },
    '/media/photo-bicycle.png': { content: btoa('bicycle'), encoding: 'base64' },
    '/reports/checks.md': { content: 'drawn a bicycle in SVG', encoding: 'utf8' },
    '/big.txt': { content: `bicycle ${'x'.repeat(100)}`, encoding: 'utf8' },
    '/blob.bin': { content: btoa('bicycle'), encoding: 'base64' },
  }
  const read: string[] = []
  const files = {
    list: async () =>
      Object.entries(contents)
        .map(([path, f]) => ({
          path,
          encoding: f.encoding,
          mimeType: 'text/plain',
          size: f.content.length,
          updatedAt: 1,
        }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    read: async (path: string) => {
      read.push(path)
      const f = contents[path]
      return f && { path, ...f, mimeType: 'text/plain', size: f.content.length, updatedAt: 1 }
    },
  }
  const hits = await collect<FileSearchHit>(
    searchFiles(files, 'Bicycle', new AbortController().signal, { maxBytes: 100 }),
  )
  assert.deepEqual(
    hits.map((h) => [h.path, h.found]),
    [
      ['/media/bicycle.svg', 'name'],
      ['/media/photo-bicycle.png', 'name'],
      ['/reports/checks.md', 'text'],
    ],
  )
  assert.deepEqual(read, ['/reports/checks.md'])
  assert.equal(hits[2]!.snippet!.text, 'drawn a bicycle in SVG')
  // A word of the path and a word of the text.
  const both = await collect<FileSearchHit>(
    searchFiles(files, 'reports svg', new AbortController().signal),
  )
  assert.deepEqual(
    both.map((h) => [h.path, h.found]),
    [['/reports/checks.md', 'text']],
  )
})

test('a line of nothing but spaces for a long way is read as fast as any other', () => {
  const started = performance.now()
  assert.equal(visibleTextOf(`${' '.repeat(100_000)}word`).trim(), 'word')
  assert.ok(performance.now() - started < 1000)
  assert.equal(visibleTextOf('a\n  | :--- | ---: |  \nb\n * * * \nc\n---\nd'), 'a\nb\nc\nd')
})
