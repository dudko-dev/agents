// One migration at a time, whoever starts it: two instances of a desktop app (two processes) on one
// old database and one new store take turns, a process that dies holding the lock gives it up by
// dying, and the other goes on from the place that was saved.
//
// Each process is a `dart run` of a script compiled once for the file (`helpers/compiled.dart`):
// the first test to need one pays a minute on a busy machine, and a test starts two.

@Timeout(Duration(minutes: 5))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/compiled.dart';
import 'helpers/migration_fixture.dart';
import 'helpers/sqlite_backend.dart';
import 'helpers/tap_backend.dart';

const _sessions = ['chat-1'];
const _runs = ['run-1', 'run-2'];

Future<String> _text(SqliteBackend b) async => dumpText(
  await dumpStore(
    b,
    sessions: _sessions,
    runs: _runs,
    states: [...stateNames, 'sembast:@complete'],
  ),
);

/// A process of this package run by `dart run`, its lines of output waited for.
class Child {
  Child._(this.process) {
    process.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen((l) {
      lines.add(l);
      for (final w in [..._waiting]) {
        if (w.$1 == l) {
          _waiting.remove(w);
          w.$2.complete();
        }
      }
    });
    process.stderr.transform(utf8.decoder).listen(errors.write);
  }

  final Process process;
  final lines = <String>[];
  final errors = StringBuffer();
  final _waiting = <(String, Completer<void>)>[];

  static Future<Child> start(String script, List<String> args) async {
    final child = Child._(
      await Process.start(dartExecutable, [...await compiledRun(script), ...args]),
    );
    // A test that fails leaves no process behind.
    addTearDown(() => child.process.kill());
    return child;
  }

  /// Wait for the line [line] (as soon as it was printed, or now if it has been).
  Future<void> saw(String line) {
    if (lines.contains(line)) return Future.value();
    final c = Completer<void>();
    _waiting.add((line, c));
    return c.future.timeout(
      const Duration(seconds: 120),
      onTimeout: () => throw StateError('no "$line" from the process; it said $lines, $errors'),
    );
  }

  Future<int> get exitCode => process.exitCode;
}

