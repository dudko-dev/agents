// The one-time move from the old sembast database to the storage ports, on a device.
//
// - READ ONLY on the old side: the database is only read (open it with `openLegacyDatabase`, which
//   is sembast's `readOnly` mode on a factory of its own: nothing is compacted, every write throws,
//   and the app's own instance of the same file is neither shared nor closed). It is never
//   changed, and stays as it was for three releases.
// - ONE STORE AT A TIME, in key order, a record at a time: sembast holds the whole database in
//   memory, so the migration adds as little as it can to that - one record's copy, a call of at
//   most a few megabytes, and the keys of the store being moved. Nothing is read twice at once.
// - RESUMABLE and IDEMPOTENT: after every few records (or every few megabytes) the place is saved
//   in the new store (`importState`: `sembast:<store>`, the last key moved, `done`). A crash or a
//   kill at any point is picked up from the last place saved; a record moved again is written
//   again as it was (every write replaces by id), so the result is the same.
// - A STORE THAT IS DONE IS NOT TRUSTED: until the whole migration is complete, every start looks
//   at every old store again (a fingerprint: the count of its records and a hash of their content,
//   kept with the store's place), and a store that is not what was moved is moved again - and the
//   rows THIS migration wrote for a record the old store has lost since are removed (it keeps a
//   snapshot of the rows it writes, per source). No other row is ever removed: the ports are the
//   app's and the migration of another old database's too, and a row nobody here wrote is only
//   told (a note), never touched.
// - CHECKED: when a store is moved, every one of its records is planned again, read back from the
//   new store, and compared - the count and a hash of the content; and the rows each port lists
//   are counted against the rows the records should have made. A record that does not read back as
//   it was is written once more (and counted: a run that was cut short and goes on has none to
//   write again); if it still does not, the migration fails with [MigrationMismatch] and the store
//   is not marked done.
// - COMPLETE ONCE: the last thing written is `@complete`, with the fingerprint of the old
//   database. Nothing is moved after it: an old database that changed since, or that was not
//   there and now is, is told (`legacyChanged`), never moved over the new store.
// - ONE MIGRATION AT A TIME (`MigrationLock`): two processes that start it together take turns;
//   the second finds the stores done. And a run that finds, at a checkpoint, that another run
//   finished what it is doing stops and writes nothing more.
//
// Where each store goes: `handlers.dart`. The old database to pass is the one `openLegacyDatabase`
// opens (read only); the new store is any `StorageBackend`.

import 'dart:async';

import 'package:dudko_agent_store/ports.dart';
import 'package:sembast/sembast.dart';

import '../port_util.dart';
import 'canonical.dart';
import 'fingerprint.dart';
import 'handlers.dart';
import 'item.dart';
import 'legacy_open.dart';
import 'lock.dart';
import 'report.dart';
import 'state.dart';
import 'targets.dart';

export 'state.dart'
    show MigrationStatus, isMigrationComplete, markMigrationComplete, migrationStatus;

/// What the migration tells a host while it goes.
class MigrationProgress {
  const MigrationProgress(this.store, this.done, this.total);

  /// The old store being moved.
  final String store;

  /// Records of [store] moved so far in this run, of [total] in the store.
  final int done;
  final int total;
}

/// How the migration runs. The defaults are right for an app; they are knobs for tests.
class MigrationOptions {
  const MigrationOptions({
    this.source = 'sembast',
    this.lock,
    this.lockTimeout,
    this.storeNames = const {},
    this.checkpointRecords = 25,
    this.checkpointBytes = 8 * 1024 * 1024,
    this.onProgress,
  });

  /// The name everything the migration keeps of this database is kept under - each store's place
  /// (`<source>:<store>`), the snapshot of the rows it wrote, the store names, `@complete`:
  /// `sembast` unless the app has more than one old database to move to the same new store. Each
  /// has a source of its own, and one never removes a row of another (or the app's).
  final String source;

  /// The lock around the whole run; by default one beside the old database
  /// (`<database>.migrate.lock`).
  final MigrationLock? lock;

  /// How long to wait for another migration to finish: for as long as it takes, by default.
  final Duration? lockTimeout;

