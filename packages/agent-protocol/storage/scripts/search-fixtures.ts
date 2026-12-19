// storage/fixtures/search/*.json - the search of the files and chats, for an implementation in any
// language (Rust and Node next to the browser's, Dart's own port, Go later): what the app's REAL
// code gives (apps/app/src/knowledge: the tokenizer, the chunker, the engine with its BM25F
// ranking and its merge with a list by vectors), written down.
//
//   words.json    text -> words: the text folded, the words, a query's words, who matches as a prefix
//   chunks.json   a file's text or a chat's messages -> the pieces the index ranks
//   search.json   documents + a query -> the order of the results (and, with vectors, the merge)
//
//   node --experimental-strip-types scripts/search-fixtures.ts           # write them
//   node --experimental-strip-types scripts/search-fixtures.ts --check   # fail when they are stale
//
// The BASE rule of word splitting only: the browser's `Intl.Segmenter` is removed before the code is
// loaded (as apps/app-flutter/tool/gen_search_text.mjs does), so words are runs of letters, marks
// and digits. The segmenter's words depend on the browser's version and are not covered; an index
// made by it has another tokenizer id (`t1-seg`) and is built again.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { FIXTURES_DIR, STORAGE_ROOT } from '../src/paths.ts'
import { pretty } from './pretty.ts'

export const SEARCH_DIR = join(FIXTURES_DIR, 'search')
export const KNOWLEDGE_DIR = join(STORAGE_ROOT, '..', '..', '..', 'apps', 'app', 'src', 'knowledge')

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

// ---- the app's code, loaded without the word segmenter

/* eslint-disable @typescript-eslint/no-explicit-any */
interface IKnowledge {
  tokenize: (text: string, withSegmenter?: boolean) => string[]
  foldText: (text: string) => string
  queryTerms: (query: string, max: number) => string[]
  expandsAsPrefix: (term: string) => boolean
  TOKENIZER_ID: string
  TOKENIZER_VERSION: number
  MAX_TOKEN_CHARS: number
  HAS_SEGMENTER: boolean
  chunkFile: (text: string, format: string) => any[]
  chunkChat: (messages: any[]) => any[]
  KnowledgeEngine: new (store: any, options?: any) => any
  MemoryKnowledgeStore: new () => any
  KNOWLEDGE_LIMITS: Record<string, number>
  EMBEDDING_LIMITS: Record<string, number>
  semanticFloor: (model: string | undefined) => number
  BM25: Record<string, number>
}
/* eslint-enable @typescript-eslint/no-explicit-any */

let loaded: Promise<IKnowledge> | undefined

// The modules are imported by a path in a variable, so the compiler does not follow them into the
// app's sources (written for another set of compiler options).
export const loadKnowledge = (): Promise<IKnowledge> =>
  (loaded ??= (async () => {
    delete (Intl as unknown as { Segmenter?: unknown }).Segmenter
    const load = (file: string): Promise<Record<string, unknown>> =>
      import(pathToFileURL(join(KNOWLEDGE_DIR, file)).href).catch((error: unknown) => {
        // engine.ts reaches `@dudko.dev/agent-web` (the token estimate) through apps/app.
        throw new Error(
          `the app's search code (${file}) did not load: run \`pnpm install\` and build @dudko.dev/agent-web first (${String(error)})`,
          { cause: error },
        )
      })
    const [tok, chunk, engine, limits, rank] = await Promise.all([
      load('tokenize.ts'),
      load('chunk.ts'),
      load('engine.ts'),
      load('limits.ts'),
      load('rank.ts'),
    ])
    if (tok.HAS_SEGMENTER) throw new Error('the word segmenter is still there')
    return { ...tok, ...chunk, ...engine, ...limits, ...rank } as unknown as IKnowledge
  })())

// ---- words

type IWordsCase = {
  name?: string
  text: string
  folded: string
  tokens: string[]
}

