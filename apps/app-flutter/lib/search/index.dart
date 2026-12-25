// The index of the person's files and chats (apps/app's `knowledge/engine.ts` + `service.ts` +
// `sources.ts`), searched by `search_files` / `search_chats` (Settings → Memory, "Search my files
// and chats"). On this device only, nothing sent anywhere.
//
// As the app's: the workspace's text files (by extension, up to 2 MB; a long PDF's excerpt left
// out beside its whole text, a scan's note beside the PDF) and the saved chats (the person's and
// the assistant's messages, each cut, the newest of a long chat), newest first up to 8 million
// characters - the oldest left out and counted -, chunked, ranked by BM25F, snippets cleaned.
//
// Unlike the app's (a Web Worker, passes after each change), this one is brought up to date when a
// search asks: it lists the files and chats, compares each with what it holds by its signature
// ([SearchSources]), reads only what changed and drops what is gone. It is held in memory and, on
// the storage ports, KEPT between launches ([IndexStore]: the documents, their chunks and words):
// a start reads it back and indexes only what changed since. Lost or damaged, it is made again.
// It gives the event loop back between pieces of work, so a screen does not freeze while it is
// made. Off, it holds and keeps nothing ([clear]).
//
// "Search by meaning" ([setSemantic], off unless the person turns it on): each chunk's text is
// also made into a vector by the person's embedding model (`embed.dart`), in the background, a few
// at a time within the per-minute bounds; a search embeds its query once and BM25F's list is
// fused with the vectors' ([fuseRankings]); a hit found by meaning alone is marked `meaning`.
// Without a query vector - off, not known, stopped, failed, waiting after a quota answer, no
// vectors, over the bound, a slow or failed call - BM25F's alone, as before.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show keyOf;
import 'package:flutter/foundation.dart' show ValueNotifier;

import '../storage/full.dart';
import 'chunk.dart';
import 'embed.dart';
import 'index_store.dart';
import 'limits.dart';
import 'rank.dart';
import 'semantic.dart';
import 'snippet.dart';
import 'tokenize.dart';
import 'vectors.dart';

/// A file as the workspace lists it: [sig] changes when its content does.
typedef SearchFileInfo = ({String path, int size, int updatedAt, String sig});

/// A file as the workspace reads it: its content as stored ('utf8' or 'base64').
typedef SearchFileRecord = ({int size, int updatedAt, String content, String encoding});

/// A saved chat as it is listed, without its messages: [sig] changes when its messages or its
/// title do.
typedef SearchChatHead = ({String id, String title, int updatedAt, String sig});

/// A saved chat as the index reads it: its messages as stored (`role`, `content`).
typedef SearchChatRecord = ({
  String id,
  String title,
  int updatedAt,
  List<Map<String, Object?>> messages,
});

/// Where the index reads from (the app's storage, `sources.dart`; the tests' fakes).
class SearchSources {
  const SearchSources({
    required this.listFiles,
    required this.readFile,
    required this.listChats,
    required this.chat,
    this.sigNow,
  });

  final Future<List<SearchFileInfo>> Function() listFiles;
  final Future<SearchFileRecord?> Function(String path) readFile;
  final Future<List<SearchChatHead>> Function() listChats;
  final Future<SearchChatRecord?> Function(String id) chat;

  /// The signature of one source as it is now ('file' by its path, 'chat' by its id), null when
  /// it is gone: asked after a document was kept, so that a source deleted or written while it was
  /// read leaves nothing of itself in the store.
  final Future<String?> Function(String kind, String name)? sigNow;
}

String fileKey(String path) => 'file:$path';
String chatKey(String id) => 'chat:$id';

/// What kind of text a file is, by its extension - or null: not one the index reads.
String? textFormatOf(String path) {
  final name = path.substring(path.lastIndexOf('/') + 1).toLowerCase();
  final dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return textExtensions[name.substring(dot + 1)];
}

final _excerpt = RegExp(r'\.excerpt\.md$', caseSensitive: false);
final _scan = RegExp(r'\.scan\.md$', caseSensitive: false);

/// A file's content as text, or null when it is not text (NUL bytes) or cannot be decoded.
String? fileText(SearchFileRecord file) {
  String text;
  if (file.encoding == 'utf8') {
    text = file.content;
  } else {
    try {
      text = utf8.decode(base64.decode(file.content), allowMalformed: true);
    } on FormatException {
      return null;
    }
  }
  if (text.contains('\x00')) return null;
  return text.startsWith('\ufeff') ? text.substring(1) : text;
}

/// A chat's messages as the index keeps them: the text of the person's and the assistant's
/// messages, each cut at `maxMessageChars`, the newest first up to `maxChatChars`.
({List<ChatMessageText> messages, bool partial}) chatMessages(SearchChatRecord record) {
  final all = <ChatMessageText>[];
  for (var index = 0; index < record.messages.length; index++) {
    final m = record.messages[index];
    final role = m['role'];
    final content = m['content'];
    if ((role != 'user' && role != 'assistant') || content is! String) continue;
    final text = content.length > SearchLimits.maxMessageChars
        ? content.substring(0, SearchLimits.maxMessageChars)
        : content;
    if (text.trim().isNotEmpty) all.add((index: index, role: role! as String, text: text));
  }
  final kept = <ChatMessageText>[];
  var size = 0;
  var partial = false;
  for (var i = all.length - 1; i >= 0; i--) {
    if (size + all[i].text.length > SearchLimits.maxChatChars) {
      partial = true;
      break;
    }
    size += all[i].text.length;
    kept.insert(0, all[i]);
  }
  return (messages: kept, partial: partial);
}

