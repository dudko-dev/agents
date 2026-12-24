// The engine: one IndexedDB database and every operation of the ports over it.
//
// Rules of the engine, each held by a test:
//  - a call is ONE transaction over the object stores it names (writes `readwrite`, reads
//    `readonly`): it changes everything or nothing, and IndexedDB runs two writers whose stores
//    overlap one after the other, so the read-merge-write of a chat saved from two tabs cannot
//    interleave;
//  - nothing inside a transaction waits for anything that is not an IndexedDB request (a
//    transaction whose request callback has nothing queued commits);
//  - a notice goes out after the transaction COMPLETED, never for a failed or empty call;
//  - a store whose schema is newer than the code is refused, and refuses every call but the
//    opening; a connection that hears another tab upgrade the database closes itself.
import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';

import 'package:dudko_agent_store/ports.dart';
import 'package:dudko_agent_store/validate.dart';
import 'package:web/web.dart';

import 'cursor.dart';
import 'detached.dart';
import 'full.dart';
import 'idb.dart';
import 'keys.dart';
import 'ops_blobs.dart';
import 'ops_chats.dart';
import 'ops_records.dart';
import 'ops_search.dart';
import 'tables.dart';
import 'tombstone.dart';

/// An operation: the object stores its transaction covers, and what it does in it.
final class Op {
  const Op(this.stores, this.run, {this.write = false, this.frees = false});

  /// A read: a `readonly` transaction over [stores].
  const Op.read(this.stores, this.run) : write = false, frees = false;

  /// A write: a `readwrite` transaction over [stores] (and `meta`, `owner_state`: see
  /// [StoreCore.call]).
  const Op.write(this.stores, this.run) : write = true, frees = false;

  /// A delete: a write that has to go through on a full store.
  const Op.delete(this.stores, this.run) : write = true, frees = true;

  final List<String> stores;
  final bool write;

  /// Refused for lack of room, it is made again removing only (full.dart).
  final bool frees;
  final Future<Object?> Function(Tx tx, Map<String, Object?> a, String owner) run;
}

/// How the engine is opened.
final class StoreOptions {
  StoreOptions({int Function()? clock, this.recordNotices = false, this.onBlocked, this.idbVersion})
    : clock = clock ?? _wallClock;

  /// Told when the opening has to wait for another connection that does not close (a tab of an
  /// older release): see [openDatabase]. The opening is neither failed nor given a time limit.
  final void Function()? onBlocked;

  /// Tests only: the IndexedDB version to open at, above the schema's, which is what an upgrade
  /// by a newer release looks like to the older one. Null: the schema's own.
  final int? idbVersion;

  /// The backend's clock, whole milliseconds. `updatedAt`, `deletedAt` and the blob grace come
  /// from it; tests set their own.
  final int Function() clock;

  /// Keep the notices of committed calls in [StoreCore.notices] until someone takes them (the
  /// conformance harness does; a production store hands them to [StoreCore.onNotices] only).
  final bool recordNotices;

  static int _wallClock() => DateTime.now().millisecondsSinceEpoch;
}

/// One call's transaction: the rows it reads and writes, the rows it counts (a test can arm a crash
/// at a row), and the notices it will send once it has completed.
final class Tx {
  Tx(this._tx, this.crashAt);

  final IdbTx _tx;
  final int? crashAt;
  int writes = 0;
  bool fired = false;
  final List<StorageNotice> pending = [];

  /// Set in a transaction that may only remove (a delete on a full store): what it would write is
  /// kept here instead.
  Kept? kept;

  /// What a delete released and did not take, by owner and hash.
  final Map<String, Release> released = {};

  /// A row is about to be written: the armed crash fires here (the call is rolled back).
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

  IDBObjectStore _store(TableDef t) => _tx.store(t.name);

  IDBRequest _getAll(TableDef t, String? index, IDBKeyRange range, int? limit) {
    if (index == null) {
      final s = _store(t);
      return limit == null ? s.getAll(range) : s.getAll(range, limit);
    }
    final s = _store(t).index(index);
    return limit == null ? s.getAll(range) : s.getAll(range, limit);
  }

  IDBRequest _cursor(TableDef t, String? index, IDBKeyRange range, String direction) =>
      index == null
      ? _store(t).openCursor(range, direction)
      : _store(t).index(index).openCursor(range, direction);

  /// The row with the primary key [pk] (the parts of the key columns, in order), or null.
  Future<Row?> get(TableDef t, List<Object> pk) async {
    final v = await request(_store(t).get(keyOfParts(pk)));
    return v.isUndefinedOrNull ? null : rowFromJs(t, v!);
  }

  /// Writes (inserts or replaces) a row. Does not count it: the operation calls [tick] where the
  /// reference counts a row.
  Future<void> put(TableDef t, Row r) async {
    if (kept != null) return _keepBack(t, r, stamp: false);
    await request(_store(t).put(rowToJs(t, r)));
  }

  /// [put] of a tombstone made now: kept back, it gets its change number when it is written.
  Future<void> bury(TableDef t, Row r) async {
    if (kept != null) return _keepBack(t, r, stamp: true);
    await put(t, r);
  }

