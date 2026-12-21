// What the migration keeps in the new store besides the data: where each store got to (the
// contract's `importState`), the snapshot of the rows it wrote (so a row whose old record is gone
// can be removed - and no row else: the ports are shared with the app and with the migration of
// another old database, whose rows are not this one's to remove), the store names it began with,
// and the record that says the whole migration is complete - with what the old database was at
// that moment, so a later change to it is told, never moved over the new store.
//
// Everything here is kept under one name, [migrationName]: the migration moves ONE old database (the
// app has one). More would need a rule for rows of the same id, which the ports hold once.

import 'dart:convert';

import 'package:dudko_agent_store/ports.dart';
import 'package:sembast/sembast.dart' show Database;
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import '../port_util.dart';
import 'fingerprint.dart';
import 'item.dart' show Target;
import 'legacy_open.dart';
import 'start_move.dart';
import 'targets.dart';

/// The `kv` namespace of the snapshots. No namespace of a carried store is this one (those are
/// `sembast.<store>`, with a dot).
const stateNamespace = 'sembast~migration';

/// What the migration's places (`importState`: `sembast:<store>`), snapshots and names are kept
/// under.
const migrationName = 'sembast';

String _key(String store, String what) => legacyId('$migrationName/$store/$what');

/// What the migration knew of one old store when it began the run its place belongs to.
class StoreMeta {
  const StoreMeta(this.fingerprint, this.chunks, this.slot);

  /// The fingerprint of the old store the rows were planned from.
  final String fingerprint;

  /// How many chunks of the snapshot there are, and in which of the two slots they are kept (a new
  /// snapshot is written to the other slot, and only then does the meta point to it: a run that
  /// dies in the middle of writing one leaves the last whole snapshot as it was).
  final int chunks;
  final int slot;
}

Future<StoreMeta?> readMeta(StorageBackend backend, String store) async {
  final row = answerObject(
    await backend.call('kv.get', {'ns': stateNamespace, 'key': _key(store, 'meta')}),
  );
  final json = row?['json'];
  return json is Map ? _metaOf(json) : null;
}

StoreMeta? _metaOf(Map<Object?, Object?> json) {
  if (json['fingerprint'] is String && json['chunks'] is int) {
    return StoreMeta(
      json['fingerprint'] as String,
      json['chunks'] as int,
      json['slot'] == 1 ? 1 : 0,
    );
  }
  return null;
}

/// The rows the snapshot names, as encoded [Target]s, a chunk at a time (so that a large store's
/// snapshot is never held whole).
Future<void> forEachSnapshotChunk(
  StorageBackend backend,
  String store,
  StoreMeta meta,
  Future<void> Function(List<String> chunk) each,
) async {
  for (var n = 0; n < meta.chunks; n++) {
    final row = answerObject(
      await backend.call('kv.get', {'ns': stateNamespace, 'key': _key(store, '${meta.slot}:$n')}),
    );
    final json = row?['json'];
    if (json is Map && json['targets'] is List) {
      await each([
        for (final t in json['targets'] as List)
          if (t is String) t,
      ]);
    }
  }
}

const _chunk = 300;

/// Write the snapshot [targets] of [store] - every row its records make, in the order they come -
/// and, last, the meta that says it is whole. [previous] is the meta of the snapshot it replaces.
Future<void> writeSnapshot(
  StorageBackend backend,
  String store,
  Iterable<String> targets, {
  required String fingerprint,
  required StoreMeta? previous,
}) async {
  final slot = previous == null ? 0 : 1 - previous.slot;
  var chunks = 0;
  var page = <String>[];
  Future<void> put() async {
    await backend.call('kv.put', {
      'ns': stateNamespace,
      'key': _key(store, '$slot:${chunks++}'),
      'json': {'kind': 'chunk', 'targets': page},
    });
    page = [];
  }

  for (final t in targets) {
    page.add(t);
    if (page.length >= _chunk) await put();
  }
  if (page.isNotEmpty) await put();
  await backend.call('kv.put', {
    'ns': stateNamespace,
    'key': _key(store, 'meta'),
    'json': {
      'kind': 'meta',
      'store': store,
      'fingerprint': fingerprint,
      'chunks': chunks,
      'slot': slot,
    },
  });
  // The snapshot that was replaced is not needed any more.
  for (var n = 0; n < (previous?.chunks ?? 0); n++) {
    await backend.call('kv.delete', {
      'ns': stateNamespace,
      'key': _key(store, '${previous!.slot}:$n'),
    });
  }
}

// ---------------------------------------------------------------------------------------------
// the store names (`fingerprint.dart` says what they are)