/// The words of a title field: a path's folders and name (no extension), or a chat's title.
List<String> titleTerms(String kind, String title) => tokenize(
  kind == 'file'
      ? title.replaceFirst(RegExp(r'\.[^./]+$'), '').replaceAll(RegExp(r'[/_.-]+'), ' ')
      : title,
);

/// What the index holds and left out.
class SearchStatus {
  const SearchStatus({
    this.files = 0,
    this.chats = 0,
    this.tooLarge = 0,
    this.overCap = 0,
    this.partialChats = 0,
  });

  final int files;
  final int chats;

  /// Files over `maxFileBytes`.
  final int tooLarge;

  /// Files and chats left out because the index is full (the oldest).
  final int overCap;

  /// Chats of which only the newest messages are indexed.
  final int partialChats;
}

/// A file hit: the file, the chunk's lines and the best of them; [match] `meaning` when it was
/// found by meaning alone (none of the query's words).
typedef FileHit = ({
  String path,
  int from,
  int to,
  int line,
  double score,
  String snippet,
  String? match,
});

/// A chat hit: the chat, the message's place and who wrote it.
typedef ChatHit = ({
  String chatId,
  String title,
  int updatedAt,
  int message,
  String role,
  double score,
  String snippet,
  String? match,
});

class _Doc {
  _Doc({
    required this.key,
    required this.kind,
    required this.sig,
    required this.updatedAt,
    required this.chars,
    required this.title,
    required this.chunks,
    this.chatId,
    this.partial = false,
  });
  final String key;
  final String kind;
  final String sig;
  final int updatedAt;
  final int chars;
  final String title;

  /// How many chunks it has: `<key>#0` and on.
  final int chunks;
  final String? chatId;
  final bool partial;
}

/// A source the index may hold, as listed: [key] in memory (`file:<path>`, `chat:<id>`),
/// [storeKey] in the store (by the id the store holds).
class _Candidate {
  _Candidate.file(SearchFileInfo f, this.format)
    : kind = 'file',
      name = f.path,
      key = fileKey(f.path),
      storeKey = indexKey('file', keyOf(f.path).id),
      sig = f.sig,
      updatedAt = f.updatedAt,
      title = f.path,
      size = f.size;
  _Candidate.chat(SearchChatHead c)
    : kind = 'chat',
      name = c.id,
      key = chatKey(c.id),
      storeKey = indexKey('chat', keyOf(c.id).id),
      sig = c.sig,
      updatedAt = c.updatedAt,
      title = c.title,
      format = null,
      size = 0;
  final String kind;
  final String name;
  final String key;
  final String storeKey;
  final String sig;
  final int updatedAt;
  final String title;
  final String? format;
  final int size;
}

/// A chunk ready for the ranking: with its words and the hash its vector is kept by.
typedef _Piece = ({Chunk chunk, ChunkWords words, String hash});

/// What the store holds of a document whose source is as it was.
typedef _Kept = ({Stamp stamp, List<_Piece> pieces});

/// The chunks of a source read now: [chars] what it counts against the cap; none: nothing in it
/// to search.
typedef _Read = ({List<Chunk> chunks, int chars, bool partial});

_Piece _piece(Chunk chunk) {
  final counts = <String, int>{};
  for (final w in tokenize(chunk.text)) {
    counts[w] = (counts[w] ?? 0) + 1;
  }
  final text = _embeddable(chunk.text);
  return (
    chunk: chunk,
    words: (
      words: counts.keys.toList(),
      counts: counts.values.toList(),
      tokens: embeddingTokens(text),
    ),
    hash: textHash(text),
  );
}

/// How many chunks are worked on before the event loop is given a turn.
const _slice = 48;

/// The index: brought up to date by [refresh] (each search does), searched by [searchFiles] and
/// [searchChats].
class LocalSearchIndex {
  LocalSearchIndex(
    this.sources, {
    this.maxTotalChars = SearchLimits.maxTotalChars,
    VectorStore? vectorStore,
    this.store,
    DateTime Function()? now,
    Future<void> Function(Duration wait)? sleep,
    Future<void> Function()? breathe,
  }) : vectorStore = vectorStore ?? MemoryVectorStore(),
       _now = now ?? DateTime.now,
       _sleep = sleep ?? ((d) => Future<void>.delayed(d)),
       _breathe = breathe ?? (() => Future<void>.delayed(Duration.zero)) {
    _meter = MinuteMeter(_now);
  }

  final SearchSources sources;
  final int maxTotalChars;

  /// Where the vectors are kept between launches.
  final VectorStore vectorStore;

  /// Where the index is kept between launches (null: in memory only).
  final IndexStore? store;
  final Future<void> Function() _breathe;
  final DateTime Function() _now;
  final Future<void> Function(Duration wait) _sleep;
  final _index = SearchIndex();
  final _docs = <String, _Doc>{};
  final _chunks = <String, Chunk>{};

