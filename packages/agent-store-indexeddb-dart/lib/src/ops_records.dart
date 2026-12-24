// The records of the ports: a session's context, runs and their journal, the file catalogue,
// skills / lessons / memory facts, and settings.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_store/ports.dart';

import 'core.dart';
import 'keys.dart';
import 'tables.dart';

final class RecordOps extends OpGroup {
  RecordOps(super.c);

  // skills, lessons and memory facts are one shape in three tables: (group, table, notice kind).
  static const List<(String, String, String)> _groups = [
    ('skills', 'skills', 'skills'),
    ('lessons', 'lessons', 'lessons'),
    ('memory', 'memory_facts', 'memory'),
  ];

  @override
  Map<String, Op> get ops => {
    'session.read': Op.read(['session_messages'], _sessionRead),
    'session.append': Op.write(['session_messages'], _sessionAppend),
    'session.replace': Op.write(['session_messages'], _sessionReplace),
    'session.delete': Op.write(['session_messages'], _sessionDelete),
    'runs.get': Op.read(['runs'], _runGet),
    'runs.listInterrupted': Op.read(['runs'], _runsListInterrupted),
    'runs.journalRead': Op.read(['run_journal'], _journalRead),
    'runs.save': Op.write(['runs'], _runSave),
    'runs.delete': Op.delete(['runs', 'run_journal'], _runDelete),
    'runs.journalAppend': Op.write(['run_journal'], _journalAppend),
    'files.get': Op.read(['files'], _fileGet),
    'files.list': Op.read(['files'], _fileList),
    'files.put': Op.write(['files', 'blobs', 'blob_parts', 'blob_refs'], _filePut),
    'files.delete': Op.delete(['files', 'blobs', 'blob_parts', 'blob_refs'], _fileDelete),
    'kv.get': Op.read(['kv'], _kvGet),
    'kv.list': Op.read(['kv'], _kvList),
    'kv.put': Op.write(['kv'], _kvPut),
    'kv.delete': Op.delete(['kv'], _kvDelete),
    for (final g in _groups) ...{
      '${g.$1}.get': Op.read([g.$2], (tx, a, o) => _recordGet(g.$2, tx, a, o)),
      '${g.$1}.list': Op.read([g.$2], (tx, a, o) => _recordList(g, tx, a, o)),
      '${g.$1}.put': Op.write([g.$2], (tx, a, o) => _recordPut(g, tx, a, o)),
      '${g.$1}.delete': Op.delete([g.$2], (tx, a, o) => _recordDelete(g, tx, a, o)),
    },
  };

  static final TableDef _session = table('session_messages');
  static final TableDef _runs = table('runs');
  static final TableDef _journal = table('run_journal');
  static final TableDef _files = table('files');
  static final TableDef _blobs = table('blobs');
  static final TableDef _kv = table('kv');

  bool _live(Row? r) => r != null && r['deleted_at'] == null;

  // ---- a session's context

  Future<int> _sessionTop(Tx tx, String owner, String sessionId) async {
    final last = await tx.first(
      _session,
      lower: [owner, sessionId],
      upper: [owner, sessionId, top],
      desc: true,
    );
    return (last?['seq'] as int?) ?? 0;
  }

  Future<void> _sessionInsert(Tx tx, String owner, String sessionId, int seq, Object? json) async {
    tx.tick();
    await tx.put(_session, {
      'owner_id': owner,
      'session_id': sessionId,
      'seq': seq,
      'json': StoreCore.enc(json),
    });
  }

  Future<Object?> _sessionAppend(Tx tx, Map<String, Object?> a, String owner) async {
    final id = a['sessionId']! as String;
    var seq = await _sessionTop(tx, owner, id);
    for (final json in a['items']! as List<Object?>) {
      seq += 1;
      await _sessionInsert(tx, owner, id, seq, json);
    }
    tx.notice(StorageNotice('session', 'put', key: id));
    return {'count': seq};
  }

  Future<Object?> _sessionRead(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['sessionId']! as String;
    return c.page(
      tx,
      'session.read',
      a,
      owner,
      types: 'n',
      t: _session,
      lower: [owner, id, asInt(a['fromSeq'] ?? 1)],
      upper: [owner, id, top],
      seek: (after) => [owner, id, after[0]],
      item: (r) => {'seq': r['seq'], 'json': StoreCore.dec(r['json'])},
      keyOf: (r) => [r['seq']!],
    );
  }

  Future<Object?> _sessionReplace(Tx tx, Map<String, Object?> a, String owner) async {
    final id = a['sessionId']! as String;
    final have = await tx.count(_session, lower: [owner, id], upper: [owner, id, top]);
    tx.tick(have);
    await tx.delPrefix(_session, [owner, id]);
    var seq = 0;
    for (final json in a['items']! as List<Object?>) {
      seq += 1;
      await _sessionInsert(tx, owner, id, seq, json);
    }
    tx.notice(StorageNotice('session', 'put', key: id));
    return {'count': seq};
  }

