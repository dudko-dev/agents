// Moves a large old database in a process of its own, and measures what it costs
// (`dart run test/support/large_child.dart <old database> <new store's directory> <result file>
// [<die at call n>]`). Pure Dart: no Flutter.
//
// Its memory is read from the operating system (the resident set), as a person's device would be
// short of it: once the old database is open (sembast holds every record of it in memory - that
// is the old store, not the migration), and at the highest point of the move. With `die at call n`
// it ends - `exit`, which runs nothing - at its n-th call to the new store.

import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store/ports.dart' show StorageBackend, StorageNotice;

import '../helpers/sqlite_backend.dart';

/// The new store as the migration calls it, with what each call costs written down: its size, and
/// the process's memory every so often. Nothing is kept of the calls themselves.
class _Meter implements StorageBackend {
  _Meter(this.inner, this.dieAt);

  final SqliteBackend inner;
  final int? dieAt;
  var calls = 0;
  var largest = 0;
  var largestOp = '';
  var peakRss = ProcessInfo.currentRss;
  final ops = <String, int>{};

  void sample() => peakRss = max(peakRss, ProcessInfo.currentRss);

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    calls++;
    if (calls == dieAt) exit(137);
    ops[op] = (ops[op] ?? 0) + 1;
    final size = jsonEncode(args).length;
    if (size > largest) {
      largest = size;
      largestOp = op;
    }
    if (calls % 20 == 0) sample();
    return inner.call(op, args);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}

Future<void> main(List<String> a) async {
  final rssStart = ProcessInfo.currentRss;
  final old = await openLegacyDatabase(a[0]);
  final rssOpened = ProcessInfo.currentRss;
  final inner = SqliteBackend.open(dir: Directory(a[1]))..keepLog = false;
  final meter = _Meter(inner, a.length > 3 ? int.parse(a[3]) : null);
  final watch = Stopwatch()..start();
  final report = await migrateFromSembast(
    legacy: old,
    backend: meter,
    options: MigrationOptions(onProgress: (_) => meter.sample()),
  );
  meter.sample();
  File(a[2]).writeAsStringSync(
    jsonEncode({
      'report': report.toJson(),
      'calls': meter.calls,
      'ops': meter.ops,
      'largestCall': meter.largest,
      'largestOp': meter.largestOp,
      'rssStart': rssStart,
      'rssOpened': rssOpened,
      'rssPeak': meter.peakRss,
      'seconds': watch.elapsedMilliseconds / 1000,
    }),
  );
  await old.close();
  await meter.close();
}