void main() {
  tearDownAll(deleteCompiled);
  late Moved m;
  late Directory sqliteDir;
  late String reference;

  setUp(() async {
    m = await Moved.make(seedApp);
    sqliteDir = Directory.systemTemp.createTempSync('agent-flutter-two-');
    addTearDown(() => sqliteDir.deleteSync(recursive: true));
    // The new store made once, here: the children open it, they do not race to make it (nor the
    // SQLite library their build hook makes).
    await SqliteBackend.open(dir: sqliteDir).close();
    // What a migration that nothing disturbs gives.
    final clean = SqliteBackend.open();
    addTearDown(clean.dispose);
    await migrateFromSembast(legacy: m.db, backend: clean);
    reference = await _text(clean);
  });

  group('in this process', () {
    test('a second migration waits for the first, and finds everything done', () async {
      final tap = TapBackend(m.backend);
      final firstStarted = Completer<void>();
      final release = Completer<void>();
      tap.hook = (op, args, run, number) async {
        // The first question about a store: the lock is this migration's by then.
        if (!firstStarted.isCompleted &&
            op == 'importState.get' &&
            args['store'] == 'sembast:chats') {
          firstStarted.complete();
          await release.future;
        }
        return run();
      };
      final first = migrateFromSembast(legacy: m.db, backend: tap);
      await firstStarted.future;
      final second = TapBackend(m.backend);
      final secondReport = migrateFromSembast(legacy: m.db, backend: second);
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(second.ops, ['importState.get'], reason: 'it asked whether it is complete, and waits');
      release.complete();
      final r1 = await first;
      final r2 = await secondReport;
      expect(r1.stores.every((s) => s.outcome == StoreOutcome.migrated), isTrue);
      expect(r2.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
      expect(second.ops, ['importState.get', 'importState.get'], reason: 'complete: nothing more');
      expect(await _text(m.backend), reference);
    });

    test('the lock is let go when the migration fails: the next one is not kept waiting', () async {
      final tap = TapBackend(m.backend)..crashAt(3);
      await expectLater(migrateFromSembast(legacy: m.db, backend: tap), throwsA(isA<Crash>()));
      final report = await migrateFromSembast(
        legacy: m.db,
        backend: m.backend,
        options: const MigrationOptions(lockTimeout: Duration(seconds: 5)),
      );
      expectOk(report);
    });

    test(
      'a lock that is held makes a migration wait, and give up after the time it was given',
      () async {
        final lease = await MigrationLock.beside(m.db.path).acquire();
        final tap = TapBackend(m.backend);
        await expectLater(
          migrateFromSembast(
            legacy: m.db,
            backend: tap,
            options: const MigrationOptions(lockTimeout: Duration(milliseconds: 200)),
          ),
          throwsA(isA<TimeoutException>()),
        );
        expect(tap.ops, ['importState.get'], reason: 'it asked whether it is complete, no more');
        await lease.release();
        await lease.release(); // twice is harmless
        expectOk(await m.migrate());
      },
    );
  });

  group('two processes', () {
    Future<List<String>> start(String name, {int? dieAt}) async => [
      m.legacy.path,
      sqliteDir.path,
      '${sqliteDir.path}/$name.json',
      '${sqliteDir.path}/go',
      if (dieAt != null) '$dieAt',
    ];

    Future<Map<String, Object?>> result(String name) async =>
        jsonDecode(File('${sqliteDir.path}/$name.json').readAsStringSync()) as Map<String, Object?>;

    test('start the migration at the same moment: one moves, the other finds it done', () async {
      final a = await Child.start('test/support/migrate_child.dart', await start('a'));
      final b = await Child.start('test/support/migrate_child.dart', await start('b'));
      await Future.wait([a.saw('ready'), b.saw('ready')]);
      File('${sqliteDir.path}/go').writeAsStringSync('go');
      expect(await a.exitCode, 0, reason: '${a.errors}');
      expect(await b.exitCode, 0, reason: '${b.errors}');

      final ra = await result('a');
      final rb = await result('b');
      Map<String, String> outcomes(Map<String, Object?> r) => {
        for (final s in ((r['report']! as Map)['stores']! as List).cast<Map<String, Object?>>())
          s['store']! as String: s['outcome']! as String,
      };
      final oa = outcomes(ra);
      final ob = outcomes(rb);
      expect(oa.keys.toSet(), ob.keys.toSet());
      for (final store in oa.keys) {
        expect({oa[store], ob[store]}, {'migrated', 'alreadyDone'}, reason: store);
      }
      // All of it was moved by the one, and the other did not touch the new store again.
      final winner = oa.values.first == 'migrated' ? ra : rb;
      final loser = identical(winner, ra) ? rb : ra;
      expect(winner['calls'], greaterThan(60));
      expect(
        loser['calls'],
        2,
        reason: 'two questions: is it complete (before, and after the lock)',
      );
      expect(((winner['report']! as Map)['ok']), isTrue);

      final after = SqliteBackend.open(dir: sqliteDir);
      addTearDown(after.close);
      expect(await _text(after), reference);
    });

    test(
      'a process that dies in the middle gives the lock up by dying: the other goes on',
      () async {
        final a = await Child.start('test/support/migrate_child.dart', await start('a', dieAt: 40));
        final b = await Child.start('test/support/migrate_child.dart', await start('b'));
        await Future.wait([a.saw('ready'), b.saw('ready')]);
        File('${sqliteDir.path}/go').writeAsStringSync('go');
        // One of them takes the lock; whichever it is, the one that dies at call 40 is `a`: when it
        // is `b` that takes it first, `a` waits, and finds the move done.
        final codeA = await a.exitCode;
        final codeB = await b.exitCode;
        expect(codeB, 0, reason: '${b.errors}');
        expect(<int>{0, 137}, contains(codeA), reason: '${a.errors}');
        final after = SqliteBackend.open(dir: sqliteDir);
        addTearDown(after.close);
        // Whichever way it went, the store is what an undisturbed migration gives.
        expect(await _text(after), reference);
        expect(await isMigrationComplete(after), isTrue);
      },
    );

    test(
      'a process killed while it holds the lock: the next one takes over where it stopped',
      () async {
        final a = await Child.start('test/support/migrate_child.dart', await start('a', dieAt: 40));
        await a.saw('ready');
        File('${sqliteDir.path}/go').writeAsStringSync('go');
        await a.saw('locked');
        expect(await a.exitCode, 137, reason: 'killed at its 40th call: ${a.errors}');
        // What it left: some stores done, one cut short.
        final partial = SqliteBackend.open(dir: sqliteDir);
        expect(await isMigrationComplete(partial), isFalse);
        final saved = await partial.call('importState.get', {'store': 'sembast:chats'}) as Map;
        expect(saved['done'], isTrue);
        await partial.close();

        File('${sqliteDir.path}/go').deleteSync();
        final b = await Child.start('test/support/migrate_child.dart', await start('b'));
        await b.saw('ready');
        File('${sqliteDir.path}/go').writeAsStringSync('go');
        expect(await b.exitCode, 0, reason: '${b.errors}');
        final rb = await result('b');
        final stores = ((rb['report']! as Map)['stores']! as List).cast<Map<String, Object?>>();
        expect(stores.first['outcome'], 'alreadyDone', reason: 'the chats were moved by the first');
        expect(stores.any((s) => s['outcome'] == 'migrated'), isTrue);
        final after = SqliteBackend.open(dir: sqliteDir);
        addTearDown(after.close);
        expect(await _text(after), reference);
      },
    );

    test('a lock that another process holds keeps this one waiting, then out', () async {
      final stop = '${sqliteDir.path}/stop';
      final holder = await Child.start('test/support/hold_lock.dart', [m.legacy.path, stop]);
      await holder.saw('locked');
      final tap = TapBackend(m.backend);
      await expectLater(
        migrateFromSembast(
          legacy: m.db,
          backend: tap,
          options: const MigrationOptions(lockTimeout: Duration(milliseconds: 500)),
        ),
        throwsA(isA<TimeoutException>()),
      );
      expect(tap.ops, ['importState.get'], reason: 'it did not start before it had the lock');
      File(stop).writeAsStringSync('go');
      expect(await holder.exitCode, 0, reason: '${holder.errors}');
      expectOk(await m.migrate(options: const MigrationOptions(lockTimeout: Duration(seconds: 5))));
    });
  });
}
