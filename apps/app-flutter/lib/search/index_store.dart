// The index as it is kept between launches: the storage ports' `search_docs` and
// `search_chunks`. DERIVED data: everything here is made again from the files and the chats, so
// what is lost or damaged is read and indexed once more and nothing else suffers. It never leaves
// the device and no backup carries it.
//
// A document is one file or one chat. Its `stamp` says what of its source the rows were made from
// (the store's own counter of the source's last write), with what else a start needs without
// reading the source; its chunks are the pieces the ranking reads, each with its text, its words
// (`terms`) and the hash its vector is kept by. A document whose rows do not add up (a count, a
// place, a number that is none) is indexed again.
//
// A change of the FORMAT here, of the chunker or of the tokenizer raises [indexFormat]: every
// document kept by another number is read again.

import 'dart:convert';

import 'package:crypto/crypto.dart' show sha256;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageBackend;

import 'chunk.dart';

/// The number of what is kept: the chunker, the words and this file's shapes.
const indexFormat = 1;

/// The tokenizer's id (the storage contract's: the BASE rule, without `Intl.Segmenter`).
const indexTokenizer = 't1-basic';

/// The most characters of a key (the contract's `Id`).
const _keyMax = 1024;

/// The key a document is kept under: `file:<id>` or `chat:<id>`, [id] as the store holds the
/// file's path or the chat's id (`keyOf`), a hash in its place where the two pass a key's length.
String indexKey(String kind, String id) {
  final key = '$kind:$id';
  return key.length <= _keyMax ? key : '$kind#${sha256.convert(utf8.encode(id))}';
}

/// A document as the store lists it.
typedef KeptDoc = ({String key, String kind, String stamp});

/// A chunk as the store holds it.
typedef KeptChunk = ({String doc, int n, String text, String terms, String textHash});

/// Where the index is kept.
abstract interface class IndexStore {
  /// Every document kept.
  Future<List<KeptDoc>> docs();

  /// The chunks of every document, a page at a time, ordered by document and then by place.
  Future<void> chunks(Future<void> Function(List<KeptChunk> page) take);

  /// Keep a document with these chunks in place of what it had; chunk `n` is its place.
  Future<void> put(KeptDoc doc, List<({String text, String terms, String textHash})> chunks);

  Future<void> delete(String key);
}

/// The storage ports' index (`search.*`).
class PortIndexStore implements IndexStore {
  PortIndexStore(this.backend);

  final StorageBackend backend;

  static const _pageMax = 500;

  Future<void> _pages(
    String op,
    Future<void> Function(List<Map<Object?, Object?>> items) take,
  ) async {
    String? cursor;
    do {
      final page = await backend.call(op, {'limit': _pageMax, 'cursor': ?cursor});
      if (page is! Map) break;
      await take([
        for (final x in (page['items'] as List<Object?>? ?? const []))
          if (x is Map) x,
      ]);
      final next = page['next'];
      cursor = next is String ? next : null;
    } while (cursor != null);
  }

  @override
  Future<List<KeptDoc>> docs() async {
    final out = <KeptDoc>[];
    await _pages('search.docs', (items) async {
      for (final x in items) {
        if (x case {
          'key': final String key,
          'kind': final String kind,
          'stamp': final String stamp,
        }) {
          out.add((key: key, kind: kind, stamp: stamp));
        }
      }
    });
    return out;
  }

  @override
  Future<void> chunks(Future<void> Function(List<KeptChunk> page) take) =>
      _pages('search.chunks', (items) async {
        await take([
          for (final x in items)
            if (x case {
              'doc': final String doc,
              'n': final num n,
              'text': final String text,
              'terms': final String terms,
              'textHash': final String textHash,
            })
              (doc: doc, n: n.toInt(), text: text, terms: terms, textHash: textHash),
        ]);
      });

  @override
  Future<void> put(KeptDoc doc, List<({String text, String terms, String textHash})> chunks) async {
    await backend.call('search.putDoc', {
      'key': doc.key,
      'kind': doc.kind,
      'stamp': doc.stamp,
      'chunks': [
        for (final c in chunks) {'text': c.text, 'terms': c.terms, 'textHash': c.textHash},
      ],
    });
  }

  @override
  Future<void> delete(String key) async {
    await backend.call('search.deleteDoc', {'key': key});
  }
}

/// What a document's stamp says of its source: [sig] the source as it was read, [chars] what it
/// counts against the index's cap, [chunks] how many rows it has, [partial] a chat of which only
/// the newest messages are kept, [skipped] one read and left out (nothing in it to search, or more
/// than the cap has room for) - so it is not read again until it changes.
typedef Stamp = ({String sig, int chars, int chunks, bool partial, bool skipped});

String encodeStamp(Stamp s) => jsonEncode({
  'v': indexFormat,
  't': indexTokenizer,
  's': s.sig,
  'c': s.chars,
  'n': s.chunks,
  if (s.partial) 'p': true,
  if (s.skipped) 'x': true,
});

/// The stamp, or null: of another format or tokenizer, or not one.
Stamp? decodeStamp(String raw) {
  final Object? v;
  try {
    v = jsonDecode(raw);
  } on FormatException {
    return null;
  }
  if (v case {'v': indexFormat, 't': indexTokenizer, 's': final String s, 'c': final int c}) {
    final n = v['n'];
    if (c < 0 || n is! int || n < 0) return null;
    return (sig: s, chars: c, chunks: n, partial: v['p'] == true, skipped: v['x'] == true);
  }
  return null;
}

/// A chunk's words: the body's (each once, with how often it occurs) and how many tokens the
/// model that would embed it is charged.
typedef ChunkWords = ({List<String> words, List<int> counts, int tokens});

/// The chunk's row of `terms`: its lines, its heading, its message, its words.
String encodeTerms(Chunk c, ChunkWords w) =>
    jsonEncode([c.from, c.to, c.heading, c.message, c.role, w.tokens, w.words, w.counts]);

/// The chunk and its words from a row, or null when the row is not one.
({Chunk chunk, ChunkWords words})? decodeTerms(String terms, String text) {
  final Object? v;
  try {
    v = jsonDecode(terms);
  } on FormatException {
    return null;
  }
  if (v case [
    final int from,
    final int to,
    final String heading,
    final int? message,
    final String? role,
    final int tokens,
    final List<Object?> words,
    final List<Object?> counts,
  ]) {
    if (from < 1 || to < from || tokens < 0 || words.length != counts.length) return null;
    final list = <String>[];
    final times = <int>[];
    for (var i = 0; i < words.length; i++) {
      final word = words[i];
      final count = counts[i];
      if (word is! String || count is! int || count < 1) return null;
      list.add(word);
      times.add(count);
    }
    return (
      chunk: Chunk(from: from, to: to, heading: heading, text: text, message: message, role: role),
      words: (words: list, counts: times, tokens: tokens),
    );
  }
  return null;
}
