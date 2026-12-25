// What the stores on the storage ports share: reading every page of a list, reading an answer
// without trusting its static type (an answer that crossed an isolate's port is a `Map<dynamic,
// dynamic>` as far as Dart's types go), and the notices a write sends to the app's other
// instances.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_store/ports.dart';

import '../state/json.dart';

/// An answer's object, or null.
Json? answerObject(Object? v) => v is Map ? asJsonObject(v) : null;

/// An answer's `items`.
List<Json> answerItems(Object? page) => [
  for (final x in (page is Map ? page['items'] : null) as List<Object?>? ?? const [])
    ?answerObject(x),
];

/// Every item of a list operation, a page at a time: [each] sees one page and nothing of the
/// others is kept - for a list too big to hold. [args] are the operation's own arguments; the page
/// size is the contract's largest.
Future<void> forEachPage(
  StorageBackend backend,
  String op,
  FutureOr<void> Function(List<Json> page) each, [
  Map<String, Object?> args = const {},
]) async {
  String? cursor;
  do {
    final page = await backend.call(op, {...args, 'limit': pageMax, 'cursor': ?cursor});
    await each(answerItems(page));
    final next = page is Map ? page['next'] : null;
    cursor = next is String ? next : null;
  } while (cursor != null);
}

/// Every item of a list operation: its pages, from the first, until there is none left.
/// [args] are the operation's own arguments; the page size is the contract's largest.
Future<List<Json>> readAllPages(
  StorageBackend backend,
  String op, [
  Map<String, Object?> args = const {},
]) async {
  final out = <Json>[];
  await forEachPage(backend, op, out.addAll, args);
  return out;
}

/// An integer of an answer.
int intOf(Object? v, [int fallback = 0]) => v is num ? v.toInt() : fallback;

/// Tell the app's other instances a store of this database changed - after the write committed.
/// A notice is best-effort: it never fails the write it reports.
void announce(SyncScope? sync, String kind, String op, [String? key, String? namespace]) {
  try {
    postStorageChange(sync, StorageChange(kind: kind, op: op, key: key, namespace: namespace));
  } catch (_) {
    // Nobody to tell is not a failed write.
  }
}

/// [f] over [items], at most [width] at a time, in the order of [items]: the ports have no batch
/// read, and a call to a backend in an isolate costs a trip each - this keeps several on the way
/// instead of one.
Future<List<R>> mapBounded<T, R>(List<T> items, int width, Future<R> Function(T item) f) async {
  final out = List<R?>.filled(items.length, null);
  var next = 0;
  Future<void> worker() async {
    while (next < items.length) {
      final i = next++;
      out[i] = await f(items[i]);
    }
  }

  await Future.wait([for (var w = 0; w < width && w < items.length; w++) worker()]);
  return [for (final r in out) r as R];
}

/// The part of a large file one `blobs.putPart` carries, and one `blobs.get` range returns.
const int blobPartBytes = 1024 * 1024;

/// The bytes as a complete blob, in parts: a call carries a bounded part. A blob that is there
/// is not written again; a set that was begun before (an earlier try that did not finish) is
/// carried on from the parts it holds, not started again - and written afresh from the first part
/// when its parts are not the bytes (another writer cut them differently), which `blobs.commit`
/// says (`blob_mismatch`: the set is left as it was). A blob another writer of the same bytes (a
/// second window) completes meanwhile is stored all the same.
Future<String> putBlob(StorageBackend backend, Uint8List bytes) async {
  final sha = sha256.convert(bytes).toString();
  final begun = answerObject(
    await backend.call('blobs.begin', {'sha256': sha, 'size': bytes.length}),
  );
  if (begun?['state'] == 'complete') return sha;
  final held = begun?['state'] == 'incomplete' ? intOf(begun?['parts']) : 0;
  Future<void> write(int from) async {
    for (
      var at = from * blobPartBytes, index = from;
      at < bytes.length;
      at += blobPartBytes, index++
    ) {
      final end = at + blobPartBytes < bytes.length ? at + blobPartBytes : bytes.length;
      await backend.call('blobs.putPart', {
        'sha256': sha,
        'index': index,
        'data': base64Encode(Uint8List.sublistView(bytes, at, end)),
      });
    }
  }

  Future<void> finish() async {
    await write(held);
    try {
      await backend.call('blobs.commit', {'sha256': sha});
    } on StorageError catch (e) {
      if (e.code != StorageErrorCode.blobMismatch || held == 0) rethrow;
      // What an earlier try left was not these bytes' parts: every part again, then the commit.
      await write(0);
      await backend.call('blobs.commit', {'sha256': sha});
    }
  }

  try {
    await finish();
  } on StorageError catch (e) {
    // A complete set takes no more parts (`invalid_argument`): when it is these bytes that are
    // complete by now, there is nothing left to do.
    if (e.code != StorageErrorCode.invalidArgument) rethrow;
    final now = answerObject(await backend.call('blobs.has', {'sha256': sha}));
    if (now?['exists'] != true) rethrow;
  }
  return sha;
}
