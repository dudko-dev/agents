// Saved chats and the agent's memory ON THE DEVICE, in one sembast database: a pure-Dart document
// store (BSD-2) that runs everywhere Flutter does - a file on Android / iOS / macOS / Linux /
// Windows (`sembast` io), IndexedDB in a browser (`sembast_web`) - with one API and no native
// library to ship. Two stores:
//
// - `chats`: `ChatRecord`s (`@dudko.dev/agent-web-ui`'s `ChatHistoryStore` shape: id, title,
//   createdAt, updatedAt, messages, totalUsage) - what the history sidebar lists and reopens;
// - `memory`: the core's `ContextStore` (`SembastContextStore`): the transcript the agent itself
//   keeps per session (what a reopened chat continues from).
//
// No secret is ever written here: keys live in the vault.
//
// Each store takes the database's `sync` scope (`openSyncScope`): with it, a committed write tells
// the app's other instances WHICH record changed (a notice: the kind, the operation, the id - never
// the data), and the agent's runs of a session in `SembastContextStore` are locked
// (`sessionLock`) and relayed (`watchSession`).

import 'dart:math';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:sembast/sembast.dart';

import '../state/json.dart';
import 'database_platform.dart' as platform;

/// Open the app's database (a file in the app's support directory; IndexedDB on the web).
Future<Database> openAgentDatabase({String name = 'dudko-agent.db'}) =>
    platform.openPlatformDatabase(name);

/// A saved conversation (`ChatRecord`).
class ChatRecord {
  const ChatRecord({
    required this.id,
    required this.title,
    required this.createdAt,
    required this.updatedAt,
    required this.messages,
    this.totalUsage,
    this.source,
  });

  /// Also the agent's memory session id (or the gateway's session id).
  final String id;
  final String title;
  final int createdAt;
  final int updatedAt;
  final List<Json> messages;
  final Json? totalUsage;

  /// Where it runs: null for this device, or a gateway's base URL.
  final String? source;

  Json toJson() => {
    'id': id,
    'title': title,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'messages': messages,
    'totalUsage': ?totalUsage,
    'source': ?source,
  };

  static ChatRecord? fromJson(Object? v) {
    final m = asJsonObject(v);
    if (m == null || m['id'] is! String) return null;
    return ChatRecord(
      id: m['id'] as String,
      title: str(m, 'title') ?? 'New chat',
      createdAt: numOf(m, 'createdAt')?.toInt() ?? 0,
      updatedAt: numOf(m, 'updatedAt')?.toInt() ?? 0,
      messages: [for (final x in objs(m, 'messages')) jsonClone(x) as Json],
      totalUsage: obj(m, 'totalUsage'),
      source: str(m, 'source'),
    );
  }
}

String _oneLine(Object? text) => text is String ? text.replaceAll(RegExp(r'\s+'), ' ').trim() : '';

/// A conversation's title: its first user message on one line, at most 60 characters
/// (`chatTitle`); `fallback` when there is none.
String chatTitle(List<Json> messages, {String fallback = 'New chat'}) {
  final user = messages.where((m) => m['role'] == 'user').firstOrNull;
  var first = _oneLine(user?['content']);
  if (first.isEmpty && user != null) {
    first = _oneLine([for (final a in objs(user, 'attachments')) a['name']].join(', '));
  }
  if (first.isEmpty) return fallback;
  return first.length > 60 ? '${first.substring(0, 59)}…' : first;
}

final _rand = Random.secure();

