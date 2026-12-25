// The rules the spec fixes for how the database is used, one test each, so a change that breaks
// one is seen: WAL and a busy timeout, `BEGIN IMMEDIATE` for every writer, the contract's operations
// only, files after rows, the orphan sweep.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:dudko_agent_store_sqlite/src/blob_files.dart';
import 'package:dudko_agent_store_sqlite/src/core.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

String _b64(String s) => base64Encode(utf8.encode(s));
String _sha(String s) => sha256.convert(utf8.encode(s)).toString();

void main() {
  late Directory dir;
  late String path;

  setUp(() {
    dir = scratch('guards');
    path = '${dir.path}/s.db';
  });

  tearDown(() => dir.deleteSync(recursive: true));

  group('WAL and the busy timeout', () {
    test('the database is in WAL mode, which is kept in the file for the next opener', () {
      SqliteStore.open(path).close();
      final raw = sqlite3.open(path);
      addTearDown(raw.close);
      expect(raw.select('PRAGMA journal_mode').single.columnAt(0), 'wal');
    });

    test('the busy timeout is the one asked for', () {
      final core = StoreCore.open(path, StoreOptions(busyTimeoutMs: 321));
      addTearDown(core.close);
      expect(core.db.select('PRAGMA busy_timeout').single.columnAt(0), 321);
    });

    test('a writer that finds the database locked waits for it (up to the timeout)', () async {
      final storage = await SqliteStorage.open(path, busyTimeoutMs: 5000);
      addTearDown(storage.close);
      final other = sqlite3.open(path);
      addTearDown(other.close);
      other.execute('BEGIN IMMEDIATE');
      other.execute("INSERT INTO meta (key, value) VALUES ('held', '1')");
      final call = storage.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      var done = false;
      unawaited(call.then((_) => done = true, onError: (_) => done = true));
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(done, isFalse, reason: 'it waits for the lock');
      other.execute('COMMIT');
      expect(await call, containsPair('changeSeq', 1));
    });

    test('and gives up when the timeout is over', () async {
      final storage = await SqliteStorage.open(path, busyTimeoutMs: 150);
      addTearDown(storage.close);
      final other = sqlite3.open(path);
      addTearDown(other.close);
      other.execute('BEGIN IMMEDIATE');
      final t = Stopwatch()..start();
      await expectLater(
        storage.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1}),
        throwsA(isA<StorageError>().having((e) => e.message, 'message', contains('locked'))),
      );
      expect(t.elapsedMilliseconds, greaterThanOrEqualTo(120), reason: 'the timeout was waited');
      other.execute('ROLLBACK');
    });
  });

  group('a writing call starts with BEGIN IMMEDIATE', () {
    // A deferred transaction reads first (the row it replaces) and then needs the write lock; when
    // another process committed in between, SQLite refuses the upgrade AT ONCE (SQLITE_BUSY_SNAPSHOT),
    // whatever the timeout. Taking the lock first makes the call wait its turn instead.
    test('a write that was waiting behind another process\'s commit is not refused', () async {
      final storage = await SqliteStorage.open(path, busyTimeoutMs: 5000);
      addTearDown(storage.close);
      await storage.call('kv.put', {'ns': 'n', 'key': 'warm', 'json': 0});
      final other = sqlite3.open(path);
      addTearDown(other.close);
      other.execute('BEGIN IMMEDIATE');
      other.execute("INSERT INTO meta (key, value) VALUES ('held', '1')");
      final call = storage.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      await Future<void>.delayed(const Duration(milliseconds: 300));
      other.execute('COMMIT');
      await call;
      expect(await storage.call('kv.get', {'ns': 'n', 'key': 'k'}), containsPair('json', 1));
    });

    test('a reader is not blocked by the writer (WAL)', () async {
      final core = StoreCore.open(path);
      addTearDown(core.close);
      core.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      final other = sqlite3.open(path);
      addTearDown(other.close);
      other.execute('BEGIN IMMEDIATE');
      other.execute("INSERT INTO meta (key, value) VALUES ('held', '1')");
      expect(core.call('kv.get', {'ns': 'n', 'key': 'k'}), containsPair('json', 1));
      other.execute('ROLLBACK');
    });
  });

  group('the production store is the contract\'s operations only', () {
    late SqliteStore store;
    setUp(() => store = SqliteStore.open(path));
    tearDown(() => store.close());

    void refused(String op, Map<String, Object?> args) => expect(
      () => store.call(op, args),
      throwsA(isA<StorageError>().having((e) => e.code, 'code', 'invalid_argument')),
    );

    test('no test hooks', () {
      refused('clock.set', {'now': 1});
      refused('conformance.dump', {});
      refused('conformance.crashAfter', {'rows': 0});
    });

    test('arguments are the contract\'s: an unknown operation, a missing or extra argument', () {
      refused('chats.nope', {});
      refused('chats.put', {'id': 'a', 'title': 'x', 'createdAt': 1});
      refused('chats.put', {'id': 'a', 'title': 'x', 'createdAt': 1, 'contentAt': 1, 'extra': 1});
      refused('chats.put', {'id': '', 'title': 'x', 'createdAt': 1, 'contentAt': 1});
      refused('chats.list', {'limit': 501});
    });
  });

  group('the bytes', () {
    late StoreCore core;
    setUp(() => core = StoreCore.open(path, StoreOptions(clock: () => 1000)));
    tearDown(() => core.close());

    test('a part is a file named by its index, in a directory named by the hash', () {
      core.call('blobs.put', {'data': _b64('hello')});
      final sha = _sha('hello');
      final files = Directory(core.blobs.dirOf('local', sha)).listSync();
      expect(files.map((f) => f.uri.pathSegments.last), ['0.part']);
      expect(File(files.single.path).readAsStringSync(), 'hello');
    });

    test('the owner is a hash in the file system, never the id itself', () {
      core.call('blobs.put', {'owner': '../../x', 'data': _b64('hello')});
      expect(
        Directory(
          '$path-blobs',
        ).listSync().map((e) => e.uri.pathSegments.where((s) => s.isNotEmpty).last),
        [BlobFiles.ownerDirName('../../x')],
      );
      expect(BlobFiles.ownerDirName('../../x'), isNot(contains('.')));
    });

    test('a half-written part (a temporary file) is no part', () {
      final sha = _sha('abc');
      core.call('blobs.begin', {'sha256': sha, 'size': 3});
      core.call('blobs.putPart', {'sha256': sha, 'index': 0, 'data': _b64('abc')});
      File('${core.blobs.dirOf('local', sha)}/1.tmp-99').writeAsStringSync('xx');
      expect(core.call('blobs.begin', {'sha256': sha, 'size': 3}), {
        'state': 'incomplete',
        'parts': 1,
      });
      expect(core.call('blobs.commit', {'sha256': sha}), {'size': 3});
    });

    test('a part appears whole or not at all: a temporary name first, then a rename', () {
      final seen = <String>[];
      BlobFiles.beforeRename = (tmp, part) =>
          seen.add('temp:${tmp.existsSync()} part:${part.existsSync()} bytes:${tmp.lengthSync()}');
      addTearDown(() => BlobFiles.beforeRename = null);
      core.call('blobs.put', {'data': _b64('hello')});
      expect(seen, ['temp:true part:false bytes:5']);
      final left = Directory(core.blobs.dirOf('local', _sha('hello'))).listSync();
      expect(left.map((f) => f.uri.pathSegments.last), ['0.part'], reason: 'no temporary is left');
    });

    test('the sweep judges a file with no row under the write lock: a writer between its file '
        'and its commit keeps the file', () {
      final sha = _sha('inflight');
      final quick = StoreCore.open(path, StoreOptions(busyTimeoutMs: 100, clock: () => 1000));
      addTearDown(quick.close);
      // The writer's file is down and its row is not committed yet.
      core.blobs.writePart('local', sha, 0, utf8.encode('inflight'));
      final writer = sqlite3.open(path);
      addTearDown(writer.close);
      writer.execute('BEGIN IMMEDIATE');
      writer.execute(
        'INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) '
        "VALUES ('local', '$sha', 8, 1, 1000, 1000)",
      );
      // It waits for the lock and gives up (a sweep never throws: what it could not judge is left
      // for the next one); deciding without the lock would delete the file.
      quick.sweepOrphans('local');
      expect(core.blobs.blobsOf('local'), [sha]);
      writer.execute('COMMIT');
      quick.sweepOrphans('local');
      expect(core.blobs.blobsOf('local'), [sha], reason: 'its row is there now');
    });

    test('a file with no row (a crash between the file and the commit) is swept by the collector, '
        'whatever its age', () {
      final orphan = _sha('orphan');
      core.blobs.writePart('local', orphan, 0, utf8.encode('orphan'));
      final live = _sha('live');
      core.call('blobs.put', {'data': _b64('live')});
      expect(core.blobs.blobsOf('local'), unorderedEquals([orphan, live]));
      expect(core.call('blobs.collect', {}), {'removed': <String>[]});
      expect(core.blobs.blobsOf('local'), [live], reason: 'the orphan is gone, the blob stays');
    });

    test('the files of a collected blob go with its rows, and the sweep does not touch another '
        'owner\'s', () {
      core.call('blobs.put', {'data': _b64('mine')});
      core.call('blobs.put', {'owner': 'other', 'data': _b64('theirs')});
      // The grace is over for both; only the owner who collects loses.
      final later = StoreCore.open(path, StoreOptions(clock: () => 1000 + blobGraceMs + 1));
      addTearDown(later.close);
      expect(later.call('blobs.collect', {}), {
        'removed': [_sha('mine')],
      });
      expect(later.blobs.blobsOf('local'), isEmpty);
      expect(later.blobs.blobsOf('other'), [_sha('theirs')]);
    });

    test('a call that cannot write its file is rolled back: no row without its bytes', () {
      // Where the blob directory should be there is a file, so no directory can be made.
      File('$path-blobs').writeAsStringSync('not a directory');
      expect(
        () => core.call('blobs.put', {'data': _b64('hello')}),
        throwsA(isA<FileSystemException>()),
      );
      expect(core.db.select('SELECT * FROM blobs'), isEmpty);
      expect(core.db.autocommit, isTrue, reason: 'no transaction is left open');
      expect(core.call('blobs.has', {'sha256': _sha('hello')}), {'exists': false});
    });

    test('a commit that is refused leaves the parts, and a repeat of it works', () {
      final sha = _sha('abcdef');
      core.call('blobs.begin', {'sha256': sha, 'size': 6});
      core.call('blobs.putPart', {'sha256': sha, 'index': 0, 'data': _b64('abc')});
      expect(
        () => core.call('blobs.commit', {'sha256': sha}),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', 'blob_mismatch')),
      );
      expect(core.blobs.partIndexes('local', sha), [0]);
      core.call('blobs.putPart', {'sha256': sha, 'index': 1, 'data': _b64('def')});
      expect(core.call('blobs.commit', {'sha256': sha}), {'size': 6});
      expect(core.call('blobs.get', {'sha256': sha, 'offset': 2, 'length': 3}), {
        'data': _b64('cde'),
        'size': 6,
      });
    });
  });

  group('the collector keeps what is referenced and what is younger than the grace', () {
    test('exactly the grace is kept, a millisecond more is not (counted from lastTouched)', () {
      var now = 5000;
      final core = StoreCore.open(path, StoreOptions(clock: () => now));
      addTearDown(core.close);
      core.call('blobs.put', {'data': _b64('x')});
      now += blobGraceMs;
      expect(core.call('blobs.collect', {}), {'removed': <String>[]});
      now += 1;
      expect(core.call('blobs.collect', {}), {
        'removed': [_sha('x')],
      });
    });

    test('a blob a file references is never collected', () {
      var now = 0;
      final core = StoreCore.open(path, StoreOptions(clock: () => now));
      addTearDown(core.close);
      final sha = (core.call('blobs.put', {'data': _b64('x')}) as Map)['sha256']! as String;
      core.call('files.put', {'ns': 'w', 'path': 'f', 'sha256': sha});
      now += 10 * blobGraceMs;
      expect(core.call('blobs.collect', {}), {'removed': <String>[]});
      expect(core.call('blobs.has', {'sha256': sha}), {'exists': true});
    });
  });

  group('notices', () {
    test('a committed call is told to the other windows once, a failed one never', () {
      final store = SqliteStore.open(path);
      addTearDown(store.close);
      store.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1});
      expect(
        () => store.call('chats.rename', {'id': 'none', 'title': 'x'}),
        throwsA(isA<StorageError>()),
      );
      expect(store.takeNotices().map((n) => n.toJson()), [
        {'kind': 'kv', 'op': 'put', 'key': 'k', 'namespace': 'n'},
      ]);
      expect(store.takeNotices(), isEmpty);
    });

    test('a call whose COMMIT is refused is told to nobody, and nothing of it remains', () {
      final core = StoreCore.open(path);
      addTearDown(core.close);
      // A deferred constraint is checked by COMMIT itself: the rows of the call are accepted, then
      // the commit fails.
      core.db
        ..execute('PRAGMA foreign_keys = ON')
        ..execute('CREATE TABLE zz_parent (id INTEGER PRIMARY KEY)')
        ..execute(
          'CREATE TABLE zz_child (pid INTEGER REFERENCES zz_parent (id) '
          'DEFERRABLE INITIALLY DEFERRED)',
        )
        ..execute(
          'CREATE TRIGGER zz_t AFTER INSERT ON kv BEGIN INSERT INTO zz_child VALUES (99); END',
        );
      expect(
        () => core.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 1}),
        throwsA(isA<SqliteException>()),
      );
      expect(core.notices, isEmpty);
      expect(core.db.autocommit, isTrue);
      core.db.execute('DROP TRIGGER zz_t');
      expect(core.call('kv.get', {'ns': 'n', 'key': 'k'}), isNull);
      expect(core.call('kv.put', {'ns': 'n', 'key': 'k', 'json': 2}), containsPair('changeSeq', 1));
    });
  });

  test('a chat\'s references are read in one query, however many messages it has', () {
    final core = StoreCore.open(path, StoreOptions(clock: () => 1000));
    addTearDown(core.close);
    core.call('blobs.put', {'data': _b64('hello')});
    final sha = _sha('hello');
    // A chat's id that another one starts with, and ids a reference key has to encode.
    Map<String, Object?> save(String chat, Iterable<String> ids) => {
      'id': chat,
      'title': 't',
      'createdAt': 1,
      'contentAt': 1,
      'base': {'contentAt': 1, 'changeSeq': 1000000, 'known': <int>[]},
      'messages': [
        for (final id in ids)
          {
            'json': {'id': id, 'role': 'user', 'content': 'x'},
            'blobRefs': [sha],
          },
      ],
    };
    int reads(String op, Map<String, Object?> args) {
      var n = 0;
      core.onQuery = (sql) => n += sql.contains('FROM blob_refs') ? 1 : 0;
      core.call(op, args);
      core.onQuery = null;
      return n;
    }

    int held() => core.q('SELECT ref_id FROM blob_refs').length;

    final ids = [for (var i = 0; i < 20; i++) 'm $i/\u00e9~'];
    core.call('messages.saveChat', save('c/\u00e9 0', ['other']));
    expect(reads('messages.saveChat', save('c/\u00e9', ids)), 1);
    expect(held(), 21);
    expect(reads('messages.saveChat', save('c/\u00e9', ids.take(5))), 1);
    expect(held(), 6);
    expect(reads('chats.delete', {'id': 'c/\u00e9'}), 1);
    expect(held(), 1);
  });
}
