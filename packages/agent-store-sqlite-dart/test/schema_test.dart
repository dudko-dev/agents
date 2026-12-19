// The physical schema against the model (spec/model.schema.json) and the rules the spec fixes for
// it: STRICT tables, only the four column types, the schema version in `meta`, the migrator.
import 'dart:io';

import 'package:dudko_agent_store_sqlite/ports.dart';
import 'package:dudko_agent_store_sqlite/src/core.dart';
import 'package:dudko_agent_store_sqlite/src/schema.dart';
import 'package:dudko_agent_store_sqlite/src/table_defs.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import '../tool/generate_schema.dart' as generator;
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

  test('the generated argument schemas are current', () {
    expect(
      // A Windows checkout may have turned the line ends into CRLF.
      File('lib/src/args_schema.g.dart').readAsStringSync().replaceAll('\r\n', '\n'),
      generator.build(),
      reason: 'run `dart run tool/generate_schema.dart`',
    );
  });

  group('the migrator', () {
    late Database db;

    setUp(() => db = sqlite3.open('${dir.path}/m.db'));
    tearDown(() => db.close());

    int version() => int.parse(
      db.select("SELECT value FROM meta WHERE key = 'schema_version'").single['value'] as String,
    );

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
}
