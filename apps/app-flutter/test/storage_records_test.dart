// The app's keyed records (`lib/storage/records.dart`) are one contract over two places: sembast
// (the web, and a launch whose old database was not moved) and the storage ports (a device). The
// same tests run over each, so a store of the app (the settings, the notes, the skills, ...) means
// the same on both - and over the ports, where there is no transaction, the change lock holds
// what sembast's transaction does.

import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart'
    show StorageError, StorageErrorCode;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/rigged_backend.dart';
import 'helpers/sqlite_backend.dart';

typedef Made = ({Records records, Future<void> Function() close});

var _n = 0;

Future<Made> _sembastMain() async {
  final db = await databaseFactoryMemory.openDatabase('records-main-${_n++}');
  return (records: SembastRecords.main(db), close: db.close);
}

Future<Made> _sembastNamed() async {
  final db = await databaseFactoryMemory.openDatabase('records-named-${_n++}');
  return (records: SembastRecords.named(db, 'user_skills'), close: db.close);
}

Future<Made> _kv() async {
  final backend = SqliteBackend.open();
  return (records: KvRecords(backend, 'main', ChangeLock()), close: backend.dispose);
}

Future<Made> _port(String port) async {
  final backend = SqliteBackend.open();
  return (records: PortRecords(backend, port, ChangeLock()), close: backend.dispose);
}

