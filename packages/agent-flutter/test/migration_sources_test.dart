// Two old databases (two sources) are moved to one new store; the app writes to it between and
// after the moves. The migration removes a row only when IT wrote it for a record the old database
// has lost since: never a row of the other source, never one the app wrote, never one it does not
// know. And what it keeps in the new store (the store names, the snapshot) holds up to a run that
// dies in the middle of writing it.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show Json;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/migration/item.dart' show carryKey;
import 'package:dudko_agent_flutter/src/store/port_util.dart' show answerObject;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/legacy_db.dart';
import 'helpers/migration_fixture.dart';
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

const _other = MigrationOptions(source: 'other');

Future<void> _dieAt(
  Moved m,
  String op,
  MigrationOptions options, {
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
  group('two old databases, two sources, one new store', () {
    test(
      'the second one leaves what the first one moved, and what the app wrote, as it was',
      () async {
        final a = await Moved.make((l) => _seed(l, 'a'));
        expectOk(await a.migrate());
        await _appWrites(a);
        final b = await Moved.beside(a, (l) => _seed(l, 'b'));
        final report = await b.migrate(options: _other);
        expectOk(report);
        for (final s in report.stores) {
          expect(s.removed, 0, reason: '${s.store}: nothing was the migration of this source\'s');
        }
        expect(await _has(a, 'a'), _all(true), reason: 'the first database is whole');
        expect(await _has(a, 'b'), _all(true), reason: 'and so is the second');
        expect(await _appHas(a), {
          'chat': true,
          'lesson': true,
          'fact': true,
          'setting': true,
          'vector': true,
        });
        expect(await isMigrationComplete(a.backend), isTrue);
        expect(await isMigrationComplete(a.backend, source: 'other'), isTrue);
      },
    );

    test('the rows of others are told, not removed and not a mismatch', () async {
      final a = await Moved.make((l) => _seed(l, 'a'));
      expectOk(await a.migrate());
      final b = await Moved.beside(a, (l) => _seed(l, 'b'));
      final report = await b.migrate(options: _other);
      expectOk(report);
      expect(report['chats']!.rows['chats']!.others, 1);
      expect(report['chats']!.rows['chats']!.expected, 1);
      expect(report['chats']!.rows['chats']!.found, 1);
      expect(report['_main']!.rows['kv:main']!.others, 1);
      expect(notesAbout(report, 'left as they are'), isNotEmpty);
    });

    test('the other way about: the first source is the one that is run second', () async {
      final a = await Moved.make((l) => _seed(l, 'a'));
      final b = await Moved.beside(a, (l) => _seed(l, 'b'));
      expectOk(await b.migrate(options: _other));
      expectOk(await a.migrate());
      expect(await _has(a, 'a'), _all(true));
      expect(await _has(a, 'b'), _all(true));
    });

    test(
      'a record the second database loses before it is complete takes its own row only',
      () async {
        final a = await Moved.make((l) => _seed(l, 'a'));
        expectOk(await a.migrate());
        await _appWrites(a);
        final b = await Moved.beside(a, (l) => _seed(l, 'b'));
        // The second migration is cut short once everything but the main store is moved.
        await _dieAt(b, 'kv.put', _other, when: (x) => x['ns'] == 'main');
        await b.edit((l) async {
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
        final report = await b.migrate(options: _other);
        expectOk(report);
        expect(await _has(a, 'b'), {
          ..._all(false),
          'setting': true,
        }, reason: 'what the second database lost is gone: all of it, and only that');
        expect(await _has(a, 'a'), _all(true), reason: 'the first database is whole');
        expect(await _appHas(a), {
          'chat': true,
          'lesson': true,
          'fact': true,
          'setting': true,
          'vector': true,
        });
        for (final store in ['chats', 'memory', 'skills', 'runs', 'files', 'search_vectors']) {
          expect(report[store]!.removed, greaterThan(0), reason: store);
        }
      },
    );

    test('a first database that is lost to its own changes is moved the same way', () async {
      // The same, in the one source: the rows another source and the app wrote stay.
      final a = await Moved.make((l) => _seed(l, 'a'));
      final b = await Moved.beside(a, (l) => _seed(l, 'b'));
      expectOk(await b.migrate(options: _other));
      await _appWrites(a);
      await _dieAt(a, 'kv.put', const MigrationOptions(), when: (x) => x['ns'] == 'main');
      await a.edit((l) => l.delete('chats', 'a-chat'));
      expectOk(await a.migrate());
      expect((await _has(a, 'a'))['chat'], isFalse);
      expect(await _has(a, 'b'), _all(true));
      expect((await _appHas(a)).values, everyElement(isTrue));
    });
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
      await _dieAt(m, 'kv.put', const MigrationOptions(), when: (x) => x['ns'] == 'main');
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
      await _dieAt(m, 'runs.save', const MigrationOptions());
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
      await _dieAt(m, 'importState.set', mine, when: (a) => a['store'] == 'sembast:chats');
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
}
