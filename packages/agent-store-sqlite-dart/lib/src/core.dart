// The engine: one SQLite database in WAL mode plus a directory of blob files, and every operation
// of the ports over them. Synchronous; `SqliteStorage` runs it in an isolate, the conformance
// harness drives it directly.
//
// Rules of the engine, each held by a test:
//  - WAL and a busy timeout, so several processes can use one database;
//  - every writing call is one transaction that starts with BEGIN IMMEDIATE (a deferred one that
//    must upgrade to a writer can be refused at once, without waiting, by another process);
//  - a call changes everything or nothing: an error rolls the transaction back, and the files of
//    blobs are written after the rows, inside the transaction's lock, before its commit;
//  - a store of a newer schema is refused before the file is touched, and a write re-checks the
//    schema version under its lock (another process may have migrated since this one opened);
//  - the database file is never opened beside SQLite while this process may hold a lock on it:
//    closing the descriptor would drop the lock (openings.dart).
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_store/ports.dart';
import 'package:dudko_agent_store/validate.dart';
import 'package:sqlite3/sqlite3.dart';

import 'blob_files.dart';
import 'cursor.dart';
import 'openings.dart';
import 'ops_blobs.dart';
import 'ops_chats.dart';
import 'ops_records.dart';
import 'ops_search.dart';
import 'schema.dart';
import 'tombstone.dart';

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
  final List<void Function(bool lockRetaken)> onFailure = [];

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

  /// Takes back what the call did to files, if it does not commit. Run under the write lock;
  /// `lockRetaken` when a failed COMMIT let the lock go first, so others may have written since.
  void onFailureDo(void Function(bool lockRetaken) undo) => onFailure.add(undo);
}

final class StoreCore {
  StoreCore._(this.path, this.options);

  final String path;
  final StoreOptions options;
  Database? _db;

  /// The open database. A store whose opening was refused has none (the file was never opened),
  /// except under the conformance harness, which loads another store over it.
  Database get db => _db!;
  late final BlobFiles blobs = BlobFiles(options.blobDir ?? '$path-blobs');
  final Map<String, PreparedStatement> _stmts = {};
  static final ArgsValidator validator = ArgsValidator();

  /// Armed by a test: the next writing call dies before writing its row `crashAt + 1`.
  int? crashAt;

  /// A test's look at the moment a failed COMMIT has let the write lock go and it is not yet
  /// taken again.
  void Function()? beforeLockRetaken;

  /// The notices of committed calls, until someone takes them.
  final List<StorageNotice> notices = [];

  /// Set when the database cannot be used (written by a newer release, or not a store this code
  /// can open): every call but the opening is refused, with [refusedCode].
  String? refused;
  String refusedCode = StorageErrorCode.schemaTooNew;

  /// The conformance harness keeps a handle on a refused store, to load another one over it.
  bool _keepRefused = false;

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
    final core = StoreCore._(path, options ?? StoreOptions()).._keepRefused = true;
    core._register();
    try {
      core._openDb();
    } on StorageError catch (e) {
      if (e.code != StorageErrorCode.schemaTooNew) rethrow;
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
    refused = null;
    refusedCode = StorageErrorCode.schemaTooNew;
    try {
      // A store a newer release wrote is refused before anything is written to it (opening a
      // database that a crash left a WAL for recovers it, and closing checkpoints it: writes to a
      // store this code must leave alone). So its version is read first with no connection that
      // can write - from the file's header when no log lies beside it, through a read-only one
      // when there is a log - and then from `meta`, still without a write or a lock. Setting WAL,
      // or migrating, comes after.
      _refuseNewerUnopened();
      _asAnOpening(() {
        _refuseNewerLogged();
        _connect();
      });
    } on StorageError catch (e) {
      refused = e.message;
      refusedCode = e.code;
      if (_keepRefused && _db == null) {
        _db = sqlite3.open(path);
        _db!.execute('PRAGMA busy_timeout = ${options.busyTimeoutMs}');
      }
      rethrow;
    }
  }

