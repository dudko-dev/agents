// The agent's memory, notebook, run checkpoints and workspace on the storage ports
// (`dudko_agent_store`'s `StorageBackend`): the counterparts of the sembast stores, over
// the contract every platform's store implements.
//
// - `PortContextStore`: the core's `ContextStore` - the transcript the agent keeps per session
//   (`session.*`);
// - `PortSkillStore`: the agent's notebook, `LearningConfig.store` (`lessons.*`);
// - `PortRunStore`: the core's run checkpoints (`runs.*`);
// - `PortVfsStore`: the workspace, `VirtualFileSystem(store: ...)` (`files.*`, and `blobs.*` for a
//   file past what a catalogue entry holds inline).
//
// Each takes the database's `sync` scope (`openSyncScope`) as the sembast ones do: with it, a
// committed write tells the app's other instances WHICH record changed (a notice: the kind, the
// operation, the id - never the data), and the agent's runs of a session in `PortContextStore` are
// locked (`sessionLock`) and relayed (`watchSession`).
//
// One key rule for every keyed record (`keyOf`, the contract's `legacyId`): the id a backend holds
// is `legacyId` of the key the host uses - a chat's id, a session's, a run's, a lesson's, a file's
// path - and the key itself is kept as `legacyKey` where the two differ and read back from there,
// so a migration of an older store and these stores agree on the id of every key.

import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_store/ports.dart';

import '../state/json.dart';
import 'port_util.dart';

/// The core's `ContextStore` on the storage ports: the agent's own transcript per session.
///
/// With [sync] the store is SHARED with the app's other instances: an agent whose `memory` it is
/// locks a run of a session (`sessionLock`) and relays it (`watchSession`), and each write is
/// announced (`session` notices).
class PortContextStore implements ContextStore, SharedStore {
  PortContextStore(this.backend, {this.sync});

  final StorageBackend backend;
  @override
  final SyncScope? sync;

  @override
  bool operator ==(Object other) =>
      other is PortContextStore && identical(other.backend, backend) && identical(other.sync, sync);

  @override
  int get hashCode => Object.hash(identityHashCode(backend), identityHashCode(sync));

  @override
  Future<List<StoredMessage>> load(String sessionId) async {
    final items = await _readSession(sessionId);
    return [
      for (final m in items)
        if (m['role'] is String && m['content'] is String)
          StoredMessage(
            role: m['role'] as String,
            content: m['content'] as String,
            ts: numOf(m, 'ts')?.toInt(),
          ),
    ];
  }

  // Every item, in `seq` order, a page at a time.
  Future<List<Json>> _readSession(String sessionId) async => [
    for (final item in await readAllPages(backend, 'session.read', {
      'sessionId': keyOf(sessionId).id,
    }))
      ?answerObject(item['json']),
  ];

  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    await backend.call('session.append', {
      'sessionId': keyOf(sessionId).id,
      'items': [message.toJson()],
    });
    announce(sync, 'session', 'put', sessionId);
  }

  @override
  Future<void> replace(String sessionId, List<StoredMessage> messages) async {
    await backend.call('session.replace', {
      'sessionId': keyOf(sessionId).id,
      'items': [for (final m in messages) m.toJson()],
    });
    announce(sync, 'session', 'put', sessionId);
  }

  @override
  Future<void> clear(String sessionId) async {
    final answer = answerObject(
      await backend.call('session.delete', {'sessionId': keyOf(sessionId).id}),
    );
    if (intOf(answer?['deleted']) > 0) announce(sync, 'session', 'delete', sessionId);
  }
}

/// The agent's notebook on the storage ports (`LearningConfig.store`): the contract's `lessons`,
/// one record per lesson (its name, description, instructions and origin). The core's guards run
/// before a lesson reaches it (no credential, the caps); a record that is not a skill is skipped
/// when read.
class PortSkillStore implements SkillStore {
  PortSkillStore(this.backend, {this.sync});

