// What the old database holds, as a number: for each store the count of its records and the sum of
// the digests of what is in them (key and value as they are, not as the migration plans them), and
// from those one for the whole database. It tells whether the old database is the one that was
// moved - the check of a store that is done, and of a migration that is complete.

import 'package:sembast/sembast.dart';
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import 'canonical.dart';
import 'handlers.dart';

/// The sembast store behind the name [store] (the main store is `_main`).
StoreRef<Object, Object?> legacyRef(String actual) =>
    actual == Legacy.main ? StoreRef<Object, Object?>.main() : StoreRef<Object, Object?>(actual);

/// Check a `storeNames` mapping (canonical name -> name in the database): only the stores the
/// migration knows can be renamed, the main store has one name only, and no two may be one store.
void checkStoreNames(Map<String, String> names) {
  for (final e in names.entries) {
    if (!Legacy.known.contains(e.key)) {
      throw ArgumentError.value(
        e.key,
        'storeNames',
        'not a store the migration knows (${Legacy.known.join(', ')})',
      );
    }
    if (e.value.isEmpty) throw ArgumentError.value(e.value, 'storeNames', 'a store has a name');
    if (e.key == Legacy.main && e.value != Legacy.main) {
      throw ArgumentError.value(e.value, 'storeNames', 'the main store has no other name');
    }
  }
  final seen = <String, String>{};
  for (final k in Legacy.known) {
    final actual = names[k] ?? k;
    final other = seen[actual];
    if (other != null) {
      throw ArgumentError.value(
        actual,
        'storeNames',
        '"$other" and "$k" would be the same store of the database',
      );
    }
    seen[actual] = k;
  }
}

/// The old stores the migration moves, in the order it moves them: the ones it knows (named as the
/// database has them, per [names]: canonical name to the name in the database), then every other
/// store with records, by name. Each is `(canonical name, name in the database)`. An "other" store
/// that is named like one the migration knows (which [names] moved away from that name) would
/// share its place: that is refused.
List<(String, String)> legacyStores(Database db, Map<String, String> names) {
  checkStoreNames(names);
  final actual = {for (final k in Legacy.known) k: names[k] ?? k};
  final taken = actual.values.toSet();
  final others = [
    for (final n in getNonEmptyStoreNames(db))
      if (!taken.contains(n)) n,
  ]..sort();
  for (final n in others) {
    if (Legacy.known.contains(n)) {
      throw ArgumentError.value(
        n,
        'storeNames',
        'the database has a store "$n" that storeNames did not map to a place of its own: '
            'it would be moved as the "$n" store of the app',
      );
    }
  }
  return [for (final k in Legacy.known) (k, actual[k]!), for (final n in others) (n, n)];
}

/// The stores of a migration that is complete, by name, for its report: nothing is checked (a
/// complete migration is not asked about the names of this call), and [names] are the ones it was
/// made with (null: none were kept - the host said there was nothing to move).
List<String> storesToReport(Database db, Map<String, String>? names) {
  final taken = (names ?? const <String, String>{}).values.toSet();
  final others = [
    for (final n in getNonEmptyStoreNames(db))
      if (!taken.contains(n) && !Legacy.known.contains(n)) n,
  ]..sort();
  return [...Legacy.known, ...others];
}

/// The store names a migration is made with, as every old store has one (the mapping of
/// `MigrationOptions.storeNames` with the stores it leaves alone named as themselves).
Map<String, String> resolveStoreNames(Map<String, String> names) => {
  for (final k in Legacy.known) k: names[k] ?? k,
};

/// The mapping as a person reads it: only what is not the store's own name.
String describeStoreNames(Map<String, String> resolved) {
  final changed = [
    for (final e in resolved.entries)
      if (e.key != e.value) '${e.key}: ${e.value}',
  ];
  return changed.isEmpty ? '{} (every store by its own name)' : '{${changed.join(', ')}}';
}

/// Whether two resolved store-name mappings (`resolveStoreNames`) are the same.
bool sameNames(Map<String, String> a, Map<String, String> b) =>
    a.length == b.length && a.entries.every((e) => b[e.key] == e.value);

/// A store's fingerprint: its record count and the hash of its records, `count:hash`.
Future<String> storeFingerprint(Database db, StoreRef<Object, Object?> ref) async {
  final tally = Tally();
  for (final key in await ref.findKeys(db)) {
    tally.addDigest(sourceDigest(key, await ref.record(key).get(db)));
  }
  return '$tally';
}

/// The fingerprint of the whole database, from each store's ([parts]: canonical name to its
/// `count:hash`).
String combineFingerprints(Map<String, String> parts) {
  final names = parts.keys.toList()..sort();
  return digestOf([for (final n in names) '$n=${parts[n]}']).toRadixString(16);
}

/// The fingerprint of the whole old database, read now.
Future<String> legacyFingerprint(Database db, Map<String, String> names) async =>
    combineFingerprints({
      for (final (store, actual) in legacyStores(db, names))
        store: await storeFingerprint(db, legacyRef(actual)),
    });
