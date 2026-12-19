// What the native check asserts, on whichever platform it runs: both libraries load side by side
// and the store works on the first.
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:sqlite3/sqlite3.dart' as sqlite3;

/// The SQLite the repository vendors (`packages/agent-dart-sqlite/third_party/sqlite`).
const expectedSqlite = '3.55.0';

class NativeCheckResult {
  const NativeCheckResult(this.storeLibrary, this.sandboxLibrary, this.stored);

  /// `sqlite_version()` of the library `dudko_agent_store_sqlite` runs on.
  final String storeLibrary;

  /// `sqlite_version()` of the library of `dudko_agent_sqlite`.
  final String sandboxLibrary;

  /// What the store gave back for what it was given.
  final Map<String, Object?> stored;
}

Future<NativeCheckResult> nativeCheck() async {
  // The sqlite3 package's library: the one the store is built on.
  final storeLibrary = sqlite3.sqlite3.version.libVersion;

  // The other library, of another package, loaded in the same process.
  final engine = SqlEngine.open();
  final String sandboxLibrary;
  try {
    final rows = engine.run('SELECT sqlite_version()')['rows']! as List<Object?>;
    sandboxLibrary = ((rows.first! as List<Object?>).first!) as String;
  } finally {
    engine.close();
  }

  // The store, on a real file: rows, a blob file and a read back.
  final dir = Directory.systemTemp.createTempSync('native_check');
  final storage = await SqliteStorage.open('${dir.path}/agent.db');
  try {
    await storage.call('chats.put', {'id': 'c', 'title': 'Hi', 'createdAt': 1, 'contentAt': 1});
    final put = await storage.call('blobs.put', {'data': base64.encode(utf8.encode('hello'))});
    final chat = await storage.call('chats.get', {'id': 'c'});
    final got = await storage.call('blobs.get', {'sha256': (put! as Map)['sha256']});
    return NativeCheckResult(storeLibrary, sandboxLibrary, {
      'chat': (chat! as Map)['title'],
      'blob': utf8.decode(base64.decode((got! as Map)['data']! as String)),
    });
  } finally {
    await storage.close();
    dir.deleteSync(recursive: true);
  }
}