  final StorageBackend backend;

  /// Where the app's other instances hear of a lesson written or dropped (`skills` notices).
  final SyncScope? sync;

  @override
  bool operator ==(Object other) =>
      other is PortSkillStore && identical(other.backend, backend) && identical(other.sync, sync);

  @override
  int get hashCode => Object.hash(identityHashCode(backend), identityHashCode(sync));

  @override
  Future<List<Skill>> list() async {
    final out = <Skill>[];
    for (final r in await readAllPages(backend, 'lessons.list')) {
      final v = answerObject(r['json']);
      if (v == null) continue;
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
    final k = keyOf(skill.name);
    await backend.call('lessons.put', {
      'id': k.id,
      'legacyKey': ?k.legacyKey,
      'json': {
        'name': skill.name,
        'description': skill.description,
        'content': skill.content,
        if (skill.origin != null) 'origin': skill.origin!.toJson(),
      },
    });
    announce(sync, 'skills', 'put', skill.name);
  }

  @override
  Future<bool> remove(String name) async {
    // A name that could never have been saved is not there (and is not an id the store takes).
    if (!skillNameRe.hasMatch(name)) return false;
    final answer = answerObject(await backend.call('lessons.delete', {'id': keyOf(name).id}));
    final removed = answer?['deleted'] == true;
    if (removed) announce(sync, 'skills', 'delete', name);
    return removed;
  }
}

/// The core's run checkpoints on the storage ports (`persistence`): one record per run id (its
/// latest `RunSnapshot` as JSON). [persistence] is what `AgentConfig.persistence` takes;
/// [interrupted] lists the runs a resume can continue (stopped, failed, or cut off while
/// executing - an app that was killed), newest first. A snapshot is the run's goal, plan, step
/// log and tool results as the model saw them: what the chat itself keeps, never a key.
class PortRunStore {
  PortRunStore(this.backend, {this.sync});

  final StorageBackend backend;

  /// Where the app's other instances hear of a checkpoint (`runs` notices).
  final SyncScope? sync;

  // A run a resume can continue: not complete, with steps left.
  static bool _resumable(RunSnapshot s) => s.status != 'complete' && s.remaining.isNotEmpty;

  Future<void> _put(RunSnapshot s) async {
    final run = keyOf(s.runId);
    await backend.call('runs.save', {
      'runId': run.id,
      'legacyKey': ?run.legacyKey,
      // The session is the run's own key too; the snapshot says it as the host knows it.
      'sessionId': s.sessionId.isEmpty ? null : keyOf(s.sessionId).id,
      'status': s.status,
      'resumable': _resumable(s),
      'snapshot': jsonClone(s.toJson()),
    });
    announce(sync, 'runs', 'put', s.runId);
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
  Future<RunSnapshot?> load(String runId) => _loadStored(keyOf(runId).id);

  // The snapshot says the run's own key (`runId`), so nothing here reads `legacyKey` back.
  Future<RunSnapshot?> _loadStored(String storedId) async {
    final run = answerObject(await backend.call('runs.get', {'runId': storedId}));
    return run == null ? null : _snapshot(run['snapshot']);
  }

  static RunSnapshot? _snapshot(Object? json) {
    final row = answerObject(json);
    if (row == null) return null;
    try {
      return RunSnapshot.fromJson(row);
    } on FormatException {
      return null;
    }
  }

  /// Runs a resume can continue: not complete, with steps left. [sessionId]: of that session
  /// only. Newest first - by when the run STARTED (the backend lists by when a checkpoint was last
  /// saved; the order here is the sembast store's).
  ///
  /// The ports list a run's brief (no snapshot) and read one run at a time: there is no batch
  /// read, so the snapshots are asked for a few at a time (the list is the runs a resume can
  /// continue - a handful).
  Future<List<RunSnapshot>> interrupted({String? sessionId}) async {
    final briefs = await readAllPages(backend, 'runs.listInterrupted', {
      'sessionId': ?(sessionId == null ? null : keyOf(sessionId).id),
    });
    final loaded = await mapBounded(briefs, 8, (b) => _loadStored(b['runId'] as String));
    // A checkpoint that is not readable is not offered.
    final out = [for (final s in loaded) ?s];
    // `sort` is not stable: the briefs' own order (newest checkpoint first) breaks a tie.
    final order = {for (var i = 0; i < out.length; i++) out[i].runId: i};
    out.sort((a, b) {
      final byStart = b.startedAt - a.startedAt;
      return byStart != 0 ? byStart : order[a.runId]! - order[b.runId]!;
    });
    return out;
  }

  /// Forget a run (it will not be offered again).
  Future<void> delete(String runId) async {
    final answer = answerObject(await backend.call('runs.delete', {'runId': keyOf(runId).id}));
    if (answer?['deleted'] == true) announce(sync, 'runs', 'delete', runId);
  }
}

/// The part of a large file one `blobs.putPart` carries, and one `blobs.get` range returns.
const _partBytes = 1024 * 1024;

/// The core's workspace on the storage ports: `VirtualFileSystem(store: PortVfsStore(backend))`
/// keeps its files in the app's database, one entry per `<namespace>:<path>` as the sembast
/// store does (the contract's `files`: a namespace and a path). A file of at most
/// [inlineMaxBytes] bytes is in its entry; a larger one is a blob (`blobs.*`) the entry names,
/// written and read in parts of a megabyte.
class PortVfsStore implements VfsStore {
  PortVfsStore(this.backend, {this.sync});

