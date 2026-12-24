// The bytes of a complete blob against what its row says, and what the store does when they part:
// files lost behind the rows' back (a power loss that kept the rows but not the directory entries,
// another process's collection between a reader's snapshot and its file reads) are `blob_missing`,
// never empty or short bytes read as if they were the blob; a new upload heals the blob. Also the
// durability of a write (its directories are flushed before the commit) and the sweep that must
// never make a committed call look failed.
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:dudko_agent_store_sqlite/src/blob_files.dart';
import 'package:dudko_agent_store_sqlite/src/core.dart';
import 'package:dudko_agent_store_sqlite/src/dir_sync.dart';
import 'package:sqlite3/sqlite3.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

String _b64(String s) => base64Encode(utf8.encode(s));
String _sha(String s) => sha256.convert(utf8.encode(s)).toString();

Matcher _code(String code) => throwsA(isA<StorageError>().having((e) => e.code, 'code', code));

void main() {
  late Directory dir;
  late String path;
  late StoreCore core;

  setUp(() {
    dir = scratch('integrity');
    path = '${dir.path}/s.db';
    core = StoreCore.open(path, StoreOptions(clock: () => 1000));
  });

  tearDown(() {
    BlobFiles.beforeRead = null;
    BlobFiles.beforeStat = null;
    BlobFiles.beforeList = null;
    BlobFiles.beforeDelete = null;
    BlobFiles.whileWriting = null;
    BlobFiles.beforeRename = null;
    PartsSwap.beforeMove = null;
    BlobFiles.syncDir = fsyncDirectory;
    core.close();
    dir.deleteSync(recursive: true);
  });

  /// A blob in three parts, committed.
  String putThreeParts() {
    const text = 'abcdefghi';
    final sha = _sha(text);
    core.call('blobs.begin', {'sha256': sha, 'size': 9});
    for (final (i, piece) in ['abc', 'def', 'ghi'].indexed) {
      core.call('blobs.putPart', {'sha256': sha, 'index': i, 'data': _b64(piece)});
    }
    expect(core.call('blobs.commit', {'sha256': sha}), {'size': 9});
    return sha;
  }

  File part(String sha, int i) => File('${core.blobs.dirOf('local', sha)}/$i.part');

  group('a complete blob whose files are not what its row says', () {
    test(
      'a part that is gone: get is blob_missing, has is false, a put of the same bytes heals',
      () {
        core.call('blobs.put', {'data': _b64('hello')});
        final sha = _sha('hello');
        expect(core.call('blobs.has', {'sha256': sha}), {'exists': true});
        final createdAt = core.db.select('SELECT created_at FROM blobs').single['created_at'];
        part(sha, 0).deleteSync();

        expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
        expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});

        expect(core.call('blobs.put', {'data': _b64('hello')}), {'sha256': sha, 'size': 5});
        expect(core.call('blobs.has', {'sha256': sha}), {'exists': true});
        expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64('hello'), 'size': 5});
        expect(
          core.db.select('SELECT created_at FROM blobs').single['created_at'],
          createdAt,
          reason: 'the blob is healed, not made again',
        );
      },
    );

    test('the whole directory gone is the same', () {
      core.call('blobs.put', {'data': _b64('hello')});
      final sha = _sha('hello');
      Directory(core.blobs.dirOf('local', sha)).deleteSync(recursive: true);
      expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
      expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});
    });

    test('a part cut short is blob_missing, for a range inside what is left too', () {
      core.call('blobs.put', {'data': _b64('hello world')});
      final sha = _sha('hello world');
      final f = part(sha, 0);
      f.writeAsBytesSync(utf8.encode('hello'));
      expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
      expect(
        () => core.call('blobs.get', {'sha256': sha, 'offset': 0, 'length': 3}),
        _code('blob_missing'),
        reason: 'the bytes asked for are there, the blob is not whole',
      );
      expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});
      core.call('blobs.put', {'data': _b64('hello world')});
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64('hello world'), 'size': 11});
    });

    test('a part longer than the row says is blob_missing too', () {
      core.call('blobs.put', {'data': _b64('hello')});
      final sha = _sha('hello');
      part(sha, 0).writeAsBytesSync(utf8.encode('hello!!'));
      expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
      expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});
    });

    test('a hole in the numbering is blob_missing, though the lengths could add up', () {
      final sha = putThreeParts();
      // Part 1 goes and part 2 takes its place in the numbering: 0 and 2 are 6 bytes, not 9, so
      // pad part 2 to make the sum right. Only the numbering is wrong.
      part(sha, 1).deleteSync();
      part(sha, 2).writeAsBytesSync(utf8.encode('ghijkl'));
      expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
      expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});
    });

    test(
      'a file that vanishes while it is read (another process\'s collection) is blob_missing',
      () {
        core.call('blobs.put', {'data': _b64('hello')});
        final sha = _sha('hello');
        // Another process, with the grace over, collects between the reader's check and its read.
        final other = StoreCore.open(path, StoreOptions(clock: () => 1000 + blobGraceMs + 1));
        addTearDown(other.close);
        BlobFiles.beforeRead = (_) {
          BlobFiles.beforeRead = null;
          expect(other.call('blobs.collect', {}), {
            'removed': [sha],
          });
        };
        expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
      },
    );

    test('a file cut while it is read, after its length was looked at, is blob_missing too', () {
      core.call('blobs.put', {'data': _b64('hello world')});
      final sha = _sha('hello world');
      BlobFiles.beforeRead = (file) {
        BlobFiles.beforeRead = null;
        file.writeAsBytesSync(utf8.encode('hel'));
      };
      expect(() => core.call('blobs.get', {'sha256': sha}), _code('blob_missing'));
    });

    test(
      'a part that vanishes before its length is asked for makes the blob not whole, not an error',
      () {
        core.call('blobs.put', {'data': _b64('hello')});
        final sha = _sha('hello');
        BlobFiles.beforeStat = (file) {
          BlobFiles.beforeStat = null;
          file.deleteSync();
        };
        expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});
      },
    );

    test('an empty blob has no parts to lose: it reads as empty whatever is on disk', () {
      core.call('blobs.put', {'data': ''});
      final sha = _sha('');
      Directory(core.blobs.dirOf('local', sha)).deleteSync(recursive: true);
      expect(core.call('blobs.get', {'sha256': sha}), {'data': '', 'size': 0});
      expect(core.call('blobs.has', {'sha256': sha}), {'exists': true});
    });

    test('a file cannot be attached to bytes that are not there', () {
      core.call('blobs.put', {'data': _b64('hello')});
      final sha = _sha('hello');
      part(sha, 0).deleteSync();
      expect(
        () => core.call('files.put', {'ns': 'w', 'path': 'p', 'sha256': sha}),
        _code('blob_missing'),
      );
    });

    test(
      'begin on one starts the set again (new, no parts, no leftovers), and an upload heals it',
      () {
        final sha = putThreeParts();
        part(sha, 1).deleteSync();
        expect(core.call('blobs.begin', {'sha256': sha, 'size': 9}), {'state': 'new', 'parts': 0});
        expect(core.db.select('SELECT complete FROM blobs').single['complete'], 0);
        expect(
          core.blobs.partIndexes('local', sha),
          isEmpty,
          reason: 'what was left is not a part',
        );
        expect(core.call('blobs.has', {'sha256': sha}), {'exists': false});
        expect(core.call('blobs.get', {'sha256': sha}), isNull);

        for (final (i, piece) in ['abc', 'def', 'ghi'].indexed) {
          core.call('blobs.putPart', {'sha256': sha, 'index': i, 'data': _b64(piece)});
        }
        expect(core.call('blobs.commit', {'sha256': sha}), {'size': 9});
        expect(core.call('blobs.get', {'sha256': sha, 'offset': 2, 'length': 5}), {
          'data': _b64('cdefg'),
          'size': 9,
        });
      },
    );

    test('begin on a whole one still says complete', () {
      final sha = putThreeParts();
      expect(core.call('blobs.begin', {'sha256': sha, 'size': 9}), {
        'state': 'complete',
        'parts': 3,
      });
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64('abcdefghi'), 'size': 9});
    });

    test('a put of whole bytes does not rewrite them', () {
      core.call('blobs.put', {'data': _b64('hello')});
      var writes = 0;
      BlobFiles.beforeRename = (_, _) => writes++;
      addTearDown(() => BlobFiles.beforeRename = null);
      core.call('blobs.put', {'data': _b64('hello')});
      expect(writes, 0);
    });
  });

  group('a write is durable before it commits: its directories are flushed', () {
    test(
      'the part\'s directory and the parent of each directory the write made, after the rename',
      () {
        final flushed = <String>[];
        final partFileSeen = <bool>[];
        final real = BlobFiles.syncDir;
        final sha = _sha('hello');
        BlobFiles.syncDir = (p) {
          flushed.add(p);
          // The rename is done by the time anything is flushed: the new name is what is made durable.
          partFileSeen.add(File('${core.blobs.dirOf('local', sha)}/0.part').existsSync());
          real(p);
        };
        core.call('blobs.put', {'data': _b64('hello')});
        final blobDir = core.blobs.dirOf('local', sha);
        final shard = Directory(blobDir).parent.path;
        final owner = Directory(shard).parent.path;
        final root = Directory(owner).parent.path;
        expect(flushed, [blobDir, shard, owner, root, Directory(root).parent.path]);
        expect(
          root,
          '$path-blobs',
          reason: 'the root of the blobs, and its parent is the database\'s',
        );
        expect(partFileSeen, everyElement(isTrue));
      },
    );

    test('a directory that already exists is not flushed again for a second part', () {
      final sha = _sha('abcdef');
      core.call('blobs.begin', {'sha256': sha, 'size': 6});
      core.call('blobs.putPart', {'sha256': sha, 'index': 0, 'data': _b64('abc')});
      final flushed = <String>[];
      final real = BlobFiles.syncDir;
      BlobFiles.syncDir = (p) {
        flushed.add(p);
        real(p);
      };
      core.call('blobs.putPart', {'sha256': sha, 'index': 1, 'data': _b64('def')});
      expect(flushed, [core.blobs.dirOf('local', sha)], reason: 'only the new name');
    });

    for (final failAt in [0, 1, 4]) {
      test(
        'a flush that fails (the ${failAt + 1}. of 5) fails the write: nothing of it remains',
        () {
          var n = 0;
          BlobFiles.syncDir = (p) {
            if (n++ == failAt) throw FileSystemException('cannot flush the directory to disk', p);
          };
          expect(
            () => core.call('blobs.put', {'data': _b64('hello')}),
            throwsA(isA<FileSystemException>()),
          );
          expect(core.db.select('SELECT * FROM blobs'), isEmpty);
          expect(core.db.autocommit, isTrue, reason: 'no transaction is left open');
          BlobFiles.syncDir = fsyncDirectory;
          expect(core.call('blobs.has', {'sha256': _sha('hello')}), {'exists': false});
          // The files it left are an orphan, which the collector removes.
          expect(core.call('blobs.collect', {}), {'removed': <String>[]});
          expect(core.blobs.blobsOf('local'), isEmpty);
        },
      );
    }

    test('the real flush works on a directory', () {
      fsyncDirectory(dir.path);
    }, skip: Platform.isWindows ? 'no directory handles to flush on Windows' : false);

    test('and fails on what is not a directory (so O_DIRECTORY is the platform\'s own value)', () {
      final file = File('${dir.path}/plain')..writeAsStringSync('x');
      expect(() => fsyncDirectory(file.path), throwsA(isA<FileSystemException>()));
      expect(() => fsyncDirectory('${dir.path}/missing'), throwsA(isA<FileSystemException>()));
    }, skip: Platform.isWindows ? 'no directory handles to flush on Windows' : false);
  });

  group('what the collector cannot do after a commit never undoes the commit', () {
    /// Two collectable blobs; the one that sorts first has a directory that cannot be removed.
    ({String bad, String good}) twoCollectable() {
      core.call('blobs.put', {'data': _b64('one')});
      core.call('blobs.put', {'data': _b64('two')});
      final shas = [_sha('one'), _sha('two')]..sort();
      return (bad: shas[0], good: shas[1]);
    }

    test('a removal that fails (whatever it throws) leaves the collection reported as done', () {
      final later = StoreCore.open(path, StoreOptions(clock: () => 1000 + blobGraceMs + 1));
      addTearDown(later.close);
      final t = twoCollectable();
      BlobFiles.beforeDelete = (owner, sha) {
        if (sha == t.bad) throw StateError('the disk said no');
      };
      expect(later.call('blobs.collect', {}), {
        'removed': [t.bad, t.good],
      });
      expect(later.db.select('SELECT * FROM blobs'), isEmpty, reason: 'the rows are gone');
      expect(later.blobs.blobsOf('local'), [
        t.bad,
      ], reason: 'the other one was swept: a failure of one does not stop the rest');
      // The next collection finishes what it could not.
      BlobFiles.beforeDelete = null;
      expect(later.call('blobs.collect', {}), {'removed': <String>[]});
      expect(later.blobs.blobsOf('local'), isEmpty);
    });

    test('a collection whose sweep cannot even list the files is still a collection', () {
      final later = StoreCore.open(path, StoreOptions(clock: () => 1000 + blobGraceMs + 1));
      addTearDown(later.close);
      twoCollectable();
      BlobFiles.beforeList = (owner) => throw StateError('the disk said no');
      expect(later.call('blobs.collect', {}), {
        'removed': [_sha('one'), _sha('two')]..sort(),
      });
      expect(later.db.select('SELECT * FROM blobs'), isEmpty);
      BlobFiles.beforeList = null;
      later.call('blobs.collect', {});
      expect(later.blobs.blobsOf('local'), isEmpty, reason: 'the next collection did it');
    });

    test('a sweep that is refused the lock goes on to the next one and does not throw', () {
      final t = twoCollectable();
      // Both are orphans now.
      core.db.execute('DELETE FROM blobs');
      BlobFiles.beforeDelete = (owner, sha) {
        if (sha == t.bad) throw StateError('the disk said no');
      };
      core.sweepOrphans('local');
      expect(core.blobs.blobsOf('local'), [t.bad]);
    });
  });

  group('a put over an unfinished upload', () {
    const text = 'abcdefghi';
    final sha = _sha(text);

    /// Two parts of an upload that was never committed.
    void begin() {
      core.call('blobs.begin', {'sha256': sha, 'size': 9});
      core.call('blobs.putPart', {'sha256': sha, 'index': 0, 'data': _b64('abc')});
      core.call('blobs.putPart', {'sha256': sha, 'index': 1, 'data': _b64('def')});
    }

    /// Every file of the blob and what is in it.
    Map<String, String> files() => {
      for (final f in Directory(core.blobs.dirOf('local', sha)).listSync().whereType<File>())
        f.uri.pathSegments.last: f.readAsStringSync(),
    };

    /// The upload is as it was, and can be finished.
    void expectUntouched() {
      expect(files(), {'0.part': 'abc', '1.part': 'def'});
      expect(core.db.autocommit, isTrue, reason: 'no transaction is left open');
      expect(core.call('blobs.begin', {'sha256': sha, 'size': 9}), {
        'state': 'incomplete',
        'parts': 2,
      });
      core.call('blobs.putPart', {'sha256': sha, 'index': 2, 'data': _b64('ghi')});
      expect(core.call('blobs.commit', {'sha256': sha}), {'size': 9});
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64(text), 'size': 9});
    }

    void putFails([Matcher error = const TypeMatcher<FileSystemException>()]) =>
        expect(() => core.call('blobs.put', {'data': _b64(text)}), throwsA(error));

    test('what a process killed half way through leaves is parts with no gap', () {
      begin();
      final seen = <List<int>>[];
      PartsSwap.beforeMove = (_) => seen.add(core.blobs.partIndexes('local', sha));
      BlobFiles.beforeRename = (_, _) => throw const FileSystemException('cannot rename');
      putFails();
      // Setting aside, highest first; then putting back, lowest first.
      expect(seen, [
        [0, 1],
        [0],
        <int>[],
        [0],
      ]);
    });

    test('a file that cannot be opened loses none of its parts', () {
      begin();
      // A directory where the temporary file of this put goes.
      Directory('${core.blobs.dirOf('local', sha)}/0.tmp-$pid').createSync();
      putFails();
      expectUntouched();
    });

    test('a disk that fills up half way loses none of them, and nothing is left of the try', () {
      begin();
      BlobFiles.whileWriting = (_) => throw const FileSystemException('no space left on device');
      putFails();
      BlobFiles.whileWriting = null;
      expectUntouched();
    });

    test('a file that cannot be renamed into place loses none of them', () {
      begin();
      BlobFiles.beforeRename = (_, _) => throw const FileSystemException('cannot rename');
      putFails();
      BlobFiles.beforeRename = null;
      expectUntouched();
    });

    test('a directory that cannot be flushed loses none of them', () {
      begin();
      BlobFiles.syncDir = (p) => throw FileSystemException('cannot flush', p);
      expect(
        () => core.call('blobs.put', {'data': _b64(text)}),
        throwsA(isA<FileSystemException>()),
      );
      BlobFiles.syncDir = fsyncDirectory;
      expectUntouched();
    });

    test('a COMMIT that fails (the disk filled up after the file) loses none of them', () {
      begin();
      final other = sqlite3.open(path)..execute('PRAGMA busy_timeout = 0');
      addTearDown(other.close);
      // Whether the write lock was held each time the files were flushed, the undoing included.
      final held = <bool>[];
      BlobFiles.syncDir = (p) {
        try {
          other.execute('BEGIN IMMEDIATE');
          other.execute('ROLLBACK');
          held.add(false);
        } on SqliteException {
          held.add(true);
        }
        fsyncDirectory(p);
      };
      core.db.commitFilter = () => false;
      putFails(isA<SqliteException>());
      core.db.commitFilter = null;
      expect(held, [true, true], reason: 'the write, then the parts put back');
      BlobFiles.syncDir = fsyncDirectory;
      expectUntouched();
    });

    test('a COMMIT that fails leaves alone a blob another call finished meanwhile', () {
      begin();
      final other = StoreCore.open(path, StoreOptions(clock: () => 1000));
      addTearDown(other.close);
      core.db.commitFilter = () => false;
      core.beforeLockRetaken = () => other.call('blobs.put', {'data': _b64(text)});
      putFails(isA<SqliteException>());
      core.db.commitFilter = null;
      core.beforeLockRetaken = null;
      expect(files(), {'0.part': text});
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64(text), 'size': 9});
    });

    test('a failure takes back a part 0 that was not there before', () {
      core.call('blobs.begin', {'sha256': sha, 'size': 9});
      core.call('blobs.putPart', {'sha256': sha, 'index': 1, 'data': _b64('def')});
      BlobFiles.syncDir = (p) => throw FileSystemException('cannot flush', p);
      putFails();
      expect(files(), {'1.part': 'def'});
    });

    test('a part that cannot be written leaves no temporary file', () {
      begin();
      BlobFiles.beforeRename = (_, _) => throw const FileSystemException('cannot rename');
      expect(
        () => core.call('blobs.putPart', {'sha256': sha, 'index': 2, 'data': _b64('ghi')}),
        throwsA(isA<FileSystemException>()),
      );
      BlobFiles.beforeRename = null;
      expectUntouched();
    });

    test('parts a crash left set aside are no parts, and the collector removes them', () {
      core.call('blobs.put', {'data': _b64(text)});
      final stale = File('${core.blobs.dirOf('local', sha)}/1.old-4242')..writeAsStringSync('def');
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64(text), 'size': 9});
      core.call('blobs.collect', {});
      expect(stale.existsSync(), isFalse);
      expect(files(), {'0.part': text});
    });

    test('one that succeeds leaves the whole as the only file', () {
      begin();
      expect(core.call('blobs.put', {'data': _b64(text)}), {'sha256': sha, 'size': 9});
      expect(files(), {'0.part': text});
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64(text), 'size': 9});
    });
  });

  group('temporary files a crash left', () {
    test('writing a part removes them from the blob\'s directory', () {
      final sha = _sha('abcdef');
      core.call('blobs.begin', {'sha256': sha, 'size': 6});
      core.call('blobs.putPart', {'sha256': sha, 'index': 0, 'data': _b64('abc')});
      final stale = File('${core.blobs.dirOf('local', sha)}/5.tmp-4242')..writeAsStringSync('xx');
      final other = File('${core.blobs.dirOf('local', sha)}/notes.txt')..writeAsStringSync('keep');
      core.call('blobs.putPart', {'sha256': sha, 'index': 1, 'data': _b64('def')});
      expect(stale.existsSync(), isFalse);
      expect(other.existsSync(), isTrue, reason: 'only temporaries go');
      expect(part(sha, 0).existsSync(), isTrue);
      expect(core.call('blobs.commit', {'sha256': sha}), {'size': 6});
    });

    test('the sweep removes them from the directory of a blob that has a row', () {
      core.call('blobs.put', {'data': _b64('hello')});
      final sha = _sha('hello');
      final stale = File('${core.blobs.dirOf('local', sha)}/0.tmp-4242')..writeAsStringSync('xx');
      core.call('blobs.collect', {});
      expect(stale.existsSync(), isFalse);
      expect(core.call('blobs.get', {'sha256': sha}), {'data': _b64('hello'), 'size': 5});
    });
  });
}
