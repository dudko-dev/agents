// The built-in search of the workspace's files (`FilesPanel`): their paths from the listing, then
// the text of the text-like ones, a file at a time, up to a size each; a binary file (a picture, a
// PDF, an archive) is found by its name only.

import 'package:dudko_agent/dudko_agent.dart' show VirtualFile, VirtualFileInfo;
import 'package:flutter/foundation.dart' show immutable;

import '../files/named_files.dart';
import 'match.dart';
import 'progressive.dart';

/// The largest file whose text is searched.
const fileSearchMaxBytes = 1024 * 1024;

/// Whether a file's text is searched: a kind that is shown as text (not a picture, not an
/// unknown or binary one).
bool searchableFileText(String path, String mediaType) =>
    const {'markdown', 'text', 'code', 'json', 'csv', 'html'}.contains(fileKindOf(path, mediaType));

/// A file found: by its path, or in its text.
@immutable
class FileSearchHit {
  const FileSearchHit({required this.path, this.snippet, this.matches = 0});
  final String path;

  /// The line around the first match (a hit in its text).
  final SearchSnippet? snippet;

  /// How many places of its text match.
  final int matches;

  String get name => fileNameOf(path);

  /// The folder it is in, without the leading slash; empty at the root.
  String get folder {
    final at = path.lastIndexOf('/');
    return at <= 0 ? '' : path.substring(path.startsWith('/') ? 1 : 0, at);
  }

  @override
  bool operator ==(Object other) =>
      other is FileSearchHit &&
      other.path == path &&
      other.snippet == snippet &&
      other.matches == matches;

  @override
  int get hashCode => Object.hash(path, snippet, matches);
}

/// The files a query found: by name, and in their text.
class FileSearchResults extends SearchResults {
  const FileSearchResults({this.byName = const [], this.inText = const [], this.done = true});
  final List<FileSearchHit> byName;
  final List<FileSearchHit> inText;

  @override
  final bool done;

  @override
  int get count => byName.length + inText.length;
}

/// A search of the files: a host's own (`AgentChat.fileSearch`), or the built-in
/// [WorkspaceFileSearch]. As [ChatSearch].
typedef FileSearch = Stream<FileSearchResults> Function(String query);

typedef _Text = ({String text, String folded});

/// The built-in search over the workspace: [files] as its list shows them, [read] one file.
class WorkspaceFileSearch {
  WorkspaceFileSearch({
    required this.files,
    required this.read,
    this.listError,
    this.maxBytes = fileSearchMaxBytes,
    int cacheChars = 4 * 1000 * 1000,
  }) : _cache = SearchCache<_Text>(cacheChars);

  final List<VirtualFileInfo> Function() files;
  final Future<VirtualFile?> Function(String path) read;

  /// Why the list could not be read, when it could not.
  final Object? Function()? listError;

  /// A larger file is found by its name only.
  final int maxBytes;
  final SearchCache<_Text> _cache;
  FileSearchResults _last = const FileSearchResults();
  String _lastQuery = '';

  /// Forget what was read and found (the search is over).
  void forget() {
    _cache.clear();
    _last = const FileSearchResults();
    _lastQuery = '';
  }

  Stream<FileSearchResults> call(String query) {
    final words = searchWords(query);
    final folded = foldForSearch(query);
    final before = refinesSearch(_lastQuery, folded) ? _last.inText : const <FileSearchHit>[];
    final byName = <FileSearchHit>[];
    final found = <FileSearchHit>[];
    final pending = <String, FileSearchHit>{};
    FileSearchResults snapshot(bool done) {
      _lastQuery = folded;
      return _last = FileSearchResults(
        byName: List.unmodifiable(byName),
        inText: List.unmodifiable([...found, ...pending.values]),
        done: done,
      );
    }

    return searchStream<FileSearchResults>((run) async {
      if (words.isEmpty) return;
      final failed = listError?.call();
      if (failed != null) throw failed;
      final list = [...files()];
      final named = <String>{};
      for (final f in list) {
        if (findAll(_shownPath(f.path), words) == null) continue;
        named.add(f.path);
        byName.add(FileSearchHit(path: f.path));
      }
      final listed = {for (final f in list) f.path};
      for (final hit in before) {
        if (listed.contains(hit.path) && !named.contains(hit.path)) pending[hit.path] = hit;
      }
      if (byName.isNotEmpty || pending.isNotEmpty) run.changed();
      Object? error;
      StackTrace? stack;
      for (final f in list) {
        if (named.contains(f.path)) continue;
        if (!await run.step()) return;
        FileSearchHit? hit;
        if (f.size <= maxBytes && searchableFileText(f.path, f.mimeType)) {
          try {
            final text = await _textOf(f);
            if (run.cancelled) return;
            if (text != null) hit = _match(f.path, text, words);
          } catch (e, st) {
            error ??= e;
            stack ??= st;
          }
        }
        final was = pending.remove(f.path);
        if (hit != null) found.add(hit);
        if (hit != was) run.changed();
      }
      pending.clear();
      if (error != null) Error.throwWithStackTrace(error, stack!);
    }, snapshot);
  }

  static String _shownPath(String path) => path.startsWith('/') ? path.substring(1) : path;

  Future<_Text?> _textOf(VirtualFileInfo f) async {
    final stamp = '${f.updatedAt} ${f.size}';
    final cached = _cache.get(f.path, stamp);
    if (cached != null) return cached;
    final file = await read(f.path);
    if (file == null || file.size > maxBytes) return null;
    var text = file.text;
    // Named as text, holding bytes that are not: searched by name only.
    if (text.contains('\u0000')) text = '';
    final out = (text: text, folded: foldForSearch(text));
    _cache.put(f.path, stamp, out, out.text.length + out.folded.length);
    return out;
  }

  FileSearchHit? _match(String path, _Text text, List<String> words) {
    final inText = wordsIn(text.folded, words);
    if (!inText.contains(true)) return null;
    final inPath = wordsIn(foldForSearch(_shownPath(path)), words);
    for (var i = 0; i < words.length; i++) {
      if (!inText[i] && !inPath[i]) return null;
    }
    final ranges = matchRanges(text.text, words);
    return FileSearchHit(path: path, snippet: snippetOf(text.text, ranges), matches: ranges.length);
  }
}
