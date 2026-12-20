// What the migration tests share: an old database with every store of the app in it, a migration
// of it onto the real SQLite backend, and a read of the new store through the ports (as a person
// of the live stores would see it - not through the migration's own eyes).

import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show Json;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/migration/canonical.dart';
import 'package:dudko_agent_flutter/src/store/port_util.dart';
import 'package:dudko_agent_store/ports.dart' show StorageBackend;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast.dart';

import 'legacy_db.dart';
import 'sqlite_backend.dart';

/// A big file's bytes, deterministic.
List<int> bytesOf(int n, [int seed = 1]) => [for (var i = 0; i < n; i++) (i * 31 + seed) & 255];

/// One record of every store the app's database has, with the keys the app gives them.
Future<void> seedApp(LegacyDb legacy) async {
  await legacy.put('chats', 'chat-1', {
    'id': 'chat-1',
    'title': 'Greetings',
    'createdAt': 1000,
    'updatedAt': 2000,
    'totalUsage': {'inputTokens': 5, 'outputTokens': 7},
    'source': 'https://gateway.example',
    'messages': [
      {'id': 'msg-0', 'role': 'user', 'content': 'hello', 'startedAt': 1000},
      {'id': 'msg-1', 'role': 'assistant', 'content': 'hi there', 'startedAt': 1001},
    ],
  });
  await legacy.put('chats', 'chat-2', {
    'id': 'chat-2',
    'title': 'Second',
    'createdAt': 3000,
    'updatedAt': 4000,
    'messages': [
      {'id': 'msg-0', 'role': 'user', 'content': 'again'},
    ],
  });
  await legacy.put('memory', 'chat-1', {
    'messages': [
      {'role': 'user', 'content': 'hello', 'ts': 1000},
      {'role': 'assistant', 'content': 'hi there', 'ts': 1001},
    ],
  });
  await legacy.put('skills', 'notes', {
    'name': 'notes',
    'description': 'Keep notes',
    'content': 'Write them down.',
  });
  await legacy.put('runs', 'run-1', {
    'runId': 'run-1',
    'startedAt': 10,
    'status': 'executing',
    'goal': 'g',
    'sessionId': 'chat-1',
    'remaining': [
      {'id': 's1', 'description': 'One'},
    ],
  });
  await legacy.put('runs', 'run-2', {
    'runId': 'run-2',
    'startedAt': 20,
    'status': 'complete',
    'goal': 'g',
    'sessionId': 'chat-2',
    'remaining': [],
  });
  await legacy.put('files', 'workspace:/notes.txt', {
    'path': '/notes.txt',
    'content': 'a note',
    'encoding': 'utf8',
    'mimeType': 'text/plain',
    'size': 6,
    'updatedAt': 555,
  });
  await legacy.put('files', 'workspace:/data.bin', {
    'path': '/data.bin',
    'content': base64Encode(bytesOf(70000)),
    'encoding': 'base64',
    'mimeType': 'application/octet-stream',
    'size': 70000,
    'updatedAt': 556,
  });
  await legacy.put('user_skills', 'review', {
    'name': 'review',
    'description': 'Review code',
    'content': 'Be kind.',
    'files': [
      {'path': 'a.md', 'content': 'A'},
    ],
  });
  await legacy.put('memory_facts', 'fact-1', {
    'id': 'fact-1',
    'text': 'Likes tea',
    'at': 5,
    'by': 'user',
  });
  await legacy.put('model_listings', 'openai', {
    'provider': 'openai',
    'at': 7,
    'models': ['a', 'b'],
  });
  await legacy.put('model_listings', '_roles', {
    'planner': {'provider': 'openai', 'id': 'a'},
  });
  await legacy.put('search_vectors', 'model', 'embed-1');
  await legacy.put('search_vectors', 'v:aaa', base64Encode([0, 0, 128, 63, 0, 0, 0, 64]));
  await legacy.put('search_vectors', 'v:bbb', base64Encode([0, 0, 64, 64, 0, 0, 128, 64]));
  await legacy.put('_main', 'settings', {'theme': 'dark', 'language': 'en'});
  await legacy.put('_main', 'model', {'provider': 'openai', 'id': 'a'});
  await legacy.put('_main', 'consent', {'at': 9, 'version': 1});
  await legacy.put('_main', 'lastBackup', 1234);
  await legacy.put('extra', 'k', {'x': 1});
}

/// An old database with [seed] in it (closed for writing, opened for reading), and a new store
/// to move it to.
class Moved {
  Moved(this.legacy, this.db, this.backend);

  final LegacyDb legacy;
  Database db;
  final SqliteBackend backend;

  /// Make the old database, seed it, open the new store. [onFile] may change the file once it is
  /// closed for writing (before it is opened for reading).
  static Future<Moved> make(
    Future<void> Function(LegacyDb legacy) seed, {
    void Function(LegacyDb legacy)? onFile,
  }) async {
    final legacy = await LegacyDb.create();
    final backend = SqliteBackend.open();
    addTearDown(() async {
      await legacy.dispose();
      await backend.dispose();
    });
    await seed(legacy);
    await legacy.closeWriter();
    onFile?.call(legacy);
    final db = await legacy.openForReading();
    addTearDown(() => db.close());
    return Moved(legacy, db, backend);
  }

