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