  /// A write a delete makes, in a transaction that may only remove: a tombstone's row goes now and
  /// the tombstone is kept back as a mark. The owner's counter is taken again when it is written.
  Future<void> _keepBack(TableDef t, Row r, {required bool stamp}) async {
    if (synced.contains(t.name) && r['deleted_at'] != null) {
      kept!.marks.add(Mark(t.name, r, stamp: stamp));
      await del(t, [for (final k in t.pk) r[k]!]);
    } else if (t.name == 'chats') {
      kept!.headers.add(r);
    } else if (t.name == 'blobs') {
      kept!.touches.add(r);
    } else if (t.name != 'owner_state') {
      throw StateError('${t.name}: not a write that a delete makes');
    }
  }

  Future<void> del(TableDef t, List<Object> pk) async {
    await request(_store(t).delete(keyOfParts(pk)));
  }

  /// Removes every row whose primary key starts with [prefix] (no row is counted).
  Future<void> delPrefix(TableDef t, List<Object> prefix) async {
    final range = _range(prefix, [...prefix, top], false, true);
    if (range == null) return;
    await request(_store(t).delete(range));
  }

  Future<void> clear(TableDef t) async {
    await request(_store(t).clear());
  }

  /// The rows of [t] (of its index [index], else by primary key) between [lower] and [upper] (key
  /// parts), in key order or the reverse, the first [limit] that pass [where].
  Future<List<Row>> scan(
    TableDef t, {
    String? index,
    required List<Object> lower,
    required List<Object> upper,
    bool lowerOpen = false,
    bool upperOpen = true,
    bool desc = false,
    int? limit,
    bool Function(Row r)? where,
  }) async {
    final range = _range(lower, upper, lowerOpen, upperOpen);
    if (range == null || limit == 0) return const [];
    // One request for what is wanted whole; a cursor for what is filtered or reversed.
    if (!desc && where == null) {
      final all = await request(_getAll(t, index, range, limit));
      return [for (final v in (all! as JSArray<JSAny?>).toDart) rowFromJs(t, v!)];
    }
    final reader = CursorReader(_cursor(t, index, range, desc ? 'prev' : 'next'));
    final out = <Row>[];
    var c = await reader.first();
    while (c != null) {
      final row = rowFromJs(t, c.value!);
      if (where == null || where(row)) {
        out.add(row);
        if (limit != null && out.length >= limit) break;
      }
      c = await reader.next(c);
    }
    return out;
  }

  /// How many rows are in the range (the index's, or the primary key's).
  Future<int> count(
    TableDef t, {
    String? index,
    required List<Object> lower,
    required List<Object> upper,
    bool lowerOpen = false,
    bool upperOpen = true,
  }) async {
    final range = _range(lower, upper, lowerOpen, upperOpen);
    if (range == null) return 0;
    final n = await request(
      index == null ? _store(t).count(range) : _store(t).index(index).count(range),
    );
    return (n! as JSNumber).toDartDouble.toInt();
  }

  /// The first row of a range, or null.
  Future<Row?> first(
    TableDef t, {
    String? index,
    required List<Object> lower,
    required List<Object> upper,
    bool desc = false,
  }) async {
    final rows = await scan(t, index: index, lower: lower, upper: upper, desc: desc, limit: 1);
    return rows.isEmpty ? null : rows.first;
  }

  /// Walks the rows of a range one at a time, in key order, until [visit] answers false: for what
  /// is too big to hold whole (the parts of a blob).
  Future<void> forEach(
    TableDef t, {
    String? index,
    required List<Object> lower,
    required List<Object> upper,
    bool lowerOpen = false,
    bool upperOpen = true,
    required bool Function(Row r) visit,
  }) async {
    final range = _range(lower, upper, lowerOpen, upperOpen);
    if (range == null) return;
    final reader = CursorReader(_cursor(t, index, range, 'next'));
    var c = await reader.first();
    while (c != null) {
      if (!visit(rowFromJs(t, c.value!))) break;
      c = await reader.next(c);
    }
  }

  /// All rows of the primary key's prefix [prefix], in key order.
  Future<List<Row>> prefixRows(
    TableDef t,
    List<Object> prefix, {
    String? index,
    bool Function(Row r)? where,
  }) => scan(t, index: index, lower: prefix, upper: [...prefix, top], where: where);
}

/// A key range, or null when it holds nothing (lower above upper: `fromOrd` past `toOrd`).
IDBKeyRange? _range(List<Object> lower, List<Object> upper, bool lowerOpen, bool upperOpen) {
  try {
    return IDBKeyRange.bound(keyOfParts(lower), keyOfParts(upper), lowerOpen, upperOpen);
  } catch (e) {
    if (domError(e)?.name == 'DataError') return null;
    rethrow;
  }
}

final class StoreCore {
  StoreCore._(this.name, this.options);

  /// The database's name in IndexedDB.
  final String name;
  final StoreOptions options;
  IDBDatabase? _db;
  static final ArgsValidator validator = ArgsValidator();

