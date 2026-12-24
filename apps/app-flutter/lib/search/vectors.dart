// The semantic side of the index ("Search by meaning"; apps/app's `knowledge/vectors.ts` and the
// embedding half of `knowledge/limits.ts`): each chunk's vector, made by the person's embedding
// model from the chunk's text, and the cosine similarity of a query's vector to them. Pure: no
// network (the vectors are made by `embed.dart` and handed in) and no storage (`semantic.dart`).
//
// A vector belongs to ONE chunk text (its [textHash]) and to ONE model (the key
// `provider|model|size`). A chunk whose text changed, or that is gone, drops its vector; another
// model clears them all.

import 'dart:math' as math;
import 'dart:typed_data';

import 'rank.dart' show Scored;

/// The bounds of the embedding (the app's `EMBEDDING_LIMITS`, each justified there):
abstract final class EmbeddingLimits {
  /// Texts a request (never more than the provider takes: Qwen 10).
  static const perRequest = 32;

  /// Characters a text: the index's own largest chunk; a longer one is cut, never split.
  static const maxChunkChars = 2000;

  /// The most tokens the core's estimate gives such a chunk (2,000 characters of the dearest
  /// kind): a model whose window is smaller is never a default (OpenRouter's).
  static const chunkTokensWorst = 2420;

  /// Under the free tiers' per-minute limits (Gemini's embeddings: 100 requests, 30k tokens).
  static const requestsPerMinute = 20;
  static const tokensPerMinute = 30000;

  /// More than the chunks the index's 8 million characters make.
  static const maxVectors = 8000;

  /// A 429 waits a minute and tries that batch again, at most three times in a row.
  static const quotaWaitMs = 60000;
  static const maxQuotaWaits = 3;

  /// A search waits this long for its query's vector, then answers by words.
  static const queryTimeoutMs = 10000;

  /// The relevance cut: at most this many chunks, within [relativeCut] of the best.
  static const candidates = 60;
  static const relativeCut = 0.8;
}

/// The lowest cosine similarity a chunk may have to count as found by meaning, per model (the
/// key of the vectors). A JUDGMENT from the ranges the providers' models are reported to give,
/// not measured here, each erring high - on "nothing found" rather than on unrelated hits (the
/// app's `SEMANTIC_FLOORS`, where each figure's reason is written down), the model on this device
/// (multilingual-e5-small, whose similarities sit high: 0.8) among them.
final List<({RegExp match, double floor})> semanticFloors = [
  (match: RegExp(r'^google\|gemini-embedding-'), floor: 0.65),
  (match: RegExp(r'^openai\|text-embedding-ada-002\|'), floor: 0.8),
  (match: RegExp(r'^openai\|text-embedding-3-'), floor: 0.35),
  (match: RegExp(r'^qwen\|text-embedding-v'), floor: 0.5),
  (match: RegExp(r'^openrouter\|openai/text-embedding-ada-002\|'), floor: 0.8),
  (match: RegExp(r'^openrouter\|openai/text-embedding-3-'), floor: 0.35),
  (match: RegExp(r'^openrouter\|google/gemini-embedding-'), floor: 0.65),
  (match: RegExp(r'^openrouter\|baai/bge-m3\|'), floor: 0.55),
  (match: RegExp(r'^openrouter\|intfloat/(?:multilingual-)?e5-'), floor: 0.8),
  (match: RegExp(r'^openrouter\|qwen/qwen3-embedding-'), floor: 0.5),
  (match: RegExp(r'^device\|multilingual-e5-small[@|]'), floor: 0.8),
];

/// A model not named in [semanticFloors]: the highest of the modern ones.
const defaultSemanticFloor = 0.65;

/// The absolute floor of a model's similarities (see [semanticFloors]).
double semanticFloor(String? model) {
  if (model == null) return defaultSemanticFloor;
  for (final f in semanticFloors) {
    if (f.match.hasMatch(model)) return f.floor;
  }
  return defaultSemanticFloor;
}

/// The longest vector taken (the largest models make 3,072 numbers).
const maxDimensions = 4096;

const _mask = 0xffffffff;

/// JavaScript's `Math.imul` on two unsigned 32-bit values, as an unsigned 32-bit value.
int _imul(int a, int b) => ((((a >> 16) * b & 0xffff) << 16) + (a & 0xffff) * b) & _mask;