  /// For a host that gave one of the old stores a name of its own (the `storeName` of `ChatStore`,
  /// `SembastContextStore`, `SembastSkillStore`, `SembastRunStore` or `SembastVfsStore`): the
  /// store the migration knows by name (`chats`, `memory`, `skills`, `runs`, `files`,
  /// `user_skills`, `memory_facts`, `model_listings`, `search_vectors`) to the name it has in the
  /// database. What is moved, reported and kept in the new store goes by the first.
  final Map<String, String> storeNames;

  /// The place is saved after this many records, or this many bytes of them, whichever is first.
  final int checkpointRecords;
  final int checkpointBytes;

  final void Function(MigrationProgress progress)? onProgress;
}

/// Move the old database [legacy] to the new store [backend].
///
/// Safe to call at every start, and nothing the old database holds is lost to a call that is cut
/// short: until the migration is complete, every old store is looked at again, a store that is not
/// what was moved is moved again, and one that was cut short goes on from where it was. Once it
/// is complete, nothing is read of the old database but a look at whether it changed
/// ([MigrationReport.legacyChanged]); nothing is moved again.
///
/// The app must not write the new stores before the migration is complete (a row of its own with
/// the id of a record being moved is replaced by the record; any other row is left, and told),
/// and must not write the old database after it (what it holds is not moved again).
///
/// Throws a [MigrationMismatch] when a store does not read back as it was (nothing is marked done
/// for it), and whatever the backend throws; both are resumable by calling it again.
Future<MigrationReport> migrateFromSembast({
  required Database legacy,
  required StorageBackend backend,
  MigrationOptions options = const MigrationOptions(),
}) async {
  final run = _Run(legacy, backend, options);
  // Complete already: nothing to move, no lock to take - and nothing of this call's options to
  // check: the names the migration was made with are the ones it kept.
  final complete = await run.afterComplete();
  if (complete != null) return complete;
  checkStoreNames(options.storeNames);
  final lock = options.lock ?? MigrationLock.beside(legacy.path);
  final lease = await lock.acquire(timeout: options.lockTimeout);
  try {
    return await run.run();
  } finally {
    await lease.release();
  }
}

// sembast orders text by UTF-16 code units, numbers by value; text before numbers.
int _compareKeys(Object a, Object b) {
  if (a is String && b is String) return a.compareTo(b);
  if (a is int && b is int) return a.compareTo(b);
  if (a is String) return -1;
  if (b is String) return 1;
  return '$a'.compareTo('$b');
}

// The place saved for a key: its kind and the key, so that no two keys share one.
String _place(Object key) => key is String
    ? 's:$key'
    : key is int
    ? 'i:$key'
    : 'x:$key';

// The key a place stands for.
Object _unplace(String place) {
  final rest = place.substring(2);
  return place.startsWith('i:') ? (int.tryParse(rest) ?? rest) : rest;
}

/// Another run finished what this one was doing.
class _Superseded implements Exception {
  _Superseded(this.why);
  final String why;
}

/// What a store's records were planned and counted as, and the rows they stand for.
class _Scan {
  final fingerprint = Tally();

  /// The rows the records make, by `Target.group`: each row as `Target.encode`.
  final targets = <String, Set<String>>{};

  /// Every row the records make.
  Iterable<String> get all sync* {
    for (final rows in targets.values) {
      yield* rows;
    }
  }

  bool makes(Target t) => targets[t.group]?.contains(t.encode()) ?? false;
}

class _Run {
  _Run(this.db, this.backend, this.options);

  final Database db;
  final StorageBackend backend;
  final MigrationOptions options;

  String get _source => options.source;
  String _state(String store) => '$_source:$store';

  /// The report of a migration that is complete: nothing moved, and the old database told apart
  /// from what was moved - or null when it is not complete.
  Future<MigrationReport?> afterComplete() async {
    final done = await readCompleted(backend, _source);
    if (done == null) return null;
    String? why;
    final stat = await legacyStat(db.path);
    final same =
        !done.none && stat != null && stat.size == done.size && stat.modified == done.modified;
    if (!same) why = await legacyChangeNote(db, done);
    return MigrationReport(
      [for (final store in storesToReport(db, done.names)) StoreReport.alreadyDone(store)],
      legacyChanged: why != null,
      legacyNote: why,
    );
  }

