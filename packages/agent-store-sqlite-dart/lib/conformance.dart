/// The store under the contract's shared scenarios: the engine with a clock the test moves, and
/// the test hooks of `spec/ports.json` (`clock.*`, `conformance.*`). Not for an app: a production
/// store has no such operations.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_store/validate.dart';
import 'package:sqlite3/sqlite3.dart';

import 'src/core.dart';
import 'src/table_defs.dart';

export 'src/version.dart' show packageVersion;

final class ConformanceStore {
  ConformanceStore._(this._core, this._time);

  /// Opens a store at [path] whose clock starts at 0 and moves only by `clock.set` and
  /// `clock.advance`, as the scenarios expect.
  factory ConformanceStore.open(String path, {int busyTimeoutMs = 15000}) {
    final time = _Time();
    final core = StoreCore.openForConformance(
      path,
      StoreOptions(busyTimeoutMs: busyTimeoutMs, clock: () => time.now),
    );
    return ConformanceStore._(core, time);
  }

  final StoreCore _core;
  final _Time _time;

  /// The engine, for tests that look inside.
  StoreCore get core => _core;

  Object? call(String op, Map<String, Object?> args) {
    requireArgs(StoreCore.validator, op, args);
    switch (op) {
      case 'clock.set':
        _time.now = args['now']! as int;
        return {'now': _time.now};
      case 'clock.advance':
        _time.now += args['ms']! as int;
        return {'now': _time.now};
      case 'conformance.crashAfter':
        _core.crashAt = args['rows']! as int;
        return <String, Object?>{};
      case 'conformance.drainNotices':
        final out = [for (final n in _core.notices) n.toJson()];
        _core.notices.clear();
        return {'notices': out};
      case 'conformance.dump':
        return _dump(args);
      case 'conformance.load':
        _load(args['tables']! as Map<String, Object?>);
        return <String, Object?>{};
    }
    return _core.call(op, args);
  }

  void close() => _core.close();

  // ---- dump

  Map<String, Object?> _dump(Map<String, Object?> a) {
    final wanted = a['tables'] == null
        ? null
        : {for (final t in a['tables']! as List<Object?>) t! as String};
    final owners = a['owners'] == null
        ? null
        : [for (final o in a['owners']! as List<Object?>) o! as String];
    final out = <String, Object?>{};
    // A dump reads one snapshot: the rows and the files of the bytes agree.
    _core.db.execute('BEGIN');
    try {
      for (final t in tableDefs) {
        if (wanted != null && !wanted.contains(t.name)) continue;
        out[t.name] = t.physical ? _rows(t, owners) : _parts(owners);
      }
    } finally {
      if (!_core.db.autocommit) _core.db.execute('COMMIT');
    }
    return {'tables': out};
  }

  List<Map<String, Object?>> _rows(TableDef t, List<String>? owners) {
    final where = owners != null && t.byOwner
        ? ' WHERE owner_id IN (${List.filled(owners.length, '?').join(', ')})'
        : '';
    final rows = _core.db.select(
      'SELECT * FROM ${t.name}$where ORDER BY ${t.order.join(', ')}',
      owners != null && t.byOwner ? owners : const [],
    );
    return [for (final r in rows) _toJson(t, r)];
  }

  Map<String, Object?> _toJson(TableDef t, Row r) => {
    for (final c in t.cols) c.key: _read(c, r[c.sql]),
  };

  Object? _read(Col c, Object? v) {
    if (v == null) return null;
    return switch (c.type) {
      ColType.json => jsonDecode(v as String),
      ColType.boolean => v == 1,
      ColType.base64 => base64Encode(v as List<int>),
      _ => v,
    };
  }

  List<Map<String, Object?>> _parts(List<String>? owners) {
    final blobs = _core.db.select(
      'SELECT owner_id, sha256 FROM blobs'
      '${owners == null ? '' : ' WHERE owner_id IN (${List.filled(owners.length, '?').join(', ')})'}'
      ' ORDER BY owner_id, sha256',
      owners ?? const [],
    );
    final out = <Map<String, Object?>>[];
    for (final b in blobs) {
      final owner = b['owner_id']! as String;
      final sha = b['sha256']! as String;
      for (final i in _core.blobs.partIndexes(owner, sha)) {
        out.add({
          'ownerId': owner,
          'sha256': sha,
          'idx': i,
          'data': base64Encode(_core.blobs.readPart(owner, sha, i)),
        });
      }
    }
    return out;
  }

  // ---- load

  void _load(Map<String, Object?> tables) {
    // Loading is not opening: it writes whatever version the test loads, newer ones included.
    _core.inWriteTx(checkSchema: false, (tx) {
      for (final t in tableDefs.where((t) => t.physical)) {
        _core.x('DELETE FROM ${t.name}');
      }
      _core.blobs.deleteAll();
      for (final t in tableDefs) {
        final rows = tables[t.name] as List<Object?>?;
        if (rows == null) continue;
        for (final raw in rows) {
          final row = raw! as Map<String, Object?>;
          if (!t.physical) {
            final bytes = base64Decode(row['data']! as String);
            final owner = row['ownerId']! as String;
            final sha = row['sha256']! as String;
            final idx = row['idx']! as int;
            tx.afterRowsDo(() => _core.blobs.writePart(owner, sha, idx, bytes));
            continue;
          }
          _core.x(
            'INSERT OR REPLACE INTO ${t.name} (${t.cols.map((c) => c.sql).join(', ')}) '
            'VALUES (${List.filled(t.cols.length, '?').join(', ')})',
            [for (final c in t.cols) _write(c, row[c.key])],
          );
        }
      }
      // The version in the file header follows the one in `meta` (none loaded: none stamped), as
      // the migrator keeps the two.
      final v = _core.one("SELECT value FROM meta WHERE key = 'schema_version'");
      final stamped = v == null ? 0 : int.tryParse(v['value']! as String) ?? 0;
      _core.db.execute('PRAGMA user_version = $stamped');
    });
  }

  Object? _write(Col c, Object? v) {
    if (v == null && c.nullable) return null;
    return switch (c.type) {
      ColType.json => jsonEncode(v),
      ColType.boolean => (v as bool) ? 1 : 0,
      ColType.base64 => Uint8List.fromList(base64Decode(v as String)),
      ColType.real => (v as num).toDouble(),
      _ => v,
    };
  }
}

final class _Time {
  int now = 0;
}