  /// Armed by a test: the next writing call dies before writing its row `crashAt + 1`.
  int? crashAt;

  /// Armed by a test: the next writing call is rolled back after its body ran, just before the
  /// transaction would have committed (what the browser does when the commit itself fails: the
  /// quota, a disk error). The call fails, and nothing of it is written or told.
  bool abortBeforeCommit = false;

  /// Armed by a test: run after a delete that only removed has committed and before its
  /// tombstones are written (a throw there is the page dying).
  void Function()? afterRemoveOnly;

  /// The notices of committed calls, until someone takes them (only when
  /// [StoreOptions.recordNotices]).
  final List<StorageNotice> notices = [];

  /// Told the notices of every call that committed and wrote.
  void Function(List<StorageNotice> notices)? onNotices;

  /// Told once, when the database is taken from under this store (until it is opened again).
  void Function(StoreDetached detached)? onDetached;

  /// Why this store cannot be used any more, or null while it can (or has never been).
  StoreDetached? detached;

  /// Set when the database cannot be used (written by a newer release, or not a store this code
  /// can open): every call but the opening is refused, with [refusedCode].
  String? refused;
  String refusedCode = StorageErrorCode.schemaTooNew;

  /// The conformance harness keeps a handle on a refused store, to load another one over it.
  bool _keepRefused = false;

  final Map<String, Op> _ops = {};

  /// Opens (creating it if need be) the database [name]. A database of a newer schema than this
  /// code knows is `schema_too_new`.
  static Future<StoreCore> open(String name, [StoreOptions? options]) async {
    final core = StoreCore._(name, options ?? StoreOptions());
    core._register();
    try {
      await core._openDb();
    } catch (_) {
      core._closeDb();
      rethrow;
    }
    return core;
  }

  /// Like [open], but a refused opening keeps the store (in the refused state): what the
  /// conformance harness needs to load another store over it.
  static Future<StoreCore> openForConformance(String name, [StoreOptions? options]) async {
    final core = StoreCore._(name, options ?? StoreOptions()).._keepRefused = true;
    core._register();
    try {
      await core._openDb();
    } on StorageError catch (e) {
      if (e.code != StorageErrorCode.schemaTooNew || core._db == null) rethrow;
    }
    return core;
  }

  void _register() {
    for (final g in <OpGroup>[ChatOps(this), BlobOps(this), RecordOps(this), SearchOps(this)]) {
      _ops.addAll(g.ops);
    }
  }

  // ---- opening

  Future<void> _openDb() async {
    refused = null;
    refusedCode = StorageErrorCode.schemaTooNew;
    detached = null;
    try {
      final IDBDatabase db;
      try {
        db = await openDatabase(
          name,
          options.idbVersion ?? schemaVersion,
          _upgrade,
          blocked: options.onBlocked,
        );
      } on StorageError catch (e) {
        if (e.code != StorageErrorCode.schemaTooNew) rethrow;
        // The database is at a version above this code's: the browser refused to open it as an
        // older one. Say which, if the browser can say (it cannot where it has no list of
        // databases: the refusal stands without the number).
        int? found;
        try {
          found = await versionOf(name);
        } on DatabaseListUnavailable {
          found = null;
        }
        throw tooNew(found, schemaVersion);
      }
      _db = db;
      db.onversionchange = ((IDBVersionChangeEvent e) {
        // Another tab or window wants to upgrade (or delete) the database: this connection gets out
        // of its way, and the store refuses everything until it is opened again.
        final to = e.newVersion;
        _detach(
          to == null ? DetachReason.deleted : DetachReason.upgradedElsewhere,
          to == null ? StorageErrorCode.storeUnusable : StorageErrorCode.schemaTooNew,
          to == null
              ? 'the database was deleted'
              : 'the database is being upgraded to version $to by another tab or window',
        );
        _closeDb();
      }).toJS;
      db.onclose = ((Event _) {
        // The browser closed the connection (the user cleared the site's data, the disk failed).
        _detach(
          DetachReason.closedByBrowser,
          StorageErrorCode.storeUnusable,
          'the browser closed the database',
        );
        // Already closed by the browser; closing it again is harmless, and lets go of it here.
        _closeDb();
      }).toJS;
      await _checkVersion();
      await finishMarks();
      heldReleases(name, now());
    } on StorageError catch (e) {
      refused = e.message;
      refusedCode = e.code;
      if (!_keepRefused) _closeDb();
      rethrow;
    }
  }

  /// The database was taken from under this store: it refuses every call but the opening from now
  /// on, with [code], and the host is told (once: the first cause stands).
  void _detach(DetachReason reason, String code, String message) {
    if (detached != null) return;
    refused = message;
    refusedCode = code;
    final d = StoreDetached(reason, code, message);
    detached = d;
    onDetached?.call(d);
  }