const WORDS: [string, string?][] = [
  ['Hello, world! 42 times'],
  ['Café au lait, NAÏVE façade', 'Latin accents are removed: "Café" is "cafe"'],
  ['Ёлка и мой дом; Мои планы', 'Cyrillic: Ё is Е; "и" is one letter and dropped'],
  ['Ελλάδα και Αθήνα', 'Greek tonos removed'],
  [
    'ΟΔΟΣ Σοφία ὀδός',
    'Final sigma: lower case gives ς, which is folded to σ; polytonic marks removed',
  ],
  ['أحمد في المدرسة', 'Arabic: no marks left'],
  ['مُحَمَّدٌ ـــ كتاب', 'Arabic tashkeel and tatweel are removed'],
  ['שָׁלוֹם עולם', 'Hebrew points removed'],
  ['Straße, Æsir, œuvre, Øresund, Łódź, ıstanbul, þorn, ħ, ς', 'Letters that do not decompose'],
  ['İstanbul İZMİR', 'Dotted capital I lower-cases to i + a combining dot, which is removed'],
  ['Việt Nam, Ǆ ǈ', 'Vietnamese stacked marks; NFKC splits digraphs'],
  [
    "l'école d’été, don't, rock'n'roll, ʼokina ‘q’ `x´",
    'Apostrophes (all kinds) split words; one-letter parts are dropped',
  ],
  ['Ｆｕｌｌ ｗｉｄｔｈ ﬁne ﬂow ①②', 'NFKC: full width, ligatures, circled digits'],
  ['x² H₂O ㎏ ½', 'NFKC: super / subscripts, compatibility characters'],
  ['東京都に行きます。タワーは高い', 'Japanese: overlapping bigrams of the whole run'],
  ['京', 'One character of a script without spaces is itself'],
  [
    '㌀ x',
    'A lone character may fold to several: one token of that script (it is never a prefix, below)',
  ],
  ['한국어 문장 서울', 'Hangul'],
  ['ภาษาไทย ง่าย', 'Thai, with its marks'],
  ['ພາສາລາວ', 'Lao'],
  ['ភាសាខ្មែរ', 'Khmer'],
  ['မြန်မာစာ', 'Myanmar'],
  ['mixed 漢字abc日本 text', 'Runs of a script without spaces inside a Latin text'],
  ['カタカナ ーー ひらがな', 'The prolonged sound mark belongs to the run'],
  [
    'Invoice 4417, total 3.14 EUR; x a I 7',
    'One letter dropped, one digit kept; "3.14" is two words',
  ],
  ['abc123 4a5b a_b snake_case kebab-case', 'Letters and digits make one word; _ and - split'],
  ['user@example.com https://example.org/a/b?c=d', 'Punctuation splits'],
  [
    'zero\u200bwidth soft\u00adhyphen rtl\u200fmark join\u200dzwj',
    'Words are cut from the ORIGINAL text, and a format character is not a letter: it splits (`folded` removes it, but the words are not taken from `folded`)',
  ],
  [
    '½ ⅓ 1/2 ٣٤ ①②',
    'Each word is folded after the cut and the result is not cut again: "½" is "1⁄2" with U+2044 inside, one word',
  ],
  ['a'.repeat(48), 'A token of 48 characters is kept'],
  ['a'.repeat(49) + ' tail', 'A token of 49 or more is cut to 48 characters'],
  [
    'x'.repeat(47) + '\u{10428}\u{10428}',
    'The cut counts characters (code points), not UTF-16 units: an astral letter is not split',
  ],
  ['\u{10400}\u{10401}\u{10402} \u{10428}', 'Lower case of astral letters (Deseret)'],
  ['я'.repeat(60) + ' хвост', 'Cut by characters, not bytes'],
  [
    '𝐀𝐁𝐂 𝟏𝟐𝟑 𠮷野家',
    'Astral characters: math bold folds to ascii; an astral Han run gives bigrams',
  ],
  [
    'a 京 b 漢字',
    'A lone character of a script without spaces is a token (one letter of another script is not)',
  ],
  ['दिल्ली मराठी', 'Marks outside the removed ranges stay, and are part of a word'],
  ['', 'Nothing'],
  ['   \n\t ', 'Only white space'],
  ['!!! ??? ...', 'Only punctuation'],
  ['😀 🎉 emoji 👍', 'Symbols are not words'],
  [
    'A\u0301b e\u0301cole Ω\u0301μ o\u0308',
    'Combining marks after a base letter are removed; a letter that is one only with its mark is dropped',
  ],
  ['ǅ ǆ ǈ ǋ', 'Digraph letters'],
  ['ﬃ ﬆ ĳ', 'Ligatures'],
]

