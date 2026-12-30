// The old database is the data only while the move is not complete. These tests hold the rules of
// `lib/storage/start_io.dart` that keep it so, over real files:
//
// - a new store that is there and cannot be opened is NEVER answered with the old database: the
//   person is asked (try again, a copy of the files, quit), nothing is opened, nothing is made;
// - the old database is only opened where it is, and a launch that runs on it holds the move's lock
//   until it ends, so that no other window completes the move under it;
// - "Delete everything" on such a launch lands on the new store, never on a file the next launch
//   does not read, and says it when something could not be removed.

// The old database is written through the deprecated sembast stores, as the releases before the
// storage ports did.
// ignore_for_file: deprecated_member_use

// Some of these start `dart run` for another process (`helpers/child.dart`), which compiles first:
// twenty seconds each on a busy machine, and a test starts it more than once.
@Timeout(Duration(minutes: 3))
library;

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:archive/archive.dart' show ZipDecoder;
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start.dart';
import 'package:dudko_agent_app/storage/start_io.dart' as io;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ChatRecord, VirtualFileSystem;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart' show SqliteStorage;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast.dart' show Database;

import 'helpers/child.dart';
import 'helpers/old_database.dart';
import 'helpers/start_files.dart';

class _GaveUp implements Exception {}

/// A database that is only closed: all a launch that stays on the old database asks of it before
/// "Delete everything" (the stores over it are made when they are used). Anything else asked of it
/// is kept in [touched] (and fails).
class _ClosableDb implements Database {
  var closed = 0;
  var failClose = false;
  final touched = <String>[];

  @override
  Future<void> close() async {
    closed++;
    if (failClose) throw StateError('cannot close');
  }

  @override
  dynamic noSuchMethod(Invocation invocation) {
    touched.add('${invocation.memberName}');
    return super.noSuchMethod(invocation);
  }
}

/// The new store's file turned into what is not a database (and its log gone).
void spoil() {
  for (final f in ['$newPath-wal', '$newPath-shm']) {
    if (File(f).existsSync()) File(f).deleteSync();
  }
  File(newPath).writeAsBytesSync(Uint8List.fromList(List.filled(8192, 0x41)));
}

/// What `openOld` was asked to open.
List<String> countOpens() {
  final opened = <String>[];
  final real = io.openOld;
  io.openOld = (path) {
    opened.add(path);
    return real(path);
  };
  return opened;
}

Future<void> giveUp(StorageBlocked _) async => throw _GaveUp();