  /// The migrator: brings the object stores to this code's version, in the `versionchange`
  /// transaction (so it is one step: a failure leaves the database as it was).
  void _upgrade(IDBDatabase db, IDBTransaction tx, int old) {
    if (old < 1) {
      for (final t in tableDefs) {
        final s = db.createObjectStore(t.name, IDBObjectStoreParameters(keyPath: pkProperty.toJS));
        for (final ix in t.indexes) {
          s.createIndex(ix.name, ix.property.toJS);
        }
      }
      tx.objectStore('meta').put(rowToJs(table('meta'), {'key': 'schema_version', 'value': '1'}));
    }
    // Version n+1: `if (old < n + 1) { ... }` here, and `schemaVersion` raised in the ports.
  }

  /// The refusal of a store of a newer schema than [known].
  static StorageError tooNew(int? found, int known) => StorageError(
    StorageErrorCode.schemaTooNew,
    found == null
        ? 'the store is at a schema version above this code\'s; this code knows up to $known'
        : 'the store is at schema version $found; this code knows up to $known',
  );

  /// Reads `meta`: a newer version is refused, a missing one is a store with nothing in it (what a
  /// test's `load {}` leaves: it is made version 1) or a store that says nothing about which
  /// schema its data is in (unusable: stamping it would be a guess).
  Future<void> _checkVersion() async {
    final v = await _run(['meta'], false, (tx) => _version(tx), checkSchema: false);
    if (v == null) {
      await _run(tableDefs.map((t) => t.name).toList(), true, (tx) async {
        for (final t in tableDefs) {
          final n = await tx.count(t, lower: const [], upper: const [top]);
          if (n > 0 && t.name != 'meta') {
            throw StorageError(
              StorageErrorCode.storeUnusable,
              'the database has no schema_version row and holds data: it is corrupt, or not a '
              'store this code made',
            );
          }
        }
        await tx.put(table('meta'), {'key': 'schema_version', 'value': '1'});
      }, checkSchema: false);
      return;
    }
    if (v > schemaVersion) throw tooNew(v, schemaVersion);
  }

  Future<int?> _version(Tx tx) async {
    final row = await tx.get(table('meta'), ['schema_version']);
    return row == null ? null : int.tryParse(row['value']! as String);
  }

  void _closeDb() {
    try {
      _db?.close();
    } catch (_) {
      // already closed
    }
    _db = null;
  }

  /// Closes the store and opens it again over the same database: what a restart does.
  Future<void> reopen() async {
    _closeDb();
    crashAt = null;
    await _openDb();
  }

  Future<void> close() async => _closeDb();

  bool get isOpen => _db != null;

  /// Tests only: the connection, to send it what the browser would (a `close` event).
  IDBDatabase? get rawDatabase => _db;

  int now() => options.clock();

  // ---- calls

  static String ownerOf(Map<String, Object?> a) {
    final o = a['owner'];
    return o is String ? o : defaultOwner;
  }

  /// One operation of `spec/ports.json`: [args] are checked against the contract first.
  Future<Object?> call(String op, Map<String, Object?> args) async {
    requireArgs(validator, op, args);
    if (refused != null && op != 'store.reopen') {
      throw StorageError(refusedCode, refused!);
    }
    switch (op) {
      case 'store.info':
        return _run(['meta'], false, (tx) async {
          return {'schemaVersion': await _version(tx)};
        });
      case 'store.reopen':
        await reopen();
        return <String, Object?>{};
    }
    final def = _ops[op];
    if (def == null) {
      throw StorageError(StorageErrorCode.invalidArgument, 'not implemented: $op');
    }
    final owner = ownerOf(args);
    // Every write stamps (`owner_state`) and re-checks the schema (`meta`).
    final stores = def.write ? {...def.stores, 'meta', 'owner_state'}.toList() : def.stores;
    Future<Object?> body(Tx tx) => def.run(tx, args, owner);
    Future<Object?> run() async {
      var released = const <Release>[];
      final result = await _run(stores, def.write, (tx) async {
        final r = await body(tx);
        released = [...tx.released.values];
        return r;
      });
      holdReleases(name, released);
      if (op == 'blobs.collect') heldReleases(name, now());
      return result;
    }

    Future<Object?> attempt() async {
      if (!def.frees) {
        // A key made again has to find its tombstone, and the spelling it holds, not the gap a
        // delete on a full store left.
        if (def.write && anyMarks(name)) await finishMarks();
        return run();
      }
      final Object? result;
      try {
        result = await run();
      } on StorageError catch (e) {
        if (!_isFull(e)) rethrow;
        return _removeOnly(stores, body, e);
      }
      // There is room: what an earlier delete on a full store could not write goes in now.
      await finishMarks();
      return result;
    }

    // The scrub is nobody's request: refused, it waits for the next opening.
    if (!def.write || op == 'tombstones.scrub') return attempt();
    final before = _roomMade;
    try {
      return await attempt();
    } on StorageError catch (e) {
      if (!_isFull(e)) rethrow;
      var made = false;
      try {
        made = await _makeRoom(owner, args);
      } catch (_) {
        // No room made: the write answers as it did.
      }
      // Made here, or for a call refused beside this one: worth one more try.
      if (!made && before == _roomMade) rethrow;
      return attempt();
    }
  }

