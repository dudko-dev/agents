// The engine: one SQLite database in WAL mode plus a directory of blob files, and every operation
// of the ports over them. Synchronous; `SqliteStorage` runs it in an isolate, the conformance
// harness drives it directly.
//
// Rules of the engine, each held by a test:
//  - WAL and a busy timeout, so several processes can use one database;
//  - every writing call is one transaction that starts with BEGIN IMMEDIATE (a deferred one that
//    must upgrade to a writer can be refused at once, without waiting, by another process);
//  - a call changes everything or nothing: an error rolls the transaction back, and the files of
//    blobs are written after the rows, inside the transaction's lock, before its commit.
import 'dart:convert';
import 'dart:io';

import 'package:sqlite3/sqlite3.dart';

import '../ports.dart';
import 'blob_files.dart';
import 'cursor.dart';
import 'ops_blobs.dart';
import 'ops_chats.dart';
import 'ops_records.dart';
import 'ops_search.dart';
import 'schema.dart';
import 'validate.dart';

typedef ReadOp = Object? Function(Map<String, Object?> a, String owner);
typedef WriteOp = Object? Function(Tx tx, Map<String, Object?> a, String owner);

/// How the engine is opened.
final class StoreOptions {
  StoreOptions({this.busyTimeoutMs = 15000, int Function()? clock, this.blobDir})
    : clock = clock ?? _wallClock;

  /// How long a statement waits for another process's lock before it fails (`PRAGMA busy_timeout`).
  final int busyTimeoutMs;

  /// The backend's clock, whole milliseconds. `updatedAt`, `deletedAt` and the blob grace come
  /// from it; tests set their own.
  final int Function() clock;

  /// Where the bytes of blobs go. Default: `<database path>-blobs`.
  final String? blobDir;

  static int _wallClock() => DateTime.now().millisecondsSinceEpoch;
}

/// One writing call: counts the rows it writes (a test can arm a crash at a row), collects the
/// notices it will send and the file work to do once its rows are in.
final class Tx {
  Tx(this.crashAt);

  final int? crashAt;
  int writes = 0;
  bool fired = false;
  final List<StorageNotice> pending = [];
  final List<void Function()> afterRows = [];
  final List<void Function()> afterCommit = [];

  /// A row is about to be written: the armed crash fires here.
  void tick([int rows = 1]) {
    for (var i = 0; i < rows; i++) {
      if (crashAt != null && writes == crashAt) {
        fired = true;
        throw StorageError(StorageErrorCode.crashed, 'simulated crash before row ${writes + 1}');
      }
      writes += 1;
    }
  }

  void notice(StorageNotice n) => pending.add(n);

  /// Work on files, done after every row of the call is written and before it commits.
  void afterRowsDo(void Function() work) => afterRows.add(work);

  /// Work done once the call has committed (clearing what it left behind). A failure of it does not
  /// undo the call: the next collection does the same work again.
  void afterCommitDo(void Function() work) => afterCommit.add(work);
}

final class StoreCore {
  StoreCore._(this.path, this.options);

  final String path;
  final StoreOptions options;
  late Database db;
  late final BlobFiles blobs = BlobFiles(options.blobDir ?? '$path-blobs');
  final Map<String, PreparedStatement> _stmts = {};
  static final ArgsValidator validator = ArgsValidator();

  /// Armed by a test: the next writing call dies before writing its row `crashAt + 1`.
  int? crashAt;

  /// The notices of committed calls, until someone takes them.
  final List<StorageNotice> notices = [];

  /// Set when the database was written by a newer release: every call but the opening is refused.
  String? refused;

  final Map<String, ReadOp> _reads = {};
  final Map<String, WriteOp> _writes = {};

  /// Opens (creating it if need be) the database at [path]. A database of a newer schema than this
  /// code knows is `schema_too_new`.
  static StoreCore open(String path, [StoreOptions? options]) {
    final core = StoreCore._(path, options ?? StoreOptions());
    core._register();
    try {
      core._openDb();
    } catch (_) {
      core._closeDb();
      rethrow;
    }
    return core;
  }