  /// Each chunk's text as it is embedded (cut at `maxChunkChars`): its hash and its tokens.
  final _hashes = <String, String>{};
  final _tokens = <String, int>{};
  var _counts = (tooLarge: 0, overCap: 0);
  Future<void>? _refreshing;

  /// One instance of each word, however many chunks hold it.
  final _words = <String, String>{};

  /// Sources read and left out, by their key: not read again until they change (or, when more
  /// than the cap had room for, until there is room).
  final _skipped = <String, ({String sig, int chars})>{};

  /// The keys of the documents the store holds, as far as this index knows.
  final _kept = <String>{};

  /// Whether what the store holds was read (once, then memory says what is indexed).
  var _loaded = false;

  /// The store's writes, one at a time.
  Future<void> _writes = Future.value();

  /// The store refused a write in this pass: nothing more is written until the next.
  var _refused = false;

  /// Raised by [clear]: a pass of before it changes nothing more.
  var _generation = 0;
  var _wiped = false;
  var _since = 0;

  /// What the index holds now.
  SearchStatus get status {
    var files = 0;
    var chats = 0;
    var partial = 0;
    for (final d in _docs.values) {
      if (d.kind == 'file') {
        files++;
      } else {
        chats++;
        if (d.partial) partial++;
      }
    }
    return SearchStatus(
      files: files,
      chats: chats,
      tooLarge: _counts.tooLarge,
      overCap: _counts.overCap,
      partialChats: partial,
    );
  }

  /// Nothing held and nothing kept (the switch off). The memory is empty at once; the future ends
  /// when the store is too.
  Future<void> clear() {
    _generation++;
    _index.clear();
    _docs.clear();
    _chunks.clear();
    _hashes.clear();
    _tokens.clear();
    _words.clear();
    _skipped.clear();
    _kept.clear();
    _loaded = false;
    _inStore = {};
    _readFor = null;
    _vectors.clear(_vectors.model);
    _counts = (tooLarge: 0, overCap: 0);
    _report();
    final store = this.store;
    // Asked again and again while it is off: the store is emptied once.
    if (store == null || _wiped) return Future.value();
    _wiped = true;
    return _write(() async {
      for (final d in await store.docs()) {
        await store.delete(d.key);
      }
    }).catchError((Object _) {
      _wiped = false;
    });
  }

  Future<void> _write(Future<void> Function() work) {
    final next = _writes.then((_) => work());
    _writes = next.then<void>((_) {}, onError: (Object _) {});
    return next;
  }

  /// Counts [chunks] of work done, and gives the event loop a turn when a slice is full.
  Future<void> _did(int chunks) async {
    _since += chunks;
    if (_since < _slice) return;
    _since = 0;
    await _breathe();
  }

  String _intern(String word) => _words[word] ??= word;

  /// Read the files and the chats again and index what changed. One at a time: a call while one
  /// runs waits for it and then runs again (what changed meanwhile is seen).
  Future<void> refresh() async {
    while (_refreshing != null) {
      await _refreshing;
    }
    final running = _pass();
    _refreshing = running;
    final bool changed;
    try {
      changed = await running;
    } finally {
      _refreshing = null;
    }
    _report();
    if (changed) _kick();
  }

