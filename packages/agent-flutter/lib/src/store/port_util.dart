// What the stores on the storage ports share: reading every page of a list, reading an answer
// without trusting its static type (an answer that crossed an isolate's port is a `Map<dynamic,
// dynamic>` as far as Dart's types go), and the notices a write sends to the app's other
// instances.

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

/// Every item of a list operation: its pages, from the first, until there is none left.
/// [args] are the operation's own arguments; the page size is the contract's largest.
Future<List<Json>> readAllPages(
  StorageBackend backend,
  String op, [
  Map<String, Object?> args = const {},
]) async {
  final out = <Json>[];
  String? cursor;
  do {
    final page = await backend.call(op, {...args, 'limit': pageMax, 'cursor': ?cursor});
    out.addAll(answerItems(page));
    final next = page is Map ? page['next'] : null;
    cursor = next is String ? next : null;
  } while (cursor != null);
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