  /// Like [open], but a refused opening keeps the store (in the refused state): what the
  /// conformance harness needs to load another store over it.
  static StoreCore openForConformance(String path, [StoreOptions? options]) {
    final core = StoreCore._(path, options ?? StoreOptions());
    core._register();
    try {
      core._openDb();
    } on StorageError catch (e) {
      if (e.code != StorageErrorCode.schemaTooNew) rethrow;
      core.refused = e.message;
    }
    return core;
  }

  void _register() {
    for (final g in <OpGroup>[ChatOps(this), BlobOps(this), RecordOps(this), SearchOps(this)]) {
      _reads.addAll(g.reads);
      _writes.addAll(g.writes);
    }
  }

  void _openDb() {
    final parent = File(path).parent;
    if (!parent.existsSync()) parent.createSync(recursive: true);
    db = sqlite3.open(path);
    // The timeout first: the next statements may meet another process's lock.
    db.execute('PRAGMA busy_timeout = ${options.busyTimeoutMs}');
    db.select('PRAGMA journal_mode = WAL');
    refused = null;
    try {
      Migrator().run(db);
    } on StorageError catch (e) {
      if (e.code == StorageErrorCode.schemaTooNew) refused = e.message;
      rethrow;
    }
  }

  void _closeDb() {
    for (final s in _stmts.values) {
      s.close();
    }
    _stmts.clear();
    try {
      db.close();
    } catch (_) {
      // never opened
    }
  }

  /// Closes the store and opens it again over the same files: what a restart does.
  void reopen() {
    _closeDb();
    crashAt = null;
    _openDb();
  }

  void close() => _closeDb();

  // ---- statements

  PreparedStatement _stmt(String sql) => _stmts.putIfAbsent(sql, () => db.prepare(sql));

  /// Runs a query and answers every row.
  ResultSet q(String sql, [List<Object?> params = const []]) => _stmt(sql).select(params);

  /// The first row of a query, or null.
  Row? one(String sql, [List<Object?> params = const []]) {
    final rows = q(sql, params);
    return rows.isEmpty ? null : rows.first;
  }

  void x(String sql, [List<Object?> params = const []]) => _stmt(sql).execute(params);

  String enc(Object? v) => jsonEncode(v);

  Object? dec(Object? text) => text == null ? null : jsonDecode(text as String);

  int now() => options.clock();

  // ---- calls

  static String ownerOf(Map<String, Object?> a) {
    final o = a['owner'];
    return o is String ? o : defaultOwner;
  }

  /// One operation of `spec/ports.json`: [args] are checked against the contract first.
  Object? call(String op, Map<String, Object?> args) {
    requireArgs(validator, op, args);
    if (refused != null && op != 'store.reopen') {
      throw StorageError(StorageErrorCode.schemaTooNew, refused!);
    }
    switch (op) {
      case 'store.info':
        final row = one("SELECT value FROM meta WHERE key = 'schema_version'");
        return {'schemaVersion': int.parse(row!['value'] as String)};
      case 'store.reopen':
        reopen();
        return <String, Object?>{};
    }
    final owner = ownerOf(args);
    final read = _reads[op];
    if (read != null) return _read(() => read(args, owner));
    final write = _writes[op];
    if (write == null) {
      throw StorageError(StorageErrorCode.invalidArgument, 'not implemented: $op');
    }
    return _write(write, args, owner);
  }

  T _read<T>(T Function() body) {
    db.execute('BEGIN');
    try {
      return body();
    } finally {
      if (!db.autocommit) db.execute('COMMIT');
    }
  }

  /// Runs a writing call: `BEGIN IMMEDIATE`, the rows, the files, `COMMIT`; any error is a
  /// rollback and nothing of the call remains.
  Object? _write(WriteOp op, Map<String, Object?> a, String owner) {
    final tx = Tx(crashAt);
    db.execute('BEGIN IMMEDIATE');
    try {
      final result = op(tx, a, owner);
      for (final f in tx.afterRows) {
        f();
      }
      db.execute('COMMIT');
      if (tx.writes > 0) notices.addAll(tx.pending);
      for (final f in tx.afterCommit) {
        try {
          f();
        } on FileSystemException {
          // Left for the next collection.
        }
      }
      return result;
    } catch (_) {
      if (!db.autocommit) db.execute('ROLLBACK');
      rethrow;
    } finally {
      // The armed crash is used up by the first call that writes (died or not).
      if (crashAt != null && (tx.writes > 0 || tx.fired)) crashAt = null;
    }
  }