  /// Say which store names the migration is made with, and see that every call of it - until it
  /// is complete - has the same: the places and the snapshots are kept by them.
  Future<void> _pinNames() async {
    final now = resolveStoreNames(options.storeNames);
    final pinned = await readNames(backend, _source);
    if (pinned == null) {
      await writeNames(backend, _source, now);
    } else if (!sameNames(pinned, now)) {
      throw ArgumentError.value(
        options.storeNames,
        'storeNames',
        'the migration of "$_source" was begun with the store names ${describeStoreNames(pinned)} '
            'and is not complete: this call has ${describeStoreNames(now)}. Until it is complete '
            'every call has the same names',
      );
    }
  }

  Future<MigrationReport> run() async {
    final complete = await afterComplete();
    if (complete != null) return complete;
    await _pinNames();
    final stores = legacyStores(db, options.storeNames);
    // What the file was before it was read, and now: only a file that was the same all along has
    // a size and time worth keeping. Any other is compared by what it holds, always.
    final opened = statAtOpen(db);
    final reports = <StoreReport>[];
    final fingerprints = <String, String>{};
    try {
      for (final (store, actual) in stores) {
        reports.add(await _store(store, actual, reports, fingerprints));
      }
      await _guard(null);
    } on _Superseded catch (e) {
      // Another run finished: it wrote what there is to write, and so does not this one.
      return MigrationReport([
        ...reports,
        for (var i = reports.length; i < stores.length; i++)
          StoreReport.alreadyDone(stores[i].$1, notes: [if (i == reports.length) e.why]),
      ]);
    }
    final closed = await legacyStat(db.path);
    final steady = opened != null && closed != null && opened == closed;
    await writeCompleted(
      backend,
      _source,
      Completed(
        fingerprint: combineFingerprints(fingerprints),
        size: steady ? closed.size : null,
        modified: steady ? closed.modified : null,
        names: resolveStoreNames(options.storeNames),
      ),
    );
    return MigrationReport(reports);
  }

  /// Stop (by [_Superseded]) when another run finished the migration - or, given [store], that
  /// store - while this one was at it.
  Future<void> _guard(String? store) async {
    if (await readCompleted(backend, _source) != null) {
      throw _Superseded('another migration completed while this one was moving the old database');
    }
    if (store == null) return;
    final s = answerObject(await backend.call('importState.get', {'store': _state(store)}));
    if (s?['done'] == true) {
      throw _Superseded('another migration finished "$store" while this one was moving it');
    }
  }

  Future<Handler> _handler(String store, StoreRef<Object, Object?> ref) async {
    switch (store) {
      case Legacy.chats:
        return ChatsHandler(backend);
      case Legacy.memory:
        return SessionsHandler(backend);
      case Legacy.skills:
        return RecordsHandler(backend, store, 'lessons');
      case Legacy.userSkills:
        return RecordsHandler(backend, store, 'skills');
      case Legacy.memoryFacts:
        return RecordsHandler(backend, store, 'memory');
      case Legacy.runs:
        return RunsHandler(backend);
      case Legacy.files:
        return FilesHandler(backend);
      case Legacy.modelListings:
        return SettingsHandler(backend, store, Legacy.listingsNamespace);
      case Legacy.main:
        return SettingsHandler(backend, store, Legacy.mainNamespace);
      case Legacy.searchVectors:
        final m = await ref.record('model').get(db);
        return VectorsHandler(backend, m is String && m.isNotEmpty ? m : null);
      default:
        return OtherHandler(backend, store);
    }
  }

