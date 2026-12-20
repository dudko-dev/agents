// What a migration tells its host: per old store, how many records it had, where each went, and
// whether the new store reads back what the old one held.

/// How one old store ended up.
enum StoreOutcome {
  /// Moved (now, or finished now after an earlier run was cut short) and checked.
  migrated,

  /// An earlier run finished this store: nothing was done.
  alreadyDone,
}

/// The rows of one port (a `kv` or `files` namespace is a port of its own here) the old store's
/// records should have made, and the rows the new store lists there - counted apart from what the
/// records read back as, so a row that is missing shows.
class RowCount {
  const RowCount(this.expected, this.found, {this.others = 0});

  /// The rows the old store's records make.
  final int expected;

  /// Of those, the rows the port lists.
  final int found;

  /// The rows the port lists that the records do not make: the app's own, or those of another old
  /// database's migration. Told, never touched, and no failure of this migration.
  final int others;

  Map<String, Object?> toJson() => {'expected': expected, 'found': found, 'others': others};

  @override
  String toString() => '$found of $expected${others == 0 ? '' : ' (+$others of others)'}';
}

/// One old sembast store, as the migration left it.
class StoreReport {
  const StoreReport({
    required this.store,
    required this.outcome,
    this.records = 0,
    this.migrated = 0,
    this.carried = 0,
    this.kept = 0,
    this.sourceCount = 0,
    this.targetCount = 0,
    this.sourceHash = '',
    this.targetHash = '',
    this.rewritten = 0,
    this.removed = 0,
    this.rows = const {},
    this.notes = const [],
  });

  /// A store an earlier run finished (what that run counted is not known any more).
  const StoreReport.alreadyDone(this.store, {this.notes = const []})
    : outcome = StoreOutcome.alreadyDone,
      records = 0,
      migrated = 0,
      carried = 0,
      kept = 0,
      sourceCount = 0,
      targetCount = 0,
      sourceHash = '',
      targetHash = '',
      rewritten = 0,
      removed = 0,
      rows = const {};

  /// The old store's name (`chats`, `memory`, `files`, ...; `_main` for sembast's main store).
  final String store;
  final StoreOutcome outcome;

  /// Records the old store holds.
  final int records;

  /// Records the ports hold as what they are (a chat as a chat, a file as a file).
  final int migrated;

  /// Records the ports have no place for, held whole in the settings port (`kv`), in the
  /// namespace `sembast.<store>`: nothing is dropped.
  final int carried;

  /// Records left in the old database only, each with a note (`notes`).
  final int kept;

  /// Records the check compared: those migrated and carried, as the old store holds them and as
  /// the new one reads them back (a record that is not there, or differs, is not counted on the
  /// new side).
  final int sourceCount;
  final int targetCount;

  /// The hash of what the check compared on each side (a sum of per-record digests, so the order
  /// does not matter): equal when, and only when, every record reads back as it was.
  final String sourceHash;
  final String targetHash;

  /// Records the check found written wrong or not at all, and wrote again. A run that is cut
  /// short and goes on, or goes on its own way, has none: what it wrote and what it saved
  /// agree - so this is not zero only when something the migration wrote was lost.
  final int rewritten;

  /// Rows of the new store that were removed: what an earlier run of this migration wrote for a
  /// record the old database has lost since. Never a row the migration did not write.
  final int removed;

  /// The rows the new store lists, port by port (and namespace by namespace), against the rows the
  /// old store's records should have made. Only for the ports that can be listed. Rows of others
  /// ([RowCount.others]) are told in the notes, and are no mismatch.
  final Map<String, RowCount> rows;

  /// What the migration did that a person would want told: a record carried or kept, a message
  /// given an id, an id made different.
  final List<String> notes;

  /// Every record that was moved reads back equal.
  bool get reconciled =>
      outcome == StoreOutcome.alreadyDone ||
      (sourceCount == targetCount &&
          sourceHash == targetHash &&
          sourceCount == migrated + carried &&
          rows.values.every((r) => r.expected == r.found));

  Map<String, Object?> toJson() => {
    'store': store,
    'outcome': outcome.name,
    'records': records,
    'migrated': migrated,
    'carried': carried,
    'kept': kept,
    'sourceCount': sourceCount,
    'targetCount': targetCount,
    'sourceHash': sourceHash,
    'targetHash': targetHash,
    'rewritten': rewritten,
    'removed': removed,
    'rows': {for (final e in rows.entries) e.key: e.value.toJson()},
    'notes': notes,
  };

  @override
  String toString() =>
      '$store: ${outcome.name}, $records records ($migrated migrated, $carried carried, '
      '$kept kept), ${reconciled ? 'reconciled' : 'NOT reconciled'}';
}

/// The whole migration.
class MigrationReport {
  const MigrationReport(this.stores, {this.legacyChanged = false, this.legacyNote});

  /// One entry per old store, in the order they were moved.
  final List<StoreReport> stores;

  /// The migration had been completed, and the old database is not what it moved (written to
  /// since, or one appeared where there was none): **nothing was moved** - the new store is the
  /// truth since it was completed - and the host decides what to tell the person.
  final bool legacyChanged;
  final String? legacyNote;

  /// Every store is moved and reads back equal.
  bool get ok => stores.every((s) => s.reconciled);

  /// Every note of every store, `store: note`.
  List<String> get notes => [
    for (final s in stores)
      for (final n in s.notes) '${s.store}: $n',
    ?legacyNote,
  ];

  /// This store's report, or null (the old database has no such store).
  StoreReport? operator [](String store) {
    for (final s in stores) {
      if (s.store == store) return s;
    }
    return null;
  }

  Map<String, Object?> toJson() => {
    'ok': ok,
    'legacyChanged': legacyChanged,
    'legacyNote': legacyNote,
    'stores': [for (final s in stores) s.toJson()],
  };

  @override
  String toString() => stores.join('\n');
}

/// A store whose records do not read back as they were, after the migration wrote them again
/// once: the store is NOT marked done (the next start checks it again), and the old database is
/// untouched. [report] says which store.
class MigrationMismatch implements Exception {
  MigrationMismatch(this.report);

  final MigrationReport report;

  @override
  String toString() =>
      'MigrationMismatch: the new store does not read back what the old one '
      'held:\n$report';
}