  /// How many times this connection has made room for a refused write.
  int _roomMade = 0;

  /// The most blobs one refused write takes; and the most it looks at of each of its two sources.
  static const int _roomTakes = 100;
  static const int _roomLooks = 500;

  /// How long nobody must have touched an unreferenced blob for a refused write to take it.
  static const int _roomUntouchedMs = 3600000;

  static final RegExp _hash = RegExp(r'^[0-9a-f]{64}$');

  /// Every string in [value] that has the shape of a blob's name.
  static Set<String> _hashesIn(Object? value, Set<String> into) {
    if (value is String) {
      if (value.length == 64 && _hash.hasMatch(value)) into.add(value);
    } else if (value is Map) {
      for (final v in value.values) {
        _hashesIn(v, into);
      }
    } else if (value is Iterable) {
      for (final v in value) {
        _hashesIn(v, into);
      }
    }
    return into;
  }

  /// A write was refused for lack of room: bytes nothing references go, in one transaction that
  /// only removes. First what deletes released (full.dart), where nothing has touched it since and
  /// it was put a minute ago or more; then what nobody has touched for an hour. Never a hash the
  /// refused call names. Answers whether anything went.
  Future<bool> _makeRoom(String owner, Map<String, Object?> args) async {
    final named = _hashesIn(args, {});
    final at = now();
    final listed = heldReleases(name, at);
    final releases = [
      for (final entry in listed)
        for (final r in entry.releases)
          if (r.owner == owner && !named.contains(r.sha256)) r,
    ]..sort((a, b) => a.put.compareTo(b.put));
    // Releases there is nothing more to wait for.
    final done = <Release>{};
    var taken = 0;
    await _run(['meta', 'blobs', 'blob_parts', 'blob_refs'], true, (tx) async {
      final blobs = table('blobs');
      Future<bool> held(String sha) async =>
          await tx.count(table('blob_refs'), lower: [owner, sha], upper: [owner, sha, top]) > 0;
      Future<void> take(String sha) async {
        await tx.delPrefix(table('blob_parts'), [owner, sha]);
        await tx.del(blobs, [owner, sha]);
        taken += 1;
      }

      for (final release in releases.take(_roomLooks)) {
        if (taken == _roomTakes) return;
        final blob = await tx.get(blobs, [owner, release.sha256]);
        final used = blob == null || (blob['last_touched']! as int) > release.at;
        if (used || await held(release.sha256)) {
          done.add(release);
        } else if (at - release.put >= _freeAfterMs) {
          await take(release.sha256);
          done.add(release);
        }
      }
      // Newest first: the oldest of the untouched are what has been referred to for long, and from
      // that end they would use up the looks before an unreferenced one is reached.
      final untouched = await tx.scan(
        blobs,
        index: 'touched',
        lower: [owner],
        upper: [owner, at - _roomUntouchedMs],
        desc: true,
        limit: _roomLooks,
      );
      for (final blob in untouched) {
        if (taken == _roomTakes) return;
        final sha = blob['sha256']! as String;
        if (!named.contains(sha) && !await held(sha)) await take(sha);
      }
    });
    for (final (:key, :releases) in listed) {
      final left = [
        for (final r in releases)
          if (!done.contains(r)) r,
      ];
      if (left.length < releases.length) keepReleases(name, key, left);
    }
    if (taken > 0) _roomMade += 1;
    return taken > 0;
  }

  // ---- a full store (full.dart)

  static bool _isFull(Object e) => e is StorageError && e.code == IdbErrorCode.quotaExceeded;

  /// Tombstones one transaction writes from marks.
  static const int _markBatch = 200;

  /// How old the last touch of released bytes has to be for a delete on a full store to take them.
  static const int _freeAfterMs = 60000;

  /// A delete the browser refused for lack of room, made again removing only. The marks of its
  /// tombstones are held before the transaction commits and dropped if it does not, so what was
  /// deleted is either whole or gone with its marks held; then they are written, if there is room
  /// now. Where the marks cannot be held the delete fails as it did.
  Future<Object?> _removeOnly(
    List<String> stores,
    Future<Object?> Function(Tx tx) body,
    StorageError refused,
  ) async {
    String? key;
    Counters counters = const [];
    var kept = Kept();
    var released = const <Release>[];
    final Object? result;
    try {
      result = await _run(stores, true, (tx) async {
        final k = tx.kept = Kept();
        final r = await body(tx);
        kept = k;
        released = [...tx.released.values];
        if (k.marks.isNotEmpty) {
          counters = await _counters(tx, k.marks);
          key = holdMarks(name, counters, k.marks);
          if (key == null) throw refused;
        }
        return r;
      });
    } catch (e) {
      if (key != null) dropMarks(key!);
      if (_isFull(e)) throw refused;
      rethrow;
    }
    afterRemoveOnly?.call();
    holdReleases(name, released);
    if (key != null) {
      try {
        await _writeMarks(key!, counters, kept.marks, kept);
      } catch (_) {
        // No room yet: the marks stay, and the next opening or delete writes them.
      }
    }
    return result;
  }