/// A short hash of a chunk's text (two FNV-1a 32-bit runs, the app's `textHash` to the
/// character): what says the text is still the one embedded.
String textHash(String text) {
  var a = 0x811c9dc5;
  var b = (0x01000193 ^ text.length) & _mask;
  for (var i = 0; i < text.length; i++) {
    final c = text.codeUnitAt(i);
    a = _imul(a ^ c, 0x01000193);
    b = _imul(b ^ c, 0x01000193) ^ (b >> 13);
  }
  return '${a.toRadixString(36)}.${b.toRadixString(36)}.${text.length.toRadixString(36)}';
}

/// A vector at unit length, or null when it is not one (empty, too long, not finite, zero).
Float32List? unitVector(List<num> values) {
  final n = values.length;
  if (n == 0 || n > maxDimensions) return null;
  var sum = 0.0;
  for (final x in values) {
    if (!x.isFinite) return null;
    sum += x * x;
  }
  if (!(sum > 0)) return null;
  final norm = math.sqrt(sum);
  return Float32List.fromList([for (final x in values) x / norm]);
}

/// The cosine similarity of two vectors of unit length (their dot product); 0 when sizes differ.
double cosine(Float32List a, Float32List b) {
  if (a.length != b.length) return 0;
  var dot = 0.0;
  for (var i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

/// The chunks closest to a query, best first: at most [candidates], only those within
/// [relativeCut] of the best (an embedding ranks every chunk; the tail is noise for the fusion),
/// and none under [floor] - the model's absolute floor: without it the best of unrelated chunks
/// would always be "found", and a query that matches nothing would get hits.
List<Scored> semanticCut(
  List<Scored> scored,
  double floor, {
  int candidates = EmbeddingLimits.candidates,
  double relativeCut = EmbeddingLimits.relativeCut,
}) {
  final sorted = [...scored]
    ..sort((a, b) {
      final by = b.score.compareTo(a.score);
      return by != 0 ? by : a.id.compareTo(b.id);
    });
  final best = sorted.firstOrNull?.score ?? 0;
  if (!(best > 0) || !(best >= floor)) return const [];
  final cut = math.max(floor, best * relativeCut);
  return sorted.where((s) => s.score >= cut).take(candidates).toList();
}

class _Entry {
  _Entry(this.doc, this.hash, this.v);
  final String doc;
  final String hash;
  final Float32List v;
}

/// The vectors of the index in memory, of one model.
class VectorIndex {
  String? model;
  final _byId = <String, _Entry>{};

  /// The vectors held, by their text's hash (the same vectors, not copies).
  final _byText = <String, Float32List>{};

  int get size => _byId.length;

  /// The vector of a text already held - of another chunk of it, or of one since removed.
  Float32List? of(String hash) => _byText[hash];

  /// Forget the texts that are not among [hashes].
  void keep(Set<String> hashes) => _byText.removeWhere((hash, _) => !hashes.contains(hash));

  /// The length of the vectors held (they are all one length), or null when there are none.
  int? get dimensions => _byId.values.firstOrNull?.v.length;

  /// Whether [id] has a vector of its text as it is now.
  bool has(String id, String hash) => _byId[id]?.hash == hash;

  void put(String id, String doc, String hash, Float32List v) {
    _byId[id] = _Entry(doc, hash, v);
    _byText[hash] = v;
  }

  /// The ids of a document's vectors.
  List<String> idsOf(String doc) => [
    for (final e in _byId.entries)
      if (e.value.doc == doc) e.key,
  ];

  void drop(String id) => _byId.remove(id);

  void clear([String? model]) {
    _byId.clear();
    _byText.clear();
    this.model = model;
  }

  /// The chunks close enough to [query] (unit length), the accepted ones only ([semanticCut]).
  List<Scored> rank(Float32List query, bool Function(String id, String doc) accept, double floor) {
    final out = <Scored>[];
    for (final e in _byId.entries) {
      if (e.value.v.length != query.length || !accept(e.key, e.value.doc)) continue;
      out.add((id: e.key, doc: e.value.doc, score: cosine(query, e.value.v)));
    }
    return semanticCut(out, floor);
  }
}