  /// Runs [body] as one writing transaction of its own (the collector's file sweep, a test's
  /// load), outside the call table.
  T inWriteTx<T>(T Function(Tx tx) body) {
    final tx = Tx(null);
    db.execute('BEGIN IMMEDIATE');
    try {
      final r = body(tx);
      for (final f in tx.afterRows) {
        f();
      }
      db.execute('COMMIT');
      return r;
    } catch (_) {
      if (!db.autocommit) db.execute('ROLLBACK');
      rethrow;
    }
  }

  /// Removes the files of blobs [owner] has no row for: what a crash left between a file and its
  /// commit, and what a collection removed the rows of. Each one is judged again inside the write
  /// lock, where no writer can be between its file and its commit.
  void sweepOrphans(String owner) {
    for (final sha in blobs.blobsOf(owner)) {
      inWriteTx((tx) {
        if (one('SELECT 1 FROM blobs WHERE owner_id = ? AND sha256 = ?', [owner, sha]) == null) {
          blobs.deleteBlob(owner, sha);
        }
      });
    }
  }

  // ---- the rules every operation shares

  /// The owner's next change number; a failed call rolls it back with the rest.
  int nextSeq(String owner) {
    final r = q(
      'INSERT INTO owner_state (owner_id, change_seq) VALUES (?, 1) '
      'ON CONFLICT (owner_id) DO UPDATE SET change_seq = change_seq + 1 RETURNING change_seq',
      [owner],
    );
    return r.first['change_seq'] as int;
  }

  /// What a write stamps on a synced row.
  ({int seq, int at}) stamp(String owner) => (seq: nextSeq(owner), at: now());

  /// A write that names the key the old store had sets it; one that does not leaves what the row
  /// has, so a later ordinary write cannot lose the original key.
  String? legacyOf(Object? prev, Map<String, Object?> a, String key) {
    final given = a['legacyKey'];
    if (given is String) {
      if (legacyId(given) != key) {
        throw StorageError(
          StorageErrorCode.invalidArgument,
          '$key is not the id of the legacy key given',
        );
      }
      return given;
    }
    return prev as String?;
  }

  bool completeBlob(String owner, String sha) =>
      one('SELECT 1 FROM blobs WHERE owner_id = ? AND sha256 = ? AND complete = 1', [owner, sha]) !=
      null;

  void requireBlob(String owner, String sha) {
    if (!completeBlob(owner, sha)) {
      throw StorageError(StorageErrorCode.blobMissing, 'no complete blob $sha');
    }
  }

  /// The bytes were used now: the collector's grace counts from the last time.
  void touchBlob(Tx tx, String owner, String sha) {
    if (one('SELECT 1 FROM blobs WHERE owner_id = ? AND sha256 = ?', [owner, sha]) == null) return;
    tx.tick();
    x('UPDATE blobs SET last_touched = MAX(last_touched, ?) WHERE owner_id = ? AND sha256 = ?', [
      now(),
      owner,
      sha,
    ]);
  }

  /// Makes [holder]'s references exactly [want] (sha256 names); each must be a complete blob.
  void setRefs(
    Tx tx,
    String owner,
    String kind,
    String holder,
    List<String> want, {
    bool check = true,
  }) {
    if (check) {
      for (final sha in want) {
        requireBlob(owner, sha);
      }
    }
    final have = [
      for (final r in q(
        'SELECT sha256 FROM blob_refs WHERE owner_id = ? AND ref_kind = ? AND ref_id = ? '
        'ORDER BY sha256',
        [owner, kind, holder],
      ))
        r['sha256'] as String,
    ];
    for (final sha in have) {
      if (!want.contains(sha)) {
        tx.tick();
        x(
          'DELETE FROM blob_refs WHERE owner_id = ? AND sha256 = ? AND ref_kind = ? '
          'AND ref_id = ?',
          [owner, sha, kind, holder],
        );
        touchBlob(tx, owner, sha);
      }
    }
    for (final sha in want) {
      if (!have.contains(sha)) {
        tx.tick();
        x('INSERT INTO blob_refs (owner_id, sha256, ref_kind, ref_id) VALUES (?, ?, ?, ?)', [
          owner,
          sha,
          kind,
          holder,
        ]);
      }
    }
  }

