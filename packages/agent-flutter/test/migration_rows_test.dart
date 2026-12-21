// What the migration removes from the new store, and what it never does: it removes a row only when
// IT wrote it for a record the old database has lost since - never one the app wrote, never one it
// does not know. And what it keeps in the new store (the store names, the snapshot) holds up to a
// run that dies in the middle of writing it, and can be started over (`resetMigration`).

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show Json;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/migration/item.dart' show carryKey;
import 'package:dudko_agent_flutter/src/store/port_util.dart' show answerObject;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/legacy_db.dart';
import 'helpers/migration_fixture.dart';
import 'helpers/sqlite_backend.dart';
import 'helpers/tap_backend.dart';

String _vec(int n) => base64Encode([0, 0, 128, 63, 0, 0, 0, n]);

/// One record of every store that has a port of its own, named after [p], and one vector.
Future<void> _seed(LegacyDb l, String p) async {
  await l.put('chats', '$p-chat', {
    'id': '$p-chat',
    'title': 'Chat $p',
    'createdAt': 1,
    'updatedAt': 2,
    'messages': [
      {'id': 'msg-0', 'role': 'user', 'content': 'hello $p'},
    ],
  });
  await l.put('memory', '$p-chat', {
    'messages': [
      {'role': 'user', 'content': 'hello $p', 'ts': 1},
    ],
  });
  await l.put('skills', '$p-lesson', {'name': '$p-lesson', 'description': 'd', 'content': 'c'});
  await l.put('runs', '$p-run', {
    'runId': '$p-run',
    'startedAt': 10,
    'status': 'executing',
    'goal': 'g',
    'sessionId': '$p-chat',
    'remaining': [
      {'id': 's1', 'description': 'One'},
    ],
  });
  await l.put('files', 'workspace:/$p.txt', {
    'path': '/$p.txt',
    'content': 'a note of $p',
    'encoding': 'utf8',
    'mimeType': 'text/plain',
    'size': 6,
    'updatedAt': 5,
  });
  await l.put('user_skills', '$p-skill', {'name': '$p-skill', 'description': 'd', 'content': 'c'});
  await l.put('memory_facts', '$p-fact', {'id': '$p-fact', 'text': 'fact of $p', 'at': 5});
  await l.put('model_listings', '$p-listing', {
    'provider': p,
    'at': 7,
    'models': ['a'],
  });
  await l.put('search_vectors', 'model', 'embed-1');
  await l.put('search_vectors', 'v:$p-vec', _vec(64));
  await l.put('_main', '$p-setting', {'of': p});
  await l.put('extra', '$p-extra', {'x': 1});
}

/// Which rows of [p] the new store has, port by port.
Future<Map<String, bool>> _has(Moved m, String p) async {
  Future<bool> there(String op, Map<String, Object?> args) async => await m.raw(op, args) != null;
  final vectors = [for (final v in await _pages(m, 'vectors.list')) v['textHash']];
  return {
    'chat': await there('chats.get', {'id': '$p-chat'}),
    'session': (await _pages(m, 'session.read', {'sessionId': '$p-chat'})).isNotEmpty,
    'lesson': await there('lessons.get', {'id': '$p-lesson'}),
    'run': await there('runs.get', {'runId': '$p-run'}),
    'file': await there('files.get', {'ns': 'workspace', 'path': '/$p.txt'}),
    'skill': await there('skills.get', {'id': '$p-skill'}),
    'fact': await there('memory.get', {'id': '$p-fact'}),
    'listing': await there('kv.get', {'ns': 'model_listings', 'key': '$p-listing'}),
    'vector': vectors.contains('$p-vec'),
    'setting': await there('kv.get', {'ns': 'main', 'key': '$p-setting'}),
    'extra': await there('kv.get', {'ns': 'sembast.extra', 'key': carryKey('$p-extra')}),
  };
}

Map<String, bool> _all(bool v) => {
  for (final k in [
    'chat',
    'session',
    'lesson',
    'run',
    'file',
    'skill',
    'fact',
    'listing',
    'vector',
    'setting',
    'extra',
  ])
    k: v,
};