  Future<Object?> _sessionDelete(Tx tx, Map<String, Object?> a, String owner) async {
    final id = a['sessionId']! as String;
    final n = await tx.count(_session, lower: [owner, id], upper: [owner, id, top]);
    tx.tick(n);
    await tx.delPrefix(_session, [owner, id]);
    tx.notice(StorageNotice('session', 'delete', key: id));
    return {'deleted': n};
  }

  // ---- runs

  Map<String, Object?> _runOut(Row r) => {
    'runId': r['run_id'],
    'sessionId': r['session_id'],
    'status': r['status'],
    'resumable': r['resumable'] == 1,
    'snapshot': StoreCore.dec(r['snapshot_json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Future<Row?> _runRow(Tx tx, String owner, String runId) => tx.get(_runs, [owner, runId]);

  Future<Object?> _runSave(Tx tx, Map<String, Object?> a, String owner) async {
    final runId = a['runId']! as String;
    final legacy = c.legacyOf((await _runRow(tx, owner, runId))?['legacy_key'], a, runId);
    final s = await c.stamp(tx, owner);
    tx.tick();
    await tx.put(_runs, {
      'owner_id': owner,
      'run_id': runId,
      'session_id': a['sessionId'],
      'status': a['status'],
      'resumable': a['resumable'] == true ? 1 : 0,
      'snapshot_json': StoreCore.enc(a['snapshot']),
      'legacy_key': legacy,
      'change_seq': s.seq,
      'updated_at': s.at,
      'deleted_at': null,
    });
    tx.notice(StorageNotice('runs', 'put', key: runId));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Future<Object?> _runGet(Tx tx, Map<String, Object?> a, String owner) async {
    final r = await _runRow(tx, owner, a['runId']! as String);
    return _live(r) ? _runOut(r!) : null;
  }

  Future<Object?> _runsListInterrupted(Tx tx, Map<String, Object?> a, String owner) {
    final session = a['sessionId'] as String?;
    return c.page(
      tx,
      'runs.listInterrupted',
      a,
      owner,
      types: 'ns',
      t: _runs,
      // Newest first (the index keeps the time negated), live and resumable runs only.
      index: session == null ? 'resumable' : 'bysession',
      lower: [owner, ?session],
      upper: [owner, ?session, top],
      seek: (after) => [owner, ?session, 0 - (after[0] as num), after[1]],
      item: (r) => {
        'runId': r['run_id'],
        'sessionId': r['session_id'],
        'status': r['status'],
        'updatedAt': r['updated_at'],
        'changeSeq': r['change_seq'],
      },
      keyOf: (r) => [r['updated_at']!, r['run_id']!],
    );
  }

  Future<Object?> _runDelete(Tx tx, Map<String, Object?> a, String owner) async {
    final runId = a['runId']! as String;
    final prev = await _runRow(tx, owner, runId);
    final journal = await tx.count(_journal, lower: [owner, runId], upper: [owner, runId, top]);
    tx.tick(journal);
    await tx.delPrefix(_journal, [owner, runId]);
    if (prev == null || prev['deleted_at'] != null) {
      if (journal > 0) tx.notice(StorageNotice('runs', 'delete', key: runId));
      return {'deleted': false};
    }
    await c.tombstone(tx, 'runs', [owner, runId], owner);
    tx.notice(StorageNotice('runs', 'delete', key: runId));
    return {'deleted': true};
  }

  Future<Object?> _journalAppend(Tx tx, Map<String, Object?> a, String owner) async {
    final runId = a['runId']! as String;
    final entryId = a['entryId']! as String;
    final same = await tx.get(_journal, [owner, runId, entryId]);
    if (same != null) return {'n': same['n'], 'added': false};
    final last = await tx.first(
      _journal,
      index: 'n',
      lower: [owner, runId],
      upper: [owner, runId, top],
      desc: true,
    );
    final n = ((last?['n'] as int?) ?? 0) + 1;
    tx.tick();
    await tx.put(_journal, {
      'owner_id': owner,
      'run_id': runId,
      'entry_id': entryId,
      'n': n,
      'json': StoreCore.enc(a['json']),
    });
    return {'n': n, 'added': true};
  }

  Future<Object?> _journalRead(Tx tx, Map<String, Object?> a, String owner) {
    final runId = a['runId']! as String;
    return c.page(
      tx,
      'runs.journalRead',
      a,
      owner,
      types: 'n',
      t: _journal,
      index: 'n',
      lower: [owner, runId, asInt(a['fromN'] ?? 1)],
      upper: [owner, runId, top],
      seek: (after) => [owner, runId, after[0]],
      item: (r) => {'n': r['n'], 'entryId': r['entry_id'], 'json': StoreCore.dec(r['json'])},
      keyOf: (r) => [r['n']!],
    );
  }

  // ---- the file catalogue

  Map<String, Object?> _fileHeader(Row r) => {
    'ns': r['ns'],
    'path': r['path'],
    'size': r['size'],
    'mime': r['mime'],
    'encoding': r['encoding'],
    'sha256': r['sha256'],
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Future<Row?> _fileRow(Tx tx, String owner, String ns, String path) =>
      tx.get(_files, [owner, ns, path]);

  Future<Object?> _filePut(Tx tx, Map<String, Object?> a, String owner) async {
    final ns = a['ns']! as String;
    final path = a['path']! as String;
    final hasSha = a['sha256'] != null;
    final hasInline = a['inline'] != null;
    if (hasSha == hasInline) {
      throw StorageError(
        StorageErrorCode.invalidArgument,
        'exactly one of sha256 and inline is needed',
      );
    }
    final int size;
    Uint8List? inline;
    if (hasInline) {
      try {
        inline = base64Decode(a['inline']! as String);
      } on FormatException {
        throw StorageError(StorageErrorCode.invalidArgument, 'inline is not base64');
      }
      if (inline.length > inlineMaxBytes) {
        throw StorageError(
          StorageErrorCode.inlineTooLarge,
          '${inline.length} bytes inline, at most $inlineMaxBytes',
        );
      }
      size = inline.length;
    } else {
      final blob = await tx.get(_blobs, [owner, a['sha256']! as String]);
      if (blob == null || blob['complete'] != 1) {
        throw StorageError(StorageErrorCode.blobMissing, 'no complete blob ${a['sha256']}');
      }
      size = blob['size']! as int;
    }
    final legacy = c.legacyOf((await _fileRow(tx, owner, ns, path))?['legacy_key'], a, path);
    final s = await c.stamp(tx, owner);
    tx.tick();
    final row = <String, Object?>{
      'owner_id': owner,
      'ns': ns,
      'path': path,
      'size': size,
      'mime': a['mime'],
      'encoding': a['encoding'] ?? 'utf8',
      'sha256': hasSha ? a['sha256'] : null,
      'inline': inline,
      'legacy_key': legacy,
      'change_seq': s.seq,
      'updated_at': s.at,
      'deleted_at': null,
    };
    await tx.put(_files, row);
    await c.setRefs(
      tx,
      owner,
      'file',
      refId([ns, path]),
      hasSha ? [a['sha256']! as String] : const [],
    );
    tx.notice(StorageNotice('files', 'put', key: path, namespace: ns));
    return _fileHeader(row);
  }

  Future<Object?> _fileGet(Tx tx, Map<String, Object?> a, String owner) async {
    final r = await _fileRow(tx, owner, a['ns']! as String, a['path']! as String);
    if (r == null || r['deleted_at'] != null) return null;
    final inline = r['inline'];
    return {..._fileHeader(r), 'inline': inline == null ? null : base64Encode(inline as List<int>)};
  }

  Future<Object?> _fileList(Tx tx, Map<String, Object?> a, String owner) {
    final ns = a['ns']! as String;
    final range = _prefixRange([owner, ns], a['prefix'] as String? ?? '');
    return c.page(
      tx,
      'files.list',
      a,
      owner,
      types: 's',
      t: _files,
      lower: range.lower,
      upper: range.upper,
      seek: (after) => [owner, ns, after[0]],
      where: _live,
      item: _fileHeader,
      keyOf: (r) => [r['path']!],
    );
  }

  Future<Object?> _fileDelete(Tx tx, Map<String, Object?> a, String owner) async {
    final ns = a['ns']! as String;
    final path = a['path']! as String;
    final prev = await _fileRow(tx, owner, ns, path);
    if (prev == null || prev['deleted_at'] != null) return {'deleted': false};
    await c.tombstone(tx, 'files', [owner, ns, path], owner);
    final writtenAt = prev['updated_at']! as int;
    await c.dropRefs(tx, owner, 'file', refId([ns, path]), writtenAt: writtenAt);
    tx.notice(StorageNotice('files', 'delete', key: path, namespace: ns));
    return {'deleted': true};
  }

  // ---- skills, lessons, memory facts

  Map<String, Object?> _recordOut(Row r) => {
    'id': r['id'],
    'json': StoreCore.dec(r['json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Future<Row?> _recordRow(Tx tx, String tableName, String owner, String id) =>
      tx.get(table(tableName), [owner, id]);

  Future<Object?> _recordPut(
    (String, String, String) g,
    Tx tx,
    Map<String, Object?> a,
    String owner,
  ) async {
    final id = a['id']! as String;
    final legacy = c.legacyOf((await _recordRow(tx, g.$2, owner, id))?['legacy_key'], a, id);
    final s = await c.stamp(tx, owner);
    tx.tick();
    await tx.put(table(g.$2), {
      'owner_id': owner,
      'id': id,
      'json': StoreCore.enc(a['json']),
      'legacy_key': legacy,
      'change_seq': s.seq,
      'updated_at': s.at,
      'deleted_at': null,
    });
    tx.notice(StorageNotice(g.$3, 'put', key: id));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Future<Object?> _recordGet(String tableName, Tx tx, Map<String, Object?> a, String owner) async {
    final r = await _recordRow(tx, tableName, owner, a['id']! as String);
    return _live(r) ? _recordOut(r!) : null;
  }

  Future<Object?> _recordList(
    (String, String, String) g,
    Tx tx,
    Map<String, Object?> a,
    String owner,
  ) => c.page(
    tx,
    '${g.$1}.list',
    a,
    owner,
    types: 's',
    t: table(g.$2),
    lower: [owner],
    upper: [owner, top],
    seek: (after) => [owner, after[0]],
    where: _live,
    item: _recordOut,
    keyOf: (r) => [r['id']!],
  );

  Future<Object?> _recordDelete(
    (String, String, String) g,
    Tx tx,
    Map<String, Object?> a,
    String owner,
  ) async {
    final id = a['id']! as String;
    final prev = await _recordRow(tx, g.$2, owner, id);
    if (prev == null || prev['deleted_at'] != null) return {'deleted': false};
    await c.tombstone(tx, g.$2, [owner, id], owner);
    tx.notice(StorageNotice(g.$3, 'delete', key: id));
    return {'deleted': true};
  }

  // ---- settings

  Map<String, Object?> _kvOut(Row r) => {
    'key': r['key'],
    'json': StoreCore.dec(r['json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Future<Row?> _kvRow(Tx tx, String owner, String ns, String key) => tx.get(_kv, [owner, ns, key]);

  Future<Object?> _kvPut(Tx tx, Map<String, Object?> a, String owner) async {
    final ns = a['ns']! as String;
    final key = a['key']! as String;
    final legacy = c.legacyOf((await _kvRow(tx, owner, ns, key))?['legacy_key'], a, key);
    final s = await c.stamp(tx, owner);
    tx.tick();
    await tx.put(_kv, {
      'owner_id': owner,
      'ns': ns,
      'key': key,
      'json': StoreCore.enc(a['json']),
      'legacy_key': legacy,
      'change_seq': s.seq,
      'updated_at': s.at,
      'deleted_at': null,
    });
    tx.notice(StorageNotice('kv', 'put', key: key, namespace: ns));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Future<Object?> _kvGet(Tx tx, Map<String, Object?> a, String owner) async {
    final r = await _kvRow(tx, owner, a['ns']! as String, a['key']! as String);
    return _live(r) ? _kvOut(r!) : null;
  }

  Future<Object?> _kvList(Tx tx, Map<String, Object?> a, String owner) {
    final ns = a['ns']! as String;
    final range = _prefixRange([owner, ns], a['prefix'] as String? ?? '');
    return c.page(
      tx,
      'kv.list',
      a,
      owner,
      types: 's',
      t: _kv,
      lower: range.lower,
      upper: range.upper,
      seek: (after) => [owner, ns, after[0]],
      where: _live,
      item: _kvOut,
      keyOf: (r) => [r['key']!],
    );
  }

  Future<Object?> _kvDelete(Tx tx, Map<String, Object?> a, String owner) async {
    final ns = a['ns']! as String;
    final key = a['key']! as String;
    final prev = await _kvRow(tx, owner, ns, key);
    if (prev == null || prev['deleted_at'] != null) return {'deleted': false};
    await c.tombstone(tx, 'kv', [owner, ns, key], owner);
    tx.notice(StorageNotice('kv', 'delete', key: key, namespace: ns));
    return {'deleted': true};
  }
}

/// "Starts with [prefix]" as a range of the key that follows [base] (`>= prefix` and `< next`):
/// literal text, not a pattern (`%`, `_` and `\` are ordinary characters in a path), in code-point
/// order.
({List<Object> lower, List<Object> upper}) _prefixRange(List<Object> base, String prefix) {
  if (prefix.isEmpty) return (lower: base, upper: [...base, top]);
  final upper = prefixUpperBound(prefix);
  return (lower: [...base, prefix], upper: [...base, upper ?? top]);
}
