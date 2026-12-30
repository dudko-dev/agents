// What a run takes from the run that started it - a helper, a subagent tool's child
// (`tools/run-caller.ts`, ported). Handed over with a helper's seed or through the zone a child's
// run is started in, where that run takes it; never an option: not API.

import 'dart:async';

import 'ask_user.dart' show AskedCount;
import 'site_consent.dart' show SiteRun;

class RunCaller {
  const RunCaller({
    this.sessionId,
    this.holdForTurn,
    this.runKey,
    this.sessionLocks = const [],
    this.elicitations,
    this.delegated,
    this.sites,
  });

  /// The answers about sites (`egress.ask`) of the run the host started: a "No" holds for
  /// everything under it, and one question is open per site.
  final SiteRun? sites;

  /// The count of the questions MCP servers have asked the user during the run the host started
  /// (`elicitation.maxPerRun`): one for it and everything under it.
  final AskedCount? elicitations;

  /// Set for the run of a subagent tool's child: which task it is. Its tools' calls are a
  /// subagent's where a server asks the user something (`elicitation.subagents`).
  final ({String id, int depth})? delegated;

  /// The session locks the callers hold: a run never waits for one of them - its holder waits
  /// for this run.
  final List<String> sessionLocks;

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

/// The caller waiting to be taken by the run it was set up for.
class _Handover {
  _Handover(this.caller);
  RunCaller? caller;
}

/// Internal: run [body], whose first run is one [caller] started.
Future<T> withCaller<T>(RunCaller caller, Future<T> Function() body) =>
    runZoned(body, zoneValues: {_caller: _Handover(caller)});

/// Internal: the caller of the run that asks, once. A zone is inherited by whatever starts inside
/// it - a run the host starts from an event of a subagent's among them - so the first run to ask,
/// the one the subagent tool starts, takes it and leaves none.
RunCaller? takeCaller() {
  final handover = Zone.current[_caller] as _Handover?;
  final caller = handover?.caller;
  handover?.caller = null;
  return caller;
}