void main() {
  useLaunchDir();

  group('a new store that cannot be opened is never answered with the old database', () {
    test('after the move was complete: the person is asked, sembast is not opened, the old file is '
        'not touched, and a retry that works goes on', () async {
      await writeOldDatabase(oldPath);
      await launch();
      await stop();
      final good = File(newPath).readAsBytesSync();
      final before = File(oldPath).readAsBytesSync();
      final modified = File(oldPath).lastModifiedSync();
      spoil();
      final opened = countOpens();
      var moves = 0;
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
        moves++;
        return migrateFromSembast(legacy: legacy, backend: backend, options: options);
      };

      final watch = Watch();
      final run = await launch(
        watch: watch,
        save: (_, _) async => true,
        onBlocked: (b) async {
          // The person tries again after what was wrong is put right.
          File(newPath).writeAsBytesSync(good);
        },
      );

      expect(watch.blocked, hasLength(1), reason: 'the person was asked once');
      expect(watch.blocked.single.detail, isNotEmpty);
      expect(watch.blocked.single.export, isNotNull, reason: 'a copy of the files can be saved');
      expect(opened, isEmpty, reason: 'sembast is not opened');
      expect(moves, 0);
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      expect(File(oldPath).readAsBytesSync(), before);
      expect(File(oldPath).lastModifiedSync(), modified);
    });

    test('without a way to ask, the start fails and opens nothing', () async {
      await writeOldDatabase(oldPath);
      await launch();
      await stop();
      spoil();
      final opened = countOpens();
      await expectLater(launch(), throwsA(isA<StorageUnavailable>()));
      expect(opened, isEmpty);
    });

    test('after "delete everything" the store does not open: no old database is made', () async {
      final run = await launch();
      expect(identical(await run.storage.deleteEverything(), run.storage), isTrue);
      await stop();
      expect(File(oldPath).existsSync(), isFalse);
      spoil();
      final opened = countOpens();

      await expectLater(launch(onBlocked: giveUp), throwsA(isA<_GaveUp>()));

      expect(opened, isEmpty);
      expect(File(oldPath).existsSync(), isFalse, reason: 'the old database is never made');
      expect(File(oldTempPath).existsSync(), isFalse);
    });

    test('a fresh install has no old database to look at: no note is kept', () async {
      final run = await launch();
      await run.start.afterFirstFrame!();
      final note = await (run.storage as PortStorage).backend.call('kv.get', {
        'ns': 'app',
        'key': 'legacy-check',
      });
      expect(note, isNull);
    });

    test('a store that is there and was never complete, and does not open, is the same', () async {
      await writeOldDatabase(oldPath);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final first = await launch();
      expect(first.start.failed, isTrue);
      await stop();
      spoil();
      final opened = countOpens();
      final watch = Watch();
      await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
      expect(watch.blocked, hasLength(1));
      expect(opened, isEmpty);
    });

    test('a store that is there, is not complete and opens: the old database is the data, as '
        'before', () async {
      await writeOldDatabase(oldPath);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final first = await launch();
      expect(first.start.failed, isTrue);
      await stop();
      expect(File(newPath).existsSync(), isTrue, reason: 'the store is there, not complete');

      final opened = countOpens();
      final watch = Watch();
      final second = await launch(watch: watch, onBlocked: giveUp);
      expect(watch.blocked, isEmpty, reason: 'nobody is asked');
      expect(second.start.failed, isTrue);
      expect(second.storage.onPorts, isFalse);
      expect(opened, [oldPath]);
      expect([for (final c in await second.storage.chats.list()) c.id], ['chat-1']);
    });

    test('a store that cannot be made leaves the old database the data, and none nowhere to go '
        'blocks', () async {
      io.openNew = (_, _) async => throw StateError('no room');
      await writeOldDatabase(oldPath);
      final run = await launch(onBlocked: giveUp);
      expect(run.start.failed, isTrue);
      expect(run.storage.onPorts, isFalse);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      expect(File(newPath).existsSync(), isFalse);
      expect(await tryLock(oldPath), 'busy', reason: 'this launch runs on the old database');
      await stop();
      expect(await tryLock(oldPath), 'got');

      // The old database that cannot be opened is no way out either.
      io.openOld = (_) async => throw StateError('not a database');
      final watch = Watch();
      await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
      expect(watch.blocked.single.detail, contains('not a database'));
      io.openOld = defaults.openOld;

      // Nothing to fall back to: the old database is not made for it.
      File(oldPath).deleteSync();
      await expectLater(
        launch(
          save: (_, _) async => true,
          onBlocked: (b) async {
            // And nothing to copy: said, not an empty file saved.
            await expectLater(b.export!(), throwsA(isA<StateError>()));
            throw _GaveUp();
          },
        ),
        throwsA(isA<_GaveUp>()),
      );
      expect(File(oldPath).existsSync(), isFalse);
    });

    test('a store that another window made while this one could not: look again, it is the '
        'data', () async {
      await writeOldDatabase(oldPath);
      var tries = 0;
      io.openNew = (sqlite, blobs) async {
        if (tries++ == 0) {
          // The other window makes the file now, and this window's own try failed.
          await (await defaults.openNew(sqlite, blobs)).close();
          throw StateError('no room');
        }
        return defaults.openNew(sqlite, blobs);
      };
      final opened = countOpens();
      final run = await launch(onBlocked: giveUp);
      expect(tries, 2);
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(opened, isEmpty, reason: 'the old database was not opened');
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });

    test('a move that failed after another window completed it is not a launch on the old '
        'database', () async {
      await writeOldDatabase(oldPath);
      io.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            await migrateFromSembast(legacy: legacy, backend: backend, options: options);
            throw StateError('lost the answer');
          };
      final opened = countOpens();
      final run = await launch(onBlocked: giveUp);
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(opened, isEmpty);
      expect(await tryLock(oldPath), 'got', reason: 'nothing holds the old database');
    });

    test('a store that opens and cannot be read is the same as one that does not open', () async {
      await writeOldDatabase(oldPath);
      await launch();
      await stop();
      // The first page (the header and the schema) is as it was; what is behind it is not.
      final bytes = File(newPath).readAsBytesSync();
      expect(bytes.length, greaterThan(8192));
      for (var i = 4096; i < bytes.length; i++) {
        bytes[i] = 0xFF;
      }
      File(newPath).writeAsBytesSync(bytes);
      for (final f in ['$newPath-wal', '$newPath-shm']) {
        if (File(f).existsSync()) File(f).deleteSync();
      }
      final opened = countOpens();
      final watch = Watch();
      await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
      expect(watch.blocked, hasLength(1));
      expect(opened, isEmpty);
    });

    test(
      'a store that opens and then cannot be read (the check of "complete" fails): blocked',
      () async {
        await writeOldDatabase(oldPath);
        await launch();
        await stop();
        io.openNew = (sqlite, blobs) async {
          final store = await defaults.openNew(sqlite, blobs);
          // Hurt behind the open store, as a disk that fails does: the first page is as it was.
          final bytes = File(sqlite).readAsBytesSync();
          for (var i = 4096; i < bytes.length; i++) {
            bytes[i] = 0xFF;
          }
          File(sqlite).writeAsBytesSync(bytes);
          return store;
        };
        final opened = countOpens();
        final watch = Watch();
        await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
        expect(watch.blocked, hasLength(1));
        expect(opened, isEmpty);
      },
    );

    test(
      'a fresh install whose new store cannot be marked: blocked, no old database is made',
      () async {
        io.markComplete = (_) async => throw StateError('read-only');
        final opened = countOpens();
        final watch = Watch();
        await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
        expect(watch.blocked.single.detail, contains('read-only'));
        expect(opened, isEmpty);
        expect(File(oldPath).existsSync(), isFalse);
      },
    );

    test('the old database is opened only where it is: never made', () async {
      await expectLater(defaults.openOld(oldPath), throwsA(anything));
      expect(File(oldPath).existsSync(), isFalse);
    });

    test('a compaction that was cut short (only `~<name>` is left) is the old database, not a '
        'fresh install', () async {
      await writeOldDatabase(oldPath);
      File(oldPath).renameSync(oldTempPath);
      final run = await launch();
      expect(run.updating, 1, reason: 'there is an old database to move');
      expect(run.start.failed, isFalse);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      expect(File(oldTempPath).existsSync(), isFalse);
    });

    test(
      'what is offered: a copy of the files, saved where the person picks; quit on a computer',
      () async {
        await writeOldDatabase(oldPath);
        final first = await launch();
        final files = VirtualFileSystem(store: first.storage.files, namespace: 'demo');
        await files.write('/notes/big.txt', 'big text, ' * 30000);
        await stop();
        expect(blobFiles(), greaterThan(0));
        spoil();
        // What a store that was cut off leaves: its log, not yet in the file.
        File('$newPath-wal').writeAsBytesSync([1, 2, 3]);
        File('$newPath-shm').writeAsBytesSync([4, 5, 6]);
        // (A real open of these would reset them: the copy is of the files as they were.)
        io.openNew = (_, _) async => throw StateError('malformed');

        String? name;
        Uint8List? saved;
        var answer = true;
        StorageBlocked? seen;
        await expectLater(
          launch(
            save: (n, bytes) async {
              name = n;
              saved = bytes;
              return answer;
            },
            onBlocked: (b) async {
              seen = b;
              expect(await b.export!(), isTrue);
              answer = false;
              expect(await b.export!(), isFalse, reason: 'the person cancelled');
              throw _GaveUp();
            },
          ),
          throwsA(isA<_GaveUp>()),
        );
        expect(name, matches(RegExp(r'^agent-data-\d{8}\.zip$')));
        final entries = {for (final f in ZipDecoder().decodeBytes(saved!)) f.name: f.readBytes()};
        expect(entries.keys, contains(dbName));
        expect(entries.keys, contains('dudko-agent-demo.sqlite'));
        expect(
          entries.keys.where((k) => k.startsWith('dudko-agent-demo.sqlite-blobs/')),
          isNotEmpty,
          reason: 'the blobs',
        );
        expect(entries['dudko-agent-demo.sqlite-wal'], [1, 2, 3]);
        expect(entries['dudko-agent-demo.sqlite-shm'], [4, 5, 6]);
        expect(entries['dudko-agent-demo.sqlite'], File(newPath).readAsBytesSync());
        expect(entries[dbName], File(oldPath).readAsBytesSync());
        expect(
          seen!.quit != null,
          Platform.isLinux || Platform.isMacOS || Platform.isWindows,
          reason: 'quit is a computer\'s',
        );

        // Without the person's dialog there is nothing to offer a copy with.
        StorageBlocked? plain;
        await expectLater(
          launch(
            onBlocked: (b) async {
              plain = b;
              throw _GaveUp();
            },
          ),
          throwsA(isA<_GaveUp>()),
        );
        expect(plain!.export, isNull);
      },
    );
  });

  group('the launch that runs on the old database holds the move\'s lock', () {
    Future<Run> fallback() async {
      await writeOldDatabase(oldPath);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      io.migrateOld = defaults.migrateOld;
      return run;
    }

    test('nobody else takes it until the launch ends (in this process)', () async {
      await fallback();
      final lock = MigrationLock.beside(oldPath);
      await expectLater(
        lock.acquire(timeout: const Duration(milliseconds: 300)),
        throwsA(isA<TimeoutException>()),
      );
      await stop();
      final lease = await lock.acquire(timeout: const Duration(seconds: 5));
      await lease.release();
    });

    test('nobody else takes it until the launch ends (another process)', () async {
      await fallback();
      expect(await tryLock(oldPath), 'busy');
      await stop();
      expect(await tryLock(oldPath), 'got');
    });

    test('a window that finds it held waits, says why, and goes on when it is let go (another '
        'process holds it)', () async {
      await writeOldDatabase(oldPath);
      final stopFile = '${dir.path}/stop-holding';
      final holder = await Child.start('test/support/hold_lock.dart', [oldPath, stopFile]);
      await holder.saw('locked');

      final watch = Watch();
      final done = launch(watch: watch);
      var finished = false;
      unawaited(done.then((_) => finished = true, onError: (_) => finished = true));
      for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      expect(watch.waits, [true], reason: 'it says it waits');
      expect(watch.updating, 1, reason: 'on the "updating" screen');
      expect(watch.screens, ['updating', 'waiting']);
      await Future<void>.delayed(const Duration(milliseconds: 600));
      expect(finished, isFalse, reason: 'it moves nothing while the other holds the old database');
      expect(blobFiles(), 0);

      File(stopFile).writeAsStringSync('go');
      await holder.saw('released');
      final run = await done.timeout(const Duration(seconds: 60));
      expect(watch.waits, [true, false]);
      expect(watch.screens, [
        'updating',
        'waiting',
        'resumed',
      ], reason: 'put up once: the move after the wait does not put it up again');
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });

    test(
      'a window that waited finds the move done by the other one, and does not move again',
      () async {
        await writeOldDatabase(oldPath);
        final held = await MigrationLock.beside(oldPath).acquire();
        var moves = 0;
        io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
          moves++;
          return migrateFromSembast(legacy: legacy, backend: backend, options: options);
        };
        final watch = Watch();
        final done = launch(watch: watch);
        for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
        expect(watch.waits, [true]);
        // The other window's move, into the same new store, while this one waits.
        final other = await SqliteStorage.open(newPath, blobDir: '$newPath-blobs');
        final legacy = await openLegacyDatabase(oldPath);
        await migrateFromSembast(
          legacy: legacy,
          backend: other,
          options: MigrationOptions(lock: MigrationLock.inIsolate('the other window')),
        );
        await legacy.close();
        await other.close();
        await held.release();

        final run = await done.timeout(const Duration(seconds: 60));
        expect(watch.waits, [true, false]);
        expect(moves, 0, reason: 'it was done: this window moves nothing');
        expect(run.start.failed, isFalse);
        expect(run.storage.onPorts, isTrue);
        expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      },
    );

    test('a second window waits behind a launch that runs on the old database, and then moves '
        'it', () async {
      final a = await fallback();
      final watch = Watch();
      final b = launch(watch: watch);
      for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      expect(watch.waits, [true]);
      // The first window writes the old database meanwhile: it is the data, and it is held.
      await a.storage.putChat(
        const ChatRecord(
          id: 'chat-while-waiting',
          title: 'While waiting',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'written on the old database'},
          ],
        ),
      );
      await a.storage.close();
      final run = await b.timeout(const Duration(seconds: 60));
      expect(watch.waits, [true, false]);
      expect(run.storage.onPorts, isTrue);
      expect([for (final c in await run.storage.chats.list()) c.id]..sort(), [
        'chat-1',
        'chat-while-waiting',
      ], reason: 'what the first window wrote is moved with the rest');
    });
  });

  group('whatever goes wrong, the person gets the screen and a way to try again', () {
    test('a lock that cannot be taken: blocked once, nothing opened, and a retry that works goes '
        'on', () async {
      await writeOldDatabase(oldPath);
      // The opener of the lock file fails (a full disk fails the same way).
      Directory('$oldPath.migrate.lock').createSync();
      final opened = countOpens();
      final watch = Watch();
      final run = await launch(
        watch: watch,
        onBlocked: (b) async {
          expect(b.detail, isNotEmpty);
          Directory('$oldPath.migrate.lock').deleteSync();
        },
      );
      expect(watch.blocked, hasLength(1));
      expect(opened, isEmpty, reason: 'sembast is not opened over a store that is there');
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });

    test('without a way to ask: StorageUnavailable, not a start that never ends', () async {
      await writeOldDatabase(oldPath);
      Directory('$oldPath.migrate.lock').createSync();
      await expectLater(launch(), throwsA(isA<StorageUnavailable>()));
    });

    test(
      'the folder that cannot be made: blocked with nothing to copy, and a retry goes on',
      () async {
        final blocker = File('${dir.path}/in-the-way')..writeAsStringSync('a file');
        final inside = '${blocker.path}/data';
        final watch = Watch();
        final run = await launch(
          supportPath: inside,
          watch: watch,
          save: (_, _) async => true,
          onBlocked: (b) async {
            expect(b.folder, isNull, reason: 'no files to name');
            expect(b.export, isNull, reason: 'nothing to copy');
            blocker.deleteSync();
          },
        );
        expect(watch.blocked, hasLength(1));
        expect(run.storage.onPorts, isTrue);
        expect(File('$inside/dudko-agent-demo.sqlite').existsSync(), isTrue);
      },
    );

    test('the support directory that cannot be found: the same', () async {
      final watch = Watch();
      await expectLater(
        startStorage(
          databaseName: dbName,
          options: StorageStartOptions(
            onBlocked: (b) async {
              watch.blocked.add(b);
              throw _GaveUp();
            },
            log: watch.log.add,
          ),
        ),
        throwsA(isA<_GaveUp>()),
      );
      expect(watch.blocked.single.folder, isNull);
      expect(watch.blocked.single.export, isNull);
    });

    test(
      'a compaction that was cut short is put back under the lock: a window waits for it',
      () async {
        await writeOldDatabase(oldPath);
        File(oldPath).renameSync(oldTempPath);
        final held = await MigrationLock.beside(oldPath).acquire();
        final watch = Watch();
        final done = launch(watch: watch);
        for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
        expect(watch.waits, [true], reason: 'it says it waits');
        expect(watch.screens, [
          'updating',
          'waiting',
        ], reason: 'nothing is moving yet, and the waiting line has a screen to be on');
        expect(File(oldTempPath).existsSync(), isTrue, reason: 'nothing was renamed meanwhile');
        await held.release();
        final run = await done.timeout(const Duration(seconds: 60));
        expect(watch.waits, [true, false]);
        expect(watch.screens, [
          'updating',
          'waiting',
          'resumed',
        ], reason: 'put up once: the move after the wait does not put it up again');
        expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
        expect(File(oldTempPath).existsSync(), isFalse);
      },
    );

    test('a window that waits because its own store cannot be made, and another window runs on '
        'the old database, shows the screen that says so', () async {
      await writeOldDatabase(oldPath);
      final held = await MigrationLock.beside(oldPath).acquire();
      io.openNew = (_, _) async => throw StateError('no room');
      final watch = Watch();
      final done = launch(watch: watch, onBlocked: giveUp);
      for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      expect(watch.waits, [true], reason: 'it says it waits');
      expect(watch.screens, [
        'updating',
        'waiting',
      ], reason: 'no move was tried: the screen is put up for the wait');

      await held.release();
      final run = await done.timeout(const Duration(seconds: 60));
      expect(watch.screens, ['updating', 'waiting', 'resumed']);
      expect(watch.blocked, isEmpty);
      expect(run.start.failed, isTrue, reason: 'it runs on the old database');
      expect(run.storage.onPorts, isFalse);
    });

    test('the screen that asks what to do takes the place of the "updating" one: after a retry it '
        'is put up again', () async {
      await writeOldDatabase(oldPath);
      Directory('$oldPath.migrate.lock').createSync();
      final watch = Watch();
      await launch(
        watch: watch,
        onBlocked: (b) async => Directory('$oldPath.migrate.lock').deleteSync(),
      );
      expect(watch.screens, ['updating', 'blocked', 'updating']);
    });

    test('a window that waits has let go of its store first: nothing is held open under the '
        'other', () async {
      await writeOldDatabase(oldPath);
      final held = await MigrationLock.beside(oldPath).acquire();
      final made = <SqliteStorage>[];
      io.openNew = (sqlite, blobs) async {
        final store = await defaults.openNew(sqlite, blobs);
        made.add(store);
        return store;
      };
      final watch = Watch();
      final done = launch(watch: watch);
      for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      expect(watch.waits, [true]);
      expect(made, hasLength(1));
      await expectLater(isMigrationComplete(made.single), throwsA(anything), reason: 'closed');

      await held.release();
      final run = await done.timeout(const Duration(seconds: 60));
      expect(made, hasLength(2), reason: 'the attempt began over, with a store of its own');
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });

    test('a lock that cannot be taken while the compaction is put back: blocked too', () async {
      await writeOldDatabase(oldPath);
      File(oldPath).renameSync(oldTempPath);
      Directory('$oldPath.migrate.lock').createSync();
      final watch = Watch();
      final run = await launch(
        watch: watch,
        onBlocked: (_) async => Directory('$oldPath.migrate.lock').deleteSync(),
      );
      expect(watch.blocked, hasLength(1));
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });
  });

  group('a new store that the opener could not finish (its own file, made by this attempt)', () {
    // The opener makes the file before it can fail: the log of the file system that refuses what
    // it needs (here: the shared-memory file is a folder) leaves a file of one page, no schema.
    void breakShm() => Directory('$newPath-shm').createSync();

    test('is removed, and the launch runs on the old database - at every start', () async {
      await writeOldDatabase(oldPath);
      for (var start = 0; start < 2; start++) {
        breakShm();
        final run = await launch();
        expect(run.start.failed, isTrue, reason: 'start $start: the old database is the data');
        expect(run.storage.onPorts, isFalse);
        expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
        for (final f in [newPath, '$newPath-wal', '$newPath-shm', '$newPath-blobs']) {
          expect(FileSystemEntity.typeSync(f), FileSystemEntityType.notFound, reason: '$start $f');
        }
        await stop();
      }
    });

    test('with an empty folder of blobs beside it: the folder goes too', () async {
      await writeOldDatabase(oldPath);
      io.openNew = (sqlite, blobs) async {
        File(sqlite).writeAsBytesSync([]);
        Directory(blobs).createSync(recursive: true);
        throw StateError('no room');
      };
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(FileSystemEntity.typeSync(newPath), FileSystemEntityType.notFound);
      expect(FileSystemEntity.typeSync('$newPath-blobs'), FileSystemEntityType.notFound);
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
    });

    test('a store that was there before the attempt is never removed', () async {
      await writeOldDatabase(oldPath);
      File(newPath).writeAsBytesSync([]);
      breakShm();
      final watch = Watch();
      await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
      expect(watch.blocked, hasLength(1));
      expect(File(newPath).existsSync(), isTrue);
      expect(Directory('$newPath-shm').existsSync(), isTrue, reason: 'nothing was removed');
    });

    test('with committed data in its log, or blobs beside it, is not removed', () async {
      await writeOldDatabase(oldPath);
      final removed = <String>[];
      io.removePath = (path) {
        removed.add(path);
        return defaults.removePath(path);
      };
      for (final which in ['log', 'blobs']) {
        io.openNew = (sqlite, blobs) async {
          File(sqlite).writeAsBytesSync([]);
          if (which == 'log') {
            File('$sqlite-wal').writeAsBytesSync(List.filled(64, 1));
          } else {
            Directory('$blobs/ab').createSync(recursive: true);
            File('$blobs/ab/part').writeAsStringSync('bytes');
          }
          throw StateError('no room');
        };
        final watch = Watch();
        await expectLater(launch(watch: watch, onBlocked: giveUp), throwsA(isA<_GaveUp>()));
        expect(removed, isEmpty, reason: which);
        expect(File(newPath).existsSync(), isTrue, reason: which);
        for (final f in [newPath, '$newPath-wal']) {
          if (File(f).existsSync()) File(f).deleteSync();
        }
        if (Directory('$newPath-blobs').existsSync()) {
          Directory('$newPath-blobs').deleteSync(recursive: true);
        }
        removed.clear();
      }
    });

    test('with a version stamped in its header (another window made it) is not removed', () async {
      await writeOldDatabase(oldPath);
      var tries = 0;
      final removed = <String>[];
      io.removePath = (path) {
        removed.add(path);
        return defaults.removePath(path);
      };
      io.openNew = (sqlite, blobs) async {
        if (tries++ == 0) {
          await (await defaults.openNew(sqlite, blobs)).close();
          throw StateError('busy');
        }
        return defaults.openNew(sqlite, blobs);
      };
      final run = await launch();
      expect(removed, isEmpty);
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
    });
  });

  group('the copy of a blocked start', () {
    test('that is more than one copy holds says so and names the folder', () async {
      await writeOldDatabase(oldPath);
      await launch();
      await stop();
      spoil();
      io.copyLimit = 100;
      var saved = false;
      StorageBlocked? seen;
      await expectLater(
        launch(
          save: (_, _) async => saved = true,
          onBlocked: (b) async {
            seen = b;
            await expectLater(
              b.export!(),
              throwsA(isA<StorageCopyTooLarge>().having((e) => e.folder, 'folder', dir.path)),
            );
            throw _GaveUp();
          },
        ),
        throwsA(isA<_GaveUp>()),
      );
      expect(saved, isFalse);
      expect(seen!.folder, dir.path);
    });
  });

  group('a copy that the zip format cannot hold', () {
    test('is told as too large too, with the folder', () async {
      await writeOldDatabase(oldPath);
      await launch();
      await stop();
      spoil();
      // A name in the archive longer than the format takes (the folders are 200 bytes each).
      final deep = Directory('$newPath-blobs/${List.filled(6, 'a' * 200).join('/')}')
        ..createSync(recursive: true);
      File('${deep.path}/part').writeAsStringSync('bytes');
      await expectLater(
        launch(
          save: (_, _) async => true,
          onBlocked: (b) async {
            await expectLater(
              b.export!(),
              throwsA(isA<StorageCopyTooLarge>().having((e) => e.folder, 'folder', dir.path)),
            );
            throw _GaveUp();
          },
        ),
        throwsA(isA<_GaveUp>()),
      );
    });
  });

  group('a storage that cannot be opened again after "delete everything"', () {
    test('is lost, not left closed under the page; a second go makes it', () async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      var fails = true;
      io.openNew = (sqlite, blobs) async {
        if (fails) throw StateError('no room');
        return defaults.openNew(sqlite, blobs);
      };
      await expectLater(
        run.storage.deleteEverything(),
        throwsA(isA<StorageLost>().having((e) => '${e.cause}', 'cause', contains('no room'))),
      );
      await expectLater(run.storage.chats.list(), throwsA(anything), reason: 'nothing is open');

      fails = false;
      final again = await run.storage.deleteEverything();
      expect(identical(again, run.storage), isTrue);
      expect(await again.chats.list(), isEmpty);
      expect(await isMigrationComplete((again as PortStorage).backend), isTrue);
    });

    test('a store that cannot be marked after the erase is lost too, and closed', () async {
      final run = await launch();
      final made = <SqliteStorage>[];
      io.openNew = (sqlite, blobs) async {
        final store = await defaults.openNew(sqlite, blobs);
        made.add(store);
        return store;
      };
      io.markComplete = (_) async => throw StateError('read-only');
      await expectLater(run.storage.deleteEverything(), throwsA(isA<StorageLost>()));
      expect(made, hasLength(1));
      await expectLater(isMigrationComplete(made.single), throwsA(anything), reason: 'closed');
      io.markComplete = defaults.markComplete;
      expect(await (await run.storage.deleteEverything()).chats.list(), isEmpty);
    });
  });

  group('"delete everything" on a launch that ran on the old database', () {
    Future<Run> fallback() async {
      await writeOldDatabase(oldPath);
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      io.migrateOld = defaults.migrateOld;
      return run;
    }

    test('goes on with an empty new store marked complete: the old file and what is beside it are '
        'gone, none is made again', () async {
      final run = await fallback();
      // What sembast's compaction leaves, and what the failed move began in the new store.
      File(oldTempPath).writeAsStringSync('left');
      Directory('$newPath-blobs/ab').createSync(recursive: true);
      File('$newPath-blobs/ab/blob').writeAsStringSync('half a move');

      final next = await run.storage.deleteEverything();

      expect(identical(next, run.storage), isFalse);
      expect(next.onPorts, isTrue, reason: 'never on a sembast file the next launch does not read');
      expect(File(oldPath).existsSync(), isFalse);
      expect(File(oldTempPath).existsSync(), isFalse);
      expect(
        File('$oldPath.migrate.lock').existsSync(),
        isTrue,
        reason: 'the lock file stays where it is',
      );
      expect(
        File('$oldPath.migrate.owner').existsSync(),
        isFalse,
        reason: 'its release removes it',
      );
      expect(File('$newPath-blobs/ab/blob').existsSync(), isFalse);
      expect(await next.chats.list(), isEmpty);
      expect(await isMigrationComplete((next as PortStorage).backend), isTrue);

      // The app goes on there: what it writes is what the next launch reads.
      await next.putChat(
        const ChatRecord(
          id: 'after',
          title: 'After',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'written after'},
          ],
        ),
      );
      await stop();
      await expectLater(next.chats.list(), throwsA(anything), reason: 'closed with the launch');
      expect(File(oldPath).existsSync(), isFalse);
      final again = await launch();
      expect(again.updating, 0);
      expect(again.start.failed, isFalse);
      expect([for (final c in await again.storage.chats.list()) c.id], ['after']);
      expect(File(oldPath).existsSync(), isFalse, reason: 'no old database is made');
    });

    test('closes the old database before it removes its file, and removes what the move began in '
        'the new store', () async {
      await writeOldDatabase(oldPath);
      final fake = _ClosableDb();
      io.openOld = (_) async => fake;
      io.migrateOld =
          ({required legacy, required backend, options = const MigrationOptions()}) async {
            // What a move that was cut short left in the new store.
            await backend.call('kv.put', {
              'ns': 'main',
              'key': 'settings',
              'json': {'half': true},
            });
            throw StateError('cut short');
          };
      final run = await launch();
      expect(run.start.failed, isTrue);
      expect(newStore().settings, isTrue, reason: 'the move wrote that much');
      final closedAtRemoval = <int>[];
      io.removePath = (path) async {
        if (path == oldPath) closedAtRemoval.add(fake.closed);
        await defaults.removePath(path);
      };

      final landed = await run.storage.deleteEverything();
      started.add(landed);

      expect(closedAtRemoval, [1], reason: 'closed once, before the file goes');
      expect(File(oldPath).existsSync(), isFalse);
      expect(await landed.chats.list(), isEmpty);
      expect(
        await (landed as PortStorage).backend.call('kv.get', {'ns': 'main', 'key': 'settings'}),
        isNull,
      );
    });

    /// A launch on the old database (a fake that only closes), "Delete everything" asked of it
    /// while it cannot be closed.
    Future<({Run run, _ClosableDb fake, StorageEraseFailed failed})> closeFails() async {
      await writeOldDatabase(oldPath);
      final fake = _ClosableDb();
      io.openOld = (_) async => fake;
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) =>
          throw StateError('cut short');
      final run = await launch();
      expect(run.start.failed, isTrue);
      fake.failClose = true;
      Object? thrown;
      try {
        await run.storage.deleteEverything();
      } catch (e) {
        thrown = e;
      }
      final failed = thrown as StorageEraseFailed;
      started.add(failed.next);
      return (run: run, fake: fake, failed: failed);
    }

    const written = ChatRecord(
      id: 'after',
      title: 'After',
      createdAt: 1,
      updatedAt: 2,
      messages: [
        {'id': 'm', 'role': 'user', 'content': 'written after'},
      ],
    );

    test('an old database that cannot be closed: it is told, the page lands on the new empty store '
        'all the same, the old files go, and sembast is asked for nothing after', () async {
      final (:run, :fake, :failed) = await closeFails();
      final next = failed.next;

      expect(
        failed.cause,
        isA<StateError>().having((e) => e.message, 'message', 'cannot close'),
        reason: 'what it could not do is what is told',
      );
      expect(fake.closed, 1, reason: 'asked once');
      expect(identical(next, run.storage), isFalse);
      expect(
        next.onPorts,
        isTrue,
        reason: 'never on the sembast file the next launch does not read',
      );
      expect(File(oldPath).existsSync(), isFalse, reason: 'removed all the same');
      expect(await tryLock(oldPath), 'got', reason: 'let go all the same');
      expect(await next.chats.list(), isEmpty);
      expect(await isMigrationComplete((next as PortStorage).backend), isTrue);

      // The page goes on there: what it writes is what the next launch reads.
      await next.putChat(written);
      expect(
        identical(await run.storage.deleteEverything(), next),
        isTrue,
        reason: 'a second go is made on the new store, not on the database that did not close',
      );
      expect(await next.chats.list(), isEmpty);
      await next.putChat(written);
      expect(fake.touched, isEmpty, reason: 'nothing is read or written on sembast after');
      expect(fake.closed, 1, reason: 'and it is not asked to close again');

      fake.failClose = false;
      await stop();
      var moves = 0;
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
        moves++;
        return migrateFromSembast(legacy: legacy, backend: backend, options: options);
      };
      final again = await launch();
      expect(again.updating, 0);
      expect(moves, 0);
      expect([for (final c in await again.storage.chats.list()) c.id], ['after']);
      expect(File(oldPath).existsSync(), isFalse);
    });

    test(
      'an old database that cannot be closed and whose file cannot be removed: the page lands on '
      'the new store, and the old file that stays is never moved into it',
      () async {
        var failing = true;
        io.removePath = (path) async {
          if (failing && path == oldPath) throw FileSystemException('in use', path);
          await defaults.removePath(path);
        };
        final (:run, :fake, :failed) = await closeFails();
        final next = failed.next;

        expect(
          failed.cause,
          isA<StateError>().having((e) => e.message, 'message', 'cannot close'),
          reason: 'the first that failed',
        );
        expect(File(oldPath).existsSync(), isTrue, reason: 'the one that failed is still there');
        expect(await tryLock(oldPath), 'got', reason: 'let go all the same');
        expect(await next.chats.list(), isEmpty);
        expect(await isMigrationComplete((next as PortStorage).backend), isTrue);
        await next.putChat(written);
        expect(fake.touched, isEmpty, reason: 'nothing is read or written on sembast after');

        // The restart: the store is complete, so the old file is not moved into it.
        fake.failClose = false;
        await stop();
        var moves = 0;
        io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
          moves++;
          return migrateFromSembast(legacy: legacy, backend: backend, options: options);
        };
        final again = await launch();
        expect(moves, 0, reason: 'the old file is not moved over what the page wrote');
        expect(again.updating, 0);
        expect(again.start.failed, isFalse);
        expect([for (final c in await again.storage.chats.list()) c.id], ['after']);
        expect(File(oldPath).existsSync(), isTrue, reason: 'left for the person to try again');

        // The retry removes it.
        failing = false;
        await again.storage.deleteEverything();
        expect(File(oldPath).existsSync(), isFalse);
        expect(await again.storage.chats.list(), isEmpty);
      },
    );

    test('keeps the lock until the new store is made, the old files are gone and it is let go '
        'after', () async {
      final run = await fallback();
      final seen = <String>[];
      io.removePath = (path) async {
        seen.add(path);
        if (path == oldPath) {
          // Nobody else may take the old database while it is being removed.
          await expectLater(
            MigrationLock.beside(oldPath).acquire(timeout: const Duration(milliseconds: 200)),
            throwsA(isA<TimeoutException>()),
          );
        }
        await defaults.removePath(path);
      };
      await run.storage.deleteEverything();
      expect(seen, contains(oldPath));
      expect(
        seen.any((f) => f.contains('.migrate.')),
        isFalse,
        reason: 'its files are not removed',
      );
      expect(await tryLock(oldPath), 'got', reason: 'let go after');
      final lease = await MigrationLock.beside(
        oldPath,
      ).acquire(timeout: const Duration(seconds: 2));
      await lease.release();
    });

    test('a window that waited for the lock ends on the new empty store, not on the blocked '
        'screen', () async {
      final a = await fallback();
      final watch = Watch();
      final b = launch(watch: watch, onBlocked: giveUp);
      for (var i = 0; i < 200 && !watch.waits.contains(true); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
      expect(watch.waits, [true]);

      await a.storage.deleteEverything();

      final run = await b.timeout(const Duration(seconds: 60));
      expect(watch.waits, [true, false]);
      expect(watch.blocked, isEmpty);
      expect(run.start.failed, isFalse);
      expect(run.storage.onPorts, isTrue);
      expect(await run.storage.chats.list(), isEmpty);
      expect(File(oldPath).existsSync(), isFalse);
      expect(await newStoreComplete(), isTrue);
    });

    test('a new store that cannot be made leaves the page on the old database, intact', () async {
      final run = await fallback();
      var fails = true;
      io.openNew = (sqlite, blobs) async {
        if (fails) throw StateError('no room');
        return defaults.openNew(sqlite, blobs);
      };
      await expectLater(run.storage.deleteEverything(), throwsA(isA<StateError>()));
      // Not closed, not emptied, not lost: the page goes on.
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      expect(File(oldPath).existsSync(), isTrue);
      expect(await tryLock(oldPath), 'busy', reason: 'still on the old database');

      fails = false;
      final next = await run.storage.deleteEverything();
      expect(next.onPorts, isTrue);
      expect(File(oldPath).existsSync(), isFalse);
    });

    test('a new store that cannot be marked: the same, and nothing is left open', () async {
      final run = await fallback();
      io.markComplete = (_) async => throw StateError('read-only');
      await expectLater(run.storage.deleteEverything(), throwsA(isA<StateError>()));
      expect([for (final c in await run.storage.chats.list()) c.id], ['chat-1']);
      expect(File(oldPath).existsSync(), isTrue);
      io.markComplete = defaults.markComplete;
      final next = await run.storage.deleteEverything();
      expect(next.onPorts, isTrue);
      expect(await newStoreComplete(), isTrue);
    });

    test('a removal that fails is told, with the storage to go on with; a second go removes what '
        'is left', () async {
      final run = await fallback();
      File(oldTempPath).writeAsStringSync('left');
      var failing = true;
      io.removePath = (path) async {
        if (failing && path == oldTempPath) {
          throw FileSystemException('permission denied', path);
        }
        await defaults.removePath(path);
      };
      Object? thrown;
      try {
        await run.storage.deleteEverything();
      } catch (e) {
        thrown = e;
      }
      final failed = thrown as StorageEraseFailed;
      expect(failed.cause, isA<FileSystemException>());
      expect(failed.next.onPorts, isTrue);
      expect(File(oldPath).existsSync(), isFalse, reason: 'the rest was removed all the same');
      expect(File(oldTempPath).existsSync(), isTrue, reason: 'the one that failed');
      expect(await failed.next.chats.list(), isEmpty);
      expect(await tryLock(oldPath), 'got', reason: 'the lock is let go all the same');

      failing = false;
      final again = await run.storage.deleteEverything();
      expect(identical(again, failed.next), isTrue, reason: 'the same store: not opened twice');
      expect(File(oldTempPath).existsSync(), isFalse);
    });
  });

  group('"delete everything" on the ports, where a removal fails', () {
    test('of several that fail, the first (in the order of the removal) is the one told', () async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      File(oldTempPath).writeAsStringSync('left');
      io.removePath = (path) async {
        if (path == oldTempPath || path == oldPath) {
          throw FileSystemException('permission denied', path);
        }
        await defaults.removePath(path);
      };
      Object? thrown;
      try {
        await run.storage.deleteEverything();
      } catch (e) {
        thrown = e;
      }
      final cause = (thrown as StorageEraseFailed).cause as FileSystemException;
      expect(cause.path, oldTempPath);
    });

    test('the old database goes first: when it cannot be removed nothing else is - the store stays '
        'open, complete and as it was - and a second go removes everything', () async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      final s = run.storage as PortStorage;
      File(oldTempPath).writeAsStringSync('left');
      Directory('$newPath-blobs').createSync(recursive: true);
      File('$newPath-blobs/blob').writeAsStringSync('bytes');
      final removed = <String>[];
      var opens = 0;
      var failing = true;
      io.removePath = (path) async {
        if (failing && path == oldPath) throw FileSystemException('permission denied', path);
        removed.add(path);
        await defaults.removePath(path);
      };
      io.openNew = (sqlite, blobs) {
        opens++;
        return defaults.openNew(sqlite, blobs);
      };

      Object? thrown;
      try {
        await s.deleteEverything();
      } catch (e) {
        thrown = e;
      }
      final failed = thrown as StorageEraseFailed;
      expect(identical(failed.next, s), isTrue);
      expect((failed.cause as FileSystemException).path, oldPath);
      expect(File(oldPath).existsSync(), isTrue, reason: 'the one that failed is still there');
      expect(File(oldTempPath).existsSync(), isFalse, reason: 'its compacting file went');
      expect(removed, [oldTempPath], reason: 'nothing of the new store was removed');
      expect(File(newPath).existsSync(), isTrue);
      expect(File('$newPath-blobs/blob').existsSync(), isTrue);
      expect(opens, 0, reason: 'the store was not closed and made again');
      // The store goes on as it was: complete (the old file that stayed is never moved into it).
      expect(await isMigrationComplete(s.backend), isTrue);
      await s.putChat(
        const ChatRecord(
          id: 'after',
          title: 'After',
          createdAt: 1,
          updatedAt: 2,
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'written after'},
          ],
        ),
      );
      expect([for (final c in await s.chats.list()) c.id], ['after']);

      failing = false;
      final again = await s.deleteEverything();
      expect(identical(again, s), isTrue);
      expect(File(oldPath).existsSync(), isFalse);
      expect(File('$newPath-blobs/blob').existsSync(), isFalse);
      expect(await s.chats.list(), isEmpty);
      await stop();
      final restarted = await launch();
      expect(restarted.updating, 0, reason: 'nothing is moved into the empty store');
      expect(await restarted.storage.chats.list(), isEmpty);
    });

    test(
      'an old file that cannot be removed and a new store that cannot be opened: the erase '
      'stops at the first, and a restart brings back none of the chats that were deleted',
      () async {
        await writeOldDatabase(oldPath);
        final run = await launch();
        final s = run.storage;
        expect([for (final c in await s.chats.list()) c.id], ['chat-1']);
        var opens = 0;
        io.removePath = (path) async {
          if (path == oldPath) throw FileSystemException('in use', path);
          await defaults.removePath(path);
        };
        io.openNew = (sqlite, blobs) async {
          opens++;
          throw StateError('no room');
        };

        Object? thrown;
        try {
          await s.deleteEverything();
        } catch (e) {
          thrown = e;
        }
        // Not "the storage is lost": the new store was never touched.
        expect(thrown, isA<StorageEraseFailed>());
        expect(identical((thrown as StorageEraseFailed).next, s), isTrue);
        expect(opens, 0);
        expect(File(newPath).existsSync(), isTrue, reason: 'the complete store is still there');
        expect(File(oldPath).existsSync(), isTrue);
        expect(await isMigrationComplete((s as PortStorage).backend), isTrue);
        expect(await s.chats.list(), isEmpty);

        // The restart: the disk is as it was found, and the old data is not moved again.
        await stop();
        io.removePath = defaults.removePath;
        io.openNew = defaults.openNew;
        var moves = 0;
        io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
          moves++;
          return migrateFromSembast(legacy: legacy, backend: backend, options: options);
        };
        final again = await launch();
        expect(moves, 0, reason: 'the store is complete: the old file is not moved');
        expect(again.updating, 0);
        expect(again.start.failed, isFalse);
        expect(await again.storage.chats.list(), isEmpty, reason: 'chat-1 did not come back');
        expect(File(oldPath).existsSync(), isTrue, reason: 'left for the person to try again');
      },
    );

    test('a storage that is lost has removed the old database before: a restart finds nothing to '
        'move', () async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      var fails = true;
      io.openNew = (sqlite, blobs) async {
        if (fails) throw StateError('no room');
        return defaults.openNew(sqlite, blobs);
      };
      await expectLater(run.storage.deleteEverything(), throwsA(isA<StorageLost>()));
      expect(File(oldPath).existsSync(), isFalse, reason: 'it went first');
      expect(File(newPath).existsSync(), isFalse);

      await stop();
      fails = false;
      final again = await launch();
      expect(again.updating, 0, reason: 'a fresh install: nothing to move');
      expect(again.start.failed, isFalse);
      expect(await again.storage.chats.list(), isEmpty);
    });

    test('a storage that is lost and tried again goes on to a new store even where the old file '
        'cannot be removed: marked complete, it is never moved into', () async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      final s = run.storage as PortStorage;
      var fails = true;
      io.openNew = (sqlite, blobs) async {
        if (fails) throw StateError('no room');
        return defaults.openNew(sqlite, blobs);
      };
      await expectLater(s.deleteEverything(), throwsA(isA<StorageLost>()));
      // An old database turns up again, and cannot be removed: nothing is open to keep.
      await writeOldDatabase(oldPath);
      io.removePath = (path) async {
        if (path == oldPath) throw FileSystemException('in use', path);
        await defaults.removePath(path);
      };
      fails = false;
      var opens = 0;
      io.openNew = (sqlite, blobs) {
        opens++;
        return defaults.openNew(sqlite, blobs);
      };

      Object? thrown;
      try {
        await s.deleteEverything();
      } catch (e) {
        thrown = e;
      }
      final failed = thrown as StorageEraseFailed;
      expect((failed.cause as FileSystemException).path, oldPath);
      expect(identical(failed.next, s), isTrue);
      expect(
        await s.chats.list(),
        isEmpty,
        reason: 'a new store is open: this storage is not lost',
      );
      expect(await isMigrationComplete(s.backend), isTrue);
      expect(opens, 1);

      // It is not lost any more: there is a store to keep, and the old file that stays stops the
      // erase before that store is touched.
      await expectLater(s.deleteEverything(), throwsA(isA<StorageEraseFailed>()));
      expect(opens, 1, reason: 'the store was not closed and made again');
      expect(await isMigrationComplete(s.backend), isTrue);

      await stop();
      io.removePath = defaults.removePath;
      var moves = 0;
      io.migrateOld = ({required legacy, required backend, options = const MigrationOptions()}) {
        moves++;
        return migrateFromSembast(legacy: legacy, backend: backend, options: options);
      };
      final again = await launch();
      expect(moves, 0);
      expect(await again.storage.chats.list(), isEmpty);
    });

    test('a new store that cannot be removed after the old database went: the store goes on, '
        'empty and complete, and a second go removes what is left', () async {
      await writeOldDatabase(oldPath);
      final run = await launch();
      final s = run.storage as PortStorage;
      Directory('$newPath-blobs').createSync(recursive: true);
      File('$newPath-blobs/blob').writeAsStringSync('bytes');
      var failing = true;
      io.removePath = (path) async {
        if (failing && path == '$newPath-blobs') throw FileSystemException('in use', path);
        await defaults.removePath(path);
      };

      Object? thrown;
      try {
        await s.deleteEverything();
      } catch (e) {
        thrown = e;
      }
      final failed = thrown as StorageEraseFailed;
      expect(identical(failed.next, s), isTrue);
      expect(File(oldPath).existsSync(), isFalse, reason: 'it went first');
      expect(File('$newPath-blobs/blob').existsSync(), isTrue, reason: 'the one that failed');
      expect(await s.chats.list(), isEmpty);
      expect(await isMigrationComplete(s.backend), isTrue);

      failing = false;
      await s.deleteEverything();
      expect(File('$newPath-blobs/blob').existsSync(), isFalse);
      await stop();
      final again = await launch();
      expect(again.updating, 0, reason: 'nothing is moved into the empty store');
      expect(await again.storage.chats.list(), isEmpty);
    });
  });
}