  /// Each owner's change counter, as this transaction found it (it writes none).
  Future<Counters> _counters(Tx tx, List<Mark> marks) async => [
    for (final owner in {for (final m in marks) m.row['owner_id']! as String})
      (owner, await _counter(tx, owner)),
  ];

  Future<int> _counter(Tx tx, String owner) async =>
      ((await tx.get(table('owner_state'), [owner]))?['change_seq'] as int?) ?? 0;

  /// Writes the tombstones of the marks under [key], a batch a transaction, and drops the entry. A
  /// mark writes only where no row has its key: the delete did not commit, or the person has made
  /// the same key again since - either way the row stays and the mark goes. [now] is what the call
  /// that made the marks also has to write.
  Future<void> _writeMarks(String key, Counters counters, List<Mark> marks, [Kept? now]) async {
    final stores = [...synced, 'blobs', 'meta', 'owner_state'];
    for (var from = 0; from == 0 || from < marks.length; from += _markBatch) {
      await _run(stores, true, (tx) async {
        // Another database under this name (deleted, and made again): its counter began again.
        for (final (owner, at) in counters) {
          if (await _counter(tx, owner) < at) return;
        }
        for (final mark in marks.skip(from).take(_markBatch)) {
          final t = table(mark.table);
          if (await tx.get(t, [for (final k in t.pk) mark.row[k]!]) != null) continue;
          final row = mark.stamp
              ? {...mark.row, 'change_seq': await nextSeq(tx, mark.row['owner_id']! as String)}
              : mark.row;
          tx.tick();
          await tx.put(t, row);
        }
        if (now != null && from + _markBatch >= marks.length) await _writeNow(tx, now);
      });
    }
    dropMarks(key);
  }

  /// The headers and blob touches a delete kept back, on the rows that are still there.
  Future<void> _writeNow(Tx tx, Kept now) async {
    final chats = table('chats');
    for (final header in now.headers) {
      final owner = header['owner_id']! as String;
      final chat = await tx.get(chats, [owner, header['id']! as String]);
      if (chat == null || chat['deleted_at'] != null) continue;
      final at = header['content_at']! as int;
      if (at > (chat['content_at']! as int)) chat['content_at'] = at;
      chat['change_seq'] = await nextSeq(tx, owner);
      chat['updated_at'] = header['updated_at'];
      await tx.put(chats, chat);
    }
    final blobs = table('blobs');
    for (final touch in now.touches) {
      final blob = await tx.get(blobs, [touch['owner_id']! as String, touch['sha256']! as String]);
      if (blob == null) continue;
      if ((touch['last_touched']! as int) <= (blob['last_touched']! as int)) continue;
      await tx.put(blobs, {...blob, 'last_touched': touch['last_touched']});
    }
  }

  /// Writes the tombstones that deletes on a full store left as marks, as far as there is room.
  /// Never fails: what cannot be written stays for the next time.
  Future<void> finishMarks() async {
    for (final held in heldMarks(name)) {
      try {
        await _writeMarks(held.key, held.counters, held.marks);
      } catch (_) {
        // Kept for the next time.
      }
    }
  }

  /// Runs [body] as one transaction over [stores]: committed when it returns and the browser says
  /// the transaction completed, rolled back when it throws. [checkSchema] is false only for the
  /// opening's own checks and the conformance harness's load, which writes the very version a test
  /// wants to see refused.
  Future<T> _run<T>(
    List<String> stores,
    bool write,
    Future<T> Function(Tx tx) body, {
    bool checkSchema = true,
  }) async {
    final db = _db;
    if (db == null) {
      throw StorageError(
        refused != null ? refusedCode : StorageErrorCode.storeUnusable,
        refused ?? 'the store is closed',
      );
    }
    final IdbTx raw;
    try {
      raw = IdbTx(
        db.transaction(stores.map((s) => s.toJS).toList().toJS, write ? 'readwrite' : 'readonly'),
        writable: write,
      );
    } catch (e) {
      // The connection was closed under us (another tab upgraded or deleted the database).
      throw refused != null ? StorageError(refusedCode, refused!) : idbError(e);
    }
    final tx = Tx(raw, write ? crashAt : null);
    try {
      if (write && checkSchema) await _requireKnownSchema(tx);
      final result = await body(tx);
      if (write && abortBeforeCommit) {
        abortBeforeCommit = false;
        raw.abort();
      }
      await raw.finished;
      if (write && tx.writes > 0 && tx.pending.isNotEmpty) {
        // The call has committed: nothing that fails from here on may make it look failed.
        if (options.recordNotices) notices.addAll(tx.pending);
        try {
          onNotices?.call(List.of(tx.pending));
        } catch (_) {
          // a listener's failure is the listener's
        }
      }
      return result;
    } catch (e, st) {
      raw.abort();
      try {
        await raw.finished;
      } catch (_) {
        // the rollback of a failure already being reported
      }
      Error.throwWithStackTrace(e is StorageError ? e : idbError(e), st);
    } finally {
      // The armed crash is used up by the first call that writes (died or not).
      if (write && crashAt != null && (tx.writes > 0 || tx.fired)) crashAt = null;
    }
  }

