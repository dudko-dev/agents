// The ranking (apps/app's `knowledge/rank.ts`): BM25F over two fields of each chunk - its BODY
// (the chunk's words) and its TITLE (the file's path or the chat's title, and the heading the
// chunk is under) - in memory. Pure. "Search by meaning" joins a second ranking here: the
// vectors' cosine similarity (`vectors.dart`) as a list of the same chunk ids, and [fuseRankings]
// joins them by reciprocal rank fusion. Without the second list BM25F's comes back as it is.

import 'dart:math' as math;

import 'limits.dart';
import 'tokenize.dart';

/// A chunk as the ranking knows it: its id, whose it is, and its words per field.
class RankedChunk {
  const RankedChunk({
    required this.id,
    required this.doc,
    required this.kind,
    required this.terms,
    required this.counts,
    required this.length,
    required this.title,
  });

  /// `<doc key>#<n>` - unique in the index.
  final String id;

  /// The document: `file:/path` or `chat:<id>`.
  final String doc;

  /// 'file' or 'chat'.
  final String kind;

  /// Body words with how often each occurs (parallel lists).
  final List<String> terms;
  final List<int> counts;

  /// All the body's words (with repeats): the field's length.
  final int length;

  /// The title field's words (repeats kept): the doc's title and the chunk's heading.
  final List<String> title;
}

/// A chunk's score for a query.
typedef Scored = ({String id, String doc, double score});

/// BM25F's constants (the app's): saturation, and how much length counts per field.
abstract final class Bm25 {
  static const k1 = 1.2;
  static const bodyB = 0.75;
  static const titleB = 0.5;
  static const bodyWeight = 1.0;
  static const titleWeight = 2.5;
}

class _Slot {
  _Slot(this.chunk, this.titleCounts);
  final RankedChunk chunk;
  final Map<String, int> titleCounts;
}

class _Tf {
  int body = 0;
  int title = 0;
}

/// The index in memory: the postings of every word, per field. Chunks are added and removed by
/// document (a file written again replaces its chunks; one deleted takes them away).
class SearchIndex {
  final _slots = <String, _Slot>{};
  final _byDoc = <String, List<String>>{};

  /// word → chunk id → (body count, title count)
  final _postings = <String, Map<String, _Tf>>{};
  int _bodyTotal = 0;
  int _titleTotal = 0;
  List<String>? _sortedTerms;

  int get size => _slots.length;
  int get documents => _byDoc.length;
  bool has(String doc) => _byDoc.containsKey(doc);

  /// A chunk by its id.
  RankedChunk? chunk(String id) => _slots[id]?.chunk;

  /// The document's chunks, replacing what it had.
  void put(String doc, List<RankedChunk> chunks) {
    remove(doc);
    if (chunks.isEmpty) return;
    _byDoc[doc] = [for (final c in chunks) c.id];
    for (final chunk in chunks) {
      final titleCounts = <String, int>{};
      for (final t in chunk.title) {
        titleCounts[t] = (titleCounts[t] ?? 0) + 1;
      }
      _slots[chunk.id] = _Slot(chunk, titleCounts);
      _bodyTotal += chunk.length;
      _titleTotal += chunk.title.length;
      for (var i = 0; i < chunk.terms.length; i++) {
        _post(chunk.terms[i], chunk.id).body += chunk.counts[i];
      }
      for (final e in titleCounts.entries) {
        _post(e.key, chunk.id).title += e.value;
      }
    }
    _sortedTerms = null;
  }

  _Tf _post(String term, String id) =>
      (_postings[term] ??= <String, _Tf>{}).putIfAbsent(id, _Tf.new);

  void remove(String doc) {
    final ids = _byDoc.remove(doc);
    if (ids == null) return;
    for (final id in ids) {
      final slot = _slots.remove(id);
      if (slot == null) continue;
      _bodyTotal -= slot.chunk.length;
      _titleTotal -= slot.chunk.title.length;
      for (final term in {...slot.chunk.terms, ...slot.titleCounts.keys}) {
        final list = _postings[term];
        list?.remove(id);
        if (list != null && list.isEmpty) _postings.remove(term);
      }
    }
    _sortedTerms = null;
  }

  void clear() {
    _slots.clear();
    _byDoc.clear();
    _postings.clear();
    _bodyTotal = 0;
    _titleTotal = 0;
    _sortedTerms = null;
  }