/// A fresh conversation id (also a valid memory session id): a UUID (version 4) in lower case,
/// from the platform's secure random source - `@dudko.dev/agent-web-ui`'s `newChatId()`
/// (`crypto.randomUUID()`). Ids made by earlier versions (`chat-<time36>-<random36>`, time and
/// random part in base 36) stay valid as they are: an id is only a key - nothing reads a time out
/// of it or orders by it (the list orders by the record's own times).
String newChatId() {
  final b = List<int>.generate(16, (_) => _rand.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}

/// The chats' order (agent-web-ui's `byRecency`): the most recently updated first, then the most
/// recently created, then the id (only to be the same everywhere) - never by the id alone: ids
/// are random.
final _byRecency = Finder(
  sortOrders: [SortOrder('updatedAt', false), SortOrder('createdAt', false), SortOrder(Field.key)],
);

/// The saved chats (`ChatHistoryStore`).
class ChatStore {
  ChatStore(this.db, {String storeName = 'chats', this.sync})
    : _store = stringMapStoreFactory.store(storeName);
  final Database db;
  final StoreRef<String, Map<String, Object?>> _store;

  /// Where the app's other instances hear of a change (`chats` notices).
  final SyncScope? sync;
  void _notice(String op, [String? key]) =>
      postStorageChange(sync, StorageChange(kind: 'chats', op: op, key: key));

  /// Two stores over the same database, store and sync scope are the same history: a host that
  /// writes `history: ChatStore(db)` in its build hands a new instance each frame, and the chat
  /// must not read its list and bind its chat again for that.
  @override
  bool operator ==(Object other) =>
      other is ChatStore &&
      other.runtimeType == runtimeType &&
      identical(other.db, db) &&
      other._store.name == _store.name &&
      identical(other.sync, sync);

  @override
  int get hashCode => Object.hash(identityHashCode(db), _store.name, identityHashCode(sync));

  /// Every chat, the most recently updated first.
  Future<List<ChatRecord>> list() async {
    final rows = await _store.find(db, finder: _byRecency);
    return [for (final r in rows) ?ChatRecord.fromJson(r.value)];
  }

  Future<ChatRecord?> get(String id) async => ChatRecord.fromJson(await _store.record(id).get(db));

  /// Save a conversation as the view has it: its title from its first message, the creation
  /// time kept, the update time now. Messages still streaming are saved as they are (a reopened
  /// chat shows them finished: the reducer's `load`).
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  }) async {
    final at = (now ?? () => DateTime.now().millisecondsSinceEpoch)();
    final saved = await db.transaction((txn) async {
      final before = ChatRecord.fromJson(await _store.record(id).get(txn));
      final record = ChatRecord(
        id: id,
        title: chatTitle(messages),
        createdAt: before?.createdAt ?? at,
        updatedAt: at,
        messages: [for (final m in messages) jsonClone(m) as Json],
        totalUsage: totalUsage == null ? null : jsonClone(totalUsage) as Json,
        source: source ?? before?.source,
      );
      await _store.record(id).put(txn, record.toJson());
      return record;
    });
    _notice('put', id);
    return saved;
  }

  Future<void> rename(String id, String title) async {
    if (await _store.record(id).update(db, {'title': title}) != null) _notice('put', id);
  }

  Future<void> delete(String id) async {
    if (await _store.record(id).delete(db) != null) _notice('delete', id);
  }

  Future<void> clear() async {
    await _store.delete(db);
    _notice('clear');
  }

  /// Changes to the list (another view saved or deleted a chat).
  Stream<List<ChatRecord>> watch() => _store
      .query(finder: _byRecency)
      .onSnapshots(db)
      .map((rows) => [for (final r in rows) ?ChatRecord.fromJson(r.value)]);
}

/// The core's `ContextStore` on the device: the agent's own transcript per session.
///
/// With [sync] the store is SHARED with the app's other instances: an agent whose `memory` it is
/// locks a run of a session (`sessionLock`) and relays it (`watchSession`), and each write is
/// announced (`session` notices).
class SembastContextStore implements ContextStore, SharedStore {
  SembastContextStore(this.db, {String storeName = 'memory', this.sync})
    : _store = stringMapStoreFactory.store(storeName);
  final Database db;
  final StoreRef<String, Map<String, Object?>> _store;
  @override
  final SyncScope? sync;
  void _notice(String op, String sessionId) =>
      postStorageChange(sync, StorageChange(kind: 'session', op: op, key: sessionId));

  List<StoredMessage> _read(Map<String, Object?>? row) => [
    for (final m in objs(row, 'messages'))
      if (m['role'] is String && m['content'] is String)
        StoredMessage(
          role: m['role'] as String,
          content: m['content'] as String,
          ts: numOf(m, 'ts')?.toInt(),
        ),
  ];

  @override
  Future<List<StoredMessage>> load(String sessionId) async =>
      _read(await _store.record(sessionId).get(db));

  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    await db.transaction((txn) async {
      final had = _read(await _store.record(sessionId).get(txn));
      await _store.record(sessionId).put(txn, {
        'messages': [
          for (final m in [...had, message]) m.toJson(),
        ],
      });
    });
    _notice('put', sessionId);
  }

  @override
  Future<void> replace(String sessionId, List<StoredMessage> messages) async {
    await _store.record(sessionId).put(db, {
      'messages': [for (final m in messages) m.toJson()],
    });
    _notice('put', sessionId);
  }

  @override
  Future<void> clear(String sessionId) async {
    if (await _store.record(sessionId).delete(db) != null) _notice('delete', sessionId);
  }
}

/// The agent's notebook on the device (`LearningConfig.store`): a store `skills`, one record per
/// lesson (its name, description, instructions and origin). The core's guards run before a lesson
/// reaches it (no credential, the caps); a record that is not a skill is skipped when read.
class SembastSkillStore implements SkillStore {
  SembastSkillStore(this.db, {String storeName = 'skills', this.sync})
    : _store = stringMapStoreFactory.store(storeName);
  final Database db;
  final StoreRef<String, Map<String, Object?>> _store;

  /// Where the app's other instances hear of a lesson written or dropped (`skills` notices).
  final SyncScope? sync;

  @override
  Future<List<Skill>> list() async {
    final out = <Skill>[];
    for (final r in await _store.find(db)) {
      final v = r.value;
      try {
        out.add(
          defineSkill(
            Skill(
              name: '${v['name']}',
              description: '${v['description']}',
              content: '${v['content'] ?? ''}',
              origin: SkillOrigin.fromJson(v['origin']),
            ),
          ),
        );
      } catch (_) {
        // A record that is not a skill is not ours to judge.
      }
    }
    return out;
  }