  /// Runs [body] as a transaction of its own (a test's load, a dump), outside the call table.
  Future<T> inTx<T>(
    List<String> stores,
    Future<T> Function(Tx tx) body, {
    bool write = false,
    bool checkSchema = true,
  }) => _run(stores, write, body, checkSchema: checkSchema);

  /// Under the write transaction: has another tab moved the store past the schema this code knows
  /// since it was opened? Then nothing is written (`schema_too_new`, the call rolled back) and the
  /// store refuses everything until it is opened again.
  Future<void> _requireKnownSchema(Tx tx) async {
    final v = await _version(tx);
    if (v != null && v > schemaVersion) {
      final e = tooNew(v, schemaVersion);
      _detach(DetachReason.newerSchema, e.code, e.message);
      throw e;
    }
  }

  // ---- JSON text in a row

  static Object? dec(Object? text) => text == null ? null : jsonDecode(text as String);

  static String enc(Object? v) => jsonEncode(v);

  // ---- the rules every operation shares

  /// The owner's next change number; a failed call rolls it back with the rest.
  Future<int> nextSeq(Tx tx, String owner) async {
    final t = table('owner_state');
    final row = await tx.get(t, [owner]);
    final seq = ((row?['change_seq'] as int?) ?? 0) + 1;
    await tx.put(t, {'owner_id': owner, 'change_seq': seq, 'vectors_model': row?['vectors_model']});
    return seq;
  }

  /// What a write stamps on a synced row.
  Future<({int seq, int at})> stamp(Tx tx, String owner) async =>
      (seq: await nextSeq(tx, owner), at: now());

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

  /// A complete blob: its row says complete and its parts are what the row says (see
  /// [wholeBlob]).
  Future<bool> completeBlob(Tx tx, String owner, String sha) async {
    final r = await tx.get(table('blobs'), [owner, sha]);
    return r != null && r['complete'] == 1 && await wholeBlob(tx, r);
  }

  /// Whether the parts of the complete blob [r] are what its manifest lists: the manifest adds up
  /// to the size ([BlobOps.intact]) AND there are as many part rows as it lists. A part row that
  /// went (another window's cleanup, a bug, a browser that lost a record) leaves a manifest that
  /// still adds up, so the manifest alone would call the blob whole. The tables of the caller's
  /// transaction must include `blob_parts`.
  Future<bool> wholeBlob(Tx tx, Row r) async {
    if (!BlobOps.intact(r)) return false;
    final owner = r['owner_id']! as String;
    final sha = r['sha256']! as String;
    final n = await tx.count(table('blob_parts'), lower: [owner, sha], upper: [owner, sha, top]);
    return n == BlobOps.lensOf(r)!.length;
  }

  Future<void> requireBlob(Tx tx, String owner, String sha) async {
    if (!await completeBlob(tx, owner, sha)) {
      throw StorageError(StorageErrorCode.blobMissing, 'no complete blob $sha');
    }
  }

  /// The bytes were used now: the collector's grace counts from the last time.
  Future<int?> touchBlob(Tx tx, String owner, String sha) async {
    final t = table('blobs');
    final b = await tx.get(t, [owner, sha]);
    if (b == null) return null;
    tx.tick();
    final at = now();
    if (at > (b['last_touched']! as int)) b['last_touched'] = at;
    await tx.put(t, b);
    return b['last_touched']! as int;
  }

  /// Makes [holder]'s references exactly [want] (sha256 names); each must be a complete blob.
  Future<void> setRefs(
    Tx tx,
    String owner,
    String kind,
    String holder,
    List<String> want, {
    bool check = true,
  }) async {
    if (check) {
      for (final sha in want) {
        await requireBlob(tx, owner, sha);
      }
    }
    final refs = table('blob_refs');
    final have = await holderRefs(tx, owner, kind, holder);
    for (final sha in have) {
      if (!want.contains(sha)) {
        tx.tick();
        await tx.del(refs, [owner, sha, kind, holder]);
        await touchBlob(tx, owner, sha);
      }
    }
    for (final sha in want) {
      if (!have.contains(sha)) {
        tx.tick();
        await tx.put(refs, {'owner_id': owner, 'sha256': sha, 'ref_kind': kind, 'ref_id': holder});
      }
    }
  }

  /// The hashes [holder] references, in code-point order.
  Future<List<String>> holderRefs(Tx tx, String owner, String kind, String holder) async => [
    for (final r in await tx.prefixRows(table('blob_refs'), [owner, kind, holder], index: 'holder'))
      r['sha256']! as String,
  ];