  void _connect() {
    final d = sqlite3.open(path);
    _db = d;
    // The timeout first: the next statements may meet another process's lock.
    d.execute('PRAGMA busy_timeout = ${options.busyTimeoutMs}');
    // What a delete or an overwrite frees is filled with zeros, also the pages a large value had
    // to itself (`FAST` would leave those as they were). A setting of the connection.
    d.execute('PRAGMA secure_delete = ON');
    final migrator = Migrator();
    migrator.refuseNewer(d);
    final mode = _setWal(d);
    if (mode.toString().toLowerCase() != 'wal') {
      // The rules of the engine (several processes, readers beside a writer) hold only in WAL.
      throw StorageError(
        StorageErrorCode.storeUnusable,
        'the database cannot be put in WAL mode (it answered "$mode"): is $path on a file '
        'system that supports it (not a network share)?',
      );
    }
    migrator.run(d);
  }

  /// How long one opening waits for another of this process: longer than the several waits for
  /// other processes that an opening may make.
  int get _openingWaitMs => 60000 + 4 * options.busyTimeoutMs;

  /// Runs [open] as an opening of this process: no database file is read beside SQLite meanwhile.
  void _asAnOpening(void Function() open) {
    final release = holdOpenings(alone: false, waitMs: _openingWaitMs);
    try {
      open();
    } finally {
      release();
    }
  }

  /// Whether SQLite's log or its index lies beside the database: a connection that has it in WAL
  /// mode keeps both. SQLite names them after what a symbolic link leads to (on Windows, after the
  /// link itself), so both names are looked at.
  bool _hasLog() {
    final names = [path];
    try {
      names.add(File(path).resolveSymbolicLinksSync());
    } on FileSystemException {
      // No file there yet.
    }
    return names.any((n) => File('$n-wal').existsSync() || File('$n-shm').existsSync());
  }

  /// [_refuseNewerHeader], only when nothing of this process can have the database open: no log
  /// lies beside it, and no opening is under way that would be about to make one. (Closings need no
  /// lock: the last one removes the log when it has nothing left to write.)
  void _refuseNewerUnopened() {
    if (_hasLog()) return;
    final release = holdOpenings(alone: true, waitMs: _openingWaitMs);
    try {
      // The opening that was waited for may have made one.
      if (!_hasLog()) _refuseNewerHeader();
    } finally {
      release();
    }
  }

  /// The same for a database with a log, which this process may have open: the file is left to
  /// SQLite, and the newer version may be in the log alone. A read-only connection neither
  /// checkpoints a log nor removes it, so a newer store stays as it was; all it may make is the
  /// log's index (`-shm`), when a crash left a log without one.
  void _refuseNewerLogged() {
    if (!_hasLog()) return;
    Database? d;
    try {
      d = sqlite3.open(path, mode: OpenMode.readOnly);
      d.execute('PRAGMA busy_timeout = ${options.busyTimeoutMs}');
      final v = d.select('PRAGMA user_version').single.columnAt(0) as int;
      if (v > schemaVersion) throw Migrator.tooNew(v, schemaVersion);
      Migrator().refuseNewer(d);
    } on SqliteException {
      // What cannot be read here is met again by the opening, which checks once more.
    } finally {
      d?.close();
    }
  }

  /// Puts the database in WAL mode and answers the mode it is in. The change of a new file takes
  /// its read lock up to an exclusive one, and SQLite refuses that at once (`SQLITE_BUSY`, without
  /// the busy timeout: waiting there could be a deadlock) when another process is writing to it,
  /// as one that opens the same new store at the same moment is. So the wait is here, with no lock
  /// held between two tries, for as long as the busy timeout.
  Object? _setWal(Database d) {
    final waited = Stopwatch()..start();
    while (true) {
      try {
        return d.select('PRAGMA journal_mode = WAL').single.columnAt(0);
      } on SqliteException catch (e) {
        if (e.resultCode != SqlError.SQLITE_BUSY) rethrow;
        if (waited.elapsedMilliseconds >= options.busyTimeoutMs) rethrow;
        sleep(const Duration(milliseconds: 10));
      }
    }
  }

  static final List<int> _sqliteMagic = utf8.encode('SQLite format 3\u0000');