Future<Map<String, String>?> readNames(StorageBackend backend) async {
  final row = answerObject(
    await backend.call('kv.get', {'ns': stateNamespace, 'key': _key('@names', 'names')}),
  );
  final json = row?['json'];
  final names = json is Map ? json['names'] : null;
  if (names is! Map) return null;
  return {
    for (final e in names.entries)
      if (e.key is String && e.value is String) e.key as String: e.value as String,
  };
}

Future<void> writeNames(StorageBackend backend, Map<String, String> names) async {
  await backend.call('kv.put', {
    'ns': stateNamespace,
    'key': _key('@names', 'names'),
    'json': {'kind': 'names', 'names': names},
  });
}

/// Start the migration over, before it is complete: forget the store names it was begun with, where
/// each store got to and what the old stores were, and take away the rows it wrote (those, named
/// by its snapshots, and no other). The next [migrateFromSembast] is a first one - for a host that
/// began it with a wrong `MigrationOptions.storeNames`: what that mapping made (chats carried as
/// `sembast.<name>`, say) is gone, and the new mapping is planned afresh.
///
/// Throws a [StateError] once the migration is complete: what it moved is the new store's by then.
/// Not while a migration runs (call it where the host calls the migration, before it).
///
/// A call that is cut short can be made again, and a migration that goes on instead of it finds each
/// store as it is: a store is first made one that is moved again, its rows removed after.
Future<void> resetMigration(StorageBackend backend) async {
  if (await isMigrationComplete(backend)) {
    throw StateError(
      'the migration is complete: what it moved is the new store\'s now, and is not started over',
    );
  }
  // The stores that have a snapshot, as the state itself says (a store is named in its own meta).
  final metas = <String, StoreMeta>{};
  await forEachPage(backend, 'kv.list', (page) {
    for (final row in page) {
      final json = row['json'];
      if (json is Map && json['kind'] == 'meta' && json['store'] is String) {
        final meta = _metaOf(json);
        if (meta != null) metas[json['store'] as String] = meta;
      }
    }
  }, {'ns': stateNamespace});
  for (final MapEntry(key: store, value: meta) in metas.entries) {
    // First forget where this store got to and what the old store was: a run that goes on from
    // here (and does not finish the reset) moves it again, and removes by the snapshot it finds.
    await backend.call('importState.set', {
      'store': '$migrationName:$store',
      'lastKey': null,
      'done': false,
    });
    await backend.call('kv.put', {
      'ns': stateNamespace,
      'key': _key(store, 'meta'),
      'json': {
        'kind': 'meta',
        'store': store,
        'fingerprint': '',
        'chunks': meta.chunks,
        'slot': meta.slot,
      },
    });
    // Then the rows the snapshot names, and the snapshot.
    final vectors = <String>{};
    await forEachSnapshotChunk(backend, store, meta, (chunk) async {
      for (final encoded in chunk) {
        final t = Target.decode(encoded);
        if (t.kind == 'vectors') {
          vectors.add(t.a);
        } else {
          await removeTarget(backend, t);
        }
      }
    });
    if (vectors.isNotEmpty) await removeVectors(backend, vectors);
    for (var n = 0; n < meta.chunks; n++) {
      await backend.call('kv.delete', {
        'ns': stateNamespace,
        'key': _key(store, '${meta.slot}:$n'),
      });
    }
    await backend.call('kv.delete', {'ns': stateNamespace, 'key': _key(store, 'meta')});
  }
  await backend.call('kv.delete', {'ns': stateNamespace, 'key': _key('@names', 'names')});
}

// ---------------------------------------------------------------------------------------------
// complete

/// What the `@complete` place says of the old database when the migration was completed.
class Completed {
  const Completed({this.fingerprint, this.size, this.modified, this.names, this.none = false});

  /// There was no old database to move: the host said so (`markMigrationComplete`).
  final bool none;

  /// The old database's fingerprint, and the size and time of its file - the size and time only
  /// when the file was the same from the moment it was opened to the moment the migration was
  /// completed (otherwise null: the content is what is compared, always).
  final String? fingerprint;
  final int? size;
  final int? modified;

  /// The store names the migration was made with (`resolveStoreNames`): what the fingerprint is of.
  final Map<String, String>? names;

  String encode() => jsonEncode({
    'v': 1,
    'none': ?(none ? true : null),
    'fingerprint': ?fingerprint,
    'size': ?size,
    'modified': ?modified,
    'names': ?names,
  });

  static Completed? decode(Object? lastKey) {
    if (lastKey is! String) return const Completed();
    try {
      final j = jsonDecode(lastKey);
      if (j is! Map) return const Completed();
      return Completed(
        none: j['none'] == true,
        fingerprint: j['fingerprint'] as String?,
        size: j['size'] as int?,
        modified: j['modified'] as int?,
        names: j['names'] is Map
            ? {
                for (final e in (j['names'] as Map).entries)
                  if (e.key is String && e.value is String) e.key as String: e.value as String,
              }
            : null,
      );
    } on FormatException {
      return const Completed();
    }
  }
}

