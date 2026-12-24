// "Search by meaning", the index's side (apps/app's `knowledge/service.ts` embedding loop,
// `progress.ts` and the vectors' table of `db.ts`): where the vectors are kept between launches,
// what Settings is told about the work, and the per-minute bounds.
//
// The demo's index is built in memory at each start (`index.dart`), so its vectors are kept by
// the TEXT they were made from (its [textHash]) and the model, not by a chunk's place: a chunk
// whose text is the same finds its vector again and is never sent twice. Another model clears
// them all; off deletes them. A backup never carries them (they are made again from the text).

import 'dart:convert';
import 'dart:typed_data';

import 'package:sembast/sembast.dart';

import 'vectors.dart';

/// Where the vectors are kept: by the model and the text's hash.
abstract class VectorStore {
  /// The model the vectors kept are of (null: none kept).
  Future<String?> model();

  /// Every vector kept for [model], by its text's hash, a page at a time - never all of them at
  /// once (none when another model is kept).
  Future<void> read(String model, Future<void> Function(Map<String, Float32List> page) take);

  /// Keep [vectors] - only while [model] is still the one kept, or nothing is (then it becomes it).
  Future<void> put(String model, Map<String, Float32List> vectors);

  /// Keep only the vectors of [hashes] (the index's texts now).
  Future<void> retain(String model, Set<String> hashes);

  /// Delete them all.
  Future<void> clear();
}

/// In memory only (the tests; a demo without a database).
class MemoryVectorStore implements VectorStore {
  String? _model;
  final _byHash = <String, Float32List>{};

  @override
  Future<String?> model() async => _model;

  @override
  Future<void> read(String model, Future<void> Function(Map<String, Float32List> page) take) async {
    if (_model == model && _byHash.isNotEmpty) await take(Map.of(_byHash));
  }

  @override
  Future<void> put(String model, Map<String, Float32List> vectors) async {
    if (_model != null && _model != model) return;
    _model = model;
    _byHash.addAll(vectors);
  }

  @override
  Future<void> retain(String model, Set<String> hashes) async {
    if (_model != model) return;
    _byHash.removeWhere((h, _) => !hashes.contains(h));
  }

  @override
  Future<void> clear() async {
    _model = null;
    _byHash.clear();
  }

  /// How many are kept (the tests).
  int get length => _byHash.length;
}

/// In the demo's sembast database (the web), a store of its own (`search_vectors`): the model under
/// `model`, each vector under `v:<hash>` as its float32 bytes in base64. Every write checks the
/// model in the same transaction, so a vector of a model turned off or replaced meanwhile is never
/// kept. On a device the vectors are the storage ports' (`storage/port_vectors.dart`).
class SembastVectorStore implements VectorStore {
  SembastVectorStore(this.db);
  final Database db;

  static final store = StoreRef<String, Object?>('search_vectors');
  static const _modelKey = 'model';

  @override
  Future<String?> model() async {
    final m = await store.record(_modelKey).get(db);
    return m is String ? m : null;
  }

  static const _page = 500;

  @override
  Future<void> read(String model, Future<void> Function(Map<String, Float32List> page) take) async {
    if (await this.model() != model) return;
    final keys = [
      for (final k in await store.findKeys(db))
        if (k.startsWith('v:')) k,
    ];
    for (var at = 0; at < keys.length; at += _page) {
      final part = keys.sublist(at, at + _page < keys.length ? at + _page : keys.length);
      final values = await store.records(part).get(db);
      await take({for (var i = 0; i < part.length; i++) part[i].substring(2): ?_decode(values[i])});
    }
  }

  @override
  Future<void> put(String model, Map<String, Float32List> vectors) => db.transaction((txn) async {
    final kept = await store.record(_modelKey).get(txn);
    if (kept != null && kept != model) return;
    if (kept == null) await store.record(_modelKey).put(txn, model);
    for (final e in vectors.entries) {
      await store.record('v:${e.key}').put(txn, base64.encode(e.value.buffer.asUint8List()));
    }
  });

  @override
  Future<void> retain(String model, Set<String> hashes) => db.transaction((txn) async {
    if (await store.record(_modelKey).get(txn) != model) return;
    final keys = await store.findKeys(txn);
    for (final k in keys) {
      if (k.startsWith('v:') && !hashes.contains(k.substring(2))) {
        await store.record(k).delete(txn);
      }
    }
  });

  @override
  Future<void> clear() => store.drop(db);

  static Float32List? _decode(Object? raw) => decodeVector(raw);
}

