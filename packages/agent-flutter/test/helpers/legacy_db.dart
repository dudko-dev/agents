// An old sembast database as a test makes one: a file in a directory of its own (the way a device
// has it), written the way the app's stores wrote it, opened for reading the way the migration
// opens it.

import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_flutter/migration.dart';
import 'package:sembast/sembast_io.dart';

class LegacyDb {
  LegacyDb._(this.dir, this.path, this.db);

  final Directory dir;
  final String path;

  /// The database as the old app had it: open for writing, to make the data.
  Database db;

  static Future<LegacyDb> create({Directory? dir}) async {
    final d = dir ?? Directory.systemTemp.createTempSync('agent-flutter-legacy-');
    final path = '${d.path}/dudko-agent-demo.db';
    return LegacyDb._(d, path, await databaseFactoryIo.openDatabase(path));
  }

  StoreRef<Object, Object?> store(String name) =>
      name == Legacy.main ? StoreRef<Object, Object?>.main() : StoreRef<Object, Object?>(name);

  Future<void> put(String store, Object key, Object? value) =>
      this.store(store).record(key).put(db, value);

  Future<void> delete(String store, Object key) => this.store(store).record(key).delete(db);

  Future<void> putAll(String store, Map<String, Object?> records) async {
    await db.transaction((txn) async {
      for (final e in records.entries) {
        await this.store(store).record(e.key).put(txn, e.value);
      }
    });
  }

  /// Close the writer: the file is whole on disk.
  Future<void> closeWriter() => db.close();

  /// Open the file for writing again (the app, between two runs of the migration).
  Future<void> reopenWriter() async {
    db = await databaseFactoryIo.openDatabase(path);
  }

  /// The database opened for reading, as the migration opens it.
  Future<Database> openForReading() => openLegacyDatabase(path);

  /// The whole file's SHA-256: what "untouched" means.
  String fingerprint() => sha256.convert(File(path).readAsBytesSync()).toString();

  /// Every record of every store, as plain JSON text (to see nothing moved or changed).
  Future<String> content(Database from) async {
    final out = <String, Object?>{};
    for (final name in [...Legacy.known, 'extra']) {
      final records = await store(name).find(from);
      out[name] = {for (final r in records) '${r.key}': r.value};
    }
    return jsonEncode(out);
  }

  Future<void> dispose() async {
    try {
      await db.close();
    } catch (_) {}
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  }
}