  final StorageBackend backend;

  /// Where the app's other instances hear of a file written or removed (`files` notices: the
  /// path and the file system's namespace, never the content).
  final SyncScope? sync;

  @override
  bool operator ==(Object other) =>
      other is PortVfsStore && identical(other.backend, backend) && identical(other.sync, sync);

  @override
  int get hashCode => Object.hash(identityHashCode(backend), identityHashCode(sync));

  // A record's key is `<namespace>:<path>`; the namespace has no colon (the contract's).
  static (String ns, String path) _split(String key) {
    final at = key.indexOf(':');
    return at < 0 ? ('', key) : (key.substring(0, at), key.substring(at + 1));
  }

  Json _where(String ns, String path) => {'ns': ns, 'path': keyOf(path).id};

  VirtualFile? _file(Json entry, Uint8List bytes) {
    final path = keyBack(entry['path'] as String, entry['legacyKey']);
    final encoding = entry['encoding'] == 'base64' ? 'base64' : 'utf8';
    return VirtualFile(
      path: path,
      content: encoding == 'base64'
          ? base64Encode(bytes)
          : utf8.decode(bytes, allowMalformed: true),
      encoding: encoding,
      mimeType: entry['mime'] is String ? entry['mime'] as String : mimeFromPath(path),
      size: intOf(entry['size']),
      updatedAt: intOf(entry['updatedAt']),
    );
  }

  // The bytes of an entry: its inline bytes, or its blob's - read a part at a time, so no call
  // carries more than a part across an isolate's port. Null when the blob is not there.
  Future<Uint8List?> _bytes(Json entry) async {
    final inline = entry['inline'];
    if (inline is String) return base64Decode(inline);
    final sha = entry['sha256'];
    if (sha is! String) return Uint8List(0);
    final out = BytesBuilder(copy: false);
    int? size;
    var at = 0;
    do {
      final blob = answerObject(
        await backend.call('blobs.get', {'sha256': sha, 'offset': at, 'length': _partBytes}),
      );
      final data = blob?['data'];
      if (blob == null || data is! String) return null;
      size = intOf(blob['size']);
      final part = base64Decode(data);
      // A blob that answers nothing for a range it said it had is cut short, not done.
      if (part.isEmpty && at < size) return null;
      out.add(part);
      at += part.length;
    } while (at < size);
    return out.takeBytes();
  }

