// Run checkpoints in memory (`memory/runs.ts`, `MemoryRunStore`). The browser core's
// `IndexedDBRunStore` has no counterpart here: a durable store is the host's (a file, a
// database - `RunSnapshot.toJson()` / `fromJson` are the record).

import 'dart:async';

import '../agent/persistence.dart';

/// Checkpoints in memory: enough to resume within one process's life (a stopped run, a failed
/// step) and for tests; a restart loses them.
class MemoryRunStore implements RunPersistence {
  /// [keepCompleted]: keep the snapshot of a run that completed (default false). A completed
  /// run has nothing to resume, so keeping it only grows the store - but a host that wants an
  /// audit trail can.
  MemoryRunStore({this.keepCompleted = false});

  final bool keepCompleted;
  final _runs = <String, RunSnapshot>{};

  void _put(RunSnapshot snapshot) => _runs[snapshot.runId] = snapshot;

  @override
  SnapshotHook get onRunStart => _put;

  @override
  SnapshotHook get onStepComplete => _put;

  /// A resume started: its attempt is on record before any of its events.
  @override
  SnapshotHook get onRunResume => _put;

  @override
  SnapshotHook get onRunComplete => (snapshot) {
    if (snapshot.status == 'complete' && !keepCompleted) {
      _runs.remove(snapshot.runId);
    } else {
      _put(snapshot);
    }
  };

  @override
  FutureOr<RunSnapshot?> Function(String runId) get loadRun =>
      (runId) => _runs[runId];

  /// Runs that can still be resumed (executing, stopped or failed), newest first; [sessionId]
  /// narrows to one conversation.
  List<RunSnapshot> resumable([String? sessionId]) => [
    for (final s in _runs.values)
      if (s.status != 'complete' && (sessionId == null || s.sessionId == sessionId)) s,
  ]..sort((a, b) => b.startedAt.compareTo(a.startedAt));

  /// The most recent run that can be resumed - what to offer after a restart of the screen.
  RunSnapshot? latestResumable([String? sessionId]) {
    final all = resumable(sessionId);
    return all.isEmpty ? null : all.first;
  }

  void delete(String runId) => _runs.remove(runId);

  void clear() => _runs.clear();
}
