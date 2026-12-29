// The consent mode of each run that is going (`tools/run-approval.ts`, ported).
//
// One agent may answer several chats at once, and the mode is chosen in one of them. A STRICTER
// choice holds for every run at once; a LOOSER one only for the run it is given to, and for the
// runs started after it: choosing autopilot in one chat never runs another chat's next call
// unseen. Only the mode is a run's own - the rules, the handler, "always allow" and the skill
// grants stay the agent's, shared by all.
//
// "Stricter" is judged for reads and for writes apart (`askAll` asks about a read that `readOnly`
// allows), so a run keeps every mode that was chosen for it and judges each call by the strictest
// of them for that kind of call.

import '../abort.dart';
import '../mcp/skills.dart';
import 'approval.dart';

int _strictness(ToolApprovalMode mode, bool readOnly) =>
    switch (decideToolPermission(toolName: '', readOnly: readOnly, mode: mode)) {
      ToolPermission.allow => 0,
      ToolPermission.ask => 1,
      ToolPermission.deny => 2,
    };

class _Run {
  _Run(this.runId, this.modes);
  String? runId;
  AbortSignal? signal;
  bool started = false;

  /// What was chosen for it; empty while it waits with no choice of its own.
  List<ToolApprovalMode> modes;
}

/// What a run's gate reads: the agent's consent state, in the run's own mode.
class _RunState implements ApprovalState {
  _RunState(this._agent, this._run);
  final ApprovalState _agent;
  final _Run _run;

  @override
  ToolApprovalMode get mode => modeFor(false);

  @override
  set mode(ToolApprovalMode _) =>
      throw UnsupportedError("a run's mode is chosen with setToolApprovalMode");

  @override
  ToolApprovalMode modeFor(bool readOnly) => (_run.modes.isEmpty ? [_agent.mode] : _run.modes)
      .reduce((a, b) => _strictness(b, readOnly) > _strictness(a, readOnly) ? b : a);

  @override
  ToolApprovalConfig get config => _agent.config;
  @override
  int get timeoutMs => _agent.timeoutMs;
  @override
  Set<String> get remembered => _agent.remembered;
  @override
  McpSkillGrants get mcpSkillGrants => _agent.mcpSkillGrants;
}

/// One run's consent state, from the call of `run` to its end.
class RunApproval {
  RunApproval._(this._approvals, this._run) : state = _RunState(_approvals._agent, _run);
  final RunApprovals _approvals;
  final _Run _run;
  final ApprovalState state;

  /// The run has its session and goes: from here a looser choice can be its own.
  void start(String runId, AbortSignal? signal) {
    _run
      ..runId = runId
      ..signal = signal
      ..started = true;
    if (_run.modes.isEmpty) _run.modes = [_approvals._agent.mode];
  }

  /// The run is over.
  void end() => _approvals._runs.remove(_run);
}

/// The runs of one agent, over its consent state (whose `mode` is what a new run starts with).
class RunApprovals {
  RunApprovals(this._agent);
  final ApprovalState _agent;
  final Set<_Run> _runs = {};

  /// A run that was asked for, with a mode of its own (`RunOptions.toolApprovalMode`) or none.
  RunApproval open(ToolApprovalMode? own, String? runId) {
    final run = _Run(runId, [?own]);
    _runs.add(run);
    return RunApproval._(this, run);
  }

  /// `Agent.setToolApprovalMode`: see there for which run a looser mode reaches.
  void choose(ToolApprovalMode next, ({String? runId})? to) {
    final going = [
      for (final r in _runs)
        if (r.started && r.signal?.aborted != true) r,
    ];
    final given = to != null
        ? [
            for (final r in _runs)
              if (to.runId != null && r.runId == to.runId) r,
          ]
        : going.length == 1
        ? going
        : const <_Run>[];
    _agent.mode = next;
    for (final run in _runs) {
      if (given.contains(run)) {
        run.modes = [next];
      } else if (run.modes.isNotEmpty && !run.modes.contains(next)) {
        run.modes.add(next);
      }
    }
  }
}
