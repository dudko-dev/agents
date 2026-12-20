// A process of its own that runs the migration (`dart run test/support/migrate_child.dart ...`):
// what a second window of a desktop app, or a second app, is to the first. Pure Dart: no Flutter.
//
// args: <old database> <new store's directory> <result file> <go file> [<die at call n>]
//
// It prints `ready` when it holds both databases, waits for the go file, prints `locked` when the
// migration's lock is its own, and writes its report. With `die at call n` it ends - `exit`, which
// runs nothing: no `finally`, no release of anything - when it makes call n to the new store, as a
// process killed there would.

import 'dart:convert';
import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';

import '../helpers/sqlite_backend.dart';
import '../helpers/tap_backend.dart';

class _Say extends MigrationLock {
  _Say(this.inner);
  final MigrationLock inner;

  @override
  Future<MigrationLease> acquire({Duration? timeout}) async {
    final lease = await inner.acquire(timeout: timeout);
    stdout.writeln('locked');
    return lease;
  }
}

Future<void> main(List<String> a) async {
  // Never outlives the test that started it, whatever became of that test.
  final guard = Timer(const Duration(minutes: 5), () => exit(2));
  final old = await openLegacyDatabase(a[0]);
  final backend = TapBackend(SqliteBackend.open(dir: Directory(a[1])));
  final dieAt = a.length > 4 ? int.parse(a[4]) : null;
  if (dieAt != null) {
    backend.hook = (op, args, run, number) async {
      if (number == dieAt) exit(137);
      return run();
    };
  }
  stdout.writeln('ready');
  while (!File(a[3]).existsSync()) {
    await Future<void>.delayed(const Duration(milliseconds: 1));
  }
  final report = await migrateFromSembast(
    legacy: old,
    backend: backend,
    options: MigrationOptions(
      // A process killed here leaves its owner file: the next one takes over once it is stale.
      lock: _Say(
        MigrationLock.beside(
          old.path,
          heartbeat: const Duration(milliseconds: 100),
          staleAfter: const Duration(milliseconds: 1500),
        ),
      ),
    ),
  );
  File(a[2]).writeAsStringSync(jsonEncode({'report': report.toJson(), 'calls': backend.calls}));
  await old.close();
  await backend.close();
  guard.cancel();
}
