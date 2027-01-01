import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

/// A host with a gate in front of `run`, as an app with a consent has one.
class GatedController extends LocalAgentController {
  GatedController(super.config, {super.pageContext, super.backgroundRuns = const BackgroundRuns()});

  /// Set, a run waits for it, and does not start when it answers false.
  Completer<bool>? gate;

  /// Called once after a run, from where that run was called.
  void Function()? afterRun;

  /// What was put to the gate.
  final asked = <String>[];

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    String? mode,
    bool byVoice = false,
  }) async {
    asked.add(goal);
    if (gate case final held? when !await held.future) return null;
    final result = await super.run(
      goal,
      label: label,
      attachments: attachments,
      files: files,
      context: context,
      mode: mode,
      byVoice: byVoice,
    );
    final then = afterRun;
    afterRun = null;
    then?.call();
    return result;
  }
}
