// What the migration keeps in the new store besides the data: where each store got to (the
// contract's `importState`), the snapshot of the rows it wrote (so a row whose old record is gone
// can be removed), and the record that says the whole migration is complete - with what the old
// database was at that moment, so a later change to it is told, never moved over the new store.

import 'dart:convert';
import 'dart:math';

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
  const StoreMeta(this.fingerprint, this.chunks, this.groups);

  /// The fingerprint of the old store the rows were planned from.
  final String fingerprint;

  /// How many chunks of the snapshot there are.
  final int chunks;

  /// The ports (and namespaces) the old store's records went to, as `Target.group` says: what the
  /// migration looks at for rows no old record stands behind, even when the old store has lost
  /// every record of one of them since.
  final List<String> groups;
}

Future<StoreMeta?> readMeta(StorageBackend backend, String source, String store) async {
  final row = answerObject(
    await backend.call('kv.get', {'ns': stateNamespace, 'key': _key(source, store, 'meta')}),
  );
  final json = row?['json'];
  if (json is Map && json['fingerprint'] is String && json['chunks'] is int) {
    return StoreMeta(json['fingerprint'] as String, json['chunks'] as int, [
      for (final g in json['groups'] as List? ?? const [])
        if (g is String) g,
    ]);
  }
  return null;
}

/// The rows the snapshot names, as encoded [Target]s.
Future<Set<String>> readSnapshot(
  StorageBackend backend,
  String source,
  String store,
  StoreMeta meta,
) async {
  final out = <String>{};
  for (var n = 0; n < meta.chunks; n++) {
    final row = answerObject(
      await backend.call('kv.get', {'ns': stateNamespace, 'key': _key(source, store, '$n')}),
    );
    final json = row?['json'];
    if (json is Map && json['targets'] is List) {
      for (final t in json['targets'] as List) {
        if (t is String) out.add(t);
      }
    }
  }
  return out;
}

const _chunk = 300;

/// Write the snapshot [targets] of [store] and, last, the meta that says it is whole.
Future<void> writeSnapshot(
  StorageBackend backend,
  String source,
  String store,
  Set<String> targets, {
  required String fingerprint,
  required List<String> groups,
  required int previousChunks,
}) async {
  final list = targets.toList()..sort();
  final chunks = (list.length + _chunk - 1) ~/ _chunk;
  for (var n = 0; n < chunks; n++) {
    await backend.call('kv.put', {
      'ns': stateNamespace,
      'key': _key(source, store, '$n'),
      'json': {'targets': list.sublist(n * _chunk, min((n + 1) * _chunk, list.length))},
    });
  }
  for (var n = chunks; n < previousChunks; n++) {
    await backend.call('kv.delete', {'ns': stateNamespace, 'key': _key(source, store, '$n')});
  }
  await backend.call('kv.put', {
    'ns': stateNamespace,
    'key': _key(source, store, 'meta'),
    'json': {'fingerprint': fingerprint, 'chunks': chunks, 'groups': groups},
  });
}

// ---------------------------------------------------------------------------------------------
// complete

/// What the `@complete` place says of the old database when the migration was completed.
class Completed {
  const Completed({this.fingerprint, this.size, this.modified, this.none = false});

  /// There was no old database to move: the host said so (`markMigrationComplete`).
  final bool none;

  /// The old database's fingerprint, and the size and time of its file.
  final String? fingerprint;
  final int? size;
  final int? modified;

  String encode() => jsonEncode({
    'v': 1,
    'none': ?(none ? true : null),
    'fingerprint': ?fingerprint,
    'size': ?size,
    'modified': ?modified,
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
  Map<String, String> storeNames = const {},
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
    final why = await legacyChangeNote(db, done, storeNames);
    return MigrationStatus(complete: true, legacyChanged: why != null, note: why);
  } finally {
    await db.close();
  }
}

/// Why [db] is not the old database that was moved (null: it is). [names]: see
/// [legacyStores].
Future<String?> legacyChangeNote(Database db, Completed done, Map<String, String> names) async {
  if (done.none) {
    return getNonEmptyStoreNames(db).isEmpty
        ? null
        : 'the migration was marked complete with no old database to move, and now there is one '
              'with records: they were not moved';
  }
  final was = done.fingerprint;
  if (was == null) return null;
  return await legacyFingerprint(db, names) == was
      ? null
      : 'the old database changed after the migration was completed: what it holds now was not '
            'moved (the new store is the truth since then)';
}
