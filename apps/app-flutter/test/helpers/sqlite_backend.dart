// The real SQLite backend of the storage contract (`dudko_agent_store_sqlite`) as the stores under
// test see it: a `StorageBackend` over a database file in a directory of its own, removed when the
// test ends. It runs the database on the calling isolate (a call answers on the next microtask),
// so a widget test needs no real time; the app itself uses `SqliteStorage`, the same engine in an
// isolate of its own (`lib/storage/start_io.dart`, tested in `storage_start_test.dart`).

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

class SqliteBackend implements StorageBackend {
  SqliteBackend._(this.dir, this.store);

  final Directory dir;
  final SqliteStore store;
  final _notices = StreamController<StorageNotice>.broadcast(sync: true);

  /// Every call made, in order: its operation's name.
  final calls = <String>[];

  /// Open a database in a new directory.
  static SqliteBackend open() {
    final d = Directory.systemTemp.createTempSync('agent-app-store-');
    return SqliteBackend._(d, SqliteStore.open('${d.path}/agent.db', busyTimeoutMs: 2000));
  }

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    calls.add(op);
    try {
      return store.call(op, args);
    } finally {
      for (final n in store.takeNotices()) {
        _notices.add(n);
      }
    }
  }

  @override
  Stream<StorageNotice> get notices => _notices.stream;

  @override
  Future<void> close() async {
    store.close();
    await _notices.close();
  }

  /// Close the database and remove its directory.
  Future<void> dispose() async {
    await close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  }
}
