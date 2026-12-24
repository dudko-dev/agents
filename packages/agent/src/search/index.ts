// `@dudko.dev/agent/search`: search over files and past chats as the storage contract defines it
// (words, pieces, order of results). No imports of its own beyond these files: exports only.
export { chunkChat, chunkFile, type ChatChunk, type ChatMessageText, type Chunk } from './chunk.ts'
export {
  SearchEngine,
  type ChatDocument,
  type ChatHit,
  type FileDocument,
  type FileHit,
  type PendingText,
  type SearchDocument,
  type SearchHit,
  type SearchRequest,
} from './engine.ts'
export { semanticFloor, TEXT_EXTENSIONS, type TextFormat } from './limits.ts'
export { fuseRankings, SearchIndex, topHits, type RankedChunk, type Scored } from './rank.ts'
export {
  expandsAsPrefix,
  foldText,
  MAX_TOKEN_CHARS,
  queryTerms,
  tokenize,
  TOKENIZER_ID,
  TOKENIZER_VERSION,
} from './tokenize.ts'
export { textHash } from './vectors.ts'
