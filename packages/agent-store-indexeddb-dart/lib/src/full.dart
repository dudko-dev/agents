// A delete on a full store (spec README "A delete on a full store").
//
// A browser at its quota refuses every transaction that puts something and takes one that only
// removes. A refused delete is therefore made again as a transaction that removes only
// (core.dart): the rows go, and what would have been written is kept back. The tombstones of it are
// MARKS - keys and times, nothing of what was deleted - held in localStorage, which has a quota of
// its own, from before that transaction commits until they are rows of the store. The entries are
// the same as those of the JS package (`agent-store-indexeddb`, `src/full.ts`).
//
// Beside the marks, localStorage holds what deletes released and did not take: which bytes, and
// when. A write refused for lack of room takes them first (core.dart).
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:math';

import 'package:dudko_agent_store/ports.dart';
import 'package:web/web.dart';

import 'tables.dart';
import 'tombstone.dart';

/// A tombstone that is not written yet.
final class Mark {
  const Mark(this.table, this.row, {required this.stamp});

  final String table;

  /// The tombstone, blank.
  final Row row;

  /// It was made by the delete that is kept back: it gets its change number when it is written.
  final bool stamp;
}

/// What a transaction that only removes did not write.
final class Kept {
  final List<Mark> marks = [];

  /// The chat headers a message delete moves on, and the blobs whose grace it renews. They are
  /// writes to rows that are there, so they are written by the call itself or not at all: a mark
  /// never touches a live row.
  final List<Row> headers = [];
  final List<Row> touches = [];
}

/// The owners' change counters at a delete: a database that counts less is another one.
typedef Counters = List<(String, int)>;

/// The marks of one delete, as they are held.
typedef Held = ({String key, Counters counters, List<Mark> marks});

/// A blob a delete released and did not take: [put] is its last touch before the release (nobody
/// had put it later than that), [at] the touch of the release (a later one says it was used again).
typedef Release = ({String owner, String sha256, int put, int at});

/// The releases of one delete, as they are held.
typedef Released = ({String key, List<Release> releases});

String _marksOf(String database) => 'dudko-agent-store:$database:mark:';
String _releasesOf(String database) => 'dudko-agent-store:$database:free:';

/// The page's localStorage, or null: a worker has none, and a browser that refuses storage throws.
Storage? _webStorage() {
  try {
    return globalContext.getProperty<Storage?>('localStorage'.toJS);
  } catch (_) {
    return null;
  }
}

final Random _random = Random();

String _newId() =>
    '${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}-'
    '${_random.nextInt(1 << 30).toRadixString(36)}';

/// The most characters of localStorage one database takes, the marks of all deletes and the lists
/// of released blobs together: the marks of about ten thousand rows. What is left of localStorage
/// is the app's: filled, every write of its settings would throw.
const int _heldRoom = 1000000;

/// Holds the marks of one delete under a key of its own (two tabs that delete at once write two).
/// Answers the key; null where there is nowhere to hold them (no localStorage, no room in it, or
/// past [_heldRoom]).
String? holdMarks(String database, Counters counters, List<Mark> marks) {
  final storage = _webStorage();
  if (storage == null) return null;
  // `[table, primary key, deletedAt, updatedAt, changeSeq (null: not given yet), legacyKey]`.
  final lines = [
    for (final m in marks)
      [
        m.table,
        [for (final column in table(m.table).pk) m.row[column]],
        m.row['deleted_at'],
        m.row['updated_at'],
        if (m.stamp) null else m.row['change_seq'],
        m.row['legacy_key'],
      ],
  ];
  final key = '${_marksOf(database)}${_newId()}';
  final value = jsonEncode({
    'v': 1,
    'database': database,
    'counters': [
      for (final (owner, at) in counters) [owner, at],
    ],
    'lines': lines,
  });
  try {
    final marked = _sizeOf(storage, _keysOf(storage, _marksOf(database)));
    if (marked + key.length + value.length > _heldRoom) return null;
    // A mark keeps a deleted thing deleted; a listed release only brings the collector forward.
    final released = _keysOf(storage, _releasesOf(database));
    void giveWay() {
      for (final k in released) {
        storage.removeItem(k);
      }
    }

    if (marked + _sizeOf(storage, released) + key.length + value.length > _heldRoom) giveWay();
    try {
      storage.setItem(key, value);
    } catch (_) {
      giveWay();
      storage.setItem(key, value);
    }
  } catch (_) {
    return null;
  }
  return key;
}

String _releaseEntry(String database, List<Release> releases) => jsonEncode({
  'v': 1,
  'database': database,
  'releases': [
    for (final r in releases) [r.owner, r.sha256, r.put, r.at],
  ],
});

/// Lists what one delete released, under a key of its own. Where it cannot be listed (no
/// localStorage, no room, past [_heldRoom]) nothing is lost: the bytes wait for the collector, or
/// for a refused write an hour on.
void holdReleases(String database, List<Release> releases) {
  final storage = _webStorage();
  if (storage == null || releases.isEmpty) return;
  final key = '${_releasesOf(database)}${_newId()}';
  final value = _releaseEntry(database, releases);
  try {
    final held = _sizeOf(storage, [
      ..._keysOf(storage, _marksOf(database)),
      ..._keysOf(storage, _releasesOf(database)),
    ]);
    if (held + key.length + value.length <= _heldRoom) storage.setItem(key, value);
  } catch (_) {
    // Not listed.
  }
}