const wordsCases = async (k: IKnowledge): Promise<IWordsCase[]> =>
  WORDS.map(([text, note]) => ({
    ...(note ? { name: note } : {}),
    text,
    folded: k.foldText(text),
    tokens: k.tokenize(text, false),
  }))

const QUERIES: [string, string?][] = [
  ['tomatoes'],
  ['Tomatoes tomatoes TOMATOES', 'Distinct words, in order'],
  ['the quick brown fox'],
  ['a b c', 'One-letter words are dropped'],
  ['l’école', 'Apostrophe'],
  ['東京都', 'Bigrams of a run'],
  ['Café Ёлка', 'Folded'],
  ['', 'Nothing'],
  ['  ', 'Only white space'],
  [Array.from({ length: 40 }, (_, i) => `word${i}`).join(' '), 'At most 32 distinct words'],
  [`${'x'.repeat(500)} tail`, 'The first 500 characters only: "tail" is not seen'],
  [`${'x'.repeat(497)} tail`, 'A cut inside a word: "ta" (the 500th character is the "a")'],
  [
    `${'x'.repeat(491)} k${'\u{1d41a}\u{1d41b}\u{1d41c}\u{1d41d}\u{1d41e}\u{1d41f}\u{1d420}'}`,
    'The 500 characters are UTF-16 units (as in JavaScript): the cut falls after "kabc", not after 500 code points',
  ],
]

const PREFIX: string[] = [
  'garden',
  'gard',
  'gar',
  'сад',
  'договор',
  'de',
  '東京',
  '日本語',
  'abcd',
  'ab12',
  '12345',
  '1234',
  'абвг',
  'ab',
  '\u{10428}\u{10428}\u{10428}\u{10428}',
  'ｇａｒｄｅｎ',
  '\u{10428}\u{10428}',
  'アパート',
]

// ---- chunks

type IChunksCase = {
  name: string
  format?: string
  text?: string
  messages?: { index: number; role: string; text: string }[]
  chunks: Json[]
}

const MARKDOWN = `# Garden plan

We plant tomatoes in May.
The allotment is on Elm street.

## Watering

Water every morning, twice in July.

\`\`\`
# not a heading
code line
\`\`\`

### Tools
### Seeds

Seeds from the market: basil, dill.
`
const CSV = 'id,name,city\n1,Anna,Berlin\n2,Boris,Moscow\n\n3,Chen,Beijing\n'
const HTML =
  '<html><head><style>p { color: red }</style></head><body>\n<h1>Report &amp; notes</h1>\n<!-- hidden\ncomment -->\n<p>Revenue &#8364;12 &lt;up&gt;</p>\n<script>var x = "nope"</script>\n</body></html>'
const para = (word: string, n: number): string => `${word} `.repeat(n).trim()

const CHUNK_TEXTS: { name: string; format: string; text: string }[] = [
  { name: 'markdown: headings, a fence, headings in a row', format: 'markdown', text: MARKDOWN },
  { name: 'csv: the header row is the heading of every piece', format: 'csv', text: CSV },
  {
    name: 'html: tags and scripts become line breaks, entities are decoded',
    format: 'html',
    text: HTML,
  },
  {
    name: 'text: a piece is closed at a blank line once it has 1200 characters; a longer line is cut at 2000',
    format: 'text',
    text: [para('para one', 160), '', para('second para', 110), '', 'x'.repeat(4500), 'tail'].join(
      '\n',
    ),
  },
  { name: 'text: CRLF line ends', format: 'text', text: 'line one\r\nline two\r\n' },
  { name: 'text: nothing', format: 'text', text: '' },
  { name: 'text: only blank lines', format: 'text', text: '\n\n  \n' },
  {
    name: 'text: a blank line at the end of a piece is not part of its range',
    format: 'text',
    text: 'one\ntwo\n\n\n',
  },
  {
    name: 'markdown: a heading with closing hashes, one indented three spaces, a hash tag that is not one',
    format: 'markdown',
    text: '## Title ##\nbody\n   ### Indented\nmore\n#hashtag is text\n    # code, not a heading\n',
  },
  {
    name: 'markdown: a tilde fence and a longer closing fence',
    format: 'markdown',
    text: '~~~\n# in the fence\n~~~\n# after\ntext\n',
  },
  {
    name: 'markdown: a heading with markup',
    format: 'markdown',
    text: '# **Bold** `code` [link]\ntext\n',
  },
  {
    name: 'markdown: a heading of 300 characters is cut to 200',
    format: 'markdown',
    text: `# ${'h'.repeat(300)}\ntext\n`,
  },
  { name: 'json: read as plain text', format: 'json', text: '{"a": 1,\n "b": [1, 2]}\n' },
  {
    name: 'text: a piece never grows past 2000 characters',
    format: 'text',
    text: Array.from({ length: 30 }, (_, i) => `line ${i} ${'w'.repeat(150)}`).join('\n'),
  },
]

