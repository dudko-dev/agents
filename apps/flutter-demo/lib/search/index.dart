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

import 'dart:convert';

import 'chunk.dart';
import 'limits.dart';
import 'rank.dart';
import 'snippet.dart';
import 'tokenize.dart';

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

/// A file hit: the file, the chunk's lines and the best of them.
typedef FileHit = ({String path, int from, int to, int line, double score, String snippet});

/// A chat hit: the chat, the message's place and who wrote it.
typedef ChatHit = ({
  String chatId,
  String title,
  int updatedAt,
  int message,
  String role,
  double score,
  String snippet,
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
  LocalSearchIndex(this.sources, {this.maxTotalChars = SearchLimits.maxTotalChars});

  final SearchSources sources;
  final int maxTotalChars;
  final _index = SearchIndex();
  final _docs = <String, _Doc>{};
  final _chunks = <String, Chunk>{};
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
    _counts = (tooLarge: 0, overCap: 0);
  }

  /// Read the files and the chats again and index what changed. One at a time: a call while one
  /// runs waits for it and then runs again (what changed meanwhile is seen).
  Future<void> refresh() async {
    while (_refreshing != null) {
      await _refreshing;
    }
    final running = _pass();
    _refreshing = running;
    try {
      await running;
    } finally {
      _refreshing = null;
    }
  }

  Future<void> _pass() async {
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
      total += put.chars;
      keep.add(c.key);
    }
    for (final key in _docs.keys.where((k) => !keep.contains(k)).toList()) {
      _remove(key);
    }
    _counts = (tooLarge: tooLarge, overCap: overCap);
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
    }
    _docs[doc.key] = doc;
    _index.put(doc.key, ranked);
  }

  void _remove(String key) {
    if (_docs.remove(key) == null) return;
    _index.remove(key);
    _chunks.removeWhere((id, _) => id.startsWith('$key#'));
  }

  /// The best chunks of [kind] for [query], at most [limit], [accept] narrowing by document.
  ({List<Scored> top, Set<String> words}) _rank(
    String kind,
    String query,
    int limit,
    bool Function(_Doc doc) accept,
  ) {
    final q = query.length > SearchLimits.maxQueryChars
        ? query.substring(0, SearchLimits.maxQueryChars)
        : query;
    final terms = queryTerms(q, SearchLimits.maxQueryTerms);
    if (terms.isEmpty) return (top: const [], words: const {});
    final ranking = _index.rank(
      terms,
      accept: (c) {
        final doc = _docs[c.doc];
        return c.kind == kind && doc != null && accept(doc);
      },
    );
    final top = topHits(ranking, limit.clamp(1, SearchLimits.maxHits), SearchLimits.hitsPerSource);
    // The words a snippet looks for: the query's, and the longer words they matched as prefixes.
    final words = {...terms};
    for (final t in terms) {
      words.addAll(_index.prefixed(t, SearchLimits.maxPrefixTerms));
    }
    return (top: top, words: words);
  }

  double _score(double s) => (s * 100).round() / 100;

  /// The files' best chunks for [query]; [paths] narrows to files under those folders (or those
  /// files; '/' is everything), already checked by the caller.
  Future<List<FileHit>> searchFiles(String query, {int limit = 8, List<String>? paths}) async {
    await refresh();
    final prefixes = paths?.map((p) => p == '/' ? '/' : '${p.replaceFirst(RegExp(r'/+$'), '')}/');
    final (:top, :words) = _rank('file', query, limit, (doc) {
      if (prefixes == null || prefixes.isEmpty) return true;
      return prefixes.any((p) => p == '/' || doc.title.startsWith(p) || '${doc.title}/' == p);
    });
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
            );
          }(),
    ];
  }

  /// The chats' best chunks for [query], the chats of [exclude] left out (the current one).
  Future<List<ChatHit>> searchChats(
    String query, {
    int limit = 8,
    Set<String> exclude = const {},
  }) async {
    await refresh();
    final (:top, :words) = _rank('chat', query, limit, (doc) => !exclude.contains(doc.key));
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
          ),
    ];
  }
}
