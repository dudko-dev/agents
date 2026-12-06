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
 * - `chunkTokensWorst` 2,420: the most tokens the estimate gives such a chunk - 2,000 characters
 *   of the dearest kind (punctuation, 1.21 a character; CJK and digits 1.1) - pinned to the
 *   estimate by `tests/semantic.test.ts`. A model whose window is smaller is never a DEFAULT
 *   (OpenRouter's `defaultable`: its listing has 512-token models, multilingual-e5-large among
 *   them, which would cut or refuse the text of a long part). The person may still pick one.
 * - `requestsPerMinute` 20 and `tokensPerMinute` 30,000: under the free tiers' per-minute limits
 *   (Gemini's embeddings: 100 requests and 30k tokens a minute), so a free key is not refused
 *   halfway; a large index takes longer, in the background, with its progress. The tokens are the
 *   core's estimate (`estimateTokens`: by kind of character - Cyrillic, Greek, CJK count two to
 *   four times what English does), which errs HIGH, so the real count stays under the bound in
 *   any script. A search's query counts too (one request, its tokens); a query over the bound is
 *   answered by words alone rather than wait. The bound is the lock holder's own: one tab embeds
 *   at a time (a lock, `service.ts`), but the lock changes hands whenever the holder's work stops
 *   for a pass (a file or a chat changed), and the new holder counts its own minute from what IT
 *   sent - so across tabs one minute can reach about twice the bound, each time the lock changes
 *   hands. A search's query is not under the lock and counts only in its own tab's minute.
 * - `maxVectors` 8,000: more than the chunks the index's 8 million characters make (~4,000-6,500),
 *   and at 768 numbers each ~25 MB in the worker's memory and on disk - a phone's worker holds it.
 *   A model kept at its own size makes more: OpenRouter's default bge-m3 1,024 numbers (~33 MB),
 *   the largest the app takes 4,096 (`MAX_DIMENSIONS`, ~131 MB) - only when the person picks such
 *   a model.
 * - `quotaWaitMs` 60 s and `maxQuotaWaits` 3: a 429 waits a minute and tries that batch again, at
 *   most three times in a row; then the work stops and Settings says the quota was reached.
 * - `queryTimeoutMs` 10 s: a search waits this long for its query's vector, then answers by words.
 * - The relevance cut: `candidates` 60 chunks at most, only those within `relativeCut` of the best
 *   similarity - an embedding ranks EVERY chunk, and the tail would only add noise to the fusion -
 *   and never one under the model's absolute floor (`semanticFloor`), so a query that matches
 *   nothing finds nothing by meaning.
 * - `blockedWaitMs` 10 s: how long the index waits for another tab of an older app to let go of
 *   its database before it says so. Until that tab lets go the whole index waits - word search
 *   too (the tools say to reload or close the other tab); it tries again later, over the one open
 *   request still queued.
 */
export const EMBEDDING_LIMITS = {
  perRequest: 32,
  maxChunkChars: 2_000,
  chunkTokensWorst: 2_420,
  requestsPerMinute: 20,
  tokensPerMinute: 30_000,
  maxVectors: 8_000,
  quotaWaitMs: 60_000,
  maxQuotaWaits: 3,
  queryTimeoutMs: 10_000,
  candidates: 60,
  relativeCut: 0.8,
  blockedWaitMs: 10_000,
} as const

