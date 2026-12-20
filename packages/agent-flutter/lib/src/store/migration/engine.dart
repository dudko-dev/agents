// The one-time move from the old sembast database to the storage ports, on a device.
//
// - READ ONLY on the old side: the database is only read (open it with `openLegacyDatabase`, which
//   is sembast's `readOnly` mode: nothing is compacted, every write throws). It is never changed,
//   and stays as it was for three releases.
// - ONE STORE AT A TIME, in key order, a record at a time: sembast holds the whole database in
//   memory, so the migration adds as little as it can to that - one record's copy, a call of at
//   most a few megabytes, and the keys of the store being moved. Nothing is read twice at once.
// - RESUMABLE and IDEMPOTENT: after every few records (or every few megabytes) the place is saved
//   in the new store (`importState`: `sembast:<store>`, the last key moved, `done`). A crash or a
//   kill at any point is picked up from the last place saved; a record moved again is written
//   again as it was (every write replaces by id), so the result is the same.
// - CHECKED: when a store is moved, every one of its records is planned again, read back from the
//   new store, and compared - the count and a hash of the content. A record that does not read
//   back as it was is written once more; if it still does not, the migration fails with
//   [MigrationMismatch] and the store is not marked done.
// - ONE MIGRATION AT A TIME (`MigrationLock`): two processes that start it together take turns;
//   the second finds the stores done.
//
// Where each store goes: `handlers.dart`. The old database to pass is the one `openLegacyDatabase`
// opens (read only); the new store is any `StorageBackend`.

import 'dart:async';

import 'package:dudko_agent_store/ports.dart';
import 'package:sembast/sembast.dart';
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import '../port_util.dart';
import 'canonical.dart';
import 'handlers.dart';
import 'item.dart';
import 'lock.dart';
import 'report.dart';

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
    this.checkpointRecords = 25,
    this.checkpointBytes = 8 * 1024 * 1024,
    this.onProgress,
  });

  /// The name the progress of this database is kept under (`<source>:<store>`): `sembast` unless
  /// the app has more than one old database to move.
  final String source;

  /// The lock around the whole run; by default one beside the old database
  /// (`<database>.migrate.lock`).
  final MigrationLock? lock;

  /// How long to wait for another migration to finish: for as long as it takes, by default.
  final Duration? lockTimeout;

  /// The place is saved after this many records, or this many bytes of them, whichever is first.
  final int checkpointRecords;
  final int checkpointBytes;

  final void Function(MigrationProgress progress)? onProgress;
}

/// Whether the migration of [source] ran to the end: every store moved and checked. A cheap
/// question (one read of the new store; the old database is not opened) for the host's start-up.
Future<bool> isMigrationComplete(StorageBackend backend, {String source = 'sembast'}) async {
  final s = answerObject(await backend.call('importState.get', {'store': '$source:@complete'}));
  return s?['done'] == true;
}

