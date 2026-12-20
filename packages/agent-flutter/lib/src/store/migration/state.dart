// What the migration keeps in the new store besides the data: where each store got to (the
// contract's `importState`), the snapshot of the rows it wrote (so a row whose old record is gone
// can be removed - and no row else: the ports are shared with the app and with the migration of
// another old database, whose rows are not this one's to remove), the store names it began with,
// and the record that says the whole migration is complete - with what the old database was at
// that moment, so a later change to it is told, never moved over the new store.
//
// Everything here is kept per SOURCE (`MigrationOptions.source`): the places, the snapshots, the
// names and the complete mark of one old database are not the ones of another.

import 'dart:convert';

import 'package:dudko_agent_store/ports.dart';
import 'package:sembast/sembast.dart' show Database;
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import '../port_util.dart';
import 'fingerprint.dart';
import 'legacy_open.dart';

/// The `kv` namespace of the snapshots. No namespace of a carried store is this one (those are
/// `sembast.<store>`, with a dot).
const stateNamespace = 'sembast~migration';

String _key(String source, String store, String what) => legacyId('$source/$store/$what');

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

Future<StoreMeta?> readMeta(StorageBackend backend, String source, String store) async {
  final row = answerObject(
    await backend.call('kv.get', {'ns': stateNamespace, 'key': _key(source, store, 'meta')}),
  );
  final json = row?['json'];
  if (json is Map && json['fingerprint'] is String && json['chunks'] is int) {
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
  String source,
  String store,
  StoreMeta meta,
  Future<void> Function(List<String> chunk) each,
) async {
  for (var n = 0; n < meta.chunks; n++) {
    final row = answerObject(
      await backend.call('kv.get', {
        'ns': stateNamespace,
        'key': _key(source, store, '${meta.slot}:$n'),
      }),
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
  String source,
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
      'key': _key(source, store, '$slot:${chunks++}'),
      'json': {'targets': page},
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
    'key': _key(source, store, 'meta'),
    'json': {'fingerprint': fingerprint, 'chunks': chunks, 'slot': slot},
  });
  // The snapshot that was replaced is not needed any more.
  for (var n = 0; n < (previous?.chunks ?? 0); n++) {
    await backend.call('kv.delete', {
      'ns': stateNamespace,
      'key': _key(source, store, '${previous!.slot}:$n'),
    });
  }
}

// ---------------------------------------------------------------------------------------------
// the store names (`fingerprint.dart` says what they are)

Future<Map<String, String>?> readNames(StorageBackend backend, String source) async {
  final row = answerObject(
    await backend.call('kv.get', {'ns': stateNamespace, 'key': _key(source, '@names', 'names')}),
  );
  final json = row?['json'];
  if (json is! Map) return null;
  return {
    for (final e in json.entries)
      if (e.key is String && e.value is String) e.key as String: e.value as String,
  };
}

Future<void> writeNames(StorageBackend backend, String source, Map<String, String> names) async {
  await backend.call('kv.put', {
    'ns': stateNamespace,
    'key': _key(source, '@names', 'names'),
    'json': names,
  });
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

Future<Completed?> readCompleted(StorageBackend backend, String source) async {
  final s = answerObject(await backend.call('importState.get', {'store': '$source:@complete'}));
  if (s == null || s['done'] != true) return null;
  return Completed.decode(s['lastKey']);
}

Future<void> writeCompleted(StorageBackend backend, String source, Completed c) async {
  await backend.call('importState.set', {
    'store': '$source:@complete',
    'lastKey': c.encode(),
    'done': true,
  });
}

/// Whether the migration of [source] ran to the end: every store moved and checked - or the host
/// said there was nothing to move. A cheap question (one read of the new store; the old database
/// is not opened) for the host's start-up.
Future<bool> isMigrationComplete(StorageBackend backend, {String source = 'sembast'}) async =>
    await readCompleted(backend, source) != null;

/// Say that there is nothing to move - a fresh install, or no old database on the device - so that
/// the host has one flag to gate on (`isMigrationComplete`). Writes nothing when the migration is
/// complete already. If an old database turns up afterwards, [migrationStatus] and
/// [migrateFromSembast] report it (`legacyChanged`): it is never moved over what the new store
/// holds by then. Returns whether it wrote the marker.
Future<bool> markMigrationComplete(StorageBackend backend, {String source = 'sembast'}) async {
  if (await isMigrationComplete(backend, source: source)) return false;
  await writeCompleted(backend, source, const Completed(none: true));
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
Future<MigrationStatus> migrationStatus(
  StorageBackend backend, {
  String? legacyPath,
  String source = 'sembast',
}) async {
  final done = await readCompleted(backend, source);
  if (done == null) return const MigrationStatus(complete: false);
  if (legacyPath == null) return const MigrationStatus(complete: true);
  final stat = await legacyStat(legacyPath);
  if (stat == null) {
    return MigrationStatus(
      complete: true,
      note: done.none ? null : 'there is no old database any more',
    );
  }
  if (!done.none && stat.size == done.size && stat.modified == done.modified) {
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
