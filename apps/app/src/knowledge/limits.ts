/**
 * The bounds of the search index over the person's files and chats, and of what its tools give the
 * model. Pure data.
 *
 * Why these numbers: the index lives in a Web Worker's memory (the postings) and in IndexedDB (the
 * chunks' text, for snippets), on phones too. 8 million characters is about 3,000 pages of text -
 * a few long converted PDFs, a folder of notes and hundreds of chats - and its postings stay in the
 * tens of megabytes. Past it, the NEWEST files and chats are kept and the oldest left out (and
 * counted, so the model can say so). A file over 2 MB is mostly data (an export, a log, a table):
 * `run_sql` / `run_js` are the tools for it, and it would take a quarter of the index alone.
 */
export const KNOWLEDGE_LIMITS = {
  /** A file of the workspace larger than this is not indexed (counted as `tooLarge`). */
  maxFileBytes: 2 * 1024 * 1024,
  /** All the text the index holds, files and chats together, newest first (`overCap`). */
  maxTotalChars: 8_000_000,
  /** One message of a chat: the rest of a longer one is not indexed. */
  maxMessageChars: 20_000,
  /** One chat: its newest messages up to this (a longer chat is `partial`). */
  maxChatChars: 300_000,
  /** A chunk is closed at a paragraph once it is this long… */
  chunkTargetChars: 1_200,
  /** …and never grows past this (a longer line is cut into pieces). */
  chunkMaxChars: 2_000,
  /** Hits a search gives by default, and at most. */
  defaultHits: 8,
  maxHits: 20,
  /** Hits of one file or one chat in a result, at most (the others make room for the rest). */
  hitsPerSource: 3,
  /** A query, in characters, and its distinct words. */
  maxQueryChars: 500,
  maxQueryTerms: 32,
  /** Words a query word of 4 letters or more also matches as a prefix, and their weight. */
  maxPrefixTerms: 24,
  prefixWeight: 0.5,
  /** A snippet: the best line and this many around it, each line cut, the whole cut. */
  snippetContextLines: 2,
  snippetLineChars: 240,
  snippetChars: 800,
  /** A file's path and a chat's title in a hit. */
  maxTitleChars: 160,
  /** `read_chat_excerpt`: messages either side of the one asked for (default, at most). */
  excerptAround: 1,
  maxExcerptAround: 3,
  /** …each message cut at this, the whole at this. */
  excerptMessageChars: 3_000,
  excerptChars: 9_000,
  /** How long a search waits for the index to take the latest changes before it searches what is there. */
  waitMs: 8_000,
  /** After a change, the index waits this long for the next one before it looks (a burst is one pass). */
  settleMs: 300,
  /** At start, the first pass waits this long (the chat comes first). */
  startDelayMs: 1_500,
} as const

/** The kinds of file the index reads as text, by extension (lower case). */
export const TEXT_EXTENSIONS = {
  md: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  text: 'text',
  csv: 'csv',
  tsv: 'csv',
  json: 'json',
  jsonl: 'json',
  html: 'html',
  htm: 'html',
} as const

export type TextFormat = (typeof TEXT_EXTENSIONS)[keyof typeof TEXT_EXTENSIONS]

/**
 * The bounds of the embedding, and why:
 *
 * - `perRequest` 32 texts (never more than the provider takes: Qwen 10): a request of ~32 chunks
 *   of at most 2,000 characters is ~16k tokens - under every model's request limit, and one failed
 *   request loses little.
 * - `maxChunkChars` 2,000: the index's own largest chunk (`chunkMaxChars`); ~500-1,000 tokens,
 *   inside gemini-embedding-001's 2,048-token input. A longer one is cut, never split into more
 *   requests.
 * - `requestsPerMinute` 20 and `charsPerMinute` 120,000 (~30k tokens): under the free tiers'
 *   per-minute limits (Gemini's embeddings: 100 requests and 30k tokens a minute), so a free key
 *   is not refused halfway; a large index takes longer, in the background, with its progress.
 * - `maxVectors` 8,000: more than the chunks the index's 8 million characters make (~4,000-6,500),
 *   and at 768 numbers each ~25 MB in the worker's memory and on disk - a phone's worker holds it.
 * - `quotaWaitMs` 60 s and `maxQuotaWaits` 3: a 429 waits a minute and tries that batch again, at
 *   most three times in a row; then the work stops and Settings says the quota was reached.
 * - `queryTimeoutMs` 10 s: a search waits this long for its query's vector, then answers by words.
 * - The relevance cut: `candidates` 60 chunks at most, and only those within `relativeCut` of the
 *   best similarity - an embedding ranks EVERY chunk, and the tail would only add noise to the
 *   fusion. Relative, not absolute: each model has its own scale of similarity.
 */
export const EMBEDDING_LIMITS = {
  perRequest: 32,
  maxChunkChars: 2_000,
  requestsPerMinute: 20,
  charsPerMinute: 120_000,
  maxVectors: 8_000,
  quotaWaitMs: 60_000,
  maxQuotaWaits: 3,
  queryTimeoutMs: 10_000,
  candidates: 60,
  relativeCut: 0.8,
} as const

/** Characters per token, for an estimate (the providers' own rule of thumb for English). */
export const CHARS_PER_TOKEN = 4