  Future<StoreReport> _store(
    String store,
    String actual,
    List<StoreReport> before,
    Map<String, String> fingerprints,
  ) async {
    // Another run may have completed the migration since the last store: nothing more is read.
    await _guard(null);
    final ref = legacyRef(actual);
    final name = _state(store);
    final saved = answerObject(await backend.call('importState.get', {'store': name}));
    final meta = await readMeta(backend, _source, store);
    final keys = [...await ref.findKeys(db)]..sort(_compareKeys);

    // A store that is done is the old store as it was when it was moved, or it is moved again.
    final notes = <String>[];
    if (saved?['done'] == true && meta != null) {
      final now = await storeFingerprint(db, ref);
      if (now == meta.fingerprint) {
        fingerprints[store] = now;
        return StoreReport.alreadyDone(store);
      }
      notes.add('the old store changed after it was moved: moved again');
    }

    final handler = await _handler(store, ref);
    await handler.prepare();
    final scan = await _scan(ref, keys, handler);
    final fingerprint = '${scan.fingerprint}';
    fingerprints[store] = fingerprint;

    // The same old store as the rows written so far were planned from: go on where it stopped.
    // Otherwise (never moved, or changed) start over, and take away the rows an earlier run of
    // THIS migration wrote for a record the old store has lost - those, and no other.
    final same = meta != null && meta.fingerprint == fingerprint;
    var removed = 0;
    if (!same) {
      await _guard(null);
      if (saved != null) {
        await backend.call('importState.set', {'store': name, 'lastKey': null, 'done': false});
      }
      if (meta != null) removed += await _removeStale(store, scan, meta);
      await writeSnapshot(
        backend,
        _source,
        store,
        scan.all,
        fingerprint: fingerprint,
        previous: meta,
      );
    }
    await handler.begin();

    // Where the last run stopped: the first key after the one saved.
    var from = 0;
    final lastKey = same ? (saved?['lastKey']) : null;
    if (lastKey is String) {
      final at = _unplace(lastKey);
      from = keys.indexWhere((k) => _compareKeys(k, at) > 0);
      if (from < 0) from = keys.length;
    }

    await _write(
      store,
      ref,
      keys,
      handler,
      [for (var i = from; i < keys.length; i++) i],
      saveAs: name,
      progress: true,
    );

    // The check: every record planned again, read back, compared.
    var check = await _reconcile(ref, keys, handler);
    var rewritten = 0;
    if (!check.reconciled) {
      rewritten = check.bad.length;
      await _write(store, ref, keys, handler, check.bad);
      check = await _reconcile(ref, keys, handler);
    }
    // The rows each port lists, counted apart from the records read back.
    final rows = await _rows(scan);

    final report = StoreReport(
      store: store,
      outcome: StoreOutcome.migrated,
      records: keys.length,
      migrated: check.migrated,
      carried: check.carried,
      kept: check.kept,
      sourceCount: check.source.count,
      targetCount: check.target.count,
      sourceHash: check.source.hash,
      targetHash: check.target.hash,
      rewritten: rewritten,
      removed: removed,
      rows: rows,
      notes: [
        ...notes,
        ...check.notes,
        for (final e in rows.entries)
          if (e.value.others > 0)
            'the "${e.key}" rows hold ${e.value.others} more than this store made: not written '
                'by this migration, they are left as they are',
      ],
    );
    if (!report.reconciled) throw MigrationMismatch(MigrationReport([...before, report]));
    await _guard(store);
    await backend.call('importState.set', {
      'store': name,
      'lastKey': keys.isEmpty ? null : _place(keys.last),
      'done': true,
    });
    return report;
  }

  /// Plan every record: the fingerprint of the old store and the rows its records make.
  Future<_Scan> _scan(StoreRef<Object, Object?> ref, List<Object> keys, Handler handler) async {
    final scan = _Scan();
    for (final key in keys) {
      final value = await ref.record(key).get(db);
      scan.fingerprint.addDigest(sourceDigest(key, value));
      for (final part in handler.plan(key, value).parts) {
        final t = part.target;
        if (t != null) (scan.targets[t.group] ??= {}).add(t.encode());
      }
    }
    return scan;
  }