  @override
  Future<void> save(Skill skill) async {
    if (!skillNameRe.hasMatch(skill.name)) {
      throw ArgumentError('invalid skill name "${skill.name}"');
    }
    await _store.record(skill.name).put(db, {
      'name': skill.name,
      'description': skill.description,
      'content': skill.content,
      if (skill.origin != null) 'origin': skill.origin!.toJson(),
    });
    postStorageChange(sync, StorageChange(kind: 'skills', op: 'put', key: skill.name));
  }

  @override
  Future<bool> remove(String name) async {
    final removed = await _store.record(name).delete(db) != null;
    if (removed) postStorageChange(sync, StorageChange(kind: 'skills', op: 'delete', key: name));
    return removed;
  }
}

/// The core's run checkpoints on the device (`persistence`): a store `runs`, one record per run id
/// (its latest `RunSnapshot` as JSON). [persistence] is what `AgentConfig.persistence` takes;
/// [interrupted] lists the runs a resume can continue (stopped, failed, or cut off while
/// executing - an app that was killed), newest first. A snapshot is the run's goal, plan, step
/// log and tool results as the model saw them: what the chat itself keeps, never a key.
class SembastRunStore {
  SembastRunStore(this.db, {String storeName = 'runs', this.sync})
    : _store = stringMapStoreFactory.store(storeName);
  final Database db;
  final StoreRef<String, Map<String, Object?>> _store;

  /// Where the app's other instances hear of a checkpoint (`runs` notices).
  final SyncScope? sync;

  Future<void> _put(RunSnapshot s) async {
    await _store.record(s.runId).put(db, jsonClone(s.toJson()) as Json);
    postStorageChange(sync, StorageChange(kind: 'runs', op: 'put', key: s.runId));
  }

  /// The hooks for `AgentConfig.persistence`.
  RunPersistence get persistence => RunPersistence(
    onRunStart: _put,
    onStepComplete: _put,
    onRunResume: _put,
    onRunComplete: _put,
    loadRun: load,
  );

  /// The run's latest snapshot, or null (none, or a record it cannot read).
  Future<RunSnapshot?> load(String runId) async {
    final row = await _store.record(runId).get(db);
    if (row == null) return null;
    try {
      return RunSnapshot.fromJson(row);
    } on FormatException {
      return null;
    }
  }

  /// Runs a resume can continue: not complete, with steps left. [sessionId]: of that session
  /// only. Newest first.
  Future<List<RunSnapshot>> interrupted({String? sessionId}) async {
    final rows = await _store.find(db);
    final out = <RunSnapshot>[];
    for (final r in rows) {
      try {
        final s = RunSnapshot.fromJson(r.value);
        if (s.status == 'complete' || s.remaining.isEmpty) continue;
        if (sessionId != null && s.sessionId != sessionId) continue;
        out.add(s);
      } on FormatException {
        continue;
      }
    }
    out.sort((a, b) => b.startedAt - a.startedAt);
    return out;
  }

  /// Forget a run (it will not be offered again).
  Future<void> delete(String runId) async {
    if (await _store.record(runId).delete(db) != null) {
      postStorageChange(sync, StorageChange(kind: 'runs', op: 'delete', key: runId));
    }
  }
}

/// The core's workspace on the device: `VirtualFileSystem(store: SembastVfsStore(db))` keeps its
/// files in the app's database (a store `files`, one record per `<namespace>:<path>`, as the
/// browser core keeps them in IndexedDB). A record that is not a file is skipped.
class SembastVfsStore implements VfsStore {
  SembastVfsStore(this.db, {String storeName = 'files', this.sync})
    : _store = stringMapStoreFactory.store(storeName);
  final Database db;
  final StoreRef<String, Map<String, Object?>> _store;

  /// Where the app's other instances hear of a file written or removed (`files` notices: the
  /// path and the file system's namespace, never the content).
  final SyncScope? sync;

  void _notice(String op, String key) {
    // A record's key is `<namespace>:<path>`.
    final at = key.indexOf(':');
    postStorageChange(
      sync,
      StorageChange(
        kind: 'files',
        op: op,
        key: at < 0 ? key : key.substring(at + 1),
        namespace: at <= 0 ? null : key.substring(0, at),
      ),
    );
  }

  @override
  Future<VirtualFile?> get(String key) async =>
      VirtualFile.fromJson(await _store.record(key).get(db));

  @override
  Future<void> put(String key, VirtualFile file) async {
    await _store.record(key).put(db, file.toJson());
    _notice('put', key);
  }

  @override
  Future<void> delete(String key) async {
    if (await _store.record(key).delete(db) != null) _notice('delete', key);
  }

  @override
  Future<List<VirtualFile>> all(String prefix) async {
    final records = await _store.find(
      db,
      finder: Finder(filter: Filter.custom((r) => '${r.key}'.startsWith(prefix))),
    );
    return [for (final r in records) ?VirtualFile.fromJson(r.value)];
  }
}