Future<List<Json>> _pages(Moved m, String op, [Map<String, Object?>? args]) async {
  final page = answerObject(await m.backend.call(op, {...?args, 'limit': 500}));
  return [for (final x in (page?['items'] as List?) ?? const []) answerObject(x)!];
}

/// What the app wrote to the new store after the first old database was moved.
Future<void> _appWrites(Moved m) async {
  await m.backend.call('chats.put', {
    'id': 'app-chat',
    'title': 'Not from an old database',
    'createdAt': 1,
    'contentAt': 1,
  });
  await m.backend.call('lessons.put', {
    'id': 'app-lesson',
    'json': {'name': 'app-lesson'},
  });
  await m.backend.call('memory.put', {
    'id': 'app-fact',
    'json': {'text': 'the app learnt it'},
  });
  await m.backend.call('kv.put', {'ns': 'main', 'key': 'app-setting', 'json': 1});
  await m.backend.call('vectors.put', {
    'model': 'embed-1',
    'items': [
      {'textHash': 'app-vec', 'dim': 2, 'vec': _vec(64)},
    ],
  });
}

Future<Map<String, bool>> _appHas(Moved m) async => {
  'chat': await m.raw('chats.get', {'id': 'app-chat'}) != null,
  'lesson': await m.raw('lessons.get', {'id': 'app-lesson'}) != null,
  'fact': await m.raw('memory.get', {'id': 'app-fact'}) != null,
  'setting': await m.raw('kv.get', {'ns': 'main', 'key': 'app-setting'}) != null,
  'vector': [for (final v in await _pages(m, 'vectors.list')) v['textHash']].contains('app-vec'),
};

Future<void> _dieAt(
  Moved m,
  String op, {
  MigrationOptions options = const MigrationOptions(),
  bool Function(Map<String, Object?> args)? when,
}) async {
  final tap = TapBackend(m.backend)
    ..hook = (o, args, run, n) async {
      if (o == op && (when == null || when(args))) throw Crash(n, false);
      return run();
    };
  await expectLater(
    migrateFromSembast(legacy: m.db, backend: tap, options: options),
    throwsA(isA<Crash>()),
  );
}

