// How much room the records of the old database would take, as a number to hold against what the
// browser says is free: the move writes them all again in the new store, while the old database
// stays (for three releases), so a move needs about twice what the old database holds.
//
// An estimate, not an account: the records as the JSON they are written as (a blob by its bytes).
// IndexedDB's own overhead is not in it, and the factor the start asks for ([oldRoomFactor]) is
// what covers it.

import 'dart:convert';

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
  try {
    return jsonEncode(value, toEncodable: _encode).length;
  } catch (_) {
    // Something JSON has no word for: its text is a stand-in that is not far off.
    return '$value'.length;
  }
}

Object? _encode(Object? o) {
  if (o is Blob) return o.bytes.length;
  if (o is Timestamp) return o.toIso8601String();
  return '$o';
}
