// The records of the ports: a session's context, runs and their journal, the file catalogue,
// skills / lessons / memory facts, and settings.
import 'dart:convert';

import 'package:dudko_agent_store/ports.dart';
import 'package:sqlite3/sqlite3.dart';

import 'core.dart';

final class RecordOps extends OpGroup {
  RecordOps(super.c);

  @override
  Map<String, ReadOp> get reads => {
    'session.read': _sessionRead,
    'runs.get': _runGet,
    'runs.listInterrupted': _runsListInterrupted,
    'runs.journalRead': _journalRead,
    'files.get': _fileGet,
    'files.list': _fileList,
    'kv.get': _kvGet,
    'kv.list': _kvList,
    for (final g in _groups) '${g.$1}.get': (a, o) => _recordGet(g.$2, a, o),
    for (final g in _groups) '${g.$1}.list': (a, o) => _recordList(g, a, o),
  };

  @override
  Map<String, WriteOp> get writes => {
    'session.append': _sessionAppend,
    'session.replace': _sessionReplace,
    'session.delete': _sessionDelete,
    'runs.save': _runSave,
    'runs.delete': _runDelete,
    'runs.journalAppend': _journalAppend,
    'files.put': _filePut,
    'files.delete': _fileDelete,
    'kv.put': _kvPut,
    'kv.delete': _kvDelete,
    for (final g in _groups) '${g.$1}.put': (tx, a, o) => _recordPut(g, tx, a, o),
    for (final g in _groups) '${g.$1}.delete': (tx, a, o) => _recordDelete(g, tx, a, o),
  };

  // skills, lessons and memory facts are one shape in three tables: (group, table, notice kind).
  static const List<(String, String, String)> _groups = [
    ('skills', 'skills', 'skills'),
    ('lessons', 'lessons', 'lessons'),
    ('memory', 'memory_facts', 'memory'),
  ];

  // ---- a session's context

  int _sessionTop(String owner, String sessionId) =>
      (c.one('SELECT MAX(seq) AS top FROM session_messages WHERE owner_id = ? AND session_id = ?', [
            owner,
            sessionId,
          ])!['top']
          as int?) ??
      0;

  void _sessionInsert(Tx tx, String owner, String sessionId, int seq, Object? json) {
    tx.tick();
    c.x('INSERT INTO session_messages (owner_id, session_id, seq, json) VALUES (?, ?, ?, ?)', [
      owner,
      sessionId,
      seq,
      c.enc(json),
    ]);
  }

  Object? _sessionAppend(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['sessionId']! as String;
    var seq = _sessionTop(owner, id);
    for (final json in a['items']! as List<Object?>) {
      seq += 1;
      _sessionInsert(tx, owner, id, seq, json);
    }
    tx.notice(StorageNotice('session', 'put', key: id));
    return {'count': seq};
  }

  Object? _sessionRead(Map<String, Object?> a, String owner) => c.page(
    'session.read',
    a,
    owner,
    types: 'n',
    keyCols: ['seq'],
    select:
        'SELECT seq, json FROM session_messages WHERE owner_id = ? AND session_id = ? AND seq >= ?',
    params: [owner, a['sessionId'], a['fromSeq'] ?? 1],
    item: (r) => {'seq': r['seq'], 'json': c.dec(r['json'])},
    keyOf: (r) => [r['seq']! as Object],
  );

  Object? _sessionReplace(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['sessionId']! as String;
    final have = c.q('SELECT seq FROM session_messages WHERE owner_id = ? AND session_id = ?', [
      owner,
      id,
    ]);
    tx.tick(have.length);
    c.x('DELETE FROM session_messages WHERE owner_id = ? AND session_id = ?', [owner, id]);
    var seq = 0;
    for (final json in a['items']! as List<Object?>) {
      seq += 1;
      _sessionInsert(tx, owner, id, seq, json);
    }
    tx.notice(StorageNotice('session', 'put', key: id));
    return {'count': seq};
  }

  Object? _sessionDelete(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['sessionId']! as String;
    final n = c.q('SELECT seq FROM session_messages WHERE owner_id = ? AND session_id = ?', [
      owner,
      id,
    ]).length;
    tx.tick(n);
    c.x('DELETE FROM session_messages WHERE owner_id = ? AND session_id = ?', [owner, id]);
    tx.notice(StorageNotice('session', 'delete', key: id));
    return {'deleted': n};
  }