/**
 * The lowest cosine similarity a chunk may have to count as found by meaning, per model (the key
 * of the vectors: `provider|model|size`). Each provider's models put unrelated text at a different
 * level, so one number cannot do for all; each errs HIGH - on "nothing found", which the model can
 * say, rather than on unrelated hits it would take as answers (BM25F still finds the words).
 * These are a JUDGMENT from the ranges the providers' models are commonly reported to give, NOT
 * measured here (no recorded similarities of these models are in the tests): a relevant passage
 * just under a floor is found by its words or not at all. Change one with a measurement.
 *
 * - Google `gemini-embedding-*`: their similarities are compressed upwards - unrelated passages
 *   commonly score 0.5-0.6 and a passage that answers the query 0.7 and above - so 0.65.
 * - OpenAI `text-embedding-3-*`: spread low - unrelated text around 0.0-0.2, a relevant passage
 *   from about 0.35 up (OpenAI's own retrieval examples rank answers at 0.4-0.6) - so 0.35.
 * - OpenAI `text-embedding-ada-002`: compressed high, like Gemini's - unrelated around 0.7, a
 *   relevant passage 0.8 and above - so 0.8.
 * - Qwen `text-embedding-v3` / `-v4`: unrelated text around 0.2-0.4, a relevant passage from
 *   about 0.5 - so 0.5.
 * - Through OpenRouter (`openrouter|<vendor>/<model>|native`), by the model, not the provider: the
 *   same models give the same numbers wherever they are called.
 *   - `openai/text-embedding-3-*` 0.35, `openai/text-embedding-ada-002` 0.8, `google/gemini-
 *     embedding-*` 0.65: as above (OpenRouter passes no `dimensions`, so text-embedding-3 is at
 *     its own 1,536 / 3,072 - the shortened vectors are its leading numbers, their spread alike).
 *   - `baai/bge-m3` (the likely default): its model card's own example scores a question and its
 *     answer 0.63 and 0.68, and the same question and the other answer 0.35 - so 0.55, over the
 *     middle, erring on "nothing found".
 *   - `intfloat/multilingual-e5-*` and `intfloat/e5-*`: compressed high - their model cards say
 *     the scores "distribute around 0.7 to 1.0" (a low training temperature), so unrelated text
 *     scores about 0.7 - so 0.8, as ada-002. (The app sends no "query: " / "passage: " prefix:
 *     neither is ever the default.)
 *   - `qwen/qwen3-embedding-*`: its model card's example scores answers 0.63-0.75 and unrelated
 *     pairs under 0.1 (with an instruction on the query, which the app does not send - lower
 *     without) - so 0.5, as Qwen's own API models.
 *   - Any other model there (Voyage, Cohere, Mistral, Perplexity, NVIDIA, Amazon, the English
 *     sentence-transformers / gte): the default below - no figure of theirs was read.
 * - On this device, `multilingual-e5-small` (`device|multilingual-e5-small@<commit>|384`, WITH the
 *   "query: " / "passage: " prefixes): the same family and the same card as the e5 above, so the
 *   same 0.8 - one figure for e5 with the prefixes and without. The card's range comes from the
 *   training temperature, not from the prefixes, and nothing read says the prefixes move where
 *   unrelated text sits: two numbers would claim a measurement nobody made.
 * - On this device, `embeddinggemma-2` (`device|embeddinggemma-2@<commit>|768`, with its search
 *   prefixes) - MEASURED here (2026-12-06, the pinned 4-bit text model in Node, its card's own
 *   example): the query and its answer 0.854, a passage about the same subject that does not answer
 *   it 0.752, unrelated passages 0.685 and 0.649 (Russian) - compressed high, like e5. So 0.75:
 *   over the unrelated, at the edge of the merely related.
 * - A model not named here: 0.65, the highest of the modern ones.
 */
export const SEMANTIC_FLOORS: readonly { match: RegExp; floor: number }[] = [
  { match: /^google\|gemini-embedding-/, floor: 0.65 },
  { match: /^openai\|text-embedding-ada-002\|/, floor: 0.8 },
  { match: /^openai\|text-embedding-3-/, floor: 0.35 },
  { match: /^qwen\|text-embedding-v/, floor: 0.5 },
  { match: /^openrouter\|openai\/text-embedding-ada-002\|/, floor: 0.8 },
  { match: /^openrouter\|openai\/text-embedding-3-/, floor: 0.35 },
  { match: /^openrouter\|google\/gemini-embedding-/, floor: 0.65 },
  { match: /^openrouter\|baai\/bge-m3\|/, floor: 0.55 },
  { match: /^openrouter\|intfloat\/(?:multilingual-)?e5-/, floor: 0.8 },
  { match: /^openrouter\|qwen\/qwen3-embedding-/, floor: 0.5 },
  { match: /^device\|multilingual-e5-small[@|]/, floor: 0.8 },
  { match: /^device\|embeddinggemma-2[@|]/, floor: 0.75 },
]
export const DEFAULT_SEMANTIC_FLOOR = 0.65

/** The absolute floor of a model's similarities (see `SEMANTIC_FLOORS`). */
export const semanticFloor = (model: string | undefined): number =>
  SEMANTIC_FLOORS.find((f) => model && f.match.test(model))?.floor ?? DEFAULT_SEMANTIC_FLOOR
