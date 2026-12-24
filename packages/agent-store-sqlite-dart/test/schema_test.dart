// The physical schema against the model (spec/model.schema.json) and the rules the spec fixes for
// it: STRICT tables, only the four column types, the schema version in `meta`, the migrator.
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_store_sqlite/conformance.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:dudko_agent_store_sqlite/src/core.dart';
import 'package:dudko_agent_store_sqlite/src/schema.dart';
import 'package:dudko_agent_store_sqlite/src/table_defs.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

const _rowDef = {
  'chats': 'ChatRow',
  'messages': 'MessageRow',
  'session_messages': 'SessionMessageRow',
  'runs': 'RunRow',
  'run_journal': 'RunJournalRow',
  'files': 'FileRow',
  'blobs': 'BlobRow',
  'blob_parts': 'BlobPartRow',
  'blob_refs': 'BlobRefRow',
  'skills': 'SkillRow',
  'lessons': 'SkillRow',
  'memory_facts': 'SkillRow',
  'kv': 'KvRow',
  'search_docs': 'SearchDocRow',
  'search_chunks': 'SearchChunkRow',
  'vectors': 'VectorRow',
  'owner_state': 'OwnerStateRow',
  'import_state': 'ImportStateRow',
  'meta': 'MetaRow',
};

int userVersion(Database db) => db.select('PRAGMA user_version').single.columnAt(0) as int;