  // ---- runs

  Map<String, Object?> _runOut(Row r) => {
    'runId': r['run_id'],
    'sessionId': r['session_id'],
    'status': r['status'],
    'resumable': r['resumable'] == 1,
    'snapshot': c.dec(r['snapshot_json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Row? _runRow(String owner, String runId) =>
      c.one('SELECT * FROM runs WHERE owner_id = ? AND run_id = ?', [owner, runId]);

  Object? _runSave(Tx tx, Map<String, Object?> a, String owner) {
    final runId = a['runId']! as String;
    final legacy = c.legacyOf(_runRow(owner, runId)?['legacy_key'], a, runId);
    final s = c.stamp(owner);
    tx.tick();
    c.x(
      'INSERT OR REPLACE INTO runs (owner_id, run_id, session_id, status, resumable, snapshot_json, '
      'legacy_key, change_seq, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      [
        owner,
        runId,
        a['sessionId'],
        a['status'],
        a['resumable'] == true ? 1 : 0,
        c.enc(a['snapshot']),
        legacy,
        s.seq,
        s.at,
      ],
    );
    tx.notice(StorageNotice('runs', 'put', key: runId));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Object? _runGet(Map<String, Object?> a, String owner) {
    final r = _runRow(owner, a['runId']! as String);
    return r != null && r['deleted_at'] == null ? _runOut(r) : null;
  }

  Object? _runsListInterrupted(Map<String, Object?> a, String owner) {
    final session = a['sessionId'];
    return c.page(
      'runs.listInterrupted',
      a,
      owner,
      types: 'ns',
      keyCols: ['updated_at', 'run_id'],
      desc: [true, false],
      select:
          'SELECT run_id, session_id, status, updated_at, change_seq FROM runs '
          'WHERE owner_id = ? AND deleted_at IS NULL AND resumable = 1'
          '${session == null ? '' : ' AND session_id = ?'}',
      params: [owner, ?session],
      item: (r) => {
        'runId': r['run_id'],
        'sessionId': r['session_id'],
        'status': r['status'],
        'updatedAt': r['updated_at'],
        'changeSeq': r['change_seq'],
      },
      keyOf: (r) => [r['updated_at']! as Object, r['run_id']! as Object],
    );
  }

  Object? _runDelete(Tx tx, Map<String, Object?> a, String owner) {
    final runId = a['runId']! as String;
    final prev = _runRow(owner, runId);
    final journal = c.q('SELECT entry_id FROM run_journal WHERE owner_id = ? AND run_id = ?', [
      owner,
      runId,
    ]).length;
    tx.tick(journal);
    c.x('DELETE FROM run_journal WHERE owner_id = ? AND run_id = ?', [owner, runId]);
    if (prev == null || prev['deleted_at'] != null) {
      if (journal > 0) tx.notice(StorageNotice('runs', 'delete', key: runId));
      return {'deleted': false};
    }
    c.tombstone(tx, 'runs', 'owner_id = ? AND run_id = ?', [owner, runId], owner);
    tx.notice(StorageNotice('runs', 'delete', key: runId));
    return {'deleted': true};
  }

  Object? _journalAppend(Tx tx, Map<String, Object?> a, String owner) {
    final runId = a['runId']! as String;
    final entryId = a['entryId']! as String;
    final same = c.one(
      'SELECT n FROM run_journal WHERE owner_id = ? AND run_id = ? AND entry_id = ?',
      [owner, runId, entryId],
    );
    if (same != null) return {'n': same['n'], 'added': false};
    final top =
        (c.one('SELECT MAX(n) AS top FROM run_journal WHERE owner_id = ? AND run_id = ?', [
              owner,
              runId,
            ])!['top']
            as int?) ??
        0;
    final n = top + 1;
    tx.tick();
    c.x('INSERT INTO run_journal (owner_id, run_id, entry_id, n, json) VALUES (?, ?, ?, ?, ?)', [
      owner,
      runId,
      entryId,
      n,
      c.enc(a['json']),
    ]);
    return {'n': n, 'added': true};
  }

  Object? _journalRead(Map<String, Object?> a, String owner) => c.page(
    'runs.journalRead',
    a,
    owner,
    types: 'n',
    keyCols: ['n'],
    select:
        'SELECT n, entry_id, json FROM run_journal WHERE owner_id = ? AND run_id = ? AND n >= ?',
    params: [owner, a['runId'], a['fromN'] ?? 1],
    item: (r) => {'n': r['n'], 'entryId': r['entry_id'], 'json': c.dec(r['json'])},
    keyOf: (r) => [r['n']! as Object],
  );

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

  Row? _fileRow(String owner, String ns, String path) =>
      c.one('SELECT * FROM files WHERE owner_id = ? AND ns = ? AND path = ?', [owner, ns, path]);

  Object? _filePut(Tx tx, Map<String, Object?> a, String owner) {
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
    List<int>? inline;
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
      final blob = c.one(
        'SELECT size FROM blobs WHERE owner_id = ? AND sha256 = ? AND complete = 1',
        [owner, a['sha256']],
      );
      if (blob == null) {
        throw StorageError(StorageErrorCode.blobMissing, 'no complete blob ${a['sha256']}');
      }
      size = blob['size']! as int;
    }
    final legacy = c.legacyOf(_fileRow(owner, ns, path)?['legacy_key'], a, path);
    final s = c.stamp(owner);
    tx.tick();
    c.x(
      'INSERT OR REPLACE INTO files (owner_id, ns, path, size, mime, encoding, sha256, inline, '
      'legacy_key, change_seq, updated_at, deleted_at) '
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      [
        owner,
        ns,
        path,
        size,
        a['mime'],
        a['encoding'] ?? 'utf8',
        hasSha ? a['sha256'] : null,
        inline,
        legacy,
        s.seq,
        s.at,
      ],
    );
    c.setRefs(tx, owner, 'file', refId([ns, path]), hasSha ? [a['sha256']! as String] : const []);
    tx.notice(StorageNotice('files', 'put', key: path, namespace: ns));
    return _fileHeader(_fileRow(owner, ns, path)!);
  }

  Object? _fileGet(Map<String, Object?> a, String owner) {
    final r = _fileRow(owner, a['ns']! as String, a['path']! as String);
    if (r == null || r['deleted_at'] != null) return null;
    final inline = r['inline'];
    return {..._fileHeader(r), 'inline': inline == null ? null : base64Encode(inline as List<int>)};
  }

  Object? _fileList(Map<String, Object?> a, String owner) {
    final range = _prefixRange('path', a['prefix'] as String? ?? '');
    return c.page(
      'files.list',
      a,
      owner,
      types: 's',
      keyCols: ['path'],
      select:
          'SELECT * FROM files WHERE owner_id = ? AND ns = ? AND deleted_at IS NULL${range.sql}',
      params: [owner, a['ns'], ...range.params],
      item: _fileHeader,
      keyOf: (r) => [r['path']! as Object],
    );
  }

  Object? _fileDelete(Tx tx, Map<String, Object?> a, String owner) {
    final ns = a['ns']! as String;
    final path = a['path']! as String;
    final prev = _fileRow(owner, ns, path);
    if (prev == null || prev['deleted_at'] != null) return {'deleted': false};
    c.tombstone(tx, 'files', 'owner_id = ? AND ns = ? AND path = ?', [owner, ns, path], owner);
    c.dropRefs(tx, owner, 'file', refId([ns, path]));
    tx.notice(StorageNotice('files', 'delete', key: path, namespace: ns));
    return {'deleted': true};
  }

  // ---- skills, lessons, memory facts

  Map<String, Object?> _recordOut(Row r) => {
    'id': r['id'],
    'json': c.dec(r['json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Row? _recordRow(String table, String owner, String id) =>
      c.one('SELECT * FROM $table WHERE owner_id = ? AND id = ?', [owner, id]);

  Object? _recordPut((String, String, String) g, Tx tx, Map<String, Object?> a, String owner) {
    final id = a['id']! as String;
    final legacy = c.legacyOf(_recordRow(g.$2, owner, id)?['legacy_key'], a, id);
    final s = c.stamp(owner);
    tx.tick();
    c.x(
      'INSERT OR REPLACE INTO ${g.$2} (owner_id, id, json, legacy_key, change_seq, updated_at, '
      'deleted_at) VALUES (?, ?, ?, ?, ?, ?, NULL)',
      [owner, id, c.enc(a['json']), legacy, s.seq, s.at],
    );
    tx.notice(StorageNotice(g.$3, 'put', key: id));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Object? _recordGet(String table, Map<String, Object?> a, String owner) {
    final r = _recordRow(table, owner, a['id']! as String);
    return r != null && r['deleted_at'] == null ? _recordOut(r) : null;
  }

  Object? _recordList((String, String, String) g, Map<String, Object?> a, String owner) => c.page(
    '${g.$1}.list',
    a,
    owner,
    types: 's',
    keyCols: ['id'],
    select: 'SELECT * FROM ${g.$2} WHERE owner_id = ? AND deleted_at IS NULL',
    params: [owner],
    item: _recordOut,
    keyOf: (r) => [r['id']! as Object],
  );

  Object? _recordDelete((String, String, String) g, Tx tx, Map<String, Object?> a, String owner) {
    final id = a['id']! as String;
    final prev = _recordRow(g.$2, owner, id);
    if (prev == null || prev['deleted_at'] != null) return {'deleted': false};
    c.tombstone(tx, g.$2, 'owner_id = ? AND id = ?', [owner, id], owner);
    tx.notice(StorageNotice(g.$3, 'delete', key: id));
    return {'deleted': true};
  }

  // ---- settings

  Map<String, Object?> _kvOut(Row r) => {
    'key': r['key'],
    'json': c.dec(r['json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Row? _kvRow(String owner, String ns, String key) =>
      c.one('SELECT * FROM kv WHERE owner_id = ? AND ns = ? AND key = ?', [owner, ns, key]);

  Object? _kvPut(Tx tx, Map<String, Object?> a, String owner) {
    final ns = a['ns']! as String;
    final key = a['key']! as String;
    final legacy = c.legacyOf(_kvRow(owner, ns, key)?['legacy_key'], a, key);
    final s = c.stamp(owner);
    tx.tick();
    c.x(
      'INSERT OR REPLACE INTO kv (owner_id, ns, key, json, legacy_key, change_seq, updated_at, '
      'deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
      [owner, ns, key, c.enc(a['json']), legacy, s.seq, s.at],
    );
    tx.notice(StorageNotice('kv', 'put', key: key, namespace: ns));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Object? _kvGet(Map<String, Object?> a, String owner) {
    final r = _kvRow(owner, a['ns']! as String, a['key']! as String);
    return r != null && r['deleted_at'] == null ? _kvOut(r) : null;
  }

  Object? _kvList(Map<String, Object?> a, String owner) {
    final range = _prefixRange('key', a['prefix'] as String? ?? '');
    return c.page(
      'kv.list',
      a,
      owner,
      types: 's',
      keyCols: ['key'],
      select: 'SELECT * FROM kv WHERE owner_id = ? AND ns = ? AND deleted_at IS NULL${range.sql}',
      params: [owner, a['ns'], ...range.params],
      item: _kvOut,
      keyOf: (r) => [r['key']! as Object],
    );
  }

  Object? _kvDelete(Tx tx, Map<String, Object?> a, String owner) {
    final ns = a['ns']! as String;
    final key = a['key']! as String;
    final prev = _kvRow(owner, ns, key);
    if (prev == null || prev['deleted_at'] != null) return {'deleted': false};
    c.tombstone(tx, 'kv', 'owner_id = ? AND ns = ? AND key = ?', [owner, ns, key], owner);
    tx.notice(StorageNotice('kv', 'delete', key: key, namespace: ns));
    return {'deleted': true};
  }
}

/// The condition for "starts with [prefix]" as a range of the key (`>= prefix AND < next`), not a
/// LIKE: `%`, `_` and `\` are ordinary characters in a path, and a range reads the index.
({String sql, List<Object?> params}) _prefixRange(String column, String prefix) {
  if (prefix.isEmpty) return (sql: '', params: const []);
  final upper = prefixUpperBound(prefix);
  if (upper == null) return (sql: ' AND $column >= ?', params: [prefix]);
  return (sql: ' AND $column >= ? AND $column < ?', params: [prefix, upper]);
}

/// The smallest string above every string that starts with [prefix] (by code point), or null when
/// there is none (the prefix is all U+10FFFF).
String? prefixUpperBound(String prefix) {
  final runes = prefix.runes.toList();
  while (runes.isNotEmpty) {
    final last = runes.removeLast();
    var next = last + 1;
    if (next == 0xd800) next = 0xe000; // a surrogate is not a character
    if (next <= 0x10ffff) {
      return String.fromCharCodes([...runes, next]);
    }
  }
  return null;
}
