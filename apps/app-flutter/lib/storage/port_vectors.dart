// "Search by meaning"'s vectors on the storage ports (`vectors.*`): the counterpart of
// `SembastVectorStore`, the same contract (`VectorStore`) over the contract every device's store
// keeps. Derived data: a backup never carries them and the index makes them again from the text.

import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show StorageBackend, StorageError, StorageErrorCode;

import '../search/semantic.dart';

class PortVectorStore implements VectorStore {
  PortVectorStore(this.backend);

  final StorageBackend backend;

  /// Vectors a call writes: a call stays well under what the store takes at once.
  static const _batch = 200;
  static const _pageMax = 500;

  @override
  Future<String?> model() async {
    final answer = await backend.call('vectors.model', const {});
    final m = answer is Map ? answer['model'] : null;
    return m is String ? m : null;
  }

  @override
  Future<Map<String, Float32List>> load(String model) async {
    if (await this.model() != model) return {};
    final out = <String, Float32List>{};
    String? cursor;
    do {
      final page = await backend.call('vectors.list', {'limit': _pageMax, 'cursor': ?cursor});
      if (page is! Map) break;
      for (final x in (page['items'] as List<Object?>? ?? const [])) {
        if (x is! Map || x['textHash'] is! String) continue;
        final v = decodeVector(x['vec']);
        if (v != null) out[x['textHash']! as String] = v;
      }
      final next = page['next'];
      cursor = next is String ? next : null;
    } while (cursor != null);
    return out;
  }

  /// Whether the store holds a vector at all (a model with none kept is as good as no model).
  Future<bool> _holdsAny() async {
    final page = await backend.call('vectors.list', {'limit': 1});
    return page is Map && (page['items'] as List<Object?>? ?? const []).isNotEmpty;
  }

  @override
  Future<void> put(String model, Map<String, Float32List> vectors) async {
    if (vectors.isEmpty) return;
    final kept = await this.model();
    if (kept != model) {
      // Another model's vectors are kept: this write is a late one of a model turned off or
      // replaced. With none kept (a model that has no vector, as after `clear`) it becomes the
      // model, as the first write does - and nothing is lost by that.
      if (kept != null && await _holdsAny()) return;
      await backend.call('vectors.setModel', {'model': model});
    }
    final items = [for (final e in vectors.entries) vectorItem(e.key, e.value)];
    try {
      for (var i = 0; i < items.length; i += _batch) {
        await backend.call('vectors.put', {
          'model': model,
          'items': items.sublist(i, i + _batch > items.length ? items.length : i + _batch),
        });
      }
    } on StorageError catch (e) {
      // The model changed between the check and the write: nothing of a model that is not the
      // kept one is written.
      if (e.code != StorageErrorCode.modelMismatch) rethrow;
    }
  }

  @override
  Future<void> retain(String model, Set<String> hashes) async {
    if (await this.model() != model) return;
    await backend.call('vectors.keep', {'hashes': hashes.toList()});
  }

  @override
  Future<void> clear() async {
    await backend.call('vectors.clear', const {});
  }
}
