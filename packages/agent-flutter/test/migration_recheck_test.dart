// A store that is done is not trusted until the whole migration is complete: the old database may
// have lost and gained records since (an app that ran between two starts of the migration, a
// downgrade and an upgrade), and the new store must end as a migration of what the old database
// holds NOW would leave it. After the migration is complete nothing is moved again: a change to the
// old database is told, never moved over what the new store holds by then.

import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show Json;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/port_util.dart' show answerObject;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_io.dart';

import 'helpers/migration_fixture.dart';
import 'helpers/sqlite_backend.dart';
import 'helpers/tap_backend.dart';

const _sessions = ['chat-1', 'chat-3'];
const _runs = ['run-1', 'run-2', 'run-3'];

Future<String> _text(SqliteBackend b) async => dumpText(
  await dumpStore(
    b,
    sessions: _sessions,
    runs: _runs,
    states: [...stateNames, 'sembast:@complete'],
  ),
);

/// What a migration of the old database as it is NOW gives, made on a store of its own.
Future<String> _fresh(Moved m) async {
  final clean = SqliteBackend.open();
  addTearDown(clean.dispose);
  expectOk(await migrateFromSembast(legacy: m.db, backend: clean));
  return _text(clean);
}

/// The migration, dying when the new store is asked for [op].
Future<void> _dieAt(
  Moved m,
  String op, {
  MigrationOptions? options,
  bool Function(Map<String, Object?> args)? when,
}) async {
  final tap = TapBackend(m.backend)
    ..hook = (o, args, run, n) async {
      if (o == op && (when == null || when(args))) throw Crash(n, false);
      return run();
    };
  await expectLater(
    migrateFromSembast(legacy: m.db, backend: tap, options: options ?? const MigrationOptions()),
    throwsA(isA<Crash>()),
  );
}

Map<String, Object?> _chat(String id, String text) => {
  'id': id,
  'title': 'Chat $id',
  'createdAt': 1,
  'updatedAt': 2,
  'messages': [
    {'id': 'msg-0', 'role': 'user', 'content': text},
  ],
};

/// A chat the way a live store writes one.
Map<String, Object?> _put(String id) => {
  'id': id,
  'title': 'Not from the old database',
  'createdAt': 1,
  'contentAt': 1,
};

Future<Json> _state(SqliteBackend b, String store) async =>
    answerObject(await b.call('importState.get', {'store': store})) ?? <String, Object?>{};