  /// One pass; true when a document was added, replaced or removed.
  Future<bool> _pass() async {
    final generation = _generation;
    _wiped = false;
    _refused = false;
    final files = await sources.listFiles();
    final paths = {for (final f in files) f.path};
    final candidates = <_Candidate>[];
    var tooLarge = 0;
    for (final f in files) {
      final format = textFormatOf(f.path);
      if (format == null) continue;
      if (_excerpt.hasMatch(f.path) && paths.contains(f.path.replaceFirst(_excerpt, '.md'))) {
        continue;
      }
      if (_scan.hasMatch(f.path) && paths.contains(f.path.replaceFirst(_scan, '.pdf'))) continue;
      if (f.size > SearchLimits.maxFileBytes) {
        tooLarge++;
        continue;
      }
      candidates.add(_Candidate.file(f, format));
    }
    for (final c in await sources.listChats()) {
      if (c.id.isNotEmpty) candidates.add(_Candidate.chat(c));
    }
    candidates.sort((a, b) {
      final by = b.updatedAt.compareTo(a.updatedAt);
      return by != 0 ? by : a.key.compareTo(b.key);
    });
    if (generation != _generation) return false;
    final found = await _load(candidates);
    if (generation != _generation) return false;

    final keep = <String>{};
    final stay = <String>{};
    var total = 0;
    var overCap = 0;
    var changed = false;
    for (final c in candidates) {
      // Turned off since the pass started: nothing more is taken into memory or kept.
      if (generation != _generation) return false;
      final known = _docs[c.key];
      if (known != null && known.sig == c.sig) {
        stay.add(c.storeKey);
        if (total + known.chars > maxTotalChars) {
          overCap++;
          await _skip(c, known.chars);
          continue;
        }
        total += known.chars;
        keep.add(c.key);
        continue;
      }
      var skipped = _skipped[c.key];
      final kept = found[c.storeKey];
      if (kept != null && kept.stamp.skipped) {
        skipped = _skipped[c.key] = (sig: c.sig, chars: kept.stamp.chars);
      }
      if (skipped != null && skipped.sig == c.sig) {
        // Read before and left out: nothing in it to search, or more than there is room for.
        if (skipped.chars == 0 || total + skipped.chars > maxTotalChars) {
          if (skipped.chars > 0) overCap++;
          stay.add(c.storeKey);
          continue;
        }
      } else if (kept != null) {
        stay.add(c.storeKey);
        if (total + kept.stamp.chars > maxTotalChars) {
          overCap++;
          await _skip(c, kept.stamp.chars);
          continue;
        }
        _apply(_docOf(c, kept.stamp.chars, kept.pieces.length, kept.stamp.partial), kept.pieces);
        total += kept.stamp.chars;
        keep.add(c.key);
        changed = true;
        await _did(kept.pieces.length);
        if (generation != _generation) return false;
        continue;
      }
      // A file whose bytes are already more than the room left cannot fit.
      if (c.kind == 'file' && total + (c.size / 4).ceil() > maxTotalChars) {
        overCap++;
        continue;
      }
      final _Read? read;
      try {
        read = await _read(c);
      } catch (_) {
        if (c.kind != 'file') rethrow;
        continue; // The store failed, which says nothing about the file: tried again.
      }
      if (generation != _generation) return false;
      if (read == null) {
        // Nothing there to read: not read again while it stands as it was (memory only).
        _skipped[c.key] = (sig: c.sig, chars: 0);
        continue;
      }
      stay.add(c.storeKey);
      if (read.chunks.isEmpty) {
        await _skip(c, 0);
        continue;
      }
      if (total + read.chars > maxTotalChars) {
        overCap++;
        await _skip(c, read.chars);
        continue;
      }
      final pieces = <_Piece>[];
      for (final chunk in read.chunks) {
        pieces.add(_piece(chunk));
        await _did(1);
      }
      if (generation != _generation) return false;
      _apply(_docOf(c, read.chars, pieces.length, read.partial), pieces);
      changed = true;
      total += read.chars;
      keep.add(c.key);
      await _keep(c, (
        sig: c.sig,
        chars: read.chars,
        chunks: pieces.length,
        partial: read.partial,
        skipped: false,
      ), pieces);
      if (generation != _generation) return false;
    }
    for (final key in _docs.keys.where((k) => !keep.contains(k)).toList()) {
      _remove(key);
      changed = true;
    }
    final listed = {for (final c in candidates) c.key};
    _skipped.removeWhere((key, _) => !listed.contains(key));
    await _prune(stay);
    _counts = (tooLarge: tooLarge, overCap: overCap);
    return changed;
  }

  _Doc _docOf(_Candidate c, int chars, int chunks, bool partial) => _Doc(
    key: c.key,
    kind: c.kind,
    sig: c.sig,
    updatedAt: c.updatedAt,
    chars: chars,
    title: c.title,
    chunks: chunks,
    chatId: c.kind == 'chat' ? c.name : null,
    partial: partial,
  );

  /// A candidate read and chunked, or null when its source gives nothing for it.
  Future<_Read?> _read(_Candidate c) async {
    const nothing = (chunks: <Chunk>[], chars: 0, partial: false);
    if (c.kind == 'file') {
      final file = await sources.readFile(c.name);
      if (file == null) return null;
      final text = fileText(file);
      if (text == null || text.trim().isEmpty) return nothing;
      final chunks = chunkFile(text, c.format!);
      return chunks.isEmpty ? nothing : (chunks: chunks, chars: text.length, partial: false);
    }
    final record = await sources.chat(c.name);
    if (record == null) return null;
    final (:messages, :partial) = chatMessages(record);
    final chunks = chunkChat(messages);
    if (chunks.isEmpty) return nothing;
    final chars = messages.fold<int>(0, (n, m) => n + m.text.length);
    return (chunks: chunks, chars: chars, partial: partial);
  }

  /// What the store holds of the candidates that are not in memory, checked: a document of
  /// another format or tokenizer, of an older version of its source, or whose rows do not add up
  /// is not taken (it is read from its source again).
  Future<Map<String, _Kept>> _load(List<_Candidate> candidates) async {
    final store = this.store;
    if (store == null || _loaded) return const {};
    try {
      await _writes;
      final docs = await store.docs();
      _kept
        ..clear()
        ..addAll([for (final d in docs) d.key]);
      final byKey = {for (final c in candidates) c.storeKey: c};
      final out = <String, _Kept>{};
      final wanted = <String, Stamp>{};
      for (final d in docs) {
        final c = byKey[d.key];
        if (c == null || d.kind != c.kind) continue;
        final stamp = decodeStamp(d.stamp);
        if (stamp == null || stamp.sig != c.sig) continue;
        if (stamp.skipped) {
          out[d.key] = (stamp: stamp, pieces: const []);
        } else {
          wanted[d.key] = stamp;
        }
      }
      if (wanted.isNotEmpty) {
        final rows = <String, List<_Piece>>{};
        await store.chunks((page) async {
          for (final row in page) {
            if (!wanted.containsKey(row.doc)) continue;
            final list = rows[row.doc] ??= [];
            // A row that is not of this format is left out: the count then says that the
            // document is not whole.
            final read = decodeTerms(row.terms, row.text);
            if (read == null) continue;
            list.add((chunk: read.chunk, words: read.words, hash: row.textHash));
            await _did(1);
          }
        });
        for (final MapEntry(key: key, value: stamp) in wanted.entries) {
          final list = rows[key];
          if (list != null && list.length == stamp.chunks) {
            out[key] = (stamp: stamp, pieces: list);
          }
        }
      }
      _loaded = true;
      return out;
    } catch (_) {
      // The index is derived: what cannot be read of it is made again.
      return const {};
    }
  }

