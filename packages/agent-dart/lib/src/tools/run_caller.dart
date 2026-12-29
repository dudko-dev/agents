// What a run takes from the run that started it - a helper, a subagent tool's child
// (`tools/run-caller.ts`, ported). Handed over with a helper's seed or through the zone a child's
// run is started in, never an option: not API.

import 'dart:async';

class RunCaller {
  const RunCaller({this.sessionId, this.holdForTurn, this.runKey});

  /// Which of the runs the host started this is: one object for the run and everything under it.
  /// What a connection that takes one call at a time tells runs apart by.
  final Object? runKey;

  /// The session of the run the HOST started: what this run's tools are told.
  final String? sessionId;

  /// Stop the caller's step limit, and every limit above it, while a tool call of this run waits
  /// behind another run's (`ToolRunContext.holdForTurn`). Returns what starts them again.
  final void Function() Function()? holdForTurn;
}

final Object _caller = Object();

/// Internal: run [body] as runs [caller] started.
Future<T> withCaller<T>(RunCaller caller, Future<T> Function() body) =>
    runZoned(body, zoneValues: {_caller: caller});

/// Internal: the caller of a run, when it has one.
RunCaller? callerOf() => Zone.current[_caller] as RunCaller?;
