// A backend that answers like the one under it, except for the calls a test makes fail: what a
// store does when the backend says "not found" or "model mismatch" (the real SQLite backend
// answers neither of those where the test needs it, a race between two calls being the cause).

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

class RiggedBackend implements StorageBackend {
  RiggedBackend(this.inner, this.fail);

  final StorageBackend inner;

  /// The error [op] answers with, or null to let the call through.
  final StorageError? Function(String op, Map<String, Object?> args) fail;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    final error = fail(op, args);
    if (error != null) throw error;
    return inner.call(op, args);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}