  /// Keeps what is known of a source that is left out of the index.
  Future<void> _skip(_Candidate c, int chars) async {
    final had = _skipped[c.key];
    if (had != null && had.sig == c.sig && had.chars == chars) return;
    _skipped[c.key] = (sig: c.sig, chars: chars);
    await _keep(c, (sig: c.sig, chars: chars, chunks: 0, partial: false, skipped: true), const []);
  }

  Future<void> _keep(_Candidate c, Stamp stamp, List<_Piece> pieces) async {
    final store = this.store;
    if (store == null || _refused) return;
    final rows = [
      for (final p in pieces)
        (text: p.chunk.text, terms: encodeTerms(p.chunk, p.words), textHash: p.hash),
    ];
    try {
      await _write(() async {
        await store.put((key: c.storeKey, kind: c.kind, stamp: encodeStamp(stamp)), rows);
        _kept.add(c.storeKey);
        if (stamp.skipped) return;
        // Deleted or written while it was read (here, or in another window): what was just kept
        // of it goes at once.
        if (await _sigNow(c) == c.sig) return;
        await store.delete(c.storeKey);
        _kept.remove(c.storeKey);
        _remove(c.key);
      });
    } catch (_) {
      // The store would not take it (full, or gone): the index goes on in memory. An older
      // version of this document must not stay behind.
      _refused = true;
      try {
        await _write(() => store.delete(c.storeKey));
        _kept.remove(c.storeKey);
      } catch (_) {
        // Gone already, or the store answers nothing.
      }
    }
  }

  Future<String?> _sigNow(_Candidate c) async {
    final ask = sources.sigNow;
    if (ask == null) return c.sig;
    try {
      return await ask(c.kind, c.name);
    } catch (_) {
      return null;
    }
  }

  /// Takes out of the store what stands for no source any more.
  Future<void> _prune(Set<String> stay) async {
    final store = this.store;
    if (store == null) return;
    for (final key in _kept.difference(stay)) {
      try {
        await _write(() => store.delete(key));
      } catch (_) {
        return;
      }
      _kept.remove(key);
    }
  }

  void _apply(_Doc doc, List<_Piece> pieces) {
    _remove(doc.key);
    _skipped.remove(doc.key);
    final docTitle = titleTerms(doc.kind, doc.title);
    final ranked = <RankedChunk>[];
    for (var n = 0; n < pieces.length; n++) {
      final (:chunk, :words, :hash) = pieces[n];
      final id = '${doc.key}#$n';
      ranked.add(
        RankedChunk(
          id: id,
          doc: doc.key,
          kind: doc.kind,
          terms: [for (final w in words.words) _intern(w)],
          counts: words.counts,
          length: words.counts.fold(0, (a, b) => a + b),
          title: [
            ...docTitle,
            if (chunk.heading.isNotEmpty) ...tokenize(chunk.heading).map(_intern),
          ],
        ),
      );
      _chunks[id] = chunk;
      _hashes[id] = hash;
      _tokens[id] = words.tokens;
    }
    _docs[doc.key] = doc;
    _index.put(doc.key, ranked);
  }

  void _remove(String key) {
    final doc = _docs.remove(key);
    if (doc == null) return;
    _index.remove(key);
    for (var n = 0; n < doc.chunks; n++) {
      _chunks.remove('$key#$n');
      _hashes.remove('$key#$n');
      _tokens.remove('$key#$n');
    }
    for (final id in _vectors.idsOf(key)) {
      _vectors.drop(id);
    }
  }

  /// The part of a query that is searched: its first [SearchLimits.maxQueryChars] UTF-16 units.
  static String cutQuery(String query) => query.length > SearchLimits.maxQueryChars
      ? query.substring(0, SearchLimits.maxQueryChars)
      : query;