Future<Completed?> readCompleted(StorageBackend backend) async {
  final s = answerObject(
    await backend.call('importState.get', {'store': '$migrationName:@complete'}),
  );
  if (s == null || s['done'] != true) return null;
  return Completed.decode(s['lastKey']);
}

Future<void> writeCompleted(StorageBackend backend, Completed c) async {
  await backend.call('importState.set', {
    'store': '$migrationName:@complete',
    'lastKey': c.encode(),
    'done': true,
  });
}

/// Whether the migration ran to the end: every store moved and checked - or the host
/// said there was nothing to move. A cheap question (one read of the new store; the old database
/// is not opened) for the host's start-up.
Future<bool> isMigrationComplete(StorageBackend backend) async =>
    await readCompleted(backend) != null;

/// Say that there is nothing to move - a fresh install, or no old database on the device - so that
/// the host has one flag to gate on (`isMigrationComplete`). Writes nothing when the migration is
/// complete already. If an old database turns up afterwards, [migrationStatus] and
/// [migrateFromSembast] report it (`legacyChanged`): it is never moved over what the new store
/// holds by then. Returns whether it wrote the marker.
Future<bool> markMigrationComplete(StorageBackend backend) async {
  if (await isMigrationComplete(backend)) return false;
  await writeCompleted(backend, const Completed(none: true));
  return true;
}

/// Where the migration of an old database is.
class MigrationStatus {
  const MigrationStatus({required this.complete, this.legacyChanged = false, this.note});

  /// Complete (see [isMigrationComplete]).
  final bool complete;

  /// Complete, and the old database is not what was moved (written to since, or there was none and
  /// now there is one). Nothing is moved over the new store because of it: the host tells the
  /// person, or ignores it.
  final bool legacyChanged;
  final String? note;

  @override
  String toString() =>
      'MigrationStatus(complete: $complete, legacyChanged: $legacyChanged'
      '${note == null ? '' : ', $note'})';
}

/// [isMigrationComplete], and - given the path of the old database - whether that database is the
/// one that was moved. The file's size and time are looked at first (no database opened when they
/// are as they were); when they are not, the database is opened read only and its content
/// compared, so a file only touched or compacted is not a change.
///
/// In a browser there is no file to take a size and time of, and the open is a version bump that
/// waits for other windows: the look is [startMove] (the move's lock, then the look, then the open),
/// and [lockTimeout] is how long it waits for the lock (a [TimeoutException] after it; null waits).
/// A look that cannot be finished is an error, never "there is no old database".
Future<MigrationStatus> migrationStatus(
  StorageBackend backend, {
  String? legacyPath,
  Duration? lockTimeout,
}) async {
  final done = await readCompleted(backend);
  if (done == null) return const MigrationStatus(complete: false);
  if (legacyPath == null) return const MigrationStatus(complete: true);
  if (legacyLookNeedsLock) {
    final start = await startMove(legacyPath, lockTimeout: lockTimeout);
    try {
      final db = start.database;
      if (db == null) {
        return MigrationStatus(
          complete: true,
          note: done.none ? null : 'there is no old database any more',
        );
      }
      final why = await legacyChangeNote(db, done);
      return MigrationStatus(complete: true, legacyChanged: why != null, note: why);
    } finally {
      await start.release();
    }
  }
  final stat = await legacyStat(legacyPath);
  if (stat == null && !await legacyExists(legacyPath)) {
    return MigrationStatus(
      complete: true,
      note: done.none ? null : 'there is no old database any more',
    );
  }
  if (stat != null && !done.none && stat.size == done.size && stat.modified == done.modified) {
    return const MigrationStatus(complete: true);
  }
  final db = await openLegacyDatabase(legacyPath);
  try {
    final why = await legacyChangeNote(db, done);
    return MigrationStatus(complete: true, legacyChanged: why != null, note: why);
  } finally {
    await db.close();
  }
}

/// Why [db] is not the old database that was moved (null: it is). The store names are the ones
/// the migration was made with (`Completed.names`), not the ones the caller has now.
Future<String?> legacyChangeNote(Database db, Completed done) async {
  if (done.none) {
    return getNonEmptyStoreNames(db).isEmpty
        ? null
        : 'the migration was marked complete with no old database to move, and now there is one '
              'with records: they were not moved';
  }
  final was = done.fingerprint;
  if (was == null) return null;
  const changed =
      'the old database changed after the migration was completed: what it holds now was not '
      'moved (the new store is the truth since then)';
  try {
    return await legacyFingerprint(db, done.names ?? const {}) == was ? null : changed;
  } on ArgumentError {
    // A store the migration's names do not account for has appeared: the database is not it.
    return changed;
  }
}