  /// Remove the rows the snapshot of the last run names and this run's records do not make: what
  /// that run wrote for a record the old store has lost since. Never a row the snapshot does not
  /// name (see the top). Looks, every few rows, at whether another run finished the store.
  Future<int> _removeStale(String store, _Scan scan, StoreMeta meta) async {
    var removed = 0;
    var tried = 0;
    final vectors = <String>{};
    await forEachSnapshotChunk(backend, _source, store, meta, (chunk) async {
      for (final encoded in chunk) {
        final t = Target.decode(encoded);
        if (scan.makes(t)) continue;
        if (tried++ % options.checkpointRecords == 0) await _guard(store);
        if (t.kind == 'vectors') {
          vectors.add(t.a);
        } else {
          await removeTarget(backend, t);
          removed++;
        }
      }
    });
    if (vectors.isNotEmpty) {
      await _guard(store);
      removed += await removeVectors(backend, vectors);
    }
    return removed;
  }

  /// Write the records at [indexes] of [keys], a record at a time. At every checkpoint (after so
  /// many records or bytes): see that no other run finished this store, write what the handler
  /// held back and - given [saveAs] - save the place.
  Future<void> _write(
    String store,
    StoreRef<Object, Object?> ref,
    List<Object> keys,
    Handler handler,
    List<int> indexes, {
    String? saveAs,
    bool progress = false,
  }) async {
    var since = 0;
    var bytes = 0;
    Object? last;
    Future<void> checkpoint() async {
      await _guard(store);
      await handler.flush();
      // Nothing moved since the place was last saved: it says it already.
      if (saveAs == null || last == null || since == 0) return;
      await backend.call('importState.set', {
        'store': saveAs,
        'lastKey': _place(last),
        'done': false,
      });
      since = 0;
      bytes = 0;
    }

    var n = 0;
    for (final i in indexes) {
      if (n == 0) await _guard(store);
      final item = handler.plan(keys[i], await ref.record(keys[i]).get(db));
      await item.apply();
      last = keys[i];
      n++;
      since++;
      bytes += item.bytes;
      if (progress) options.onProgress?.call(MigrationProgress(store, n, indexes.length));
      if (since >= options.checkpointRecords || bytes >= options.checkpointBytes) {
        await checkpoint();
        since = 0;
        bytes = 0;
      }
    }
    await checkpoint();
  }

  /// Plan every record, read it back, compare.
  Future<_Check> _reconcile(
    StoreRef<Object, Object?> ref,
    List<Object> keys,
    Handler handler,
  ) async {
    await handler.prepareVerify();
    final check = _Check();
    var moreNotes = 0;
    for (var i = 0; i < keys.length; i++) {
      final item = handler.plan(keys[i], await ref.record(keys[i]).get(db));
      for (final n in item.notes) {
        if (check.notes.length < 20) {
          if (!check.notes.contains(n)) check.notes.add(n);
        } else if (!check.notes.contains(n)) {
          moreNotes++;
        }
      }
      switch (item.where) {
        case Where.kept:
          check.kept++;
          continue;
        case Where.migrated:
          check.migrated++;
        case Where.carried:
          check.carried++;
      }
      final planned = item.digest;
      check.source.addDigest(planned);
      final back = await item.read();
      if (back != null && back == planned) {
        check.target.addDigest(back);
      } else {
        check.bad.add(i);
      }
    }
    if (moreNotes > 0) check.notes.add('... and $moreNotes more notes');
    return check;
  }

  /// The rows each port lists against the rows the records make: those of the records that are
  /// there, and those that are not the records' (another source's, the app's): counted, told,
  /// never removed. Only for the ports that can be listed.
  Future<Map<String, RowCount>> _rows(_Scan scan) async {
    final rows = <String, RowCount>{};
    for (final e in scan.targets.entries) {
      if (!listable(e.key)) continue;
      var found = 0;
      var others = 0;
      await listGroup(backend, e.key, (t) {
        if (e.value.contains(t.encode())) {
          found++;
        } else {
          others++;
        }
      });
      rows[e.key] = RowCount(e.value.length, found, others: others);
    }
    return rows;
  }
}

class _Check {
  final source = Tally();
  final target = Tally();
  final bad = <int>[];
  final notes = <String>[];
  var migrated = 0, carried = 0, kept = 0;

  bool get reconciled => bad.isEmpty;
}