  /// The best chunks of [kind] for [query], at most [limit], [accept] narrowing by document;
  /// with the query's vector [qv], the chunks close to it are fused in, and those found by
  /// meaning alone are in [meaning].
  ({List<Scored> top, Set<String> words, Set<String> meaning}) _rank(
    String kind,
    String query,
    int limit,
    bool Function(_Doc doc) accept,
    Float32List? qv,
  ) {
    final terms = queryTerms(cutQuery(query), SearchLimits.maxQueryTerms);
    if (terms.isEmpty && qv == null) return (top: const [], words: const {}, meaning: const {});
    bool take(String docKey) {
      final doc = _docs[docKey];
      return doc != null && doc.kind == kind && accept(doc);
    }

    final ranking = terms.isEmpty
        ? const <Scored>[]
        : _index.rank(terms, accept: (c) => c.kind == kind && take(c.doc));
    final close = qv == null
        ? const <Scored>[]
        : _vectors.rank(
            qv,
            (id, doc) => _chunks.containsKey(id) && take(doc),
            semanticFloor(_vectors.model),
          );
    final fused = fuseRankings([ranking, close]);
    final top = topHits(fused, limit.clamp(1, SearchLimits.maxHits), SearchLimits.hitsPerSource);
    final byWords = {for (final s in ranking) s.id};
    final meaning = {
      for (final s in close)
        if (!byWords.contains(s.id)) s.id,
    };
    // The words a snippet looks for: the query's, and the longer words they matched as prefixes.
    final words = {...terms};
    for (final t in terms) {
      words.addAll(_index.prefixed(t, SearchLimits.maxPrefixTerms));
    }
    return (top: top, words: words, meaning: meaning);
  }

  double _score(double s) => (s * 100).round() / 100;

  /// The files' best chunks for [query]; [paths] narrows to files under those folders (or those
  /// files; '/' is everything), already checked by the caller; the documents of [exclude] are left
  /// out.
  ///
  /// What embedding its query cost ("Search by meaning") is told to [onUsage].
  Future<List<FileHit>> searchFiles(
    String query, {
    int limit = 8,
    List<String>? paths,
    Set<String> exclude = const {},
    void Function(int tokens)? onUsage,
  }) async {
    await refresh();
    final qv = await _queryVector(query, onUsage);
    final prefixes = paths?.map((p) => p == '/' ? '/' : '${p.replaceFirst(RegExp(r'/+$'), '')}/');
    final (:top, :words, :meaning) = _rank('file', query, limit, (doc) {
      if (exclude.contains(doc.key)) return false;
      if (prefixes == null || prefixes.isEmpty) return true;
      return prefixes.any((p) => p == '/' || doc.title.startsWith(p) || '${doc.title}/' == p);
    }, qv);
    return [
      for (final s in top)
        if ((_chunks[s.id], _docs[s.doc]) case (final chunk?, final doc?))
          () {
            final snippet = snippetOf(chunk.text, words);
            return (
              path: cleanTitle(doc.title),
              from: chunk.from,
              to: chunk.to,
              line: chunk.from + snippet.best,
              score: _score(s.score),
              snippet: snippet.text,
              match: meaning.contains(s.id) ? 'meaning' : null,
            );
          }(),
    ];
  }

  /// The chats' best chunks for [query], the chats of [exclude] left out (the current one).
  Future<List<ChatHit>> searchChats(
    String query, {
    int limit = 8,
    Set<String> exclude = const {},
    void Function(int tokens)? onUsage,
  }) async {
    await refresh();
    final qv = await _queryVector(query, onUsage);
    final (:top, :words, :meaning) = _rank(
      'chat',
      query,
      limit,
      (doc) => !exclude.contains(doc.key),
      qv,
    );
    return [
      for (final s in top)
        if ((_chunks[s.id], _docs[s.doc]) case (final chunk?, final doc?))
          (
            chatId: doc.chatId ?? '',
            title: cleanTitle(doc.title),
            updatedAt: doc.updatedAt,
            message: chunk.message ?? 0,
            role: chunk.role ?? 'user',
            score: _score(s.score),
            snippet: snippetOf(chunk.text, words).text,
            match: meaning.contains(s.id) ? 'meaning' : null,
          ),
    ];
  }

  // ── Search by meaning ─────────────────────────────────────────────────────────────────────

  /// What Settings shows of the work.
  final progress = ValueNotifier(const SemanticProgress());

  final _vectors = VectorIndex();
  late final MinuteMeter _meter;
  Embedder? _embedder;
  var _known = true;
  var _paused = false;
  String? _failure;
  var _quotaWaits = 0;
  var _waiting = false;
  var _sent = 0;
  var _estimated = false;
  var _queryFailed = false;

  /// The model whose kept vectors were read, and the hashes of those no chunk had then: read
  /// again only when a chunk of one of them comes up.
  String? _readFor;
  Set<String> _inStore = {};
  AbortController? _abort;
  var _working = false;
  var _again = false;

  /// How many chunks hold a vector of their text as it is now.
  int get vectorCount => _vectors.size;

  /// The embedder now: null and [known] - off (its vectors deleted, here and where they are
  /// kept); [known] false - not known for a moment (nothing sent and nothing cleared; a batch
  /// already out is kept, it is paid for); an embedder - on. Another model clears the vectors and
  /// starts again; the same model (a newer key of it) carries on as it was - stopped stays
  /// stopped, a failure until [retry].
  Future<void> setSemantic(Embedder? embedder, {bool known = true}) async {
    if (!known) {
      _known = false;
      _report();
      return;
    }
    _known = true;
    final was = _embedder;
    if (embedder == null) {
      _embedder = null;
      _abortWork();
      _vectors.clear();
      _inStore = {};
      _readFor = null;
      _resetWork();
      _report();
      await vectorStore.clear();
      return;
    }
    _embedder = embedder;
    if (was?.key == embedder.key) {
      _report();
      _kick();
      return;
    }
    _abortWork();
    _vectors.clear(embedder.key);
    _inStore = {};
    _readFor = null;
    _resetWork();
    if (await vectorStore.model() case final kept? when kept != embedder.key) {
      await vectorStore.clear();
    }
    _report();
    _kick();
  }