const CHUNK_CHATS: { name: string; messages: { index: number; role: string; text: string }[] }[] = [
  {
    name: 'a chat: each message is cut like a Markdown text',
    messages: [
      { index: 0, role: 'user', text: 'When do I plant tomatoes?' },
      { index: 1, role: 'assistant', text: '# Plan\nPlant in May.\n\n## Care\nWater daily.' },
      { index: 3, role: 'user', text: '' },
      { index: 4, role: 'assistant', text: 'Done.' },
    ],
  },
]

const chunksCases = async (k: IKnowledge): Promise<IChunksCase[]> => [
  ...CHUNK_TEXTS.map((c) => ({ ...c, chunks: k.chunkFile(c.text, c.format) as Json[] })),
  ...CHUNK_CHATS.map((c) => ({ ...c, chunks: k.chunkChat(c.messages) as Json[] })),
]

// ---- the search

type SearchRequest = {
  kind: 'file' | 'chat'
  query: string
  limit: number
  paths?: string[]
  exclude?: string[]
  semantic?: { model: string; vector: number[] }
}
type FileDoc = {
  kind: 'file'
  key: string
  path: string
  format: string
  text: string
  updatedAt: number
}
type ChatDoc = {
  kind: 'chat'
  key: string
  chatId: string
  title: string
  updatedAt: number
  messages: { index: number; role: string; text: string }[]
}
type Doc = FileDoc | ChatDoc

interface ISearchInput {
  name: string
  note?: string
  docs: Doc[]
  // The model the vectors are of, and the vector of each chunk (by id: `<doc key>#<n>`).
  model?: string
  vectors?: Record<string, number[]>
  searches: { name: string; request: SearchRequest }[]
}

