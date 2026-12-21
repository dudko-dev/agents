// What the tests of the start of the storage (`lib/storage/start_io.dart`) share: a folder of their
// own per test, a launch over it (every option a test may watch), and the new store read on its own.
// The seams of `start_io.dart` are put back after each test.

import 'dart:io';

import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start.dart';
import 'package:dudko_agent_app/storage/start_io.dart' as io;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart'
    show SqliteStorage, SqliteStore;
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

const dbName = 'dudko-agent-demo.db';

late Directory dir;
final started = <AppStorage>[];

String get oldPath => p.join(dir.path, dbName);
String get newPath => p.join(dir.path, 'dudko-agent-demo.sqlite');
String get oldTempPath => p.join(dir.path, '~$dbName');

/// What `start_io.dart` does by default, kept before any test changes a seam.
class Defaults {
  final migrateOld = io.migrateOld;
  final openOld = io.openOld;
  final openNew = io.openNew;
  final markComplete = io.markComplete;
  final copyLimit = io.copyLimit;
  final removePath = io.removePath;
}

late Defaults defaults;

/// A folder per test, and the seams as they are: call it in `main`.
void useLaunchDir() {
  defaults = Defaults();
  void reset() {
    io.migrateOld = defaults.migrateOld;
    io.openOld = defaults.openOld;
    io.openNew = defaults.openNew;
    io.markComplete = defaults.markComplete;
    io.copyLimit = defaults.copyLimit;
    io.removePath = defaults.removePath;
  }

  setUp(() {
    dir = Directory.systemTemp.createTempSync('agent-app-start-');
    reset();
  });
  tearDown(() async {
    reset();
    await stop();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });
}

class Run {
  Run(this.start, this.updating, this.fractions, this.log, this.waits, this.blocked);
  final StorageStart start;
  final int updating;
  final List<double> fractions;
  final List<String> log;

  /// `onWaiting`'s answers, in order.
  final List<bool> waits;

  /// What the person was asked about, in order.
  final List<StorageBlocked> blocked;
  AppStorage get storage => start.storage;
}

/// The counters a launch's callbacks fill while it goes (for a test that looks before it ends).
class Watch {
  var updating = 0;
  final fractions = <double>[];
  final log = <String>[];
  final waits = <bool>[];
  final blocked = <StorageBlocked>[];

  /// What the person was shown, in order: `updating` (the screen is put up), `waiting` (it says
  /// that this window waits for another), `resumed` (it is let in), `blocked` (the screen that
  /// asks what to do).
  final screens = <String>[];
}

/// A launch over [dir]. [watch] gets what the callbacks say as it goes.
Future<Run> launch({
  Future<void> Function(StorageBlocked problem)? onBlocked,
  StorageSaveFile? save,
  Watch? watch,
  String? supportPath,
}) async {
  final w = watch ?? Watch();
  final start = await startStorage(
    databaseName: dbName,
    options: StorageStartOptions(
      supportPath: supportPath ?? dir.path,
      onUpdating: () {
        w.updating++;
        w.screens.add('updating');
      },
      onProgress: w.fractions.add,
      onWaiting: (waits) {
        w.waits.add(waits);
        w.screens.add(waits ? 'waiting' : 'resumed');
      },
      onBlocked: onBlocked == null
          ? null
          : (b) {
              w.blocked.add(b);
              w.screens.add('blocked');
              return onBlocked(b);
            },
      save: save,
      log: w.log.add,
    ),
  );
  started.add(start.storage);
  return Run(start, w.updating, w.fractions, w.log, w.waits, w.blocked);
}

Future<void> stop() async {
  for (final s in started) {
    await s.close();
  }
  started.clear();
}

/// What the new store file holds, read on its own (no app on it): its chats, and whether it holds
/// a settings record.
({List<String> chats, bool settings}) newStore() {
  final store = SqliteStore.open(newPath);
  try {
    final page = store.call('chats.list', {'limit': 500}) as Map;
    return (
      chats: [for (final c in page['items'] as List) (c as Map)['id'] as String],
      settings: store.call('kv.get', {'ns': 'main', 'key': 'settings'}) != null,
    );
  } finally {
    store.close();
  }
}

/// The files the new store keeps beside its database (the bytes of blobs).
int blobFiles() {
  final d = Directory('$newPath-blobs');
  return d.existsSync() ? d.listSync(recursive: true).whereType<File>().length : 0;
}

/// Whether the new store of this launch's folder is complete, read on its own.
Future<bool> newStoreComplete() async {
  final store = await SqliteStorage.open(newPath, blobDir: '$newPath-blobs');
  try {
    return await isMigrationComplete(store);
  } finally {
    await store.close();
  }
}
