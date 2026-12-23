// Moves a large old database in a process of its own
// (`dart run test/support/large_child.dart <old database> <new store's directory> <result file>
// [<die at call n> | --held]`). Pure Dart: no Flutter.
//
// With `--held` it writes down what the move holds at fixed points of it: the live heap after a
// full collection, which the VM's own service is asked for (so neither the collector's timing nor
// the machine's load moves it), above what it was with the old database open (sembast holds every
// record of it in memory - that is the old store, not the migration). With `die at call n` it ends
// - `exit`, which runs nothing - at its n-th call to the new store.

import 'dart:convert';
import 'dart:developer';
import 'dart:io';
import 'dart:isolate' show Isolate;

import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store/ports.dart' show StorageBackend, StorageNotice;
import 'package:vm_service/vm_service.dart' show RPCError, VmService;
import 'package:vm_service/vm_service_io.dart';

import '../helpers/sqlite_backend.dart';

/// What the move holds: the live heap, above [_base].
class _Held {
  _Held._(this._vm, this._isolate);

  static Future<_Held> start() async {
    final info = await Service.controlWebServer(enable: true, silenceOutput: true);
    final vm = await vmServiceConnectUri('${info.serverWebSocketUri}');
    final held = _Held._(vm, Service.getIsolateId(Isolate.current)!);
    held._base = await held._live();
    return held;
  }

  final VmService _vm;
  final String _isolate;
  late final int _base;

  /// Each point the move was looked at: where, in which store, and the bytes held there.
  final points = <(String, String, int)>[];

  Future<int> _live() async {
    try {
      // The VM's own call, not part of the service's protocol: the same collection as the public
      // one below, without the profile of every class that takes ten times as long.
      await _vm.callMethod('_collectAllGarbage', isolateId: _isolate);
    } on RPCError {
      await _vm.getAllocationProfile(_isolate, gc: true);
    }
    final usage = await _vm.getMemoryUsage(_isolate);
    return usage.heapUsage! + usage.externalUsage!;
  }

  Future<void> at(String point, String store) async =>
      points.add((point, store, await _live() - _base));

  Future<void> stop() => _vm.dispose();
}

/// The new store as the migration calls it, with what each call costs written down: its size, and
/// with [held] what the move holds. Nothing is kept of the calls themselves.
class _Meter implements StorageBackend {
  _Meter(this.inner, this.dieAt, this.held);

  final SqliteBackend inner;
  final int? dieAt;
  final _Held? held;
  var calls = 0;
  var largest = 0;
  var largestOp = '';
  final ops = <String, int>{};

  /// The store the move is at.
  var store = '';

  /// A point to look at with the next call: the move is there when it makes it.
  String? due;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    calls++;
    if (calls == dieAt) exit(137);
    ops[op] = (ops[op] ?? 0) + 1;
    final size = jsonEncode(args).length;
    if (size > largest) {
      largest = size;
      largestOp = op;
    }
    final held = this.held;
    if (held == null) return inner.call(op, args);
    if (due case final point?) {
      due = null;
      await held.at(point, store);
    }
    // The store is checked and about to be marked done; with the next call it is behind.
    if (op == 'importState.set' && args['done'] == true) {
      store = '${args['store']}'.split(':').last;
      await held.at('checked', store);
      due = 'after';
    }
    final answer = await inner.call(op, args);
    // The last page of a listing of the check: what it read back and the rows it counts are held.
    // (The listing of one chat's messages is a record being read, not the check of a store.)
    if (op.endsWith('.list') && op != 'messages.list' && answer is Map && answer['next'] == null) {
      await held.at('listed', store);
    }
    return answer;
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}

Future<void> main(List<String> a) async {
  final old = await openLegacyDatabase(a[0]);
  final inner = SqliteBackend.open(dir: Directory(a[1]))..keepLog = false;
  final measure = a.length > 3 && a[3] == '--held';
  final meter = _Meter(
    inner,
    a.length > 3 && !measure ? int.parse(a[3]) : null,
    measure ? await _Held.start() : null,
  );
  final watch = Stopwatch()..start();
  final report = await migrateFromSembast(
    legacy: old,
    backend: meter,
    options: MigrationOptions(
      onProgress: (p) {
        meter.store = p.store;
        // The last record of a store is read and written; its check comes next.
        if (p.done == p.total) meter.due = 'read';
      },
    ),
  );
  File(a[2]).writeAsStringSync(
    jsonEncode({
      'report': report.toJson(),
      'calls': meter.calls,
      'ops': meter.ops,
      'largestCall': meter.largest,
      'largestOp': meter.largestOp,
      'held': [
        for (final (point, store, bytes) in meter.held?.points ?? const []) [point, store, bytes],
      ],
      'seconds': watch.elapsedMilliseconds / 1000,
    }),
  );
  await meter.held?.stop();
  await old.close();
  await meter.close();
}
