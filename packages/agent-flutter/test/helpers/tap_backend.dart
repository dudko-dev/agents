// A backend a test can watch and interfere with: it counts the calls, and a hook may answer, fail
// or change a call - before it reaches the store or after it has been made.

import 'package:dudko_agent_store/ports.dart' show StorageBackend, StorageNotice;

import 'sqlite_backend.dart';

/// What a hook is given: the call, and [run] to make it on the store.
typedef TapHook =
    Future<Object?> Function(
      String op,
      Map<String, Object?> args,
      Future<Object?> Function() run,
      int number,
    );

/// The process "died" at this call (the store was not told, or told and never heard).
class Crash implements Exception {
  Crash(this.at, this.after);
  final int at;
  final bool after;
  @override
  String toString() => 'Crash(call $at, ${after ? 'after' : 'before'} it was made)';
}

class TapBackend implements StorageBackend {
  TapBackend(this.inner, {this.hook});

  final SqliteBackend inner;
  TapHook? hook;

  /// Calls made so far (1 for the first).
  int calls = 0;
  final log = <({String op, Map<String, Object?> args})>[];

  /// The operations called, in order.
  List<String> get ops => [for (final c in log) c.op];

  /// The arguments of the calls of [op].
  List<Map<String, Object?>> argsOf(String op) => [
    for (final c in log)
      if (c.op == op) c.args,
  ];

  /// Die at call [n]: before it reaches the store, or (with [after]) once it has been made.
  void crashAt(int n, {bool after = false}) {
    hook = (op, args, run, number) async {
      if (number != n) return run();
      if (!after) throw Crash(n, false);
      await run();
      throw Crash(n, true);
    };
  }

  @override
  Future<Object?> call(String op, Map<String, Object?> args) {
    calls++;
    log.add((op: op, args: args));
    final h = hook;
    return h == null ? inner.call(op, args) : h(op, args, () => inner.call(op, args), calls);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}