/// Move the old database [legacy] to the new store [backend].
///
/// Safe to call at every start: stores that are done are skipped, one that was cut short goes on
/// from where it was, and when everything is done it costs a read of each store's place. Throws a
/// [MigrationMismatch] when a store does not read back as it was (nothing is marked done for it),
/// and whatever the backend throws; both are resumable by calling it again.
Future<MigrationReport> migrateFromSembast({
  required Database legacy,
  required StorageBackend backend,
  MigrationOptions options = const MigrationOptions(),
}) async {
  final lock = options.lock ?? MigrationLock.beside(legacy.path);
  final lease = await lock.acquire(timeout: options.lockTimeout);
  try {
    return await _Run(legacy, backend, options).run();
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

class _Run {
  _Run(this.db, this.backend, this.options);

  final Database db;
  final StorageBackend backend;
  final MigrationOptions options;

  String _state(String store) => '${options.source}:$store';

  Future<MigrationReport> run() async {
    final present = getNonEmptyStoreNames(db).toSet();
    final others = [
      for (final name in present)
        if (!Legacy.known.contains(name)) name,
    ]..sort();
    if (await isMigrationComplete(backend, source: options.source)) {
      return MigrationReport([
        for (final store in [...Legacy.known, ...others]) StoreReport.alreadyDone(store),
      ]);
    }
    final reports = <StoreReport>[];
    for (final store in [...Legacy.known, ...others]) {
      reports.add(await _store(store, reports));
    }
    await backend.call('importState.set', {
      'store': _state('@complete'),
      'lastKey': null,
      'done': true,
    });
    return MigrationReport(reports);
  }

  StoreRef<Object, Object?> _ref(String store) =>
      store == Legacy.main ? StoreRef<Object, Object?>.main() : StoreRef<Object, Object?>(store);

  Future<Handler> _handler(String store) async {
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
        final m = await _ref(store).record('model').get(db);
        return VectorsHandler(backend, m is String && m.isNotEmpty ? m : null);
      default:
        return OtherHandler(backend, store);
    }
  }

  Future<StoreReport> _store(String store, List<StoreReport> before) async {
    final name = _state(store);
    final saved = answerObject(await backend.call('importState.get', {'store': name}));
    if (saved?['done'] == true) return StoreReport.alreadyDone(store);

    final ref = _ref(store);
    final keys = [...await ref.findKeys(db)]..sort(_compareKeys);
    final handler = await _handler(store);
    await handler.begin();

    // Where the last run stopped: the first key after the one saved.
    var from = 0;
    final lastKey = saved?['lastKey'];
    if (lastKey is String) {
      final at = _unplace(lastKey);
      from = keys.indexWhere((k) => _compareKeys(k, at) > 0);
      if (from < 0) from = keys.length;
    }

    var sinceSave = 0;
    var bytes = 0;
    Object? last;
    Future<void> save() async {
      await handler.flush();
      // Nothing moved since the place was last saved: it says it already.
      if (last == null || sinceSave == 0) return;
      await backend.call('importState.set', {
        'store': name,
        'lastKey': _place(last),
        'done': false,
      });
      sinceSave = 0;
      bytes = 0;
    }

    for (var i = from; i < keys.length; i++) {
      final item = handler.plan(keys[i], await ref.record(keys[i]).get(db));
      await item.apply();
      last = keys[i];
      sinceSave++;
      bytes += item.bytes;
      options.onProgress?.call(MigrationProgress(store, i - from + 1, keys.length - from));
      if (sinceSave >= options.checkpointRecords || bytes >= options.checkpointBytes) {
        await save();
      }
    }
    await save();

    // The check: every record planned again, read back, compared.
    var report = await _reconcile(store, ref, keys, handler);
    if (!report.$1.reconciled) {
      for (final i in report.$2) {
        await handler.plan(keys[i], await ref.record(keys[i]).get(db)).apply();
      }
      await handler.flush();
      report = await _reconcile(store, ref, keys, handler);
      if (!report.$1.reconciled) {
        throw MigrationMismatch(MigrationReport([...before, report.$1]));
      }
    }
    await backend.call('importState.set', {
      'store': name,
      'lastKey': keys.isEmpty ? null : _place(keys.last),
      'done': true,
    });
    return report.$1;
  }

  /// Plan every record, read it back, compare. Returns the report of the store and the indexes of
  /// the records that did not read back as planned.
  Future<(StoreReport, List<int>)> _reconcile(
    String store,
    StoreRef<Object, Object?> ref,
    List<Object> keys,
    Handler handler,
  ) async {
    await handler.prepareVerify();
    final source = Tally();
    final target = Tally();
    final bad = <int>[];
    var migrated = 0, carried = 0, kept = 0;
    final notes = <String>{};
    var moreNotes = 0;
    for (var i = 0; i < keys.length; i++) {
      final item = handler.plan(keys[i], await ref.record(keys[i]).get(db));
      for (final n in item.notes) {
        if (notes.length < 20) {
          notes.add(n);
        } else if (!notes.contains(n)) {
          moreNotes++;
        }
      }
      switch (item.where) {
        case Where.kept:
          kept++;
          continue;
        case Where.migrated:
          migrated++;
        case Where.carried:
          carried++;
      }
      final planned = item.digest;
      source.addDigest(planned);
      final back = await item.read();
      if (back != null && back == planned) {
        target.addDigest(back);
      } else {
        bad.add(i);
      }
    }
    if (moreNotes > 0) notes.add('... and $moreNotes more notes');
    return (
      StoreReport(
        store: store,
        outcome: StoreOutcome.migrated,
        records: keys.length,
        migrated: migrated,
        carried: carried,
        kept: kept,
        sourceCount: source.count,
        targetCount: target.count,
        sourceHash: source.hash,
        targetHash: target.hash,
        notes: notes.toList(),
      ),
      bad,
    );
  }
}
