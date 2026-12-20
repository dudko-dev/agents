// The start of a device (Android, iOS, macOS, Linux, Windows): the storage ports over SQLite, in a
// file beside the old sembast database - and, once, the move of what the old database holds.
//
// The rules (README, "Storage"):
//
// - The move runs here, once per launch at most, on the main isolate, BEFORE any store of the app
//   exists: nothing writes the new store, and nothing writes sembast, while it goes.
// - Complete (`isMigrationComplete`): from then on the app writes the new store and never sembast
//   again. A launch without an old database (a fresh install) marks it complete at once.
// - Not complete, and it cannot be (a failure of the move, or of the new store): THIS launch stays
//   on the old database, exactly as before, and writes nothing to the new store; the person is
//   told, and the next launch tries again. What the move did write is resumable and is
//   re-checked against the old database at every try.

import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart'
    show SqliteStorage, StorageBackend;
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sembast/sembast_io.dart';

import 'app_storage.dart';
import 'start_types.dart';
import 'swappable_backend.dart';

/// The files of one start: the old sembast database and what is beside it, and the new store.
class StorageFiles {
  StorageFiles(String directory, String databaseName)
    : old = p.join(directory, databaseName),
      sqlite = p.join(directory, _sqliteName(databaseName));

  /// The sembast database of every release before the storage ports.
  final String old;

  /// The new store (SQLite); its bytes of blobs are in [blobs].
  final String sqlite;

  String get blobs => '$sqlite-blobs';

  /// What is beside the old database: its migration's lock and owner files, and the file sembast
  /// compacts into (`~<name>`).
  List<String> get oldSidecars => [
    '$old.migrate.lock',
    '$old.migrate.owner',
    p.join(p.dirname(old), '~${p.basename(old)}'),
  ];

  /// The files of the new store: the database, its write-ahead log, and the blobs' directory.
  List<String> get newFiles => [sqlite, '$sqlite-wal', '$sqlite-shm', '$sqlite-journal'];

  static String _sqliteName(String databaseName) {
    final stem = p.basenameWithoutExtension(databaseName);
    final name = '$stem.sqlite';
    return name == databaseName ? '$stem-store.sqlite' : name;
  }
}

/// What moves the old database to the new store (`migrateFromSembast`); a test puts its own
/// here (one that fails, one that counts how often it is called).
@visibleForTesting
Future<MigrationReport> Function({
  required Database legacy,
  required StorageBackend backend,
  MigrationOptions options,
})
migrateOld = migrateFromSembast;

void _say(StorageStartOptions o, String line) {
  final log = o.log;
  if (log != null) {
    log(line);
  } else {
    developer.log(line, name: 'storage');
  }
}

Future<StorageStart> startStorage({
  required String databaseName,
  StorageStartOptions options = const StorageStartOptions(),
}) async {
  final dir = options.supportPath ?? (await getApplicationSupportDirectory()).path;
  await Directory(dir).create(recursive: true);
  final files = StorageFiles(dir, databaseName);
  SqliteStorage? opened;
  try {
    opened = await SqliteStorage.open(files.sqlite, blobDir: files.blobs);
    await _settle(opened, files, options);
  } catch (e, st) {
    _say(
      options,
      'The storage could not be moved to the new store, staying on the old one: $e\n$st',
    );
    await _closeQuietly(opened);
    return StorageStart(await _sembast(files, alsoErase: () => _removeNew(files)), failed: true);
  }
  final backend = SwappableBackend(opened);
  final storage = PortStorage(backend, erase: () => _erase(backend, files));
  // What the old database became since it was moved: told, never moved again.
  unawaited(
    migrationStatus(backend, legacyPath: files.old).then((s) {
      if (s.legacyChanged) {
        _say(options, 'The old database changed after it was moved (${s.note}); not moved again.');
      }
    }, onError: (Object e) => _say(options, 'The old database could not be looked at: $e')),
  );
  return StorageStart(storage);
}

/// Bring [store] to "the migration is complete" - nothing to do, nothing to move, or the move.
/// Throws when it cannot.
Future<void> _settle(SqliteStorage store, StorageFiles files, StorageStartOptions o) async {
  if (await isMigrationComplete(store)) return;
  if (!await File(files.old).exists()) {
    // A fresh install: nothing to move.
    await markMigrationComplete(store);
    return;
  }
  await o.onUpdating?.call();
  o.onProgress?.call(0);
  final legacy = await openLegacyDatabase(files.old);
  try {
    final report = await migrateOld(
      legacy: legacy,
      backend: store,
      options: MigrationOptions(
        onProgress: (m) {
          final at = Legacy.known.indexOf(m.store);
          if (at < 0 || m.total <= 0) return;
          o.onProgress?.call((at + m.done / m.total) / Legacy.known.length);
        },
      ),
    );
    _say(o, 'The old database was moved: ${report.toJson()}');
  } finally {
    await legacy.close();
  }
  // "No error" is not enough: another run may have been the one that finished (or not).
  if (!await isMigrationComplete(store)) {
    throw StateError('the move of the old database ended without completing');
  }
  o.onProgress?.call(1);
}

Future<AppStorage> _sembast(
  StorageFiles files, {
  required Future<void> Function() alsoErase,
}) async => SembastStorage(await databaseFactoryIo.openDatabase(files.old), alsoErase: alsoErase);

Future<void> _closeQuietly(SqliteStorage? store) async {
  try {
    await store?.close();
  } catch (_) {
    // Closed or never opened.
  }
}

/// Remove [paths] (a directory with what is in it); the first failure is thrown after the rest
/// were tried.
Future<void> _remove(Iterable<String> paths) async {
  Object? first;
  StackTrace? at;
  for (final path in paths) {
    try {
      final type = await FileSystemEntity.type(path);
      if (type == FileSystemEntityType.notFound) continue;
      if (type == FileSystemEntityType.directory) {
        await Directory(path).delete(recursive: true);
      } else {
        await File(path).delete();
      }
    } catch (e, st) {
      first ??= e;
      at ??= st;
    }
  }
  if (first != null) Error.throwWithStackTrace(first, at!);
}

Future<void> _removeNew(StorageFiles files) => _remove([...files.newFiles, files.blobs]);

/// "Delete everything on this device", on the ports: the contract has no call that removes what
/// it cannot list (a session of a chat that is gone, a namespace a migration carried), so the
/// new store's files go - the old database too (it holds the same data, kept only until the
/// releases that move it are behind us) - and an empty store is opened in their place.
Future<void> _erase(SwappableBackend backend, StorageFiles files) async {
  Object? failure;
  StackTrace? at;
  await backend.swap((old) async {
    await old.close();
    try {
      await _remove([...files.oldSidecars, files.old, ...files.newFiles, files.blobs]);
    } catch (e, st) {
      // Open the store that is there all the same (the app goes on); the failure is told below.
      failure = e;
      at = st;
    }
    final fresh = await SqliteStorage.open(files.sqlite, blobDir: files.blobs);
    // Nothing of the old database is to be moved into it, whatever turns up there later.
    await markMigrationComplete(fresh);
    return fresh;
  });
  final failed = failure;
  if (failed != null) Error.throwWithStackTrace(failed, at!);
}