void main() {
  late Directory dir;
  late StoreCore core;

  setUp(() {
    dir = scratch('schema');
    core = StoreCore.open('${dir.path}/s.db');
  });

  tearDown(() {
    core.close();
    dir.deleteSync(recursive: true);
  });

  test('every table of the model is described, and only those', () {
    expect({for (final t in tableDefs) t.name}, _rowDef.keys.toSet());
  });

  group('the columns are the model\'s', () {
    final model = readContractJson('spec/model.schema.json')! as Map<String, Object?>;
    final defs = model[r'$defs']! as Map<String, Object?>;
    for (final t in tableDefs) {
      test(t.name, () {
        final props = ((defs[_rowDef[t.name]]! as Map)['properties']! as Map)
            .cast<String, Object?>();
        final want = {
          for (final e in props.entries) e.key: ((e.value as Map)['x-column'] as String?) ?? e.key,
        };
        final have = {for (final c in t.cols) c.key: c.sql};
        expect(have, want);
      });
    }
  });

  test('the database has exactly the tables of the model that are rows, with their columns', () {
    final names = [
      for (final r in core.db.select(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      ))
        r['name'] as String,
    ]..sort();
    final physical = tableDefs.where((t) => t.physical).toList();
    expect(names, [for (final t in physical) t.name]..sort());
    for (final t in physical) {
      final cols = {for (final r in core.db.select('PRAGMA table_info(${t.name})')) r['name']};
      expect(cols, {for (final c in t.cols) c.sql}, reason: t.name);
    }
  });

  test('every table is STRICT and every column is TEXT, INTEGER, REAL or BLOB', () {
    for (final r in core.db.select('PRAGMA table_list')) {
      if ((r['name'] as String).startsWith('sqlite_') || r['schema'] != 'main') continue;
      expect(r['strict'], 1, reason: '${r['name']} is not STRICT');
      for (final c in core.db.select('PRAGMA table_info(${r['name']})')) {
        expect(
          const {'TEXT', 'INTEGER', 'REAL', 'BLOB'},
          contains(c['type']),
          reason: '${r['name']}.${c['name']}',
        );
      }
    }
  });

  test('a file holds exactly one of inline and sha256 (the table says so itself)', () {
    expect(
      () => core.db.execute(
        'INSERT INTO files (owner_id, ns, path, size, encoding, change_seq, updated_at) '
        "VALUES ('o', 'n', 'p', 0, 'utf8', 1, 1)",
      ),
      throwsA(isA<SqliteException>()),
    );
    expect(
      () => core.db.execute(
        'INSERT INTO files (owner_id, ns, path, size, encoding, sha256, inline, change_seq, '
        'updated_at) '
        "VALUES ('o', 'n', 'p', 0, 'utf8', 'x', x'00', 1, 1)",
      ),
      throwsA(isA<SqliteException>()),
    );
  });

  test('a new store is at the schema version in meta, and says so', () {
    final v = core.db.select("SELECT value FROM meta WHERE key = 'schema_version'");
    expect(v.single['value'], '$schemaVersion');
    expect(core.call('store.info', {}), {'schemaVersion': schemaVersion});
  });

  group('the migrator', () {
    late Database db;

    setUp(() => db = sqlite3.open('${dir.path}/m.db'));
    tearDown(() => db.close());

    int version() => int.parse(
      db.select("SELECT value FROM meta WHERE key = 'schema_version'").single['value'] as String,
    );

    test('stamps the version in the file header (user_version), equal to the one in meta', () {
      Migrator().run(db);
      expect(userVersion(db), 1);
    });

    test('a store that has the version in meta only gets the header stamped', () {
      Migrator().run(db);
      db.execute('PRAGMA user_version = 0');
      Migrator().run(db);
      expect(userVersion(db), 1);
      expect(version(), 1);
    });

    test('a header newer than meta says is refused too, and nothing is stamped over it', () {
      Migrator().run(db);
      db.execute('PRAGMA user_version = 7');
      expect(
        () => Migrator().run(db),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', 'schema_too_new')),
      );
      expect(userVersion(db), 7);
    });

    test('a meta table with data and no schema_version row is a corrupt store, not version 1', () {
      Migrator().run(db);
      db.execute("DELETE FROM meta WHERE key = 'schema_version'");
      db.execute(
        "INSERT INTO kv (owner_id, ns, key, json, change_seq, updated_at) VALUES ('o','n','k','1',1,1)",
      );
      expect(
        () => Migrator().run(db),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.storeUnusable)),
      );
      expect(db.select('SELECT * FROM meta'), isEmpty, reason: 'no version was made up');
      expect(db.autocommit, isTrue);
    });

    test('and one that holds nothing at all (an emptied store) is made version 1', () {
      Migrator().run(db);
      db.execute("DELETE FROM meta WHERE key = 'schema_version'");
      Migrator().run(db);
      expect(version(), 1);
      expect(userVersion(db), 1);
    });

    test('creates version 1 on an empty database, and a second run changes nothing', () {
      Migrator().run(db);
      expect(version(), 1);
      db.execute(
        "INSERT INTO kv (owner_id, ns, key, json, change_seq, updated_at) VALUES ('o','n','k','1',1,1)",
      );
      Migrator().run(db);
      expect(db.select('SELECT * FROM kv'), hasLength(1));
    });

    test('runs the steps from the version it finds, in order, each in its own transaction', () {
      Migrator().run(db);
      final m = Migrator(
        target: 3,
        steps: const [
          Migration(1, ['CREATE TABLE step1 (a INTEGER) STRICT']),
          Migration(2, ['CREATE TABLE step2 (a INTEGER) STRICT']),
        ],
      );
      m.run(db);
      expect(version(), 3);
      expect(userVersion(db), 3, reason: 'the header version follows every step');
      expect(
        db
            .select("SELECT name FROM sqlite_master WHERE name LIKE 'step%' ORDER BY name")
            .map((r) => r['name']),
        ['step1', 'step2'],
      );
    });

    test('a step that fails changes nothing: the store stays at the version before it', () {
      Migrator().run(db);
      final m = Migrator(
        target: 3,
        steps: const [
          Migration(1, ['CREATE TABLE step1 (a INTEGER) STRICT']),
          Migration(2, ['CREATE TABLE half (a INTEGER) STRICT', 'THIS IS NOT SQL']),
        ],
      );
      expect(() => m.run(db), throwsA(isA<SqliteException>()));
      expect(version(), 2, reason: 'step 1 committed, step 2 did not');
      expect(db.select("SELECT name FROM sqlite_master WHERE name = 'half'"), isEmpty);
      expect(db.autocommit, isTrue, reason: 'no transaction left open');
    });

    test('a store of a newer version is refused, and nothing is touched', () {
      Migrator().run(db);
      db.execute("UPDATE meta SET value = '2' WHERE key = 'schema_version'");
      expect(
        () => Migrator().run(db),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', 'schema_too_new')),
      );
      expect(version(), 2);
    });

    test('a gap in the steps is an error, not a skipped version', () {
      Migrator().run(db);
      expect(
        () => Migrator(
          target: 3,
          steps: const [
            Migration(2, ['SELECT 1']),
          ],
        ).run(db),
        throwsA(isA<StateError>()),
      );
      expect(version(), 1);
    });
  });

  test('opening a store of a newer version is schema_too_new, and the file is left as it was', () {
    final path = '${dir.path}/new.db';
    final other = StoreCore.open(path);
    other.db.execute("UPDATE meta SET value = '9' WHERE key = 'schema_version'");
    other.close();
    expect(
      () => StoreCore.open(path),
      throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.schemaTooNew)),
    );
    final raw = sqlite3.open(path);
    expect(raw.select("SELECT value FROM meta WHERE key = 'schema_version'").single['value'], '9');
    raw.close();
  });

  group('a store of a newer version', () {
    /// The bytes of the database file, its modification time and what is in its directory.
    ({Uint8List bytes, DateTime modified, List<String> files}) look(String path) {
      final f = File(path);
      return (
        bytes: f.readAsBytesSync(),
        modified: f.statSync().modified,
        files: [for (final e in f.parent.listSync()) e.uri.pathSegments.last]..sort(),
      );
    }

    void expectUntouched(String path, void Function() open, {List<String> mayMake = const []}) {
      final before = look(path);
      expect(
        open,
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.schemaTooNew)),
      );
      final after = look(path);
      expect(after.bytes, before.bytes, reason: 'not one byte of the file changed');
      expect(after.modified, before.modified);
      expect(
        after.files.where((f) => before.files.contains(f) || !mayMake.contains(f)),
        before.files,
        reason: 'no -wal, no -shm, no journal was made',
      );
    }

    /// A newer release's store as a crash of that release left it, copied to a directory of its
    /// own: its last writes are in the WAL only. [inLog] writes them; [withIndex] takes the `-shm`
    /// too, which a crash leaves and a copy may not.
    String crashed(String name, List<String> inLog, {bool withIndex = false}) {
      final path = '${dir.path}/$name.db';
      StoreCore.open(path).close();
      final raw = sqlite3.open(path);
      addTearDown(raw.close);
      raw.execute('PRAGMA journal_mode = WAL');
      raw.execute('PRAGMA wal_autocheckpoint = 0');
      for (final sql in inLog) {
        raw.execute(sql);
      }
      final copy = '${dir.path}/$name-after-crash/s.db';
      Directory('${dir.path}/$name-after-crash').createSync();
      for (final end in ['', '-wal', if (withIndex) '-shm']) {
        File('$path$end').copySync('$copy$end');
      }
      expect(File('$copy-wal').lengthSync(), greaterThan(0), reason: 'a WAL is waiting');
      return copy;
    }

    const newerMeta = "UPDATE meta SET value = '2' WHERE key = 'schema_version'";
    const newerHeader = 'PRAGMA user_version = 2';

    test('whose header says so is refused before the file is opened at all', () {
      final path = '${dir.path}/future.db';
      StoreCore.open(path).close();
      final raw = sqlite3.open(path);
      raw.execute("UPDATE meta SET value = '2' WHERE key = 'schema_version'");
      raw.execute('PRAGMA user_version = 2');
      raw.close();
      expectUntouched(path, () => StoreCore.open(path));
      expectUntouched(path, () => SqliteStore.open(path));
    });

    test('whose WAL a crash left is not recovered (and so not checkpointed) by a refused open', () {
      // The header of the file says it too: one more committed write is left in the WAL.
      final path = crashed('crashed', [
        newerMeta,
        newerHeader,
        'PRAGMA wal_checkpoint(TRUNCATE)',
        "INSERT INTO kv (owner_id, ns, key, json, change_seq, updated_at) VALUES ('o','n','k','1',1,1)",
      ]);
      final walBefore = File('$path-wal').readAsBytesSync();
      // A read-only connection makes the log's index, which no crash is needed to lose.
      expectUntouched(path, () => StoreCore.open(path), mayMake: ['s.db-shm']);
      expect(File('$path-wal').readAsBytesSync(), walBefore);
    });

    for (final (what, inLog) in [
      ('header and meta', [newerMeta, newerHeader]),
      ('header', [newerHeader]),
      ('meta', [newerMeta]),
    ]) {
      test('which only the WAL says ($what) is refused without a checkpoint', () {
        final path = crashed('only-$what'.replaceAll(' ', '-'), inLog, withIndex: true);
        final walBefore = File('$path-wal').readAsBytesSync();
        expectUntouched(path, () => StoreCore.open(path));
        expectUntouched(path, () => SqliteStore.open(path));
        expect(File('$path-wal').readAsBytesSync(), walBefore);
      });
    }

    test('which only a WAL with no index says is refused without a checkpoint', () {
      final path = crashed('no-index', [newerMeta, newerHeader]);
      final walBefore = File('$path-wal').readAsBytesSync();
      expectUntouched(path, () => StoreCore.open(path), mayMake: ['s.db-shm']);
      expect(File('$path-wal').readAsBytesSync(), walBefore);
    });

    test('which only the WAL says is refused through a symbolic link too', () {
      final path = crashed('linked', [newerMeta, newerHeader], withIndex: true);
      Directory('${dir.path}/links').createSync();
      final link = '${dir.path}/links/link.db';
      Link(link).createSync(path);
      final walBefore = File('$path-wal').readAsBytesSync();
      expectUntouched(path, () => StoreCore.open(link));
      expect(File('$path-wal').readAsBytesSync(), walBefore);
      expect(Directory('${dir.path}/links').listSync(), hasLength(1), reason: 'no log by the link');
    }, testOn: '!windows');

    test('whose header carries no version but whose meta does is refused before WAL is set', () {
      final path = '${dir.path}/rollback.db';
      // A database in the rollback journal mode (WAL would be a write to the header) written by a
      // release that did not stamp the header.
      final raw = sqlite3.open(path);
      Migrator().run(raw);
      raw.execute("UPDATE meta SET value = '9' WHERE key = 'schema_version'");
      raw.execute('PRAGMA user_version = 0');
      expect(raw.select('PRAGMA journal_mode').single.columnAt(0), 'delete');
      raw.close();
      expectUntouched(path, () => StoreCore.open(path));
    });

    test('is found by a write too: another process migrated after this one opened', () {
      final path = '${dir.path}/moved.db';
      final store = StoreCore.open(path, StoreOptions(clock: () => 1000));
      addTearDown(store.close);
      expect(store.call('kv.put', {'ns': 'n', 'key': 'before', 'json': 1}), isNotNull);
      // A newer release's migrator, in another process.
      final other = sqlite3.open(path);
      addTearDown(other.close);
      other.execute('BEGIN IMMEDIATE');
      other.execute("UPDATE meta SET value = '2' WHERE key = 'schema_version'");
      other.execute('PRAGMA user_version = 2');
      other.execute('COMMIT');

      expect(
        () => store.call('kv.put', {'ns': 'n', 'key': 'after', 'json': 2}),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.schemaTooNew)),
      );
      expect(other.select('SELECT key FROM kv ORDER BY key').map((r) => r['key']), [
        'before',
      ], reason: 'the refused call wrote nothing');
      expect(store.db.autocommit, isTrue, reason: 'and left no transaction open');
      // The store knows now: it is not one this code can use until it is opened again.
      expect(
        () => store.call('kv.get', {'ns': 'n', 'key': 'before'}),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.schemaTooNew)),
      );
    });

    test('a file sweep does not run under a layout this code does not know', () {
      final path = '${dir.path}/sweep.db';
      final store = StoreCore.open(path);
      addTearDown(store.close);
      final orphan = 'ab' * 32;
      store.blobs.writePart('local', orphan, 0, Uint8List.fromList([1, 2, 3]));
      final other = sqlite3.open(path);
      addTearDown(other.close);
      other.execute('PRAGMA user_version = 2');
      store.sweepOrphans('local');
      expect(store.blobs.blobsOf('local'), [orphan], reason: 'nothing was deleted');
    });

    test('the harness loads one (it is how a test makes one) and the header follows meta', () {
      final path = '${dir.path}/harness.db';
      final h = ConformanceStore.open(path);
      addTearDown(h.close);
      h.call('conformance.load', {
        'tables': {
          'meta': [
            {'key': 'schema_version', 'value': '2'},
          ],
        },
      });
      expect(userVersion(h.core.db), 2);
      h.call('conformance.load', {'tables': <String, Object?>{}});
      expect(userVersion(h.core.db), 0, reason: 'no version loaded, none stamped');
    });
  });

  group('opening', () {
    test('a database that cannot be put in WAL is refused with a clear error', () {
      // An in-memory database has no WAL: SQLite answers "memory" and carries on.
      expect(
        () => StoreCore.open(':memory:'),
        throwsA(
          isA<StorageError>()
              .having((e) => e.code, 'code', StorageErrorCode.storeUnusable)
              .having((e) => e.message, 'message', allOf(contains('WAL'), contains('memory'))),
        ),
      );
    });

    test('a meta table with data and no schema_version is refused, and not stamped', () {
      final path = '${dir.path}/corrupt.db';
      StoreCore.open(path).close();
      final raw = sqlite3.open(path);
      raw.execute("DELETE FROM meta WHERE key = 'schema_version'");
      raw.execute('PRAGMA user_version = 0');
      raw.execute(
        "INSERT INTO kv (owner_id, ns, key, json, change_seq, updated_at) VALUES ('o','n','k','1',1,1)",
      );
      raw.close();
      expect(
        () => StoreCore.open(path),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.storeUnusable)),
      );
      final check = sqlite3.open(path);
      addTearDown(check.close);
      expect(check.select('SELECT * FROM meta'), isEmpty);
    });

    test('an empty file is a new database; one shorter than a header is SQLite\'s to refuse', () {
      final empty = '${dir.path}/empty.db';
      File(empty).writeAsBytesSync(Uint8List(0));
      final store = StoreCore.open(empty);
      expect(store.call('store.info', {}), {'schemaVersion': schemaVersion});
      store.close();
      for (final bytes in [10, 99]) {
        final path = '${dir.path}/short$bytes.db';
        File(path).writeAsBytesSync(Uint8List(bytes));
        expect(() => StoreCore.open(path), throwsA(isA<SqliteException>()));
      }
    });

    test('a file that is not a database at all is SQLite\'s to refuse, not a newer store', () {
      final path = '${dir.path}/not-sqlite.db';
      // 200 bytes of 0x7F: where a version would be, a huge positive number.
      File(path).writeAsBytesSync(Uint8List(200)..fillRange(0, 200, 0x7F));
      expect(() => StoreCore.open(path), throwsA(isA<SqliteException>()));
    });

    test('a store whose reopening fails answers with that failure until it is opened again', () {
      final path = '${dir.path}/reopen.db';
      final store = StoreCore.open(path);
      addTearDown(store.close);
      final raw = sqlite3.open(path);
      addTearDown(raw.close);
      raw.execute("DELETE FROM meta WHERE key = 'schema_version'");
      raw.execute('PRAGMA user_version = 0');
      raw.execute(
        "INSERT INTO kv (owner_id, ns, key, json, change_seq, updated_at) VALUES ('o','n','k','1',1,1)",
      );
      expect(
        () => store.call('store.reopen', {}),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.storeUnusable)),
      );
      expect(
        () => store.call('kv.get', {'ns': 'n', 'key': 'k'}),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.storeUnusable)),
      );
    });

    test('through the isolate the refusal keeps its code', () async {
      final path = '${dir.path}/isolate.db';
      StoreCore.open(path).close();
      final raw = sqlite3.open(path);
      raw.execute('PRAGMA user_version = 5');
      raw.close();
      await expectLater(
        SqliteStorage.open(path),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.schemaTooNew)),
      );
    });
  });
}
