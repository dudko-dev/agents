// The index of the person's files and chats (apps/app's `knowledge/engine.ts` + `service.ts` +
// `sources.ts`), searched by `search_files` / `search_chats` (Settings → Memory, "Search my files
// and chats"). On this device only, nothing sent anywhere.
//
// As the app's: the workspace's text files (by extension, up to 2 MB; a long PDF's excerpt left
// out beside its whole text, a scan's note beside the PDF) and the saved chats (the person's and
// the assistant's messages, each cut, the newest of a long chat), newest first up to 8 million
// characters - the oldest left out and counted -, chunked, ranked by BM25F, snippets cleaned.
//
// Unlike the app's (IndexedDB, a Web Worker, passes after each change), the demo's index lives in
// memory and is brought up to date when a search asks: it lists the files and chats, compares each
// with what it holds (a file's size and time, a chat's time and length), reads only what changed
// and drops what is gone. Off, it holds nothing ([clear]).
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
import 'package:flutter/foundation.dart' show ValueNotifier;

import '../storage/full.dart';
import 'chunk.dart';
import 'embed.dart';
import 'limits.dart';
import 'rank.dart';
import 'semantic.dart';
import 'snippet.dart';
import 'tokenize.dart';
import 'vectors.dart';

/// A file as the workspace lists it.
typedef SearchFileInfo = ({String path, int size, int updatedAt});

/// A file as the workspace reads it: its content as stored ('utf8' or 'base64').
typedef SearchFileRecord = ({int size, int updatedAt, String content, String encoding});

/// A saved chat as the index reads it: its messages as stored (`role`, `content`).
typedef SearchChatRecord = ({
  String id,
  String title,
  int updatedAt,
  List<Map<String, Object?>> messages,
});

/// Where the index reads from (the demo's workspace and saved chats; the tests' fakes).
class SearchSources {
  const SearchSources({
    required this.listFiles,
    required this.readFile,
    required this.listChats,
    required this.chat,
  });

  final Future<List<SearchFileInfo>> Function() listFiles;
  final Future<SearchFileRecord?> Function(String path) readFile;
  final Future<List<SearchChatRecord>> Function() listChats;
  final Future<SearchChatRecord?> Function(String id) chat;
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
    this.chatId,
    this.partial = false,
  });
  final String key;
  final String kind;
  final String sig;
  final int updatedAt;
  final int chars;
  final String title;
  final String? chatId;
  final bool partial;
}

class _Candidate {
  _Candidate.file(this.path, this.format, this.size, this.updatedAt)
    : kind = 'file',
      key = fileKey(path!),
      sig = '$size:$updatedAt',
      chat = null;
  _Candidate.chat(SearchChatRecord this.chat)
    : kind = 'chat',
      key = chatKey(chat.id),
      sig = '${chat.updatedAt}:${chat.messages.length}',
      updatedAt = chat.updatedAt,
      path = null,
      format = null,
      size = 0;
  final String kind;
  final String key;
  final String sig;
  final int updatedAt;
  final String? path;
  final String? format;
  final int size;
  final SearchChatRecord? chat;
}

/// The index: brought up to date by [refresh] (each search does), searched by [searchFiles] and
/// [searchChats].
class LocalSearchIndex {
  LocalSearchIndex(
    this.sources, {
    this.maxTotalChars = SearchLimits.maxTotalChars,
    VectorStore? vectorStore,
    DateTime Function()? now,
    Future<void> Function(Duration wait)? sleep,
  }) : vectorStore = vectorStore ?? MemoryVectorStore(),
       _now = now ?? DateTime.now,
       _sleep = sleep ?? ((d) => Future<void>.delayed(d)) {
    _meter = MinuteMeter(_now);
  }

  final SearchSources sources;
  final int maxTotalChars;

  /// Where the vectors are kept between launches.
  final VectorStore vectorStore;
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