  @override
  Future<VirtualFile?> get(String key) async {
    final (ns, path) = _split(key);
    if (ns.isEmpty) return null;
    final entry = answerObject(await backend.call('files.get', _where(ns, path)));
    if (entry == null) return null;
    final bytes = await _bytes(entry);
    return bytes == null ? null : _file(entry, bytes);
  }

  @override
  Future<void> put(String key, VirtualFile file) async {
    final (ns, path) = _split(key);
    final bytes = file.bytes;
    final k = keyOf(path);
    final args = <String, Object?>{
      'ns': ns,
      'path': k.id,
      'mime': file.mimeType,
      'encoding': file.encoding,
      'legacyKey': ?k.legacyKey,
    };
    if (bytes.length <= inlineMaxBytes) {
      args['inline'] = base64Encode(bytes);
    } else {
      args['sha256'] = await _putBlob(bytes);
    }
    await backend.call('files.put', args);
    announce(sync, 'files', 'put', path, ns);
  }

  // The bytes as a complete blob, in parts: a call carries a bounded part. A blob that is there
  // is not written again; a set that was begun before (an earlier try that did not finish) is
  // carried on from the parts it holds, not started again - and written afresh from the first part
  // when its parts are not the bytes (another writer cut them differently), which `blobs.commit`
  // says (`blob_mismatch`: the set is left as it was).
  Future<String> _putBlob(Uint8List bytes) async {
    final sha = sha256.convert(bytes).toString();
    final begun = answerObject(
      await backend.call('blobs.begin', {'sha256': sha, 'size': bytes.length}),
    );
    if (begun?['state'] == 'complete') return sha;
    final held = begun?['state'] == 'incomplete' ? intOf(begun?['parts']) : 0;
    Future<void> write(int from) async {
      for (var at = from * _partBytes, index = from; at < bytes.length; at += _partBytes, index++) {
        final end = at + _partBytes < bytes.length ? at + _partBytes : bytes.length;
        await backend.call('blobs.putPart', {
          'sha256': sha,
          'index': index,
          'data': base64Encode(Uint8List.sublistView(bytes, at, end)),
        });
      }
    }

    await write(held);
    try {
      await backend.call('blobs.commit', {'sha256': sha});
    } on StorageError catch (e) {
      if (e.code != StorageErrorCode.blobMismatch || held == 0) rethrow;
      // What an earlier try left was not these bytes' parts: every part again, then the commit.
      await write(0);
      await backend.call('blobs.commit', {'sha256': sha});
    }
    return sha;
  }

  @override
  Future<void> delete(String key) async {
    final (ns, path) = _split(key);
    if (ns.isEmpty) return;
    final answer = answerObject(await backend.call('files.delete', _where(ns, path)));
    if (answer?['deleted'] == true) announce(sync, 'files', 'delete', path, ns);
  }

  /// Every file whose key starts with [prefix] (`<namespace>:<path prefix>`), by path. A file
  /// whose bytes cannot be read (a blob that is gone) is left out, as a record that is not a file
  /// is in the sembast store.
  ///
  /// A listing holds headers, and the bytes of a file are asked for by its own call (the ports
  /// have no batch read): a few at a time.
  @override
  Future<List<VirtualFile>> all(String prefix) async {
    final (ns, start) = _split(prefix);
    if (ns.isEmpty) return const [];
    final headers = await readAllPages(backend, 'files.list', {
      'ns': ns,
      'prefix': legacyPrefix(start),
    });
    final files = await mapBounded(headers, 8, (h) async {
      final entry = answerObject(await backend.call('files.get', {'ns': ns, 'path': h['path']}));
      if (entry == null) return null;
      try {
        final bytes = await _bytes(entry);
        return bytes == null ? null : _file(entry, bytes);
      } on StorageError catch (e) {
        if (e.code != StorageErrorCode.blobMissing) rethrow;
        return null;
      }
    });
    return [for (final f in files) ?f];
  }
}