  void _resetWork() {
    _paused = false;
    _failure = null;
    _quotaWaits = 0;
    _waiting = false;
    _sent = 0;
    _estimated = false;
    _queryFailed = false;
  }

  /// Stop: nothing is sent (no query either) until [resume].
  void pause() {
    if (_embedder == null) return;
    _paused = true;
    _abortWork();
    _report();
  }

  void resume() {
    if (!_paused) return;
    _paused = false;
    _report();
    _kick();
  }

  /// Try again after a failure.
  void retry() {
    if (_failure == null) return;
    _failure = null;
    _quotaWaits = 0;
    _report();
    _kick();
  }

  /// Start the work now (a chat saved, a file written: the next pass reads what changed).
  void kick() => _kick();

  void _abortWork() {
    _abort?.abort();
    _abort = null;
    _waiting = false;
  }

  void _kick() {
    if (_embedder == null) return;
    unawaited(_work());
  }

  Future<void> _work() async {
    if (_working) {
      _again = true;
      return;
    }
    _working = true;
    try {
      do {
        _again = false;
        await refresh();
        await _embedLoop();
      } while (_again && _embedder != null);
    } catch (_) {
      // The stores could not be read: the next search or change tries again.
    } finally {
      _working = false;
      _report();
    }
  }

  bool _going(String key) {
    final e = _embedder;
    return e != null && e.key == key && _known && !_paused && _failure == null;
  }

  /// The chunks without a vector of their text, the newest document first.
  List<String> _pending() {
    final docs = _docs.values.toList()
      ..sort((a, b) {
        final by = b.updatedAt.compareTo(a.updatedAt);
        return by != 0 ? by : a.key.compareTo(b.key);
      });
    final ids = <String>[];
    for (final d in docs) {
      for (var n = 0; ; n++) {
        final id = '${d.key}#$n';
        final hash = _hashes[id];
        if (hash == null) break;
        if (!_vectors.has(id, hash)) ids.add(id);
      }
    }
    return ids;
  }

  Future<void> _embedLoop() async {
    final first = _embedder;
    if (first == null) return;
    final key = first.key;
    if (!_going(key)) return;
    if (_readFor != key) {
      await _readStored(key);
      _readFor = key;
    }
    if (!_going(key)) return;
    while (true) {
      final e = _embedder;
      if (e == null || !_going(key)) break;
      // What was made before (another chunk or another launch, the same text) is taken, never
      // sent again.
      final pending = <String>[];
      for (final id in _pending()) {
        final v = _vectors.of(_hashes[id]!);
        if (v != null && _fits(v)) {
          _vectors.put(id, id.substring(0, id.lastIndexOf('#')), _hashes[id]!, v);
        } else {
          pending.add(id);
        }
      }
      if (pending.any((id) => _inStore.contains(_hashes[id]))) {
        await _readStored(key);
        continue;
      }
      if (pending.isEmpty) {
        _report(state: 'done');
        final live = _hashes.values.toSet();
        _vectors.keep(live);
        _inStore = _inStore.intersection(live);
        await vectorStore.retain(key, live);
        break;
      }
      final room = EmbeddingLimits.maxVectors - _vectors.size;
      if (room <= 0) {
        _report(state: 'full');
        break;
      }
      // On this device: nothing is sent, so no per-minute bound and nothing counted.
      final local = e is LocalEmbedder;
      final batch = <String>[];
      var tokens = 0;
      for (final id in pending) {
        if (batch.length >= e.maxPerCall || batch.length >= room) break;
        final t = _tokens[id] ?? 0;
        if (!local && batch.isNotEmpty && tokens + t > EmbeddingLimits.tokensPerMinute) break;
        batch.add(id);
        tokens += t;
      }
      final controller = AbortController();
      _abort = controller;
      final wait = local ? Duration.zero : _meter.until(tokens);
      if (wait > Duration.zero) {
        _report(state: 'building');
        await _pause(wait, controller.signal);
        if (_abort == controller) _abort = null;
        continue;
      }
      _report(state: 'building');
      final texts = [for (final id in batch) _embeddable(_chunks[id]!.text)];
      final hashes = [for (final id in batch) _hashes[id]!];
      try {
        final r = await e.embed(texts, 'document', controller.signal);
        if (controller.signal.aborted) break;
        _quotaWaits = 0;
        if (!local) {
          _meter.add(r.tokens ?? tokens);
          _sent += r.tokens ?? tokens;
          if (r.tokens == null) _estimated = true;
        }
        final made = <String, Float32List>{};
        for (var i = 0; i < batch.length; i++) {
          final v = i < r.vectors.length ? unitVector(r.vectors[i]) : null;
          final dims = _vectors.dimensions;
          if (v == null || (dims != null && v.length != dims)) throw const EmbedError('unusable');
          made[hashes[i]] = v;
          // A chunk whose text changed meanwhile drops this vector; one still the same keeps it.
          final id = batch[i];
          if (_hashes[id] == hashes[i]) {
            _vectors.put(id, id.substring(0, id.lastIndexOf('#')), hashes[i], v);
          }
        }
        await vectorStore.put(key, made);
      } on EmbedError catch (err) {
        if (controller.signal.aborted) break;
        if (err.kind == 'quota') {
          _meter.add(tokens);
          _quotaWaits++;
          if (_quotaWaits > EmbeddingLimits.maxQuotaWaits) {
            _failure = 'quota';
            break;
          }
          _waiting = true;
          _report(state: 'waiting');
          await _pause(
            const Duration(milliseconds: EmbeddingLimits.quotaWaitMs),
            controller.signal,
          );
          _waiting = false;
          continue;
        }
        _failure = err.kind;
        break;
      } catch (e) {
        if (controller.signal.aborted) break;
        // A vector the store refused for want of room is the person's to hear of, not the index's.
        StorageFull.report(e);
        _failure = 'failed';
        break;
      } finally {
        if (_abort == controller) _abort = null;
      }
    }
    _report();
  }