  /// Refuses (`schema_too_new`) a file whose header says a newer release wrote it: the schema
  /// version is `user_version`, a big-endian 32-bit number at byte 60 of the first 100. Closing
  /// what it opens drops every lock this process has on the file: [_refuseNewerUnopened] only.
  void _refuseNewerHeader() {
    final file = File(path);
    if (!file.existsSync()) return;
    final raf = file.openSync();
    final Uint8List head;
    try {
      head = raf.readSync(100);
    } finally {
      raf.closeSync();
    }
    if (head.length < 100) return;
    for (var i = 0; i < _sqliteMagic.length; i++) {
      if (head[i] != _sqliteMagic[i]) return;
    }
    final v = ByteData.sublistView(head).getInt32(60);
    if (v > schemaVersion) throw Migrator.tooNew(v, schemaVersion);
  }

  void _closeDb() {
    for (final s in _stmts.values) {
      s.close();
    }
    _stmts.clear();
    try {
      _db?.close();
    } catch (_) {
      // already closed
    }
    _db = null;
  }

  /// Closes the store and opens it again over the same files: what a restart does.
  void reopen() {
    _closeDb();
    crashAt = null;
    _openDb();
  }

  void close() {
    truncateWal();
    _closeDb();
  }

  /// Moves what the WAL holds into the database and cuts it to nothing: it has pages as they were
  /// before a delete or an overwrite. Nobody is waited for, and it answers false when another
  /// connection was in the way: try again later. A database a newer release has moved on is left
  /// as it is.
  bool truncateWal() {
    final d = _db;
    if (d == null) return true;
    try {
      if ((d.select('PRAGMA user_version').single.columnAt(0) as int) > schemaVersion) return true;
      // With the busy timeout it would wait for a reader, holding every other writer up.
      d.execute('PRAGMA busy_timeout = 0');
      try {
        return d.select('PRAGMA wal_checkpoint(TRUNCATE)').single.columnAt(0) == 0;
      } finally {
        d.execute('PRAGMA busy_timeout = ${options.busyTimeoutMs}');
      }
    } on SqliteException {
      return false;
    }
  }

  // ---- statements

  PreparedStatement _stmt(String sql) => _stmts.putIfAbsent(sql, () => db.prepare(sql));

  /// A test's look at every query before it runs.
  void Function(String sql)? onQuery;

