// The migration can be cut short at any point and picked up again, and running it again changes
// nothing: the progress is saved in the new store (`importState`), every write replaces by id, and
// what is moved is read back and compared before a store is called done.

import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show Json;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/port_util.dart' show answerObject;
import 'package:flutter_test/flutter_test.dart';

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

Future<Json> _state(SqliteBackend b, String store) async =>
    answerObject(await b.call('importState.get', {'store': store})) ?? <String, Object?>{};

void main() {
  group('the progress is saved, and a migration that is done is done', () {
    test('a store is marked done when it is moved, with the last key it moved', () async {
      final m = await Moved.make(seedApp);
      expect(await isMigrationComplete(m.backend), isFalse);
      expect(await m.raw('importState.get', {'store': 'sembast:chats'}), isNull);
      await m.migrate();
      expect(await _state(m.backend, 'sembast:chats'), {
        'store': 'sembast:chats',
        'lastKey': 's:chat-2',
        'done': true,
      });
      expect(await _state(m.backend, 'sembast:_main'), {
        'store': 'sembast:_main',
        'lastKey': 's:settings',
        'done': true,
      });
      expect(await isMigrationComplete(m.backend), isTrue);
    });

    test('running it again does nothing: it asks once and answers', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final tap = TapBackend(m.backend);
      final again = await migrateFromSembast(legacy: m.db, backend: tap);
      expect(tap.ops, ['importState.get']);
      expect(again.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
      expect(again.stores.length, 11);
      expect(again.ok, isTrue);
    });

    test('what the app changed after the move is not moved over by a second run', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      await m.backend.call('chats.rename', {'id': 'chat-1', 'title': 'Renamed since'});
      await m.backend.call('kv.put', {
        'ns': 'main',
        'key': 'settings',
        'json': {'theme': 'light'},
      });
      final before = await _text(m.backend);
      await m.migrate();
      expect(await _text(m.backend), before);
      expect((await m.call('chats.get', {'id': 'chat-1'}))['title'], 'Renamed since');
    });

    test('a store whose place is forgotten is moved again, and comes out the same', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final before = await _text(m.backend);
      for (final name in [...stateNames, 'sembast:@complete']) {
        await m.backend.call('importState.set', {'store': name, 'lastKey': null, 'done': false});
      }
      final report = await m.migrate();
      expectOk(report);
      expect(report.stores.every((s) => s.outcome == StoreOutcome.migrated), isTrue);
      // The same data. (The places are saved again: the dump's `states` are the same too.)
      expect(await _text(m.backend), before);
    });

    test('a second old database has places of its own (`source`)', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final other = await m.migrate(options: const MigrationOptions(source: 'other'));
      expect(other.stores.every((s) => s.outcome == StoreOutcome.migrated), isTrue);
      expect((await _state(m.backend, 'other:chats'))['done'], isTrue);
    });

    test('progress is told: each record moved, of how many', () async {
      final m = await Moved.make(seedApp);
      final seen = <String>[];
      await m.migrate(
        options: MigrationOptions(
          onProgress: (p) {
            if (p.store == 'chats') seen.add('${p.done}/${p.total}');
          },
        ),
      );
      expect(seen, ['1/2', '2/2']);
    });
  });

  group('cut short and picked up again', () {
    test('a run goes on from the key it saved, not from the start', () async {
      final m = await Moved.make((l) async {
        for (var i = 1; i <= 6; i++) {
          await l.put('chats', 'c$i', {
            'id': 'c$i',
            'messages': [
              {'id': 'm', 'content': 'x'},
            ],
          });
        }
      });
      final tap = TapBackend(m.backend);
      tap.hook = (op, args, run, number) async {
        if (op == 'chats.put' && args['id'] == 'c4') throw Crash(number, false);
        return run();
      };
      const options = MigrationOptions(checkpointRecords: 1);
      await expectLater(
        migrateFromSembast(legacy: m.db, backend: tap, options: options),
        throwsA(isA<Crash>()),
      );
      expect(await _state(m.backend, 'sembast:chats'), {
        'store': 'sembast:chats',
        'lastKey': 's:c3',
        'done': false,
      });
      final again = TapBackend(m.backend);
      final report = await migrateFromSembast(legacy: m.db, backend: again, options: options);
      expectOk(report);
      expect([for (final a in again.argsOf('chats.put')) a['id']], ['c4', 'c5', 'c6']);
      expect([for (final h in await readHeaders(m)) h], ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    });

    test('a store that was done is not touched by the run that follows', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend);
      tap.hook = (op, args, run, number) async {
        if (op == 'session.replace') throw Crash(number, false);
        return run();
      };
      await expectLater(migrateFromSembast(legacy: m.db, backend: tap), throwsA(isA<Crash>()));
      expect((await _state(m.backend, 'sembast:chats'))['done'], isTrue);
      expect((await _state(m.backend, 'sembast:memory'))['done'], isNot(true));
      final again = TapBackend(m.backend);
      expectOk(await migrateFromSembast(legacy: m.db, backend: again));
      // Not written, and not read back either: what the app changed in a store that was done
      // since is not a record to move again.
      expect(
        again.ops.where((o) => o.startsWith('chats.') || o.startsWith('messages.')),
        isEmpty,
        reason: 'the chats were done',
      );
      expect(again.ops, contains('session.replace'));
    });

    test('number keys resume too: the place says what kind of key it is', () async {
      final m = await Moved.make((l) async {
        await l.put('extra', 'a', 1);
        await l.put('extra', 'b', 2);
        await l.put('extra', 1, 3);
        await l.put('extra', 2, 4);
        await l.put('extra', 3, 5);
      });
      final tap = TapBackend(m.backend);
      tap.hook = (op, args, run, number) async {
        if (op == 'kv.put' && args['key'] == 'value:i:2') throw Crash(number, false);
        return run();
      };
      const options = MigrationOptions(checkpointRecords: 1);
      await expectLater(
        migrateFromSembast(legacy: m.db, backend: tap, options: options),
        throwsA(isA<Crash>()),
      );
      expect((await _state(m.backend, 'sembast:extra'))['lastKey'], 'i:1');
      final again = TapBackend(m.backend);
      expectOk(await migrateFromSembast(legacy: m.db, backend: again, options: options));
      expect([for (final a in again.argsOf('kv.put')) a['key']], ['value:i:2', 'value:i:3']);
    });

    test('the place is saved by size too: a few big records are not all repeated', () async {
      final m = await Moved.make((l) async {
        for (var i = 1; i <= 4; i++) {
          await l.put('chats', 'c$i', {
            'id': 'c$i',
            'messages': [
              {'id': 'm', 'content': 'x' * 300000},
            ],
          });
        }
      });
      final tap = TapBackend(m.backend);
      await migrateFromSembast(
        legacy: m.db,
        backend: tap,
        options: const MigrationOptions(checkpointRecords: 1000, checkpointBytes: 200000),
      );
      final saves = [
        for (final a in tap.argsOf('importState.set'))
          if (a['store'] == 'sembast:chats' && a['done'] == false) a['lastKey'],
      ];
      expect(saves, ['s:c1', 's:c2', 's:c3', 's:c4']);
    });

    test('the place is saved by count: not after every record', () async {
      final m = await Moved.make((l) async {
        for (var i = 1; i <= 7; i++) {
          await l.put('extra', 'k$i', i);
        }
      });
      final tap = TapBackend(m.backend);
      await migrateFromSembast(
        legacy: m.db,
        backend: tap,
        options: const MigrationOptions(checkpointRecords: 3),
      );
      final saves = [
        for (final a in tap.argsOf('importState.set'))
          if (a['store'] == 'sembast:extra' && a['done'] == false) a['lastKey'],
      ];
      // Every three records, and what is left when the store is through.
      expect(saves, ['s:k3', 's:k6', 's:k7']);
    });

    for (final checkpoint in [1, 25]) {
      test('cut at every call, before or after it is made (checkpoint every $checkpoint): '
          'the next run ends with the store a run that was not cut gives', () async {
        final m = await Moved.make(seedApp);
        final options = MigrationOptions(checkpointRecords: checkpoint);
        // The run that is not cut.
        final clean = SqliteBackend.open();
        addTearDown(clean.dispose);
        final counted = TapBackend(clean);
        expectOk(await migrateFromSembast(legacy: m.db, backend: counted, options: options));
        final reference = await _text(clean);
        final total = counted.calls;
        expect(total, greaterThan(60), reason: 'the fixture has something of every store');

        for (var n = 1; n <= total; n++) {
          for (final after in [false, true]) {
            final dir = Directory.systemTemp.createTempSync('agent-flutter-crash-');
            addTearDown(() => dir.deleteSync(recursive: true));
            final first = SqliteBackend.open(dir: dir);
            final tap = TapBackend(first)..crashAt(n, after: after);
            await expectLater(
              migrateFromSembast(legacy: m.db, backend: tap, options: options),
              throwsA(isA<Crash>()),
              reason: 'call $n (${after ? 'after' : 'before'})',
            );
            await first.close();
            final second = SqliteBackend.open(dir: dir);
            final report = await migrateFromSembast(
              legacy: m.db,
              backend: second,
              options: options,
            );
            expect(
              report.ok,
              isTrue,
              reason: 'resumed after call $n (${after ? 'after' : 'before'})',
            );
            // What was saved is what was written: the check found nothing to write again, so it
            // is the resume that did the work, not the repair after it.
            for (final s in report.stores) {
              expect(
                s.rewritten,
                0,
                reason: '${s.store}, resumed after call $n (${after ? 'after' : 'before'})',
              );
            }
            expect(
              await _text(second),
              reference,
              reason: 'resumed after call $n (${after ? 'after' : 'before'})',
            );
            await second.close();
          }
        }
      });
    }
  });

  group('what is moved is read back and compared', () {
    test('a write that was lost is found, written again, and the store is done', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend);
      var lost = false;
      tap.hook = (op, args, run, number) async {
        if (!lost && op == 'messages.put' && args['msgId'] == 'msg-1') {
          lost = true;
          // Answers as if it was written.
          return {'changeSeq': 1, 'updatedAt': 1};
        }
        return run();
      };
      final report = await migrateFromSembast(legacy: m.db, backend: tap);
      expectOk(report);
      expect(lost, isTrue);
      expect(report['chats']!.rewritten, 1, reason: 'the chat that lost a message');
      expect(
        report.stores.where((s) => s.store != 'chats').map((s) => s.rewritten),
        everyElement(0),
      );
      expect(
        tap.argsOf('messages.put').where((a) => a['msgId'] == 'msg-1' && a['chatId'] == 'chat-1'),
        hasLength(2),
        reason: 'once lost, once again',
      );
      expect((await m.backend.messageRows('chat-1')).length, 2);
    });

    test('vectors lost in a batch are found and written again, and counted', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend);
      var lost = 0;
      tap.hook = (op, args, run, number) async {
        if (lost == 0 && op == 'vectors.put') {
          lost++;
          return {'changeSeq': 1, 'updatedAt': 1};
        }
        return run();
      };
      final report = await migrateFromSembast(legacy: m.db, backend: tap);
      expectOk(report);
      expect(lost, 1);
      expect(report['search_vectors']!.rewritten, 2);
      expect(tap.argsOf('vectors.put'), hasLength(2), reason: 'once lost, once again');
    });

    test('the rewrite is watched like the move: another run that finished stops it', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend);
      var lostOnce = false;
      var reads = 0;
      tap.hook = (op, args, run, number) async {
        if (!lostOnce && op == 'messages.put' && args['msgId'] == 'msg-1') {
          lostOnce = true;
          return {'changeSeq': 1, 'updatedAt': 1};
        }
        // The check reads the chats back: before the first read, another run finishes the store.
        if (op == 'chats.get' && reads++ == 0) {
          await m.backend.call('importState.set', {
            'store': 'sembast:chats',
            'lastKey': 's:chat-2',
            'done': true,
          });
        }
        return run();
      };
      final report = await migrateFromSembast(legacy: m.db, backend: tap);
      expect(lostOnce, isTrue);
      expect(tap.argsOf('chats.put').map((a) => a['id']), [
        'chat-1',
        'chat-2',
      ], reason: 'no record is written again by a run that is no longer the one moving the store');
      expect(report.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
    });

    test('a store that does not read back as it was is not done, and the move stops', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend);
      tap.hook = (op, args, run, number) async {
        final answer = await run();
        if (op == 'chats.get' && args['id'] == 'chat-1' && answer is Map) {
          // The store answers another title however many times it is written.
          return {...answer, 'title': 'Not what was written'};
        }
        return answer;
      };
      Object? thrown;
      try {
        await migrateFromSembast(legacy: m.db, backend: tap);
      } on MigrationMismatch catch (e) {
        thrown = e;
      }
      expect(thrown, isA<MigrationMismatch>());
      final report = (thrown! as MigrationMismatch).report;
      final chats = report['chats']!;
      expect(chats.reconciled, isFalse);
      expect(chats.sourceCount, 2);
      expect(chats.targetCount, 1);
      expect(chats.sourceHash, isNot(chats.targetHash));
      expect(report.ok, isFalse);
      expect((await _state(m.backend, 'sembast:chats'))['done'], isNot(true));
      expect(
        await m.raw('importState.get', {'store': 'sembast:memory'}),
        isNull,
        reason: 'nothing after it was started',
      );
      expect(await isMigrationComplete(m.backend), isFalse);
      // The next start checks it again (and, the store telling the truth now, finishes).
      expectOk(await m.migrate());
      expect(await isMigrationComplete(m.backend), isTrue);
    });

    test('the check counts: a record the store lost altogether shows in the count', () async {
      final m = await Moved.make((l) async {
        await l.put('skills', 'a', {'name': 'a'});
        await l.put('skills', 'b', {'name': 'b'});
      });
      final tap = TapBackend(m.backend);
      tap.hook = (op, args, run, number) async {
        if (op == 'lessons.get' && args['id'] == 'b') return null;
        return run();
      };
      Object? thrown;
      try {
        await migrateFromSembast(legacy: m.db, backend: tap);
      } on MigrationMismatch catch (e) {
        thrown = e;
      }
      final s = (thrown! as MigrationMismatch).report['skills']!;
      expect(s.sourceCount, 2);
      expect(s.targetCount, 1);
      expect(s.records, 2);
    });
  });
}

Future<List<String>> readHeaders(Moved m) async =>
    [for (final h in await readAllPagesOf(m, 'chats.list')) h['id']! as String]..sort();

Future<List<Json>> readAllPagesOf(Moved m, String op) async {
  final page = answerObject(await m.backend.call(op, {'limit': 500}));
  return [for (final x in page!['items']! as List) answerObject(x)!];
}