  /// The words of the index that begin with [prefix] (not [prefix] itself), at most [max].
  List<String> prefixed(String prefix, int max) {
    final terms = _sortedTerms ??= (_postings.keys.toList()..sort(_jsCompare));
    var lo = 0;
    var hi = terms.length;
    while (lo < hi) {
      final mid = (lo + hi) >> 1;
      if (_jsCompare(terms[mid], prefix) < 0) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    final out = <String>[];
    for (var i = lo; i < terms.length && out.length < max && terms[i].startsWith(prefix); i++) {
      if (terms[i] != prefix) out.add(terms[i]);
    }
    return out;
  }

  /// The chunks that match [terms], best first, by BM25F. A word of 4 letters or more of a script
  /// with spaces also matches the words it begins, at `prefixWeight`. [accept] narrows by chunk.
  List<Scored> rank(
    List<String> terms, {
    bool Function(RankedChunk chunk)? accept,
    bool prefix = true,
  }) {
    final n = _slots.length;
    if (n == 0 || terms.isEmpty) return const [];
    final avgBody = _bodyTotal / n == 0 ? 1.0 : _bodyTotal / n;
    final avgTitle = _titleTotal / n == 0 ? 1.0 : _titleTotal / n;
    final weighted = <String, double>{};
    for (final term in terms) {
      weighted[term] = math.max(weighted[term] ?? 0, 1);
      if (prefix && expandsAsPrefix(term)) {
        for (final longer in prefixed(term, SearchLimits.maxPrefixTerms)) {
          weighted.putIfAbsent(longer, () => SearchLimits.prefixWeight);
        }
      }
    }
    final scores = <String, double>{};
    for (final e in weighted.entries) {
      final list = _postings[e.key];
      if (list == null) continue;
      final idf = math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));
      for (final p in list.entries) {
        final slot = _slots[p.key]!;
        if (accept != null && !accept(slot.chunk)) continue;
        final tf = p.value;
        final body = tf.body / (1 - Bm25.bodyB + (Bm25.bodyB * slot.chunk.length) / avgBody);
        final title =
            tf.title / (1 - Bm25.titleB + (Bm25.titleB * slot.chunk.title.length) / avgTitle);
        final f = Bm25.bodyWeight * body + Bm25.titleWeight * title;
        scores[p.key] =
            (scores[p.key] ?? 0) + e.value * idf * ((f * (Bm25.k1 + 1)) / (Bm25.k1 + f));
      }
    }
    final out = [
      for (final e in scores.entries) (id: e.key, doc: _slots[e.key]!.chunk.doc, score: e.value),
    ];
    out.sort((a, b) {
      final by = b.score.compareTo(a.score);
      return by != 0 ? by : _jsCompare(a.id, b.id);
    });
    return out;
  }
}

/// JavaScript's string order (UTF-16 code units), as the app sorts.
int _jsCompare(String a, String b) => a.compareTo(b);

/// Reciprocal rank fusion (the app's `fuseRankings`): each list gives a chunk `1 / (k + rank)`,
/// the sums ordered best first. One list (or none that is not empty) comes back as it is.
List<Scored> fuseRankings(List<List<Scored>> rankings, {int k = 60}) {
  final lists = rankings.where((r) => r.isNotEmpty).toList();
  if (lists.length <= 1) return [...?lists.firstOrNull];
  final fused = <String, Scored>{};
  for (final list in lists) {
    for (var i = 0; i < list.length; i++) {
      final s = list[i];
      final was = fused[s.id];
      fused[s.id] = (id: s.id, doc: s.doc, score: (was?.score ?? 0) + 1 / (k + i + 1));
    }
  }
  final out = fused.values.toList()
    ..sort((a, b) {
      final by = b.score.compareTo(a.score);
      return by != 0 ? by : _jsCompare(a.id, b.id);
    });
  return out;
}

/// The best of a ranking, at most [perDoc] chunks of one document, at most [limit] in all.
List<Scored> topHits(List<Scored> ranked, int limit, int perDoc) {
  final out = <Scored>[];
  final count = <String, int>{};
  for (final s in ranked) {
    if (out.length >= limit) break;
    final c = count[s.doc] ?? 0;
    if (c >= perDoc) continue;
    count[s.doc] = c + 1;
    out.add(s);
  }
  return out;
}
