// The real SQLite backend of the storage contract (`dudko_agent_store_sqlite`) as the stores
// under test see it: a `StorageBackend` over a database file in a directory of its own, removed
// when the test ends. `SqliteBackend` runs the database on the calling isolate (a call answers on
// the next microtask), so a widget test needs no real time; the isolate's own `SqliteStorage` is
// the one a host ships and has a test of its own (`store_ports_test.dart`).

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

/// A [StorageBackend] over a [SqliteStore], with a clock the test sets.
class SqliteBackend implements StorageBackend {
  SqliteBackend._(this.dir, this.store, this._clock);

  final Directory dir;
  final SqliteStore store;
  final _Clock _clock;
  final _notices = StreamController<StorageNotice>.broadcast(sync: true);

  /// Whether [log] keeps the calls: a test that moves a lot of data turns it off (the arguments
  /// would stay in memory).
  bool keepLog = true;

  /// Every call made, in order: its operation's name and its arguments.
  final log = <({String op, Map<String, Object?> args})>[];

  /// The operations called, in order.
  List<String> get calls => [for (final c in log) c.op];

  /// The arguments of every call of [op].
  List<Map<String, Object?>> argsOf(String op) => [
    for (final c in log)
      if (c.op == op) c.args,
  ];

  /// What the next call of an operation does instead of running it: null runs it.
  Future<Object?>? Function(String op, Map<String, Object?> args)? interceptor;

  /// Open a database in a new directory; with [dir], the database that is there (a second window
  /// of the same file).
  static SqliteBackend open({Directory? dir, int start = 1000}) {
    final d = dir ?? Directory.systemTemp.createTempSync('agent-flutter-store-');
    final clock = _Clock(start);
    final store = SqliteStore.open('${d.path}/agent.db', busyTimeoutMs: 2000, clock: clock.now);
    return SqliteBackend._(d, store, clock);
  }

  /// The database's time, in milliseconds: it moves by [advance], never by itself.
  void advance([int ms = 1]) => _clock.at += ms;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    if (keepLog) log.add((op: op, args: args));
    final instead = interceptor?.call(op, args);
    if (instead != null) return instead;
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

  /// Read rows the way a test inspects them: `messages.list` of a chat, all of them.
  Future<List<Map<String, Object?>>> messageRows(String chatId) async {
    final page = await call('messages.list', {'chatId': chatId, 'limit': 500}) as Map;
    return [for (final m in page['items'] as List) (m as Map).cast<String, Object?>()];
  }

  /// Close the database and remove its directory.
  Future<void> dispose() async {
    await close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  }
}

class _Clock {
  _Clock(this.at);
  int at;
  int now() => at;
}