  bool _fits(Float32List v) => _vectors.dimensions == null || v.length == _vectors.dimensions;

  /// Reads the kept vectors of [key], a page at a time, and gives each chunk of a kept text its
  /// vector.
  Future<void> _readStored(String key) async {
    final generation = _generation;
    final wanted = <String, List<String>>{};
    for (final e in _hashes.entries) {
      if (!_vectors.has(e.key, e.value)) (wanted[e.value] ??= []).add(e.key);
    }
    final spare = <String>{};
    await vectorStore.read(key, (page) async {
      // Turned off, or another model, while it was read.
      if (generation != _generation || _vectors.model != key) return;
      for (final MapEntry(key: hash, value: v) in page.entries) {
        final ids = wanted[hash];
        if (ids == null) {
          spare.add(hash);
          continue;
        }
        for (final id in ids) {
          if (_hashes[id] == hash && _fits(v)) {
            _vectors.put(id, id.substring(0, id.lastIndexOf('#')), hash, v);
          }
        }
      }
      await _did(page.length);
    });
    if (generation == _generation && _vectors.model == key) _inStore = spare;
  }

  /// A wait that Stop, off or another model ends at once.
  Future<void> _pause(Duration d, AbortSignal signal) =>
      Future.any([_sleep(d), signal.whenAborted]);

  /// The query's vector, or null: off, not known, stopped, failed, waiting after a quota answer,
  /// no vectors, over the per-minute bound, or a slow or failed call (then search by words).
  Future<Float32List?> _queryVector(String query, void Function(int tokens)? onUsage) async {
    final e = _embedder;
    if (e == null || !_going(e.key) || _waiting || _vectors.size == 0) return null;
    final text = cutQuery(query).trim();
    if (text.isEmpty) return null;
    final tokens = embeddingTokens(text);
    // On this device: nothing is sent, so no per-minute bound and nothing counted.
    final local = e is LocalEmbedder;
    if (!local && !_meter.fits(tokens)) return null;
    final controller = AbortController();
    final stop = _abort;
    final off = stop?.signal.addListener(controller.abort);
    try {
      final r = await e
          .embed([text], 'query', controller.signal)
          .timeout(const Duration(milliseconds: EmbeddingLimits.queryTimeoutMs));
      if (!local) {
        _meter.add(r.tokens ?? tokens);
        onUsage?.call(r.tokens ?? tokens);
      }
      final v = r.vectors.isEmpty ? null : unitVector(r.vectors.first);
      if (v == null || v.length != _vectors.dimensions || _embedder?.key != e.key) {
        throw const EmbedError('unusable');
      }
      if (_queryFailed) {
        _queryFailed = false;
        _report();
      }
      return v;
    } catch (_) {
      controller.abort();
      _queryFailed = true;
      _report();
      return null;
    } finally {
      off?.call();
    }
  }

  /// Tell Settings where the work is.
  void _report({SemanticState? state}) {
    var embedded = 0;
    var tokens = 0;
    var pending = 0;
    for (final e in _hashes.entries) {
      final t = _tokens[e.key] ?? 0;
      tokens += t;
      if (_vectors.has(e.key, e.value)) {
        embedded++;
      } else {
        pending += t;
      }
    }
    final now = _embedder == null
        ? 'off'
        : _failure != null
        ? 'failed'
        : _paused
        ? 'paused'
        : _waiting
        ? 'waiting'
        : state ?? (progress.value.state == 'off' ? 'starting' : progress.value.state);
    progress.value = SemanticProgress(
      state: now,
      embedded: embedded,
      chunks: _hashes.length,
      tokens: tokens,
      pendingTokens: pending,
      sentTokens: _sent,
      estimated: _estimated,
      queryFailed: _queryFailed,
      failure: _failure,
    );
  }

  /// Stop the work (the app leaving).
  void dispose() {
    _abortWork();
    progress.dispose();
  }
}

/// A chunk's text as it is embedded: cut at `maxChunkChars`.
String _embeddable(String text) => text.length > EmbeddingLimits.maxChunkChars
    ? text.substring(0, EmbeddingLimits.maxChunkChars)
    : text;