/// The releases under a key, or null where the entry is not one this code can read.
List<Release>? _readReleases(String database, String stored) {
  try {
    final e = jsonDecode(stored);
    if (e is! Map || e['v'] != 1 || e['database'] != database) return null;
    return [
      for (final line in e['releases'] as List)
        if (line case [final String owner, final String sha256, final int put, final int at, ...])
          (owner: owner, sha256: sha256, put: put, at: at)
        else
          throw const FormatException('not a release'),
    ];
  } catch (_) {
    return null;
  }
}

/// What deletes of [database] released, after the lists are pruned: a release is forgotten after a
/// day (the collector takes those bytes then, so what it removed is forgotten too), and an entry
/// this code cannot read is removed. Only localStorage is read. The opening and a `blobs.collect`
/// call it too: a store that never fills up would otherwise keep every entry.
List<Released> heldReleases(String database, int now) {
  final storage = _webStorage();
  if (storage == null) return const [];
  try {
    final out = <Released>[];
    for (final key in _keysOf(storage, _releasesOf(database))) {
      final stored = storage.getItem(key);
      final releases = stored == null ? null : _readReleases(database, stored);
      final kept = [
        for (final r in releases ?? const <Release>[])
          if (now - r.at < blobGraceMs) r,
      ];
      if (kept.isEmpty) {
        storage.removeItem(key);
      } else {
        out.add((key: key, releases: kept));
      }
    }
    return out;
  } catch (_) {
    return const [];
  }
}

/// What is left of the entry under [key]. One that another tab dropped stays dropped.
void keepReleases(String database, String key, List<Release> releases) {
  try {
    final storage = _webStorage();
    if (releases.isEmpty) {
      storage?.removeItem(key);
    } else if (storage?.getItem(key) != null) {
      storage!.setItem(key, _releaseEntry(database, releases));
    }
  } catch (_) {
    // It stays; applied again, it finds the blob gone and is dropped.
  }
}

/// The marks under [key], or null where the entry is not one this code can read.
Held? _read(String database, String key, String stored) {
  try {
    final e = jsonDecode(stored);
    if (e is! Map || e['v'] != 1 || e['database'] != database) return null;
    final counters = <(String, int)>[];
    for (final c in e['counters'] as List) {
      final pair = c as List;
      counters.add((pair[0] as String, pair[1] as int));
    }
    final marks = <Mark>[];
    for (final line in e['lines'] as List) {
      final [name, pk, deletedAt, updatedAt, changeSeq, legacyKey] = line as List;
      if (!synced.contains(name)) return null;
      final columns = table(name as String).pk;
      if (pk is! List || pk.length != columns.length || !pk.every((p) => p is String)) return null;
      final row = <String, Object?>{
        for (var i = 0; i < columns.length; i++) columns[i]: pk[i],
        'deleted_at': deletedAt as int,
        'updated_at': updatedAt as int,
        'change_seq': (changeSeq as int?) ?? 0,
        'legacy_key': legacyKey as String?,
      };
      marks.add(Mark(name, blanked(name, row), stamp: changeSeq == null));
    }
    return (key: key, counters: counters, marks: marks);
  } catch (_) {
    return null;
  }
}

int _sizeOf(Storage storage, List<String> keys) =>
    keys.fold(0, (n, k) => n + k.length + (storage.getItem(k)?.length ?? 0));

/// The keys of localStorage that begin with [start].
List<String> _keysOf(Storage storage, String start) {
  return [
    for (var i = 0; i < storage.length; i++)
      if (storage.key(i) case final String key when key.startsWith(start)) key,
  ];
}

/// Whether anything is held for [database].
bool anyMarks(String database) {
  final storage = _webStorage();
  if (storage == null) return false;
  try {
    return _keysOf(storage, _marksOf(database)).isNotEmpty;
  } catch (_) {
    return false;
  }
}

/// Every delete of [database] whose tombstones are not written yet. A damaged entry is skipped.
List<Held> heldMarks(String database) {
  final storage = _webStorage();
  if (storage == null) return const [];
  try {
    final out = <Held>[];
    for (final key in _keysOf(storage, _marksOf(database))) {
      final stored = storage.getItem(key);
      if (stored == null) continue;
      final held = _read(database, key, stored);
      if (held != null) out.add(held);
    }
    return out;
  } catch (_) {
    return const [];
  }
}

void dropMarks(String key) {
  try {
    _webStorage()?.removeItem(key);
  } catch (_) {
    // It stays; applied again, it finds its rows there and changes nothing.
  }
}

/// Everything held for [database], damaged entries too: it is deleted.
void dropAllHeld(String database) {
  final storage = _webStorage();
  if (storage == null) return;
  try {
    for (final start in [_marksOf(database), _releasesOf(database)]) {
      for (final key in _keysOf(storage, start)) {
        storage.removeItem(key);
      }
    }
  } catch (_) {
    // Nothing to do: a database that is made again counts from the start, so they are not applied.
  }
}