export interface ISearchCase extends ISearchInput {
  searches: {
    name: string
    request: SearchRequest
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
}

const file = (path: string, text: string, format = 'markdown', updatedAt = 1): FileDoc => ({
  kind: 'file',
  key: `file:${path}`,
  path,
  format,
  text,
  updatedAt,
})
const chat = (
  chatId: string,
  title: string,
  messages: [string, string][],
  updatedAt = 1,
): ChatDoc => ({
  kind: 'chat',
  key: `chat:${chatId}`,
  chatId,
  title,
  updatedAt,
  messages: messages.map(([role, text], i) => ({ index: i, role, text })),
})
const q = (query: string, extra: Partial<SearchRequest> = {}, kind: 'file' | 'chat' = 'file') => ({
  name: `${kind}: ${query}`,
  request: { kind, query, limit: 8, ...extra } as SearchRequest,
})

const GARDEN: Doc[] = [
  file('/notes/garden.md', MARKDOWN),
  file('/data/people.csv', CSV, 'csv'),
  file('/report.html', HTML, 'html'),
  file(
    '/notes/invoices.txt',
    'Invoice 4417 was paid.\nInvoice 4418 is open.\n\nThe gardener sent invoice 4419.',
    'text',
  ),
  file(
    '/notes/gardening-tips.md',
    '# Tips\n\nGardens need water. A gardener waters gardens early; gardening is slow.\n',
  ),
  file('/Café/menu.txt', 'Crème brûlée and a Café au lait.', 'text'),
  file('/jp/note.txt', '東京都に行きます。京都も好きです。', 'text'),
  chat('c1', 'Tomatoes and basil', [
    ['user', 'When do I plant tomatoes?'],
    ['assistant', 'Plant tomatoes in May, after the last frost.'],
  ]),
  chat('c2', 'Договор аренды', [
    ['user', 'Проверь договора аренды'],
    ['assistant', 'Договор продлён до мая.'],
  ]),
  chat('c3', 'Weekend plans', [
    ['user', 'Maybe we visit the garden on Saturday.'],
    ['assistant', 'The garden opens at nine.'],
  ]),
  chat('c4', 'Новый год', [['user', 'Ёлка стоит в углу, ёлки красивые.']]),
  file('/jp/lone.txt', 'The sign 京 stands alone.', 'text'),
]
// Documents that none of the searches find: they make a word rare, so scores are not near zero.
const FILLERS: Doc[] = Array.from({ length: 12 }, (_, i) =>
  file(`/f/${String(i).padStart(2, '0')}.md`, 'delta epsilon zeta', 'text'),
)

const slug = (n: number): string => `/z/${String(n).padStart(2, '0')}.md`

const SEARCHES: ISearchInput[] = [
  {
    name: 'words-and-titles',
    note: 'BM25F over the body and the title (the path, the heading above the piece): a word in a path counts more than one in the text.',
    docs: GARDEN,
    searches: [
      q('tomatoes'),
      q('tomatoes', {}, 'chat'),
      q('invoice 4417'),
      q('invoice'),
      q('garden'),
      q('garden', {}, 'chat'),
      q('Berlin Anna'),
      q('revenue report'),
      q('nothing here'),
      q('seeds market'),
      q('watering'),
      q('Tools'),
    ],
  },
  {
    name: 'prefixes',
    note: 'A query word of 4 letters or more also matches the words it begins, at half weight (there is no stemming); a shorter one does not.',
    docs: GARDEN,
    searches: [
      q('garden'),
      q('gard'),
      q('gar'),
      q('gardener'),
      q('договор', {}, 'chat'),
      q('договора', {}, 'chat'),
    ],
  },
  {
    name: 'folding-and-scripts',
    note: 'The query is folded like the text; a script without spaces is cut into overlapping pairs of characters, so two characters or more match wherever the pair is in the text ("京都" in "東京都"), and one character only where it stands alone.',
    docs: GARDEN,
    searches: [
      q('cafe'),
      q('CAFÉ'),
      q('creme brulee'),
      q('京都'),
      q('東京'),
      q('京'),
      q('都に行'),
      q('Ёлка', {}, 'chat'),
      q('елка', {}, 'chat'),
      q('ЁЛКИ', {}, 'chat'),
    ],
  },
  {
    name: 'limits-paths-and-exclusions',
    note: '`limit` is at least 1 and at most 20; `paths` keep files under a folder (or the file itself); `exclude` leaves documents out.',
    docs: GARDEN,
    searches: [
      q('garden', { limit: 1 }),
      q('garden', { limit: 0 }),
      q('garden', { limit: 2 }),
      q('garden', { paths: ['/notes'] }),
      q('garden', { paths: ['/notes/'] }),
      q('garden', { paths: ['/notes/garden.md'] }),
      q('garden berlin report', { paths: ['/data', '/report.html'] }),
      q('garden berlin report'),
      q('garden', { paths: ['/'] }),
      q('garden', { paths: ['/note'] }),
      q('garden', { exclude: ['file:/notes/garden.md'] }),
      q('garden', { exclude: ['chat:c3'] }, 'chat'),
      q('garden', {}, 'chat'),
    ],
  },
  {
    name: 'ties-and-caps',
    note: 'Equal scores are ordered by the chunk id as TEXT (`…#1` < `…#10` < `…#2`); at most 3 results of one document; a result of another document may come before a later piece of the same.',
    docs: [
      ...FILLERS,
      file('/a.md', Array.from({ length: 12 }, () => '## Part\nalpha beta\n').join('\n')),
      file('/b.md', Array.from({ length: 12 }, () => '## Part\nalpha beta\n').join('\n')),
      file('/c.md', '## Part\nalpha beta gamma\n\n## Part\nalpha\n'),
    ],
    searches: [q('alpha'), q('alpha', { limit: 20 }), q('alpha beta', { limit: 4 }), q('gamma')],
  },
  {
    name: 'prefix-cap',
    note: 'A query word of 4 letters or more also matches the words it begins: the first 24 of the whole index in text order (UTF-16), whichever documents they are in. `stem23` is the 24th and is matched; `stem24` is not.',
    docs: [
      ...FILLERS,
      ...Array.from({ length: 30 }, (_, i) =>
        file(`/p/${String(i).padStart(2, '0')}.md`, `stem${String(i).padStart(2, '0')}\n`, 'text'),
      ),
    ],
    searches: [
      q('stem', { paths: ['/p/00.md'] }),
      q('stem', { paths: ['/p/23.md'] }),
      q('stem', { paths: ['/p/24.md'] }),
      q('stem', { paths: ['/p/29.md'] }),
      q('stem', { limit: 20 }),
    ],
  },
  {
    name: 'ties-by-text-of-the-id',
    note: "The app compares chunk ids in UTF-16 units, as JavaScript compares strings: an astral character (here U+1F600, a surrogate pair D83D DE00) comes BEFORE U+FF5E, where by code points it would come after. Open question for the contract (storage lists are ordered by code points): the app's behaviour is what is written here.",
    docs: [
      ...FILLERS,
      file('/\u{1F600}.md', 'alpha\n', 'text'),
      file('/\uFF5E.md', 'alpha\n', 'text'),
      file('/z.md', 'alpha\n', 'text'),
    ],
    searches: [q('alpha')],
  },
  {
    name: 'the-most-results',
    note: 'At most 20 results whatever `limit` says.',
    docs: [
      ...FILLERS,
      ...Array.from({ length: 25 }, (_, i) =>
        file(slug(i), `zebra ${'xy '.repeat((i * 7) % 25)}\n`, 'text', i),
      ),
    ],
    searches: [q('zebra', { limit: 100 }), q('zebra', { limit: 20 }), q('zebra', { limit: 3 })],
  },
  {
    name: 'chats',
    note: 'A chat result names the message and who said it; every message is cut like a Markdown text.',
    docs: [
      chat('long', 'Garden notes', [
        ['user', 'plant tomatoes'],
        ['assistant', '# Tomatoes\nPlant in May.\n\n## Care\nTomatoes need water.'],
        ['user', 'and basil?'],
        ['assistant', 'Basil likes sun. Tomatoes and basil are friends.'],
      ]),
      chat('other', 'Tomatoes', [['user', 'tomatoes tomatoes tomatoes']]),
    ],
    searches: [
      q('tomatoes', {}, 'chat'),
      q('basil', {}, 'chat'),
      q('tomatoes', { limit: 2 }, 'chat'),
      q('tomatoes', { exclude: ['chat:other'] }, 'chat'),
    ],
  },
]

// The meaning side: each document is one piece with a vector of 2 numbers; the query's vector is
// compared by cosine similarity, cut (the model's floor, 0.8 of the best, 60 pieces) and joined
// with the words' ranking by reciprocal rank fusion (1 / (60 + rank)).
const unit = (deg: number): number[] => [
  Math.cos((deg * Math.PI) / 180),
  Math.sin((deg * Math.PI) / 180),
]
const MEANING_DOCS: Doc[] = [
  file('/m/cat.md', 'The cat sat on the mat.', 'text', 1),
  file('/m/kitten.md', 'A small kitten plays. Alpha.', 'text', 2),
  file('/m/dog.md', 'The dog barks at the mailman. Alpha.', 'text', 3),
  file('/m/car.md', 'An engine and four wheels. Alpha.', 'text', 4),
  chat('mc', 'Pets', [['user', 'My cat and kitten purr. Alpha.']]),
]
const MEANING_VECTORS: Record<string, number[]> = {
  'file:/m/cat.md#0': unit(0),
  'file:/m/kitten.md#0': unit(10),
  'file:/m/dog.md#0': unit(30),
  'file:/m/car.md#0': unit(80),
  'chat:mc#0': unit(5),
}
const sem = (model: string, vector: number[]) => ({ semantic: { model, vector } })
const OPENAI3 = 'openai|text-embedding-3-small|native'
const ADA = 'openai|text-embedding-ada-002|native'

SEARCHES.push(
  {
    name: 'meaning-and-words',
    note: 'With a query vector of the stored vectors\' model the ranking is words and meaning fused: a piece either finds is ranked, one both find higher; a piece found by meaning ALONE says `match: "meaning"`. Floor 0.35 (text-embedding-3), 0.8 of the best similarity kept.',
    docs: MEANING_DOCS,
    model: OPENAI3,
    vectors: MEANING_VECTORS,
    searches: [
      q('cat', sem(OPENAI3, unit(0))),
      q('alpha', sem(OPENAI3, unit(0))),
      q('alpha', sem(OPENAI3, unit(70))),
      q('zzzz', sem(OPENAI3, unit(0))),
      q('zzzz', sem(OPENAI3, unit(0)), 'chat'),
      q('alpha', {}),
      q('cat', sem(OPENAI3, unit(0)), 'chat'),
      q('', sem(OPENAI3, unit(80))),
      q('cat', { ...sem(OPENAI3, unit(0)), exclude: ['file:/m/cat.md'], limit: 2 }),
    ],
  },
  {
    name: 'meaning-is-cut',
    note: "Meaning finds nothing when even the best similarity is under the model's floor (ada-002: 0.8), and keeps only what is within 0.8 of the best.",
    docs: MEANING_DOCS,
    model: ADA,
    vectors: MEANING_VECTORS,
    searches: [
      q('zzzz', sem(ADA, unit(-60))),
      q('zzzz', sem(ADA, unit(45))),
      q('zzzz', sem(ADA, unit(0))),
      q('alpha', sem(ADA, unit(-60))),
      q('alpha', sem(ADA, unit(20))),
    ],
  },
  {
    name: 'meaning-is-ignored',
    note: 'A query vector of another model, of another length, or of zeros is ignored: the words alone.',
    docs: MEANING_DOCS,
    model: OPENAI3,
    vectors: MEANING_VECTORS,
    searches: [
      q('alpha', sem('openai|text-embedding-3-large|native', unit(0))),
      q('alpha', sem(OPENAI3, [1, 0, 0])),
      q('alpha', sem(OPENAI3, [0, 0])),
      q('alpha', sem(OPENAI3, [])),
      q('zzzz', sem(OPENAI3, [0, 0])),
    ],
  },
)

// ---- running the real engine

const knowledgeDoc = (d: Doc): Record<string, unknown> =>
  d.kind === 'file'
    ? {
        kind: 'file',
        key: d.key,
        sig: 's',
        updatedAt: d.updatedAt,
        path: d.path,
        format: d.format,
        text: d.text,
      }
    : {
        kind: 'chat',
        key: d.key,
        sig: 's',
        updatedAt: d.updatedAt,
        chatId: d.chatId,
        title: d.title,
        messages: d.messages,
      }

const runSearch = async (k: IKnowledge, input: ISearchInput): Promise<ISearchCase> => {
  const store = new k.MemoryKnowledgeStore()
  const engine = new k.KnowledgeEngine(store, { random: () => 0 })
  for (const d of input.docs) await engine.put(knowledgeDoc(d))
  if (input.model && input.vectors) {
    await engine.vectorModel(input.model)
    const pending = (await engine.pending(input.model, 10_000)) as { id: string; hash: string }[]
    const known = new Set(pending.map((p) => p.id))
    for (const id of Object.keys(input.vectors)) {
      if (!known.has(id)) throw new Error(`${input.name}: no piece ${id} to give a vector to`)
    }
    const items = pending
      .filter((p) => input.vectors![p.id])
      .map((p) => ({ id: p.id, hash: p.hash, vector: input.vectors![p.id]! }))
    const kept = await engine.putVectors(input.model, items)
    if (kept !== items.length)
      throw new Error(`${input.name}: ${kept} of ${items.length} vectors kept`)
  }
  const chunks = store.chunksById as Map<string, Record<string, unknown>>
  // The engine's hits do not name their piece (a chat's hit has no lines), but it reads each hit's
  // piece from the store, in the order of the hits.
  const asked: string[] = []
  const read = store.chunk.bind(store) as (id: string) => Promise<unknown>
  store.chunk = (id: string) => {
    asked.push(id)
    return read(id)
  }
  const searches: ISearchCase['searches'] = []
  for (const s of input.searches) {
    asked.length = 0
    const hits = (await engine.search(s.request)) as Record<string, unknown>[]
    if (asked.length !== hits.length) throw new Error(`${input.name}: ${s.name}: hits and pieces`)
    searches.push({
      name: s.name,
      request: s.request,
      hits: hits.map((h, i) => {
        const piece = chunks.get(asked[i]!)
        if (!piece) throw new Error(`${input.name}: no piece ${asked[i]}`)
        return {
          chunk: asked[i]!,
          from: piece.from as number,
          to: piece.to as number,
          score: h.score as number,
          ...(h.message !== undefined
            ? { message: h.message as number, role: h.role as string }
            : {}),
          ...(h.match ? { match: h.match as string } : {}),
        }
      }),
    })
  }
  return { ...input, searches }
}

// ---- the files

const rules = (k: IKnowledge): Json => {
  const L = k.KNOWLEDGE_LIMITS
  const E = k.EMBEDDING_LIMITS
  return {
    tokenizer: k.TOKENIZER_ID,
    maxTokenChars: k.MAX_TOKEN_CHARS,
    chunk: { targetChars: L.chunkTargetChars!, maxChars: L.chunkMaxChars! },
    query: {
      maxChars: L.maxQueryChars!,
      maxCharsUnit: 'UTF-16 code units',
      maxTerms: L.maxQueryTerms!,
    },
    prefix: { minLetters: 4, maxTerms: L.maxPrefixTerms!, weight: L.prefixWeight! },
    bm25: k.BM25 as Json,
    hits: { max: L.maxHits!, perSource: L.hitsPerSource! },
    meaning: {
      candidates: E.candidates!,
      relativeCut: E.relativeCut!,
      fusionK: 60,
      floors: { [OPENAI3]: k.semanticFloor(OPENAI3), [ADA]: k.semanticFloor(ADA) },
    },
  }
}

const header = (k: IKnowledge, what: string): Json => ({
  protocolVersion: '1',
  description: `${what} Written by storage/scripts/search-fixtures.ts from the app's own code (apps/app/src/knowledge) with the browser's word segmentation removed - the base rule of splitting words; \`rules\` are that code's constants.`,
  rules: rules(k),
})

export const buildSearchFixtures = async (): Promise<Record<string, string>> => {
  const k = await loadKnowledge()
  const words = await wordsCases(k)
  const queries = QUERIES.map(([query, note]) => ({
    ...(note ? { name: note } : {}),
    query,
    terms: k.queryTerms(
      query.slice(0, k.KNOWLEDGE_LIMITS.maxQueryChars!),
      k.KNOWLEDGE_LIMITS.maxQueryTerms!,
    ),
  }))
  const prefix = PREFIX.map((term) => ({ term, expands: k.expandsAsPrefix(term) }))
  const out: Record<string, Json> = {
    'words.json': {
      ...(header(
        k,
        "Text to words: the text is cut into words first (runs of letters, marks and digits; runs of a script without spaces give pairs of characters) and each word is folded (case, accents, compatibility forms) after that; `folded` is the fold of the whole text, for reading only. A query's words are the distinct words of its first `query.maxChars` UTF-16 units, at most `query.maxTerms`. `prefix` says which query words also match the words they begin.",
      ) as Record<string, Json>),
      words,
      queries,
      prefix,
    },
    'chunks.json': {
      ...(header(
        k,
        "A file's text or a chat's messages to the pieces the index ranks: the lines each covers (1-based, inclusive), the heading above it, its text.",
      ) as Record<string, Json>),
      cases: await chunksCases(k),
    },
    'search.json': {
      ...(header(
        k,
        "Documents and a query to the order of the results: each case indexes its documents (a piece's id is `<document key>#<its number>`) and answers searches; `score` is rounded as the app rounds it (2 places for words, 4 with meaning) - compare the order exactly and the scores to within one unit of the last place.",
      ) as Record<string, Json>),
      cases: (await Promise.all(SEARCHES.map((s) => runSearch(k, s)))) as unknown as Json,
    },
  }
  return Object.fromEntries(Object.entries(out).map(([f, doc]) => [f, `${pretty(doc)}\n`]))
}

// The files that are not what the app's code gives today.
export const staleSearch = async (): Promise<string[]> => {
  const want = await buildSearchFixtures()
  return Object.entries(want)
    .filter(([name, text]) => {
      try {
        return readFileSync(join(SEARCH_DIR, name), 'utf8') !== text
      } catch {
        return true
      }
    })
    .map(([name]) => name)
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } } })
  if (values.check) {
    const stale = await staleSearch()
    if (stale.length > 0) {
      console.error(
        `storage/fixtures/search/${stale.join(', ')} is stale: run \`pnpm --filter @dudko.dev/agent-protocol storage:search\``,
      )
      process.exit(1)
    }
    console.log('search fixtures are up to date')
  } else {
    const files = await buildSearchFixtures()
    for (const [name, text] of Object.entries(files)) writeFileSync(join(SEARCH_DIR, name), text)
    console.log(`wrote ${Object.keys(files).join(', ')}`)
  }
}