void main() {
  final places = <String, Future<Made> Function()>{
    'sembast, the main store': _sembastMain,
    'sembast, a named store': _sembastNamed,
    'the ports, kv': _kv,
    'the ports, skills': () => _port('skills'),
    'the ports, memory': () => _port('memory'),
  };

  for (final MapEntry(key: name, value: make) in places.entries) {
    group('records: $name', () {
      late Made made;
      late Records r;
      setUp(() async {
        made = await make();
        r = made.records;
      });
      tearDown(() => made.close());

      test('what is put is read back as it was, a value of any JSON shape', () async {
        final values = <String, Object?>{
          'map': {
            'v': 1,
            'set': {
              'a': 1,
              'b': [1, 2, 3],
              'c': 'text',
            },
          },
          'list': ['x', 2, true, null],
          'int': 1718000000000,
          'text': 'hello',
          'yes': true,
        };
        for (final e in values.entries) {
          await r.put(e.key, e.value);
        }
        for (final e in values.entries) {
          expect(await r.get(e.key), e.value, reason: e.key);
        }
      });

      test('a key that is not there is null; a put replaces; a delete removes', () async {
        expect(await r.get('nothing'), isNull);
        await r.put('k', {'v': 1});
        await r.put('k', {'v': 2});
        expect(await r.get('k'), {'v': 2});
        await r.delete('k');
        expect(await r.get('k'), isNull);
        // Nothing to remove: nothing happens.
        await r.delete('k');
        await r.delete('never-was');
      });

      test('all: every record, in the order of the keys', () async {
        await r.put('b', 2);
        await r.put('a', 1);
        await r.put('c', 3);
        final all = await r.all();
        expect([for (final e in all) e.key], ['a', 'b', 'c']);
        expect([for (final e in all) e.value], [1, 2, 3]);
        await r.delete('b');
        expect([for (final e in await r.all()) e.key], ['a', 'c']);
      });

      test('every record is listed, however many: a listing is read page by page', () async {
        const count = 1234;
        for (var i = 0; i < count; i++) {
          await r.put('key-${i.toString().padLeft(5, '0')}', i);
        }
        final all = await r.all();
        expect(all, hasLength(count));
        expect(all.first.key, 'key-00000');
        expect(all.last.value, count - 1);
        expect({for (final e in all) e.key}, hasLength(count), reason: 'no record twice');
      });

      test('a key with characters a name cannot carry comes back as it was', () async {
        const keys = ['50%.txt', 'a/b', 'with space', 'Ünïcode-Ключ', '_roles', 'has~tilde'];
        for (final k in keys) {
          await r.put(k, {'k': k});
        }
        for (final k in keys) {
          expect(await r.get(k), {'k': k}, reason: k);
        }
        expect({for (final e in await r.all()) e.key}, keys.toSet());
        await r.delete('a/b');
        expect(await r.get('a/b'), isNull);
        expect(await r.get('50%.txt'), {'k': '50%.txt'});
        // A delete names the record as a put did: by the key, not by what a name can carry.
        for (final k in keys) {
          await r.delete(k);
          expect(await r.get(k), isNull, reason: 'deleted: $k');
        }
        expect(await r.all(), isEmpty);
      });

      test('a change that reads and then writes runs alone: two of them never both take the '
          'same place', () async {
        await r.put('counter', 0);
        Future<void> bump() => r.transaction((t) async {
          final n = await t.get('counter') as int;
          // Something else gets its turn between the read and the write.
          await Future<void>.delayed(Duration.zero);
          await t.put('counter', n + 1);
        });
        await Future.wait([bump(), bump(), bump()]);
        expect(await r.get('counter'), 3);
      });

      test('a change answers what its body answers, and one that fails frees the next', () async {
        expect(await r.transaction((t) async => 'answer'), 'answer');
        await expectLater(
          r.transaction<void>((t) async => throw StateError('the body failed')),
          throwsA(isA<StateError>()),
        );
        expect(await r.transaction((t) async => 7), 7, reason: 'the next change still runs');
      });
    });
  }

  test('a backend that says "not found" to a delete: nothing to remove, nothing thrown; any other '
      'failure is thrown', () async {
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    for (final port in ['skills', 'memory']) {
      final missing = PortRecords(
        RiggedBackend(
          backend,
          (op, _) => op == '$port.delete'
              ? StorageError(StorageErrorCode.notFound, 'no such record')
              : null,
        ),
        port,
        ChangeLock(),
      );
      await missing.delete('never-was');
      final broken = PortRecords(
        RiggedBackend(
          backend,
          (op, _) =>
              op == '$port.delete' ? StorageError(StorageErrorCode.crashed, 'disk gone') : null,
        ),
        port,
        ChangeLock(),
      );
      await expectLater(broken.delete('x'), throwsA(isA<StorageError>()));
    }
  });

  test('sembast: a change that fails undoes what it wrote', () async {
    final db = await databaseFactoryMemory.openDatabase('records-undo-${_n++}');
    addTearDown(db.close);
    final r = SembastRecords.named(db, 'memory_facts');
    await r.put('a', 1);
    await expectLater(
      r.transaction<void>((t) async {
        await t.put('a', 2);
        await t.put('b', 3);
        throw StateError('cut short');
      }),
      throwsA(isA<StateError>()),
    );
    expect(await r.get('a'), 1);
    expect(await r.get('b'), isNull);
  });

  test('the ports: the records of the three places do not mix', () async {
    final backend = SqliteBackend.open();
    addTearDown(backend.dispose);
    final lock = ChangeLock();
    final main = KvRecords(backend, 'main', lock);
    final listings = KvRecords(backend, 'model_listings', lock);
    final skills = PortRecords(backend, 'skills', lock);
    final memory = PortRecords(backend, 'memory', lock);
    await main.put('k', 'main');
    await listings.put('k', 'listings');
    await skills.put('k', 'skills');
    await memory.put('k', 'memory');
    expect(
      [await main.get('k'), await listings.get('k'), await skills.get('k'), await memory.get('k')],
      ['main', 'listings', 'skills', 'memory'],
    );
    await main.delete('k');
    expect(await listings.get('k'), 'listings');
  });

  test('the change lock: a task waits for the one before it, and a failure does not stop the '
      'queue', () async {
    final lock = ChangeLock();
    final order = <String>[];
    final a = lock.run(() async {
      await Future<void>.delayed(const Duration(milliseconds: 20));
      order.add('a');
    });
    final b = lock.run<void>(() async {
      order.add('b');
      throw StateError('b failed');
    });
    final c = lock.run(() async => order.add('c'));
    await a;
    await expectLater(b, throwsA(isA<StateError>()));
    await c;
    expect(order, ['a', 'b', 'c']);
  });
}