  /// Runs a query and answers every row.
  ResultSet q(String sql, [List<Object?> params = const []]) {
    onQuery?.call(sql);
    return _stmt(sql).select(params);
  }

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
      throw StorageError(refusedCode, refused!);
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
      _requireKnownSchema();
      final result = op(tx, a, owner);
      for (final f in tx.afterRows) {
        f();
      }
      db.execute('COMMIT');
      if (tx.writes > 0) notices.addAll(tx.pending);
      // The call has committed: nothing that fails from here on may make it look failed. What an
      // afterCommit step could not do is left for the next collection to do again.
      for (final f in tx.afterCommit) {
        try {
          f();
        } catch (_) {
          // Left for the next collection.
        }
      }
      return result;
    } catch (_) {
      _takeBack(tx);
      if (!db.autocommit) db.execute('ROLLBACK');
      rethrow;
    } finally {
      // The armed crash is used up by the first call that writes (died or not).
      if (crashAt != null && (tx.writes > 0 || tx.fired)) crashAt = null;
    }
  }

  /// A call that will not commit changes nothing: what it did to files is undone under the write
  /// lock. A COMMIT that failed (a full disk) may have ended the transaction, lock and all: the
  /// lock is taken again first.
  void _takeBack(Tx tx) {
    if (tx.onFailure.isEmpty) return;
    try {
      final retaken = db.autocommit;
      if (retaken) {
        beforeLockRetaken?.call();
        db.execute('BEGIN IMMEDIATE');
      }
      for (final undo in tx.onFailure) {
        undo(retaken);
      }
    } catch (_) {
      // The call answers with its own error.
    }
  }

  /// Under the write lock: has another process moved the store past the schema this code knows
  /// since it was opened? Then nothing is written (`schema_too_new`, the call rolled back) and the
  /// store refuses everything until it is opened again. The version is `user_version`, which the
  /// migrator stamps together with `meta.schema_version`.
  void _requireKnownSchema() {
    final v = q('PRAGMA user_version').single.columnAt(0) as int;
    if (v > schemaVersion) {
      final e = Migrator.tooNew(v, schemaVersion);
      refused = e.message;
      refusedCode = e.code;
      throw e;
    }
  }

  /// Runs [body] as one writing transaction of its own (the collector's file sweep, a test's
  /// load), outside the call table. [checkSchema] is false only for the conformance harness's
  /// load, which writes the very version a test wants to see refused.
  T inWriteTx<T>(T Function(Tx tx) body, {bool checkSchema = true}) {
    final tx = Tx(null);
    db.execute('BEGIN IMMEDIATE');
    try {
      if (checkSchema) _requireKnownSchema();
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
  /// commit, and what a collection removed the rows of; and the temporary files a crash left in the
  /// directory of a blob that has one. Each one is judged again inside the write lock, where no
  /// writer can be between its file and its commit. A blob that cannot be dealt with (a file in
  /// use, a lock that stays taken, anything) is left for the next collection and the sweep goes on
  /// with the others: it throws for none of them.
  void sweepOrphans(String owner) {
    for (final sha in blobs.blobsOf(owner)) {
      try {
        inWriteTx((tx) {
          if (one('SELECT 1 FROM blobs WHERE owner_id = ? AND sha256 = ?', [owner, sha]) == null) {
            blobs.deleteBlob(owner, sha);
          } else {
            blobs.removeTemps(owner, sha);
          }
        });
      } catch (_) {
        // Left for the next collection.
      }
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

  /// A complete blob whose files are there: the row says complete, and the parts on disk are what
  /// the row says (see [BlobFiles.intact]).
  bool completeBlob(String owner, String sha) {
    final r = one('SELECT size FROM blobs WHERE owner_id = ? AND sha256 = ? AND complete = 1', [
      owner,
      sha,
    ]);
    return r != null && blobs.intact(owner, sha, r['size']! as int);
  }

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

  /// What [holder] holds a reference to, sorted.
  List<String> refsOf(String owner, String kind, String holder) => [
    for (final r in q(
      'SELECT sha256 FROM blob_refs WHERE owner_id = ? AND ref_kind = ? AND ref_id = ? '
      'ORDER BY sha256',
      [owner, kind, holder],
    ))
      r['sha256'] as String,
  ];

  /// [refsOf] of every message of the chat [chatId] that holds anything, by holder, in one read:
  /// `blob_refs` has no index by holder (the schema is shared with the other stores), so each read
  /// by holder goes through all of the owner's references.
  Map<String, List<String>> messageRefs(String owner, String chatId) {
    // A holder is `<chat>/<message>`, the parts encoded: '0' is what follows '/'.
    final chat = refId([chatId]);
    final out = <String, List<String>>{};
    for (final r in q(
      "SELECT ref_id, sha256 FROM blob_refs WHERE owner_id = ? AND ref_kind = 'message' "
      'AND ref_id >= ? AND ref_id < ? ORDER BY sha256',
      [owner, '$chat/', '${chat}0'],
    )) {
      (out[r['ref_id'] as String] ??= []).add(r['sha256'] as String);
    }
    return out;
  }

  /// Makes [holder]'s references exactly [want] (sha256 names); each must be a complete blob.
  /// [have] is what it holds now, when the caller has read it.
  void setRefs(
    Tx tx,
    String owner,
    String kind,
    String holder,
    List<String> want, {
    bool check = true,
    List<String>? have,
  }) {
    if (check) {
      for (final sha in want) {
        requireBlob(owner, sha);
      }
    }
    have ??= refsOf(owner, kind, holder);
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

  /// Releases every reference [holder] held ([have], when the caller has read them).
  void dropRefs(Tx tx, String owner, String kind, String holder, {List<String>? have}) {
    for (final sha in have ?? refsOf(owner, kind, holder)) {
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

  /// Marks a row deleted: a fresh change number, `deletedAt` now, and nothing left of what it held,
  /// in the one statement (tombstone.dart).
  void tombstone(Tx tx, String table, String where, List<Object?> params, String owner) {
    final s = stamp(owner);
    tx.tick();
    x(
      'UPDATE $table SET change_seq = ?, updated_at = ?, deleted_at = ?, ${blankSet(table)} '
      'WHERE $where',
      [s.seq, s.at, s.at, ...params],
    );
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