  /// Releases every reference [holder] held. [writtenAt] is when the holder was last written: on
  /// a full store the bytes then go with it ([_freeBlob]); otherwise the collector takes them
  /// after the grace.
  Future<void> dropRefs(Tx tx, String owner, String kind, String holder, {int? writtenAt}) async {
    for (final sha in await holderRefs(tx, owner, kind, holder)) {
      tx.tick();
      await tx.del(table('blob_refs'), [owner, sha, kind, holder]);
      final full = tx.kept != null && writtenAt != null;
      if (full && await _freeBlob(tx, owner, sha, writtenAt)) {
        // Another holder of this delete may have listed them.
        tx.released.remove('$owner/$sha');
        continue;
      }
      if (writtenAt == null) {
        await touchBlob(tx, owner, sha);
      } else {
        await _release(tx, owner, sha);
      }
    }
  }

  /// Touches the bytes a delete releases, and notes them for a write that finds no room later:
  /// when they were put, and when they were released.
  Future<void> _release(Tx tx, String owner, String sha) async {
    final b = await tx.get(table('blobs'), [owner, sha]);
    final at = await touchBlob(tx, owner, sha);
    if (b == null || at == null) return;
    final key = '$owner/$sha';
    final put = tx.released[key]?.put ?? b['last_touched']! as int;
    tx.released[key] = (owner: owner, sha256: sha, put: put, at: at);
  }

  /// The one exception to the grace, on a full store only: the bytes a delete has just released go
  /// in its own transaction, if nothing else references them, nothing has touched them since their
  /// holder was written, and that touch is a minute old. Bytes stored a moment ago may be about to
  /// be referenced by a write that has not run yet (another tab's): the collector takes those.
  Future<bool> _freeBlob(Tx tx, String owner, String sha, int writtenAt) async {
    final held = await tx.count(table('blob_refs'), lower: [owner, sha], upper: [owner, sha, top]);
    if (held > 0) return false;
    final blob = await tx.get(table('blobs'), [owner, sha]);
    if (blob == null) return false;
    final touched = blob['last_touched']! as int;
    if (touched > writtenAt || now() - touched < _freeAfterMs) return false;
    await tx.delPrefix(table('blob_parts'), [owner, sha]);
    await tx.del(table('blobs'), [owner, sha]);
    return true;
  }

  /// Marks a row deleted: a fresh change number, `deletedAt` now, and nothing left of what it held,
  /// in the one write (tombstone.dart).
  Future<void> tombstone(Tx tx, String tableName, List<Object> pk, String owner) async {
    final t = table(tableName);
    final s = await stamp(tx, owner);
    tx.tick();
    final row = await tx.get(t, pk);
    if (row == null) return;
    row['change_seq'] = s.seq;
    row['updated_at'] = s.at;
    row['deleted_at'] = s.at;
    await tx.bury(t, blanked(tableName, row));
  }

  /// A chat's header after its content changed. `contentAt` only moves forward: a window whose
  /// clock is behind cannot put a chat back.
  Future<void> touchChat(Tx tx, String owner, String chatId, int contentAt) async {
    final s = await stamp(tx, owner);
    tx.tick();
    final t = table('chats');
    final row = await tx.get(t, [owner, chatId]);
    if (row == null) return;
    if (contentAt > (row['content_at']! as int)) row['content_at'] = contentAt;
    row['change_seq'] = s.seq;
    row['updated_at'] = s.at;
    await tx.put(t, row);
  }

  // ---- paging

  /// One keyset page of the rows of [t] between [lower] and [upper] (key parts). [seek] turns the
  /// sort key a cursor holds into the key to continue after (the index may keep a number negated);
  /// [where] drops rows (tombstones); the page's size comes from `limit`.
  Future<Map<String, Object?>> page(
    Tx tx,
    String op,
    Map<String, Object?> a,
    String owner, {
    required String types,
    required TableDef t,
    String? index,
    required List<Object> lower,
    required List<Object> upper,
    List<Object> Function(List<Object> after)? seek,
    bool Function(Row r)? where,
    required Map<String, Object?> Function(Row r) item,
    required List<Object> Function(Row r) keyOf,
  }) async {
    final rawLimit = a['limit'];
    final limit = rawLimit == null ? pageDefault : (rawLimit as num).toInt();
    if (limit < 1 || limit > pageMax) {
      throw StorageError(StorageErrorCode.invalidArgument, 'limit must be 1..$pageMax');
    }
    final bind = bindingOf(a, owner);
    var from = lower;
    var open = false;
    final cursor = a['cursor'];
    if (cursor is String) {
      final after = decodeCursor(op, bind, types, cursor);
      from = seek!(after);
      open = true;
    }
    final rows = await tx.scan(
      t,
      index: index,
      lower: from,
      upper: upper,
      lowerOpen: open,
      limit: limit + 1,
      where: where,
    );
    final more = rows.length > limit;
    final shown = more ? rows.take(limit).toList() : rows;
    return {
      'items': [for (final r in shown) item(r)],
      if (more) 'next': encodeCursor(op, bind, keyOf(shown.last)),
    };
  }
}

/// A group of operations: the reads and the writes, each with the object stores it covers.
abstract class OpGroup {
  OpGroup(this.c);

  final StoreCore c;

  Map<String, Op> get ops;
}

/// A JSON number argument as an int (a whole number the schema has checked).
int asInt(Object? v) => (v! as num).toInt();
