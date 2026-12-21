// How much room the records of the old database would take, as a number to hold against what the
// browser says is free: the move writes them all again in the new store, while the old database
// stays (for three releases), so a move needs about twice what the old database holds.
//
// An estimate, not an account: the records as the JSON they are written as (a blob by its bytes),
// counted without writing them out, so that a database of megabytes is not copied to be measured.
// IndexedDB's own overhead is not in it, and the factor the start asks for ([oldRoomFactor]) is
// what covers it.

import 'package:sembast/blob.dart' show Blob;
import 'package:sembast/sembast.dart';
import 'package:sembast/timestamp.dart' show Timestamp;
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

/// How many times the old database's size is to be free before the move is started: the copy, and
/// the room the browser's own bookkeeping takes.
const oldRoomFactor = 2;

/// The size of the records of [db], in bytes (UTF-16 code units of their JSON, a blob's bytes).
Future<int> oldDatabaseSize(Database db) async {
  var total = 0;
  for (final name in getNonEmptyStoreNames(db)) {
    final store = StoreRef<Object, Object?>(name);
    for (final record in await store.find(db)) {
      total += _size(record.key) + _size(record.value);
    }
  }
  return total;
}

int _size(Object? value) {
  switch (value) {
    case null:
      return 4;
    case bool b:
      return b ? 4 : 5;
    case num n:
      return '$n'.length;
    case String s:
      return s.length + 2;
    case Blob b:
      return b.bytes.length;
    case Timestamp _:
      return 30;
    case List<Object?> l:
      var total = 2 + (l.isEmpty ? 0 : l.length - 1);
      for (final item in l) {
        total += _size(item);
      }
      return total;
    case Map<Object?, Object?> m:
      var total = 2 + (m.isEmpty ? 0 : m.length - 1);
      for (final entry in m.entries) {
        total += _size(entry.key) + 1 + _size(entry.value);
      }
      return total;
    default:
      // Something JSON has no word for: its text is a stand-in that is not far off.
      return '$value'.length;
  }
}
