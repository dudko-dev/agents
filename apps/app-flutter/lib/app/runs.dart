// What of the app's state belongs to one run, kept apart for each run going on. A run's code -
// its model calls, its tools and what they report - runs in a zone that names it
// ([AppRuns.track]), so a report reaches its own run without being told which one it is.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AgentEvent, RunStartEvent, SubagentEventEvent;
import 'package:dudko_agent_sqlite/sql_tools.dart' show SqlToolSet;

/// One run going on, or just ended.
class AppRun {
  /// Its id (`run.start`), null until it began. Its question and its answer carry it.
  String? id;

  /// The chat it is for, where that is not the session it runs in: a background task runs in a
  /// memory session of its own. Null for a chat's own run.
  String? chat;

  /// The chat a run of the controller's goes in.
  String? session;

  /// Its own run id and its helpers': what is opened under one of them ends with this run.
  final ids = <String>{};

  /// The models its key could not use, and of these the ones that were the token's refusal
  /// (`provider|id`).
  final unavailable = <({String provider, String id})>[];
  final refused = <String>{};
}

/// The runs going on.
class AppRuns {
  AppRuns({required this.ended});

  /// A run is over: what it left.
  final void Function(AppRun run) ended;

  final _going = <AppRun>{};

  /// No run goes.
  bool get idle => _going.isEmpty;

  /// The run this code is part of; null outside a run, and once that run is over.
  AppRun? get current {
    final run = Zone.current[this];
    return run is AppRun && _going.contains(run) ? run : null;
  }

  /// [body] as one run, in [own] (its controller's) while it goes.
  Future<T> track<T>(Future<T> Function() body, {Set<AppRun>? own}) async {
    final run = AppRun();
    _going.add(run);
    own?.add(run);
    try {
      return await runZoned(body, zoneValues: {this: run});
    } finally {
      own?.remove(run);
      _going.remove(run);
      // Of a run that was dropped before: what a tool that ignored the stop opened since.
      ended(run);
    }
  }

  /// [run] is over although it has not settled: its controller is gone, and a tool that ignores
  /// the stop would keep [idle] false, and its databases open, for the app's life.
  void drop(AppRun run) {
    if (!_going.remove(run)) return;
    ended(run);
    run.unavailable.clear();
  }

  /// The core's events, heard in the run's zone: its id and its helpers'. [chat]: of a
  /// background task, the chat it was started from.
  void observe(AgentEvent event, {String? chat}) {
    final run = current;
    if (run == null) return;
    run.chat ??= chat;
    var inner = event;
    while (inner is SubagentEventEvent) {
      inner = inner.event;
    }
    final id = inner is RunStartEvent ? inner.runId : null;
    if (id == null) return;
    if (identical(inner, event)) run.id ??= id;
    run.ids.add(id);
  }
}

/// The SQL databases of a run that ended. With no run left ([idle]), every database: nothing
/// else can be using one.
void closeDatabasesOf(SqlToolSet sql, AppRun run, {required bool idle}) {
  run.ids.forEach(sql.close);
  if (idle) sql.closeAll();
}