/// A stored vector (float32 bytes in base64) as the index holds it - or nothing: what is stored is
/// somebody's bytes, so a value that is not a vector of a size the index takes is not one.
Float32List? decodeVector(Object? raw) {
  if (raw is! String) return null;
  try {
    final bytes = base64.decode(raw);
    if (bytes.isEmpty || bytes.length % 4 != 0 || bytes.length ~/ 4 > maxDimensions) {
      return null;
    }
    return unitVector(Float32List.view(Uint8List.fromList(bytes).buffer));
  } on FormatException {
    return null;
  }
}

/// A vector as the storage ports keep it (`vectors.put`'s item): its text's hash, its size and its
/// float32 bytes in base64.
Map<String, Object?> vectorItem(String textHash, Float32List vector) => {
  'textHash': textHash,
  'dim': vector.length,
  'vec': base64.encode(vector.buffer.asUint8List(vector.offsetInBytes, vector.lengthInBytes)),
};

/// Where the work is (the app's `SemanticState`): `off`, `starting` (nothing read yet),
/// `building`, `waiting` (a quota answer: trying again in a minute), `done`, `paused` (Stop),
/// `failed` (see [SemanticProgress.failure]), `full` (the cap of vectors reached).
typedef SemanticState = String;

/// What Settings shows of the work (the app's `SemanticProgress`).
class SemanticProgress {
  const SemanticProgress({
    this.state = 'off',
    this.embedded = 0,
    this.chunks = 0,
    this.tokens = 0,
    this.pendingTokens = 0,
    this.sentTokens = 0,
    this.estimated = false,
    this.queryFailed = false,
    this.failure,
  });

  final SemanticState state;

  /// Parts of the index with a vector, of all the parts.
  final int embedded;
  final int chunks;

  /// The estimated tokens of every part, and of those without a vector.
  final int tokens;
  final int pendingTokens;

  /// What was sent from this page so far (the provider's count, or the estimate: [estimated]).
  final int sentTokens;
  final bool estimated;

  /// The last search could not use meaning, so it searched by words only.
  final bool queryFailed;

  /// Why it stopped (`embedFailureKinds`) when [state] is `failed`.
  final String? failure;

  SemanticProgress copyWith({
    SemanticState? state,
    int? embedded,
    int? chunks,
    int? tokens,
    int? pendingTokens,
    int? sentTokens,
    bool? estimated,
    bool? queryFailed,
    String? failure,
  }) => SemanticProgress(
    state: state ?? this.state,
    embedded: embedded ?? this.embedded,
    chunks: chunks ?? this.chunks,
    tokens: tokens ?? this.tokens,
    pendingTokens: pendingTokens ?? this.pendingTokens,
    sentTokens: sentTokens ?? this.sentTokens,
    estimated: estimated ?? this.estimated,
    queryFailed: queryFailed ?? this.queryFailed,
    failure: (state ?? this.state) == 'failed' ? (failure ?? this.failure) : null,
  );

  @override
  bool operator ==(Object other) =>
      other is SemanticProgress &&
      other.state == state &&
      other.embedded == embedded &&
      other.chunks == chunks &&
      other.tokens == tokens &&
      other.pendingTokens == pendingTokens &&
      other.sentTokens == sentTokens &&
      other.estimated == estimated &&
      other.queryFailed == queryFailed &&
      other.failure == failure;

  @override
  int get hashCode => Object.hash(
    state,
    embedded,
    chunks,
    tokens,
    pendingTokens,
    sentTokens,
    estimated,
    queryFailed,
    failure,
  );
}

/// The per-minute bounds (`EmbeddingLimits.requestsPerMinute` / `tokensPerMinute`): what was
/// sent in the last minute, a query counted too.
class MinuteMeter {
  MinuteMeter(this.now);
  final DateTime Function() now;
  final _sent = <({int at, int tokens})>[];

  void _trim() {
    final from = now().millisecondsSinceEpoch - 60000;
    _sent.removeWhere((s) => s.at <= from);
  }

  /// Whether a request of [tokens] may go now.
  bool fits(int tokens) {
    _trim();
    final used = _sent.fold<int>(0, (n, s) => n + s.tokens);
    return _sent.length < EmbeddingLimits.requestsPerMinute &&
        (used + tokens <= EmbeddingLimits.tokensPerMinute || _sent.isEmpty);
  }

  /// How long until a request of [tokens] fits (zero: now).
  Duration until(int tokens) {
    if (fits(tokens)) return Duration.zero;
    final first = _sent.first.at + 60000 - now().millisecondsSinceEpoch;
    return Duration(milliseconds: first < 1 ? 1 : first);
  }

  void add(int tokens) => _sent.add((at: now().millisecondsSinceEpoch, tokens: tokens));
}