  /// Another old database, to be moved to the SAME new store as [other] (a second source: an app
  /// with two databases, or one that was reinstalled over another).
  static Future<Moved> beside(Moved other, Future<void> Function(LegacyDb legacy) seed) async {
    final legacy = await LegacyDb.create();
    addTearDown(legacy.dispose);
    await seed(legacy);
    await legacy.closeWriter();
    final db = await legacy.openForReading();
    addTearDown(() => db.close());
    return Moved(legacy, db, other.backend);
  }

  /// Change the old database the way the app did between two runs of the migration: close it,
  /// open it for writing, [edit] it, and open it for reading again.
  Future<void> edit(Future<void> Function(LegacyDb legacy) edit) async {
    await db.close();
    await legacy.reopenWriter();
    await edit(legacy);
    await legacy.closeWriter();
    db = await legacy.openForReading();
    addTearDown(() => db.close());
  }

  Future<MigrationReport> migrate({MigrationOptions options = const MigrationOptions()}) =>
      migrateFromSembast(legacy: db, backend: backend, options: options);

  /// A call of the new store, its answer as a map (or null).
  Future<Json> call(String op, Map<String, Object?> args) async {
    final v = answerObject(await backend.call(op, args));
    return v ?? <String, Object?>{};
  }

  Future<Object?> raw(String op, Map<String, Object?> args) => backend.call(op, args);
}

/// The new store, whole, through the ports: every chat with its messages, the sessions, runs and
/// files named, every record of the settings port and of the three record ports, the vectors and
/// the progress - without the stamps the store gives (`changeSeq`, `updatedAt`), which differ
/// between runs of the same migration.
Future<Map<String, Object?>> dumpStore(
  StorageBackend b, {
  List<String> sessions = const [],
  List<String> runs = const [],
  List<String> fileNamespaces = const ['workspace'],
  List<String> settings = const [
    'main',
    'model_listings',
    'sembast.extra',
    'sembast.files',
    'sembast.chats',
    'sembast.search_vectors',
  ],
  List<String> states = const [],
}) async {
  Json strip(Json j) => {
    for (final e in j.entries)
      if (e.key != 'changeSeq' && e.key != 'updatedAt') e.key: e.value,
  };
  final chats = <Object?>[];
  for (final h in await readAllPages(b, 'chats.list')) {
    final rows = await readAllPages(b, 'messages.list', {'chatId': h['id']});
    chats.add({
      ...strip(h),
      'messages': [for (final r in rows) strip(r)],
    });
  }
  Future<List<Object?>> records(String op) async => [
    for (final r in await readAllPages(b, op)) strip(r),
  ];
  final files = <Object?>[];
  for (final ns in fileNamespaces) {
    for (final h in await readAllPages(b, 'files.list', {'ns': ns})) {
      final f = answerObject(await b.call('files.get', {'ns': ns, 'path': h['path']}));
      files.add(strip(f ?? {}));
    }
  }
  final kv = <String, Object?>{};
  for (final ns in settings) {
    kv[ns] = [
      for (final r in await readAllPages(b, 'kv.list', {'ns': ns})) strip(r),
    ];
  }
  return {
    'chats': chats,
    'sessions': {
      for (final s in sessions)
        s: [
          for (final r in await readAllPages(b, 'session.read', {'sessionId': s})) r['json'],
        ],
    },
    'lessons': await records('lessons.list'),
    'skills': await records('skills.list'),
    'memory': await records('memory.list'),
    'runs': {
      for (final r in runs) r: strip(answerObject(await b.call('runs.get', {'runId': r})) ?? {}),
    },
    'files': files,
    'kv': kv,
    'vectorModel': answerObject(await b.call('vectors.model', const {}))?['model'],
    'vectors': await readAllPages(b, 'vectors.list'),
    'states': {
      for (final s in states) s: answerObject(await b.call('importState.get', {'store': s})),
    },
  };
}

/// [dump] as text (to compare two stores, or one store with itself later).
String dumpText(Map<String, Object?> dump) => canonicalJson(plain(dump));

/// The SHA-256 of bytes, hex.
String sha(List<int> bytes) => sha256.convert(bytes).toString();

/// Every store the migration moves, as `importState` names it for the default source.
const stateNames = [
  'sembast:chats',
  'sembast:memory',
  'sembast:skills',
  'sembast:runs',
  'sembast:files',
  'sembast:user_skills',
  'sembast:memory_facts',
  'sembast:model_listings',
  'sembast:search_vectors',
  'sembast:_main',
  'sembast:extra',
];

/// The notes of a report that mention [text].
Iterable<String> notesAbout(MigrationReport r, String text) =>
    r.notes.where((n) => n.contains(text));

/// A sanity check of a report: every store reconciled, none left over.
void expectOk(MigrationReport r) {
  for (final s in r.stores) {
    expect(s.reconciled, isTrue, reason: '$s');
    expect(s.sourceCount, s.targetCount, reason: '${s.store}: counts');
    expect(s.sourceHash, s.targetHash, reason: '${s.store}: hashes');
  }
  expect(r.ok, isTrue);
}