  /// Nothing held (the switch off).
  void clear() {
    _index.clear();
    _docs.clear();
    _chunks.clear();
    _hashes.clear();
    _tokens.clear();
    _vectors.clear(_vectors.model);
    _counts = (tooLarge: 0, overCap: 0);
    _report();
  }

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
      candidates.add(_Candidate.file(f.path, format, f.size, f.updatedAt));
    }
    for (final c in await sources.listChats()) {
      if (c.id.isNotEmpty && c.messages.isNotEmpty) candidates.add(_Candidate.chat(c));
    }
    candidates.sort((a, b) {
      final by = b.updatedAt.compareTo(a.updatedAt);
      return by != 0 ? by : a.key.compareTo(b.key);
    });
    final keep = <String>{};
    var total = 0;
    var overCap = 0;
    var changed = false;
    for (final c in candidates) {
      final known = _docs[c.key];
      if (known != null && known.sig == c.sig) {
        if (total + known.chars > maxTotalChars) {
          overCap++;
          continue;
        }
        total += known.chars;
        keep.add(c.key);
        continue;
      }
      // A file whose bytes are already more than the room left cannot fit.
      if (c.kind == 'file' && total + (c.size / 4).ceil() > maxTotalChars) {
        overCap++;
        continue;
      }
      final put = await _read(c);
      if (put == null) continue;
      if (total + put.chars > maxTotalChars) {
        overCap++;
        continue;
      }
      _put(put.doc, put.chunks);
      changed = true;
      total += put.chars;
      keep.add(c.key);
    }
    for (final key in _docs.keys.where((k) => !keep.contains(k)).toList()) {
      _remove(key);
      changed = true;
    }
    _counts = (tooLarge: tooLarge, overCap: overCap);
    return changed;
  }

  /// A candidate read and chunked, or null when there is nothing of it to index.
  Future<({_Doc doc, List<Chunk> chunks, int chars})?> _read(_Candidate c) async {
    if (c.kind == 'file') {
      final file = await sources.readFile(c.path!).catchError((_) => null);
      if (file == null) return null;
      final text = fileText(file);
      if (text == null || text.trim().isEmpty) return null;
      final doc = _Doc(
        key: c.key,
        kind: 'file',
        // As read: a write between the listing and the read is the one indexed.
        sig: '${file.size}:${file.updatedAt}',
        updatedAt: file.updatedAt,
        chars: text.length,
        title: c.path!,
      );
      return (doc: doc, chunks: chunkFile(text, c.format!), chars: text.length);
    }
    final record = c.chat!;
    final (:messages, :partial) = chatMessages(record);
    if (messages.isEmpty) return null;
    final chars = messages.fold<int>(0, (n, m) => n + m.text.length);
    final doc = _Doc(
      key: c.key,
      kind: 'chat',
      sig: c.sig,
      updatedAt: c.updatedAt,
      chars: chars,
      title: record.title,
      chatId: record.id,
      partial: partial,
    );
    return (doc: doc, chunks: chunkChat(messages), chars: chars);
  }

  void _put(_Doc doc, List<Chunk> pieces) {
    _remove(doc.key);
    final docTitle = titleTerms(doc.kind, doc.title);
    final ranked = <RankedChunk>[];
    for (var n = 0; n < pieces.length; n++) {
      final c = pieces[n];
      final id = '${doc.key}#$n';
      final words = tokenize(c.text);
      final counts = <String, int>{};
      for (final w in words) {
        counts[w] = (counts[w] ?? 0) + 1;
      }
      ranked.add(
        RankedChunk(
          id: id,
          doc: doc.key,
          kind: doc.kind,
          terms: counts.keys.toList(),
          counts: counts.values.toList(),
          length: words.length,
          title: [...docTitle, if (c.heading.isNotEmpty) ...tokenize(c.heading)],
        ),
      );
      _chunks[id] = c;
      final text = _embeddable(c.text);
      _hashes[id] = textHash(text);
      _tokens[id] = embeddingTokens(text);
    }
    _docs[doc.key] = doc;
    _index.put(doc.key, ranked);
  }

  void _remove(String key) {
    if (_docs.remove(key) == null) return;
    _index.remove(key);
    _chunks.removeWhere((id, _) => id.startsWith('$key#'));
    _hashes.removeWhere((id, _) => id.startsWith('$key#'));
    _tokens.removeWhere((id, _) => id.startsWith('$key#'));
    for (final id in _vectors.idsOf(key)) {
      _vectors.drop(id);
    }
  }

  static String _cutQuery(String query) => query.length > SearchLimits.maxQueryChars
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
    final terms = queryTerms(_cutQuery(query), SearchLimits.maxQueryTerms);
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
  /// files; '/' is everything), already checked by the caller.
  ///
  /// What embedding its query cost ("Search by meaning") is told to [onUsage].
  Future<List<FileHit>> searchFiles(
    String query, {
    int limit = 8,
    List<String>? paths,
    void Function(int tokens)? onUsage,
  }) async {
    await refresh();
    final qv = await _queryVector(query, onUsage);
    final prefixes = paths?.map((p) => p == '/' ? '/' : '${p.replaceFirst(RegExp(r'/+$'), '')}/');
    final (:top, :words, :meaning) = _rank('file', query, limit, (doc) {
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

  /// The vectors kept for the model in use, by their text's hash (read once per model).
  Map<String, Float32List>? _stored;
  String? _storedFor;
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
      _stored = null;
      _storedFor = null;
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
    _stored = null;
    _storedFor = null;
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
    if (_storedFor != key) {
      _stored = await vectorStore.load(key);
      _storedFor = key;
    }
    if (!_going(key)) return;
    while (true) {
      final e = _embedder;
      if (e == null || !_going(key)) break;
      // What was made before (another launch, the same text) is taken, never sent again.
      final pending = <String>[];
      for (final id in _pending()) {
        final v = _stored?[_hashes[id]];
        if (v != null && (_vectors.dimensions == null || v.length == _vectors.dimensions)) {
          _vectors.put(id, id.substring(0, id.lastIndexOf('#')), _hashes[id]!, v);
        } else {
          pending.add(id);
        }
      }
      if (pending.isEmpty) {
        _report(state: 'done');
        await vectorStore.retain(key, _hashes.values.toSet());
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
        _stored?.addAll(made);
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

  /// A wait that Stop, off or another model ends at once.
  Future<void> _pause(Duration d, AbortSignal signal) =>
      Future.any([_sleep(d), signal.whenAborted]);

  /// The query's vector, or null: off, not known, stopped, failed, waiting after a quota answer,
  /// no vectors, over the per-minute bound, or a slow or failed call (then search by words).
  Future<Float32List?> _queryVector(String query, void Function(int tokens)? onUsage) async {
    final e = _embedder;
    if (e == null || !_going(e.key) || _waiting || _vectors.size == 0) return null;
    final text = _cutQuery(query).trim();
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