void main() {
  group('a store that is done is looked at again until the migration is complete', () {
    test('what the old database lost and gained after a store was done is moved', () async {
      final m = await Moved.make(seedApp);
      await _dieAt(m, 'runs.save');
      expect((await _state(m.backend, 'sembast:chats'))['done'], isTrue);
      await m.edit((l) async {
        await l.put('chats', 'chat-3', _chat('chat-3', 'new'));
        await l.delete('chats', 'chat-1');
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['chats']!.outcome, StoreOutcome.migrated, reason: 'moved again, not skipped');
      expect(report['chats']!.removed, 1);
      expect(notesAbout(report, 'changed after it was moved'), isNotEmpty);
      expect((await m.call('chats.get', {'id': 'chat-3'}))['id'], 'chat-3');
      expect(await m.raw('chats.get', {'id': 'chat-1'}), isNull, reason: 'it is back no more');
      expect(await m.backend.messageRows('chat-1'), isEmpty);
      expect(await _text(m.backend), await _fresh(m));
    });

    test('a store that is done and is what it was is not moved again', () async {
      final m = await Moved.make(seedApp);
      await _dieAt(m, 'runs.save');
      final tap = TapBackend(m.backend);
      expectOk(await migrateFromSembast(legacy: m.db, backend: tap));
      expect(tap.ops.where((o) => o.startsWith('chats.') || o.startsWith('messages.')), isEmpty);
      expect(tap.ops.where((o) => o.startsWith('lessons.')), isEmpty);
    });

    test('a record of the store being moved that the old database lost goes too', () async {
      final m = await Moved.make((l) async {
        for (var i = 1; i <= 6; i++) {
          await l.put('chats', 'c$i', _chat('c$i', 'x'));
        }
      });
      const options = MigrationOptions(checkpointRecords: 1);
      final tap = TapBackend(m.backend)
        ..hook = (op, args, run, n) async {
          if (op == 'chats.put' && args['id'] == 'c5') throw Crash(n, false);
          return run();
        };
      await expectLater(
        migrateFromSembast(legacy: m.db, backend: tap, options: options),
        throwsA(isA<Crash>()),
      );
      expect((await _state(m.backend, 'sembast:chats'))['lastKey'], 's:c4');
      await m.edit((l) async {
        await l.delete('chats', 'c2');
        await l.put('chats', 'c7', _chat('c7', 'late'));
      });
      final report = await m.migrate(options: options);
      expectOk(report);
      final ids = [for (final h in await readAllPagesOf(m, 'chats.list')) h['id']]..sort();
      expect(ids, ['c1', 'c3', 'c4', 'c5', 'c6', 'c7']);
      expect(await m.backend.messageRows('c2'), isEmpty);
    });

    test('a session and a run the old database lost go too (the ports cannot list them)', () async {
      final m = await Moved.make(seedApp);
      await _dieAt(m, 'files.put');
      expect((await _state(m.backend, 'sembast:memory'))['done'], isTrue);
      expect((await _state(m.backend, 'sembast:runs'))['done'], isTrue);
      await m.edit((l) async {
        await l.delete('memory', 'chat-1');
        await l.delete('runs', 'run-1');
        await l.put('memory', 'chat-3', {
          'messages': [
            {'role': 'user', 'content': 'hi', 'ts': 1},
          ],
        });
        await l.put('runs', 'run-3', {
          'runId': 'run-3',
          'startedAt': 30,
          'status': 'executing',
          'goal': 'g',
          'sessionId': 'chat-3',
          'remaining': [
            {'id': 's1', 'description': 'One'},
          ],
        });
      });
      expectOk(await m.migrate());
      expect(await m.raw('runs.get', {'runId': 'run-1'}), isNull);
      expect((await m.call('runs.get', {'runId': 'run-3'}))['status'], 'executing');
      expect(await readAllPagesOf(m, 'session.read', {'sessionId': 'chat-1'}), isEmpty);
      expect(await readAllPagesOf(m, 'session.read', {'sessionId': 'chat-3'}), hasLength(1));
      expect(await _text(m.backend), await _fresh(m));
    });

    test('the snapshot of the last run is the one that is read, run after run', () async {
      final m = await Moved.make((l) async {
        for (var i = 1; i <= 5; i++) {
          await l.put('chats', 'c$i', _chat('c$i', 'x'));
        }
        await l.put('_main', 'settings', {'a': 1});
      });
      Future<void> die() => _dieAt(m, 'kv.put', when: (a) => a['ns'] == 'main');
      await die();
      await m.edit((l) => l.put('chats', 'c6', _chat('c6', 'only the second run knows it')));
      await die();
      expect(await m.raw('chats.get', {'id': 'c6'}), isNotNull);
      await m.edit((l) => l.delete('chats', 'c6'));
      expectOk(await m.migrate());
      expect(
        await m.raw('chats.get', {'id': 'c6'}),
        isNull,
        reason: 'the second snapshot named it',
      );
      expect(await _text(m.backend), await _fresh(m));
    });

    test('a record that changed (not lost) is written as it is now', () async {
      final m = await Moved.make(seedApp);
      await _dieAt(m, 'runs.save');
      await m.edit((l) async {
        await l.put('skills', 'notes', {'name': 'notes', 'description': 'new', 'content': 'x'});
      });
      expectOk(await m.migrate());
      expect(
        ((await m.call('lessons.get', {'id': 'notes'}))['json']!
            as Map<String, Object?>)['description'],
        'new',
      );
    });

    test(
      'a vector the old database lost goes too (the vectors port lists, and keeps what it is told)',
      () async {
        final m = await Moved.make(seedApp);
        await _dieAt(m, 'kv.put', when: (a) => a['ns'] == 'main');
        await m.edit((l) => l.delete('search_vectors', 'v:bbb'));
        final report = await m.migrate();
        expectOk(report);
        expect([for (final v in await readAllPagesOf(m, 'vectors.list')) v['textHash']], ['aaa']);
        expect(report['search_vectors']!.removed, 1);
        expect(await _text(m.backend), await _fresh(m));
      },
    );
  });

  group('a row nobody here wrote is never removed', () {
    test('it is left as it is, and told', () async {
      final m = await Moved.make(seedApp);
      await m.backend.call('chats.put', _put('ghost'));
      await m.backend.call('kv.put', {'ns': 'main', 'key': 'ghost', 'json': 1});
      await m.backend.call('lessons.put', {
        'id': 'ghost',
        'json': {'name': 'ghost'},
      });
      final report = await m.migrate();
      expectOk(report);
      for (final s in ['chats', '_main', 'skills']) {
        expect(report[s]!.removed, 0, reason: s);
      }
      expect(await m.raw('chats.get', {'id': 'ghost'}), isNotNull);
      expect(await m.raw('kv.get', {'ns': 'main', 'key': 'ghost'}), isNotNull);
      expect(await m.raw('lessons.get', {'id': 'ghost'}), isNotNull);
      expect(report['chats']!.rows['chats']!.others, 1);
      expect(report['_main']!.rows['kv:main']!.others, 1);
      expect(report['skills']!.rows['lessons']!.others, 1);
      expect(notesAbout(report, 'left as they are'), hasLength(3));
      expect(await isMigrationComplete(m.backend), isTrue, reason: 'no failure of the migration');
    });

    test('also when the old store changed and the rows it made are moved again', () async {
      final m = await Moved.make(seedApp);
      await _dieAt(m, 'runs.save');
      await m.backend.call('chats.put', _put('ghost'));
      await m.edit((l) async {
        await l.delete('chats', 'chat-1');
        await l.put('chats', 'chat-3', _chat('chat-3', 'new'));
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['chats']!.removed, 1, reason: 'chat-1: what the migration wrote for it');
      expect(await m.raw('chats.get', {'id': 'chat-1'}), isNull);
      expect(await m.raw('chats.get', {'id': 'ghost'}), isNotNull, reason: 'nobody here wrote it');
    });

    test('the rows of a port are counted apart from the records that were read back', () async {
      final m = await Moved.make(seedApp);
      final report = await m.migrate();
      expect(report['chats']!.rows['chats']!.expected, 2);
      expect(report['chats']!.rows['chats']!.found, 2);
      expect(report['chats']!.rows['chats']!.others, 0);
      expect(report['files']!.rows['files:workspace']!.expected, 2);
      expect(report['files']!.rows['files:workspace']!.found, 2);
      expect(report['skills']!.rows['lessons']!.found, 1);
      expect(report['search_vectors']!.rows['vectors']!.found, 2);
      expect(report['_main']!.rows['kv:main']!.found, 4);
    });

    test('a row that is missing is a mismatch: the count says it', () async {
      final m = await Moved.make(seedApp);
      // The store loses a row after it was read back, and before the rows are counted.
      final tap = TapBackend(m.backend)
        ..hook = (op, args, run, n) async {
          if (op == 'chats.list') await m.backend.call('chats.delete', {'id': 'chat-2'});
          return run();
        };
      Object? thrown;
      try {
        await migrateFromSembast(legacy: m.db, backend: tap);
      } on MigrationMismatch catch (e) {
        thrown = e;
      }
      final chats = (thrown! as MigrationMismatch).report['chats']!;
      expect(chats.sourceCount, chats.targetCount, reason: 'every record read back as it was');
      expect(chats.sourceHash, chats.targetHash);
      expect(chats.rows['chats']!.expected, 2);
      expect(chats.rows['chats']!.found, 1);
      expect(chats.reconciled, isFalse);
      expect((await _state(m.backend, 'sembast:chats'))['done'], isNot(true));
    });
  });

  group('once it is complete, nothing is moved again', () {
    test('an old database that changed since is told, and the new store is left alone', () async {
      final m = await Moved.make(seedApp);
      expectOk(await m.migrate());
      final before = await _text(m.backend);
      expect((await migrationStatus(m.backend, legacyPath: m.legacy.path)).legacyChanged, isFalse);
      await m.edit((l) async {
        await l.put('chats', 'chat-9', _chat('chat-9', 'the app, after the move'));
        await l.delete('chats', 'chat-1');
      });
      final tap = TapBackend(m.backend);
      final report = await migrateFromSembast(legacy: m.db, backend: tap);
      expect(report.legacyChanged, isTrue);
      expect(report.legacyNote, contains('changed after the migration was completed'));
      expect(report.notes, contains(report.legacyNote));
      expect(report.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
      expect(tap.ops.every((o) => o == 'importState.get'), isTrue, reason: 'nothing written');
      expect(await _text(m.backend), before);
      expect(await m.raw('chats.get', {'id': 'chat-9'}), isNull);
      expect((await m.call('chats.get', {'id': 'chat-1'}))['id'], 'chat-1');
    });

    test('the status says the same without moving anything', () async {
      final m = await Moved.make(seedApp);
      final none = await migrationStatus(m.backend, legacyPath: m.legacy.path);
      expect(none.complete, isFalse);
      expect(none.legacyChanged, isFalse);
      await m.migrate();
      expect((await migrationStatus(m.backend)).complete, isTrue);
      expect((await migrationStatus(m.backend, legacyPath: m.legacy.path)).legacyChanged, isFalse);
      await m.edit((l) => l.put('files', 'workspace:/x.txt', {'path': '/x.txt', 'content': 'x'}));
      final status = await migrationStatus(m.backend, legacyPath: m.legacy.path);
      expect(status.complete, isTrue);
      expect(status.legacyChanged, isTrue);
      expect(status.note, isNotNull);
      expect(await m.raw('files.get', {'ns': 'workspace', 'path': '/x.txt'}), isNull);
    });

    test('a file that was only touched (opened for writing, compacted) is not a change', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final size = File(m.legacy.path).statSync();
      await m.edit((l) async {}); // opened and closed for writing: the file may be rewritten
      // Whatever the file's size and time say now (a copy, a backup restored), what it holds is
      // what was moved: the content decides.
      File(m.legacy.path).setLastModifiedSync(DateTime.now().add(const Duration(hours: 1)));
      final status = await migrationStatus(m.backend, legacyPath: m.legacy.path);
      expect(status.legacyChanged, isFalse, reason: 'the content is what was moved ($size)');
      final report = await m.migrate();
      expect(report.legacyChanged, isFalse);
    });

    test(
      'a file that changed after it was opened is told, though its size and time match',
      () async {
        final m = await Moved.make(seedApp);
        // Another window writes to the old database after the migration opened it, before it ends.
        await m.legacy.reopenWriter();
        await m.legacy.put('chats', 'chat-9', _chat('chat-9', 'written after it was opened'));
        await m.legacy.closeWriter();
        expectOk(await m.migrate());
        expect(await m.raw('chats.get', {'id': 'chat-9'}), isNull, reason: 'it moved what it read');
        final marker = await _state(m.backend, 'sembast:@complete');
        expect(marker['lastKey'], isNot(contains('size')), reason: 'not a file it can vouch for');
        expect(marker['lastKey'], contains('fingerprint'));
        final status = await migrationStatus(m.backend, legacyPath: m.legacy.path);
        expect(status.legacyChanged, isTrue, reason: 'the content is compared, and differs');
      },
    );

    test('a file touched while it was moved has no time kept, either', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend)
        ..hook = (op, args, run, n) async {
          if (n == 3) {
            File(m.legacy.path).setLastModifiedSync(DateTime.now().add(const Duration(hours: 2)));
          }
          return run();
        };
      expectOk(await migrateFromSembast(legacy: m.db, backend: tap));
      final marker = await _state(m.backend, 'sembast:@complete');
      expect(marker['lastKey'], isNot(contains('modified')));
      expect((await migrationStatus(m.backend, legacyPath: m.legacy.path)).legacyChanged, isFalse);
    });

    test(
      'a database the host opened itself has no size or time kept: the content decides',
      () async {
        final m = await Moved.make(seedApp);
        final theirs = await databaseFactoryIo.openDatabase(
          m.legacy.path,
          mode: DatabaseMode.readOnly,
        );
        addTearDown(theirs.close);
        expectOk(await migrateFromSembast(legacy: theirs, backend: m.backend));
        final marker = await _state(m.backend, 'sembast:@complete');
        expect(marker['lastKey'], isNot(contains('size')));
        expect(
          (await migrationStatus(m.backend, legacyPath: m.legacy.path)).legacyChanged,
          isFalse,
        );
      },
    );

    test('a file that is gone is no change to report', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final status = await migrationStatus(m.backend, legacyPath: '${m.legacy.path}.gone');
      expect(status.complete, isTrue);
      expect(status.legacyChanged, isFalse);
    });

    test(
      'the complete marker keeps the old database fingerprint, the file size and its time',
      () async {
        final m = await Moved.make(seedApp);
        await m.migrate();
        final marker = await _state(m.backend, 'sembast:@complete');
        expect(marker['done'], isTrue);
        expect(
          marker['lastKey'],
          allOf(contains('fingerprint'), contains('size'), contains('modified')),
        );
      },
    );
  });

  group('nothing to move (markMigrationComplete)', () {
    test('a fresh install is marked once, and one flag says it', () async {
      final m = await Moved.make((l) async {});
      expect(await isMigrationComplete(m.backend), isFalse);
      expect(await markMigrationComplete(m.backend), isTrue);
      expect(await isMigrationComplete(m.backend), isTrue);
      expect(await markMigrationComplete(m.backend), isFalse, reason: 'already complete');
      final status = await migrationStatus(m.backend, legacyPath: m.legacy.path);
      expect(status.complete, isTrue);
      expect(status.legacyChanged, isFalse);
      final report = await m.migrate();
      expect(report.legacyChanged, isFalse);
    });

    test('an old database that turns up afterwards is told, never moved', () async {
      final m = await Moved.make((l) async {});
      await markMigrationComplete(m.backend);
      // The live stores have been written since.
      await m.backend.call('chats.put', _put('live'));
      final before = await _text(m.backend);
      await m.edit((l) => seedApp(l));
      final tap = TapBackend(m.backend);
      final report = await migrateFromSembast(legacy: m.db, backend: tap);
      expect(report.legacyChanged, isTrue);
      expect(report.legacyNote, contains('no old database to move'));
      expect(tap.ops.every((o) => o == 'importState.get'), isTrue);
      expect(await _text(m.backend), before);
      expect((await migrationStatus(m.backend, legacyPath: m.legacy.path)).legacyChanged, isTrue);
    });

    test('a file that was never there is no change', () async {
      final m = await Moved.make((l) async {});
      await markMigrationComplete(m.backend);
      final status = await migrationStatus(m.backend, legacyPath: '${m.legacy.path}.none');
      expect(status.complete, isTrue);
      expect(status.legacyChanged, isFalse);
      expect(status.note, isNull);
    });

    test('it does not mark over a migration that is under way, and writes nothing then', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final tap = TapBackend(m.backend);
      expect(await markMigrationComplete(tap), isFalse);
      expect(tap.ops.where((o) => o == 'importState.set'), isEmpty);
    });
  });

  group('another run finished while this one was at it: this one stops and writes no more', () {
    for (final whole in [false, true]) {
      test(whole ? 'the migration was completed' : 'the store was finished', () async {
        final m = await Moved.make((l) async {
          for (var i = 1; i <= 9; i++) {
            await l.put('chats', 'c$i', _chat('c$i', 'x'));
          }
        });
        const options = MigrationOptions(checkpointRecords: 2);
        final tap = TapBackend(m.backend);
        var stopped = -1;
        tap.hook = (op, args, run, n) async {
          if (stopped < 0 && op == 'chats.put' && args['id'] == 'c3') {
            // Another run, a moment ago: it finished the store, or all of it.
            stopped = n;
            await m.backend.call('importState.set', {
              'store': 'sembast:chats',
              'lastKey': 's:c9',
              'done': true,
            });
            if (whole) {
              await m.backend.call('importState.set', {
                'store': 'sembast:@complete',
                'lastKey': null,
                'done': true,
              });
            }
          }
          return run();
        };
        final report = await migrateFromSembast(legacy: m.db, backend: tap, options: options);
        expect(stopped, greaterThan(0));
        // The record it was at, and the one of the same batch: no more.
        final puts = [for (final a in tap.argsOf('chats.put')) a['id']];
        expect(puts, ['c1', 'c2', 'c3', 'c4'], reason: 'it stopped at the checkpoint');
        expect(report.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
        expect(report.stores.first.notes.single, contains('another migration'));
        // Nothing of this run's after the other's marks: the places are the other run's.
        final state = await _state(m.backend, 'sembast:chats');
        expect(state['lastKey'], 's:c9');
        expect(state['done'], isTrue);
        if (!whole) {
          expect(
            await isMigrationComplete(m.backend),
            isFalse,
            reason: 'this run did not complete it',
          );
        } else {
          expect((await _state(m.backend, 'sembast:@complete'))['lastKey'], isNull);
        }
      });
    }

    test(
      'the migration was completed as this run finished a store: no further store is moved',
      () async {
        final m = await Moved.make(seedApp);
        final tap = TapBackend(m.backend);
        tap.hook = (op, args, run, n) async {
          final answer = await run();
          if (op == 'importState.set' && args['store'] == 'sembast:chats' && args['done'] == true) {
            await m.backend.call('importState.set', {
              'store': 'sembast:@complete',
              'lastKey': null,
              'done': true,
            });
          }
          return answer;
        };
        final report = await migrateFromSembast(legacy: m.db, backend: tap);
        expect(report['chats']!.outcome, StoreOutcome.migrated);
        expect(
          report.stores.skip(1).every((s) => s.outcome == StoreOutcome.alreadyDone),
          isTrue,
          reason: 'the stores after it are the other run\'s',
        );
        expect(tap.ops.where((o) => o.startsWith('session.') || o.startsWith('lessons.')), isEmpty);
        expect(await m.raw('importState.get', {'store': 'sembast:memory'}), isNull);
        expect(
          tap.argsOf('importState.get').where((a) => a['store'] == 'sembast:memory'),
          isEmpty,
          reason: 'it did not even look at the next store',
        );
      },
    );

    test('while it removes the rows an earlier run wrote, it looks every few of them', () async {
      final m = await Moved.make((l) async {
        for (var i = 1; i <= 12; i++) {
          await l.put('chats', 'c${i.toString().padLeft(2, '0')}', _chat('c$i', 'x'));
        }
        await l.put('_main', 'settings', {'a': 1});
      });
      const options = MigrationOptions(checkpointRecords: 3);
      await _dieAt(m, 'kv.put', options: options, when: (a) => a['ns'] == 'main');
      await m.edit((l) async {
        for (var i = 1; i <= 10; i++) {
          await l.delete('chats', 'c${i.toString().padLeft(2, '0')}');
        }
        await l.put('chats', 'c13', _chat('c13', 'late'));
      });
      final tap = TapBackend(m.backend);
      var deletes = 0;
      tap.hook = (op, args, run, n) async {
        final answer = await run();
        if (op == 'chats.delete' && ++deletes == 4) {
          // Another run completes the migration, now.
          await m.backend.call('importState.set', {
            'store': 'sembast:@complete',
            'lastKey': null,
            'done': true,
          });
        }
        return answer;
      };
      final report = await migrateFromSembast(legacy: m.db, backend: tap, options: options);
      expect(
        tap.argsOf('chats.delete'),
        hasLength(6),
        reason: 'the fourth, and the two before it looks again (every 3): not all ten',
      );
      expect(report.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
      expect(tap.ops.where((o) => o == 'chats.put'), isEmpty, reason: 'it wrote nothing more');
    });

    test(
      'a migration that was completed under a run that goes on to the end does not write the mark',
      () async {
        final m = await Moved.make((l) async {
          await l.put('extra', 'a', 1);
        });
        final tap = TapBackend(m.backend);
        tap.hook = (op, args, run, n) async {
          if (op == 'importState.set' && args['store'] == 'sembast:extra' && args['done'] == true) {
            await m.backend.call('importState.set', {
              'store': 'sembast:@complete',
              'lastKey': null,
              'done': true,
            });
          }
          return run();
        };
        await migrateFromSembast(legacy: m.db, backend: tap);
        expect((await _state(m.backend, 'sembast:@complete'))['lastKey'], isNull);
      },
    );
  });
}

Future<List<Json>> readAllPagesOf(Moved m, String op, [Map<String, Object?>? args]) async {
  final page = answerObject(await m.backend.call(op, {...?args, 'limit': 500}));
  return [for (final x in (page?['items'] as List?) ?? const []) answerObject(x)!];
}
