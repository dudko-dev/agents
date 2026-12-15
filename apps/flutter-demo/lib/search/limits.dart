// The bounds of the search over the person's files and chats (apps/app's `knowledge/limits.ts`),
// the same numbers: what the index keeps, and what its tools give the model.

/// The index's and the tools' bounds (the app's `KNOWLEDGE_LIMITS`).
abstract final class SearchLimits {
  /// A file larger than this is not indexed (counted as `tooLarge`).
  static const maxFileBytes = 2 * 1024 * 1024;

  /// All the text the index holds, files and chats together, newest first (`overCap`).
  static const maxTotalChars = 8000000;

  /// One message of a chat: the rest of a longer one is not indexed.
  static const maxMessageChars = 20000;

  /// One chat: its newest messages up to this (a longer chat is `partial`).
  static const maxChatChars = 300000;

  /// A chunk is closed at a paragraph once it is this long, and never grows past the max.
  static const chunkTargetChars = 1200;
  static const chunkMaxChars = 2000;

  /// Hits a search gives by default, and at most.
  static const defaultHits = 8;
  static const maxHits = 20;

  /// Hits of one file or one chat in a result, at most.
  static const hitsPerSource = 3;

  /// A query, in characters, and its distinct words.
  static const maxQueryChars = 500;
  static const maxQueryTerms = 32;

  /// Words a query word of 4 letters or more also matches as a prefix, and their weight.
  static const maxPrefixTerms = 24;
  static const prefixWeight = 0.5;

  /// A snippet: the best line and this many around it, each line cut, the whole cut.
  static const snippetContextLines = 2;
  static const snippetLineChars = 240;
  static const snippetChars = 800;

  /// A file's path and a chat's title in a hit.
  static const maxTitleChars = 160;

  /// `read_chat_excerpt`: messages either side of the one asked for (default, at most)…
  static const excerptAround = 1;
  static const maxExcerptAround = 3;

  /// …each message cut at this, the whole at this.
  static const excerptMessageChars = 3000;
  static const excerptChars = 9000;
}

/// The kinds of file the index reads as text, by extension (lower case).
const textExtensions = <String, String>{
  'md': 'markdown',
  'markdown': 'markdown',
  'txt': 'text',
  'text': 'text',
  'csv': 'csv',
  'tsv': 'csv',
  'json': 'json',
  'jsonl': 'json',
  'html': 'html',
  'htm': 'html',
};
