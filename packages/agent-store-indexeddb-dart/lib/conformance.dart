/// The store under the contract's shared scenarios: the engine with a clock the test moves, and the
/// test hooks of `spec/ports.json` (`clock.*`, `conformance.*`). Not for an app: a production store
/// has no such operations.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_store/validate.dart';

import 'src/core.dart';
import 'src/idb.dart' as idb;
import 'src/keys.dart';
import 'src/tables.dart';

export 'src/version.dart' show packageVersion;

final class ConformanceStore {
  ConformanceStore._(this._core, this._time);

  /// Opens a store in the database [name] whose clock starts at 0 and moves only by `clock.set`
  /// and `clock.advance`, as the scenarios expect. [fresh] deletes the database first.
  static Future<ConformanceStore> open(String name, {bool fresh = true}) async {
    if (fresh) await idb.deleteDatabase(name);
    final time = _Time();
    final core = await StoreCore.openForConformance(
      name,
      StoreOptions(clock: () => time.now, recordNotices: true),
    );
    return ConformanceStore._(core, time);
  }

  final StoreCore _core;
  final _Time _time;

  /// The engine, for tests that look inside.
  StoreCore get core => _core;

  Future<Object?> call(String op, Map<String, Object?> args) async {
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
        await _load(args['tables']! as Map<String, Object?>);
        return <String, Object?>{};
    }
    return _core.call(op, args);
  }

  Future<void> close() => _core.close();

  static final List<String> _all = [for (final t in tableDefs) t.name];

  // ---- dump

  Future<Map<String, Object?>> _dump(Map<String, Object?> a) {
    final wanted = a['tables'] == null
        ? null
        : {for (final t in a['tables']! as List<Object?>) t! as String};
    final owners = a['owners'] == null
        ? null
        : {for (final o in a['owners']! as List<Object?>) o! as String};
    // A dump reads one snapshot: every table in one transaction.
    return _core.inTx(_all, (tx) async {
      final out = <String, Object?>{};
      for (final t in tableDefs) {
        if (wanted != null && !wanted.contains(t.name)) continue;
        final rows = await tx.scan(t, lower: const [], upper: const [top]);
        out[t.name] = [
          for (final r in rows)
            if (owners == null || !t.byOwner || owners.contains(r['owner_id'])) rowToModel(t, r),
        ];
      }
      return {'tables': out};
    });
  }

  // ---- load

  Future<void> _load(Map<String, Object?> tables) {
    // Loading is not opening: it writes whatever version the test loads, newer ones included.
    return _core.inTx(_all, write: true, checkSchema: false, (tx) async {
      for (final t in tableDefs) {
        await tx.clear(t);
      }
      // The lengths of the parts of each blob, from the parts loaded: the manifest of a complete
      // blob (only a set 0..n-1 with no gap has one).
      final partLens = <String, Map<int, int>>{};
      for (final t in tableDefs) {
        final rows = tables[t.name] as List<Object?>?;
        if (rows == null) continue;
        for (final raw in rows) {
          final row = rowFromModel(t, raw! as Map<String, Object?>);
          if (t.name == 'blob_parts') {
            partLens[_blobKey(row)] ??= {};
            partLens[_blobKey(row)]![row['idx']! as int] = (row['data']! as Uint8List).length;
          }
          await tx.put(t, row);
        }
      }
      final blobs = table('blobs');
      for (final raw in (tables['blobs'] as List<Object?>? ?? const [])) {
        final row = rowFromModel(blobs, raw! as Map<String, Object?>);
        if (row['complete'] != 1) continue;
        final lens = _manifest(partLens[_blobKey(row)] ?? const {});
        if (lens == null) continue;
        row['_lens'] = jsonEncode(lens);
        await tx.put(blobs, row);
      }
    });
  }

  String _blobKey(Row r) => jsonEncode([r['owner_id'], r['sha256']]);

  List<int>? _manifest(Map<int, int> lens) {
    final out = <int>[];
    for (var i = 0; i < lens.length; i++) {
      final n = lens[i];
      if (n == null) return null;
      out.add(n);
    }
    return out;
  }
}

final class _Time {
  int now = 0;
}