void main() {
  group('a row nobody wrote is never removed, and the app\'s own rows are among them', () {
    test('a record the old database loses before it is complete takes its own rows only', () async {
      final m = await Moved.make((l) => _seed(l, 'b'));
      // Cut short once everything but the main store is moved.
      await _dieAt(m, 'kv.put', when: (x) => x['ns'] == 'main');
      // The app writes to the new store too early (what the rule forbids): its rows are not the
      // migration's, and stay.
      await _appWrites(m);
      await m.edit((l) async {
        await l.delete('chats', 'b-chat');
        await l.delete('memory', 'b-chat');
        await l.delete('skills', 'b-lesson');
        await l.delete('runs', 'b-run');
        await l.delete('files', 'workspace:/b.txt');
        await l.delete('user_skills', 'b-skill');
        await l.delete('memory_facts', 'b-fact');
        await l.delete('model_listings', 'b-listing');
        await l.delete('search_vectors', 'v:b-vec');
        await l.delete('extra', 'b-extra');
      });
      final report = await m.migrate();
      expectOk(report);
      expect(await _has(m, 'b'), {
        ..._all(false),
        'setting': true,
      }, reason: 'what the old database lost is gone: all of it, and only that');
      expect(await _appHas(m), {
        'chat': true,
        'lesson': true,
        'fact': true,
        'setting': true,
        'vector': true,
      });
      for (final store in ['chats', 'memory', 'skills', 'runs', 'files', 'search_vectors']) {
        expect(report[store]!.removed, greaterThan(0), reason: store);
      }
      expect(report['_main']!.rows['kv:main']!.others, 1, reason: 'the app\'s setting is told');
      expect(notesAbout(report, 'left as they are'), isNotEmpty);
    });

    test(
      'the rows of the app are told and not a mismatch, and nothing is removed for them',
      () async {
        final m = await Moved.make((l) => _seed(l, 'a'));
        await _dieAt(m, 'kv.put', when: (x) => x['ns'] == 'main');
        await _appWrites(m);
        final report = await m.migrate();
        expectOk(report);
        for (final s in report.stores) {
          expect(s.removed, 0, reason: s.store);
        }
        expect(await _has(m, 'a'), _all(true));
        expect((await _appHas(m)).values, everyElement(isTrue));
        expect(await isMigrationComplete(m.backend), isTrue);
      },
    );
  });

  group('what the migration keeps in the new store is whole when it dies writing it', () {
    Future<Moved> chats(int n) => Moved.make((l) async {
      await l.putAll('chats', {
        for (var i = 0; i < n; i++)
          'c${i.toString().padLeft(3, '0')}': {
            'id': 'c${i.toString().padLeft(3, '0')}',
            'title': 'Chat $i',
            'createdAt': 1,
            'updatedAt': 2,
            'messages': [
              {'id': 'msg-0', 'role': 'user', 'content': 'x'},
            ],
          },
      });
      await l.put('_main', 'settings', {'a': 1});
    });

    test('a run that dies in the middle of a snapshot leaves the last whole one', () async {
      final m = await chats(700);
      await _dieAt(m, 'kv.put', when: (x) => x['ns'] == 'main');
      // A record is added in front of the others: every row after it moves one place on.
      await m.edit((l) async {
        await l.put('chats', 'c000a', {
          'id': 'c000a',
          'title': 'In front',
          'createdAt': 1,
          'updatedAt': 2,
          'messages': [
            {'id': 'msg-0', 'role': 'user', 'content': 'x'},
          ],
        });
      });
      // The second run dies after the first part of its snapshot was written, before it is whole.
      var parts = 0;
      final tap = TapBackend(m.backend)
        ..hook = (op, args, run, n) async {
          if (op == 'kv.put' && args['ns'] == 'sembast~migration' && ++parts == 2) {
            throw Crash(n, false);
          }
          return run();
        };
      await expectLater(migrateFromSembast(legacy: m.db, backend: tap), throwsA(isA<Crash>()));
      // And the old database loses a record the first run wrote - one that was in the part of the
      // snapshot the second run had written over.
      await m.edit((l) => l.delete('chats', 'c299'));
      expectOk(await m.migrate());
      expect(await m.raw('chats.get', {'id': 'c299'}), isNull, reason: 'it was lost, and goes');
      expect(await m.raw('chats.get', {'id': 'c000a'}), isNotNull);
      expect(await m.raw('chats.get', {'id': 'c298'}), isNotNull);
      // The snapshot that was replaced is gone: as many rows of state as an undisturbed run has.
      final clean = await Moved.make((l) async {
        await l.putAll('chats', {
          for (var i = 0; i < 700; i++)
            if (i != 299)
              'c${i.toString().padLeft(3, '0')}': {
                'id': 'c${i.toString().padLeft(3, '0')}',
                'title': 'Chat $i',
                'createdAt': 1,
                'updatedAt': 2,
                'messages': [
                  {'id': 'msg-0', 'role': 'user', 'content': 'x'},
                ],
              },
          'c000a': {
            'id': 'c000a',
            'title': 'In front',
            'createdAt': 1,
            'updatedAt': 2,
            'messages': [
              {'id': 'msg-0', 'role': 'user', 'content': 'x'},
            ],
          },
        });
        await l.put('_main', 'settings', {'a': 1});
      });
      expectOk(await clean.migrate());
      Future<int> rows(Moved x) async =>
          (await _pages(x, 'kv.list', {'ns': 'sembast~migration'})).length;
      expect(await rows(m), await rows(clean));
    });
  });

  group('the store names are what the migration began with', () {
    test('another mapping before it is complete is refused, naming both', () async {
      final m = await Moved.make(seedApp);
      await _dieAt(m, 'runs.save');
      const other = MigrationOptions(storeNames: {'runs': 'my_runs'});
      await expectLater(
        m.migrate(options: other),
        throwsA(
          isA<ArgumentError>().having(
            (e) => '$e',
            'the message',
            allOf(contains('runs: my_runs'), contains('{} (every store by its own name)')),
          ),
        ),
      );
      expect(
        await m.raw('importState.get', {'store': 'sembast:runs'}),
        isNull,
        reason: 'nothing was moved by the call that was refused',
      );
      // The same names, spelled out, are the same.
      expectOk(
        await m.migrate(
          options: const MigrationOptions(storeNames: {'chats': 'chats', '_main': '_main'}),
        ),
      );
    });

    test('the first call pins them: a run with other names cannot take over', () async {
      final m = await Moved.make((l) async {
        await l.put('my_chats', 'c1', {
          'id': 'c1',
          'title': 'x',
          'createdAt': 1,
          'updatedAt': 2,
          'messages': [],
        });
      });
      const mine = MigrationOptions(storeNames: {'chats': 'my_chats'});
      await _dieAt(m, 'importState.set', options: mine, when: (a) => a['store'] == 'sembast:chats');
      await expectLater(m.migrate(), throwsA(isA<ArgumentError>()));
      expectOk(await m.migrate(options: mine));
    });

    test('once it is complete the names of a call are not looked at', () async {
      final m = await Moved.make((l) async {
        await l.put('my_chats', 'c1', {
          'id': 'c1',
          'title': 'x',
          'createdAt': 1,
          'updatedAt': 2,
          'messages': [],
        });
      });
      expectOk(await m.migrate(options: const MigrationOptions(storeNames: {'chats': 'my_chats'})));
      // Whatever the file's size and time say, what it holds is what was moved: the content decides.
      File(m.legacy.path).setLastModifiedSync(DateTime.now().add(const Duration(hours: 1)));
      for (final options in [
        const MigrationOptions(),
        const MigrationOptions(storeNames: {'chats': 'nothing'}),
        const MigrationOptions(storeNames: {'no such store': 'x'}),
        const MigrationOptions(storeNames: {'chats': 'my_chats', 'runs': 'chats'}),
      ]) {
        final report = await m.migrate(options: options);
        expect(report.legacyChanged, isFalse, reason: '$options');
        expect(report.stores.every((s) => s.outcome == StoreOutcome.alreadyDone), isTrue);
      }
    });

    test(
      'a changed file is judged by the names it was moved with, not those of the call',
      () async {
        final m = await Moved.make((l) async {
          await l.put('my_chats', 'c1', {
            'id': 'c1',
            'title': 'x',
            'createdAt': 1,
            'updatedAt': 2,
            'messages': [],
          });
        });
        expectOk(
          await m.migrate(options: const MigrationOptions(storeNames: {'chats': 'my_chats'})),
        );
        // Touched, not changed: the size and time say otherwise, the content decides - with the
        // names the migration was made with (the fingerprint is of those).
        File(m.legacy.path).setLastModifiedSync(DateTime.now().add(const Duration(hours: 1)));
        final status = await migrationStatus(m.backend, legacyPath: m.legacy.path);
        expect(status.legacyChanged, isFalse);
        final report = await m.migrate();
        expect(report.legacyChanged, isFalse);
        await m.edit((l) => l.put('my_chats', 'c2', {'id': 'c2'}));
        expect((await migrationStatus(m.backend, legacyPath: m.legacy.path)).legacyChanged, isTrue);
        expect((await m.migrate()).legacyChanged, isTrue);
      },
    );
  });

  group('a wrong storeNames mapping is undone by resetMigration', () {
    Map<String, Object?> chatRecord(String id) => {
      'id': id,
      'title': 'Chat $id',
      'createdAt': 1,
      'updatedAt': 2,
      'messages': [
        {'id': 'msg-0', 'role': 'user', 'content': 'hello $id'},
      ],
    };

    Future<Moved> myChats() => Moved.make((l) async {
      await l.put('my_chats', 'c1', chatRecord('c1'));
      await l.put('my_chats', 'c2', chatRecord('c2'));
      await l.put('my_chats', 'c3', chatRecord('c3'));
      await l.put('search_vectors', 'model', 'embed-1');
      await l.put('search_vectors', 'v:c1', _vec(64));
      await l.put('_main', 'settings', {'a': 1});
    });

    const mapped = MigrationOptions(storeNames: {'chats': 'my_chats'});

    /// The first run, without the mapping: `my_chats` is a store the ports do not model, carried
    /// whole - and cut short in the middle of it.
    Future<void> firstRun(Moved m) async {
      var carried = 0;
      final tap = TapBackend(m.backend)
        ..hook = (op, args, run, n) async {
          if (op == 'kv.put' && args['ns'] == 'sembast.my_chats' && ++carried == 2) {
            throw Crash(n, false);
          }
          return run();
        };
      await expectLater(migrateFromSembast(legacy: m.db, backend: tap), throwsA(isA<Crash>()));
    }

    Future<String> text(Moved m, [List<String> more = const []]) async => dumpText(
      await dumpStore(
        m.backend,
        settings: ['main', 'model_listings', 'sembast.extra', 'sembast.my_chats', 'sembast.chats'],
        states: [...stateNames, 'sembast:my_chats', 'sembast:@complete', ...more],
      ),
    );

    Future<String> fresh(Moved m, MigrationOptions options) async {
      final clean = Moved(m.legacy, m.db, SqliteBackend.open());
      addTearDown(clean.backend.dispose);
      expectOk(await clean.migrate(options: options));
      return text(clean);
    }

    Future<int> stateRows(Moved m) async =>
        (await _pages(m, 'kv.list', {'ns': 'sembast~migration'})).length;

    test('the chats end up in the chat port and nothing stays in sembast.my_chats', () async {
      final m = await myChats();
      await firstRun(m);
      expect(await _pages(m, 'kv.list', {'ns': 'sembast.my_chats'}), isNotEmpty);
      expect(await _pages(m, 'chats.list'), isEmpty);
      // The mapping cannot be changed under a migration that is under way ...
      await expectLater(m.migrate(options: mapped), throwsA(isA<ArgumentError>()));
      // ... and is, after it was started over.
      await resetMigration(m.backend);
      expect(await _pages(m, 'kv.list', {'ns': 'sembast.my_chats'}), isEmpty);
      expect(await _pages(m, 'kv.list', {'ns': 'main'}), isEmpty, reason: 'what it wrote is gone');
      expect(await stateRows(m), 0, reason: 'the snapshots and the names are forgotten');
      expect(await _pages(m, 'vectors.list'), isEmpty, reason: 'its vectors go with the rest');
      final places =
          (await dumpStore(
                m.backend,
                states: [...stateNames, 'sembast:my_chats', 'sembast:@complete'],
              ))['states']!
              as Map;
      expect(places.values, everyElement(isNull), reason: 'no store is done, none has a place');
      expect(await m.raw('importState.get', {'store': 'sembast:my_chats'}), {
        'store': 'sembast:my_chats',
        'lastKey': null,
        'done': false,
      });
      final report = await m.migrate(options: mapped);
      expectOk(report);
      expect([for (final c in await _pages(m, 'chats.list')) c['id']]..sort(), ['c1', 'c2', 'c3']);
      expect(await _pages(m, 'kv.list', {'ns': 'sembast.my_chats'}), isEmpty);
      expect(report['chats']!.records, 3);
      expect(await text(m), await fresh(m, mapped));
    });

    test('it takes the rows the migration wrote and no other: the app\'s stay', () async {
      final m = await myChats();
      await firstRun(m);
      await _appWrites(m); // what the rule forbids, and what must still not be lost to a reset
      await m.backend.call('kv.put', {
        'ns': 'sembast.my_chats',
        'key': 'not-from-the-old-database',
        'json': 1,
      });
      await resetMigration(m.backend);
      expect((await _appHas(m)).values, everyElement(isTrue));
      expect(
        [
          for (final r in await _pages(m, 'kv.list', {'ns': 'sembast.my_chats'})) r['key'],
        ],
        ['not-from-the-old-database'],
        reason: 'a row of that namespace the snapshot does not name',
      );
      expect([for (final v in await _pages(m, 'vectors.list')) v['textHash']], ['app-vec']);
      expectOk(await m.migrate(options: mapped));
      expect((await _appHas(m)).values, everyElement(isTrue));
      expect([for (final c in await _pages(m, 'chats.list')) c['id']]..sort(), [
        'app-chat',
        'c1',
        'c2',
        'c3',
      ]);
    });

    test('also when the first run was not cut short, as long as it is not complete', () async {
      final m = await myChats();
      // A migration that is not complete because one store does not read back is "under way".
      await firstRun(m);
      await resetMigration(m.backend);
      await resetMigration(m.backend); // nothing to undo: no harm
      expectOk(await m.migrate(options: mapped));
      expect(await isMigrationComplete(m.backend), isTrue);
    });

    test('once it is complete there is no starting over', () async {
      final m = await myChats();
      expectOk(await m.migrate());
      final before = await text(m);
      final tap = TapBackend(m.backend);
      await expectLater(resetMigration(tap), throwsA(isA<StateError>()));
      expect(tap.ops, ['importState.get'], reason: 'it looked, and wrote nothing');
      expect(await text(m), before);
      expect(await isMigrationComplete(m.backend), isTrue);
    });

    test('a reset that is cut short at any call leaves a state both ways out of', () async {
      // Count the calls of an undisturbed reset.
      final probe = await myChats();
      await firstRun(probe);
      final counted = TapBackend(probe.backend);
      await resetMigration(counted);
      final calls = counted.calls;
      expect(calls, greaterThan(20));
      for (var at = 1; at <= calls; at++) {
        for (final after in [false, true]) {
          final m = await myChats();
          await firstRun(m);
          final tap = TapBackend(m.backend)..crashAt(at, after: after);
          await expectLater(resetMigration(tap), throwsA(isA<Crash>()), reason: 'call $at');
          // Until the reset is whole the names are still pinned: the new mapping is refused, or
          // what was written under the old one (chats carried as `sembast.my_chats`) would be left
          // behind, with nothing that names it.
          if (!(at == calls && after)) {
            await expectLater(
              m.migrate(options: mapped),
              throwsA(isA<ArgumentError>()),
              reason: 'call $at ${after ? 'after' : 'before'}',
            );
          }
          // One way out: the reset is made again, and the mapping applied.
          await resetMigration(m.backend);
          final applied = await m.migrate(options: mapped);
          expectOk(applied);
          expect(
            await text(m),
            await fresh(m, mapped),
            reason: 'reset again, then the mapping: call $at ${after ? 'after' : 'before'}',
          );
        }
      }
    });

    test('a reset cut short does not leave a snapshot the next run goes by half gone', () async {
      // The reset deletes the chunks of a snapshot before its meta. A run that goes on from there
      // (the old store as it was) must not keep that meta as the snapshot of what it writes: a
      // record lost later would leave its row behind, named by a chunk that is gone.
      final probe = await myChats();
      await firstRun(probe);
      final counted = TapBackend(probe.backend);
      await resetMigration(counted);
      final calls = counted.calls;
      for (var at = 1; at <= calls; at++) {
        for (final after in [false, true]) {
          final m = await myChats();
          await firstRun(m);
          final tap = TapBackend(m.backend)..crashAt(at, after: after);
          await expectLater(resetMigration(tap), throwsA(isA<Crash>()), reason: 'call $at');
          // Goes on with the names it began with, and is cut short again: every row of the store
          // written, the store not yet done.
          final again = TapBackend(m.backend)
            ..hook = (op, args, run, n) async {
              if (op == 'importState.set' &&
                  args['store'] == 'sembast:my_chats' &&
                  args['done'] == true) {
                throw Crash(n, false);
              }
              return run();
            };
          await expectLater(
            migrateFromSembast(legacy: m.db, backend: again),
            throwsA(isA<Crash>()),
          );
          await m.edit((l) => l.delete('my_chats', 'c3'));
          expectOk(await m.migrate());
          expect(
            await text(m),
            await fresh(m, const MigrationOptions()),
            reason: 'call $at ${after ? 'after' : 'before'}',
          );
        }
      }
    });

    test(
      'a migration that goes on after a reset that was cut short ends where it should',
      () async {
        final probe = await myChats();
        await firstRun(probe);
        final counted = TapBackend(probe.backend);
        await resetMigration(counted);
        final calls = counted.calls;
        for (var at = 1; at <= calls; at += 3) {
          final m = await myChats();
          await firstRun(m);
          final tap = TapBackend(m.backend)..crashAt(at);
          await expectLater(resetMigration(tap), throwsA(isA<Crash>()), reason: 'call $at');
          // The other way out: the migration goes on, with the names it began with.
          final report = await m.migrate();
          expectOk(report);
          expect(await text(m), await fresh(m, const MigrationOptions()), reason: 'call $at');
        }
      },
    );
  });

  group('there is one old database', () {
    test('nothing of the migration is named by anything but `sembast`', () async {
      final m = await Moved.make(seedApp);
      final tap = TapBackend(m.backend);
      expectOk(await migrateFromSembast(legacy: m.db, backend: tap));
      final stores = {
        for (final c in tap.log)
          if (c.op.startsWith('importState.')) c.args['store'] as String,
      };
      expect(stores, isNotEmpty);
      expect(stores, everyElement(startsWith('sembast:')));
      expect(stores, contains('sembast:@complete'));
      expect(stores.where((s) => s.startsWith('sembast:sembast')), isEmpty);
    });

    test('the code has no other: no source in the options, the state or the status', () {
      // A source would be one more name everything is kept under, and a second old database
      // would write the same rows (the settings, the consent, what the app wrote since) as the
      // first without a word. The ports hold one row per id; the migration moves one database.
      const files = [
        'lib/migration.dart',
        'lib/src/store/migration/engine.dart',
        'lib/src/store/migration/state.dart',
        'lib/src/store/migration/fingerprint.dart',
        'lib/src/store/migration/targets.dart',
        'lib/src/store/migration/report.dart',
        'lib/src/store/migration/lock.dart',
        'lib/src/store/migration/lock_io.dart',
        'lib/src/store/migration/lock_stub.dart',
        'lib/src/store/migration/legacy_open.dart',
        'lib/src/store/migration/legacy_open_io.dart',
        'lib/src/store/migration/legacy_open_stub.dart',
      ];
      for (final f in files) {
        final code = File(f).readAsLinesSync().map((l) => l.replaceFirst(RegExp(r'//.*$'), ''));
        final hit = code.where((l) => RegExp(r'\bsource\b').hasMatch(l));
        expect(hit, isEmpty, reason: '$f names a source');
      }
    });

    test('what a host can pass is a closed list, none of it another database', () {
      // A name for another database would not have to be called `source`: what the host can pass
      // to the options and to the four functions is listed here, and a new one is a choice made
      // here.
      String code(String f) =>
          File(f).readAsLinesSync().map((l) => l.replaceFirst(RegExp(r'//.*$'), '')).join('\n');
      final engine = code('lib/src/store/migration/engine.dart');
      final options = RegExp(
        r'const MigrationOptions\(\{(.*?)\}\);',
        dotAll: true,
      ).firstMatch(engine)!.group(1)!;
      expect(RegExp(r'this\.(\w+)').allMatches(options).map((x) => x.group(1)).toSet(), {
        'lock',
        'lockTimeout',
        'storeNames',
        'checkpointRecords',
        'checkpointBytes',
        'onProgress',
      });
      expect(
        RegExp(
          r'Future<MigrationReport> migrateFromSembast\(\{(.*?)\}\)',
          dotAll: true,
        ).firstMatch(engine)!.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim(),
        'required Database legacy, required StorageBackend backend, '
        'MigrationOptions options = const MigrationOptions(),',
      );
      final state = code('lib/src/store/migration/state.dart');
      String params(String name) => RegExp(
        'Future<[^>]*> $name\\(([^)]*)\\)',
      ).firstMatch(state)!.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim();
      expect(params('isMigrationComplete'), 'StorageBackend backend');
      expect(params('markMigrationComplete'), 'StorageBackend backend');
      expect(params('resetMigration'), 'StorageBackend backend');
      // A look on the web waits for the lock like a move does; how long is a duration, not a
      // database: the list still has no way to name another one.
      expect(
        params('migrationStatus'),
        'StorageBackend backend, { String? legacyPath, Duration? lockTimeout, }',
      );
    });
  });
}