  /// Releases every reference [holder] held.
  void dropRefs(Tx tx, String owner, String kind, String holder) {
    for (final sha in [
      for (final r in q(
        'SELECT sha256 FROM blob_refs WHERE owner_id = ? AND ref_kind = ? AND ref_id = ? '
        'ORDER BY sha256',
        [owner, kind, holder],
      ))
        r['sha256'] as String,
    ]) {
      tx.tick();
      x('DELETE FROM blob_refs WHERE owner_id = ? AND sha256 = ? AND ref_kind = ? AND ref_id = ?', [
        owner,
        sha,
        kind,
        holder,
      ]);
      touchBlob(tx, owner, sha);
    }
  }

  /// Marks a row deleted: a fresh change number, `deletedAt` now.
  void tombstone(Tx tx, String table, String where, List<Object?> params, String owner) {
    final s = stamp(owner);
    tx.tick();
    x('UPDATE $table SET change_seq = ?, updated_at = ?, deleted_at = ? WHERE $where', [
      s.seq,
      s.at,
      s.at,
      ...params,
    ]);
  }

  /// A chat's header after its content changed. `contentAt` only moves forward: a window whose
  /// clock is behind cannot put a chat back.
  void touchChat(Tx tx, String owner, String chatId, int contentAt) {
    final s = stamp(owner);
    tx.tick();
    x(
      'UPDATE chats SET content_at = MAX(content_at, ?), change_seq = ?, updated_at = ? '
      'WHERE owner_id = ? AND id = ?',
      [contentAt, s.seq, s.at, owner, chatId],
    );
  }

  // ---- paging

  /// One keyset page. [select] ends in a WHERE clause (its parameters [params]); the cursor's
  /// condition, the order and the limit are added here. [keyCols] are the sort key's columns in
  /// order, [desc] marks the descending ones.
  Map<String, Object?> page(
    String op,
    Map<String, Object?> a,
    String owner, {
    required String types,
    required List<String> keyCols,
    List<bool>? desc,
    required String select,
    required List<Object?> params,
    required Map<String, Object?> Function(Row) item,
    required List<Object> Function(Row) keyOf,
  }) {
    final rawLimit = a['limit'];
    final limit = rawLimit == null ? pageDefault : (rawLimit as num).toInt();
    if (limit < 1 || limit > pageMax) {
      throw StorageError(StorageErrorCode.invalidArgument, 'limit must be 1..$pageMax');
    }
    final dirs = desc ?? List<bool>.filled(keyCols.length, false);
    final bind = bindingOf(a, owner);
    final sql = StringBuffer(select);
    final ps = <Object?>[...params];
    final cursor = a['cursor'];
    if (cursor is String) {
      final after = decodeCursor(op, bind, types, cursor);
      final parts = <String>[];
      for (var i = 0; i < keyCols.length; i++) {
        final eq = [for (var j = 0; j < i; j++) '${keyCols[j]} = ?'];
        parts.add('(${[...eq, '${keyCols[i]} ${dirs[i] ? '<' : '>'} ?'].join(' AND ')})');
        ps
          ..addAll(after.take(i))
          ..add(after[i]);
      }
      sql.write(' AND (${parts.join(' OR ')})');
    }
    sql.write(' ORDER BY ');
    sql.write(
      [
        for (var i = 0; i < keyCols.length; i++) '${keyCols[i]}${dirs[i] ? ' DESC' : ''}',
      ].join(', '),
    );
    sql.write(' LIMIT ?');
    ps.add(limit + 1);
    final rows = q(sql.toString(), ps);
    final more = rows.length > limit;
    final shown = more ? rows.take(limit).toList() : rows.toList();
    return {
      'items': [for (final r in shown) item(r)],
      if (more) 'next': encodeCursor(op, bind, keyOf(shown.last)),
    };
  }
}

/// A group of operations: the reads, which take no transaction of their own, and the writes.
abstract class OpGroup {
  OpGroup(this.c);

  final StoreCore c;

  Map<String, ReadOp> get reads;

  Map<String, WriteOp> get writes;
}

/// A JSON number argument as an int (a whole number the schema has checked).
int asInt(Object? v) => (v! as num).toInt();
