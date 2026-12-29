// The consent mode of each run that is going (`tools/run-approval.ts`, ported).
//
// One agent may answer several chats at once, and the mode is chosen in one of them. A STRICTER
// choice holds for everything at once; a LOOSER one only for the run it is given to: choosing
// autopilot in one chat never runs another chat's next call unseen. Only the mode is a run's own -
// the rules, the handler, "always allow" and the skill grants stay the agent's, shared by all.
//
// The agent's own mode is what a run with no mode of its own begins with. A choice that names no
// run sets it; one that names a run only ever tightens it. A call of no run (an MCP App's) that
// names none is judged by it too, and there any choice made for one chat - a run of it, or the
// chat with no run - only ever tightens.
//
// "Stricter" is judged for reads and for writes apart (`askAll` asks about a read that `readOnly`
// allows), against both the agent's mode and the mode of the run the choice was made for: one that
// loosens either of them, or repeats it, changes nothing for the others.

import '../abort.dart';
import '../mcp/skills.dart';
import 'approval.dart';

int _rank(ToolApprovalMode mode, bool readOnly) =>
    switch (decideToolPermission(toolName: '', readOnly: readOnly, mode: mode)) {
      ToolPermission.allow => 0,
      ToolPermission.ask => 1,
      ToolPermission.deny => 2,
    };

/// The stricter of two for a kind of call; of two that decide alike, the later one.
ToolApprovalMode _stricter(ToolApprovalMode a, ToolApprovalMode b, bool readOnly) =>
    _rank(b, readOnly) >= _rank(a, readOnly) ? b : a;

/// What writes are judged by, and what reads are.
typedef _Modes = ({ToolApprovalMode write, ToolApprovalMode read});

_Modes _both(ToolApprovalMode mode) => (write: mode, read: mode);

/// What a choice made elsewhere changes here: only what it raises over [before].
_Modes _tighten(_Modes modes, _Modes before, ToolApprovalMode next) {
  final writes = _rank(next, false) - _rank(before.write, false);
  final reads = _rank(next, true) - _rank(before.read, true);
  final raised = writes > 0 || reads > 0;
  return (
    write: raised && writes >= 0 ? _stricter(modes.write, next, false) : modes.write,
    read: raised && reads >= 0 ? _stricter(modes.read, next, true) : modes.read,
  );
}

class _Run {
  _Run(this.runId, this.signal, this.modes);
  String? runId;
  AbortSignal? signal;
  bool started = false;
  _Modes modes;
}

/// What a run's gate reads: the agent's consent state, in the run's own mode.
class _RunState implements ApprovalState {
  _RunState(this._agent, this._run);
  final ApprovalState _agent;
  final _Run _run;

  @override
  ToolApprovalMode get mode => _run.modes.write;

  @override
  set mode(ToolApprovalMode _) =>
      throw UnsupportedError("a run's mode is chosen with setToolApprovalMode");

  @override
  ToolApprovalMode modeFor(bool readOnly) => readOnly ? _run.modes.read : _run.modes.write;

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
  void start(String runId, AbortSignal? signal) => _run
    ..runId = runId
    ..signal = signal
    ..started = true;

  /// The run is over.
  void end() => _approvals._runs.remove(_run);
}

/// The runs of one agent, over its consent state (whose `mode` is what a new run writes in).
class RunApprovals {
  RunApprovals(this._agent) : _fresh = _both(_agent.mode), _own = _both(_agent.mode);
  final ApprovalState _agent;
  final Set<_Run> _runs = {};

  // The agent's own mode, for a run that brings none and for a call of no run that names none.
  // The two are apart only after a looser choice made in a chat that has no run.
  _Modes _fresh;
  _Modes _own;

  /// A run that was asked for, with a mode of its own (`RunOptions.toolApprovalMode`) or none.
  RunApproval open(ToolApprovalMode? mode, String? runId, AbortSignal? signal) {
    // The mode it was asked for with is kept while it waits for its session: a looser one chosen
    // meanwhile is for another run, unless it names this one.
    final run = _Run(runId, signal, mode == null ? _fresh : _both(mode));
    _runs.add(run);
    return RunApproval._(this, run);
  }

  /// `Agent.toolApprovalModeOf`.
  ToolApprovalMode? modeOf(String runId, bool readOnly) {
    ToolApprovalMode? found;
    for (final run in _runs) {
      if (run.runId != runId) continue;
      final mode = readOnly ? run.modes.read : run.modes.write;
      found = found == null ? mode : _stricter(found, mode, readOnly);
    }
    return found;
  }

  /// The agent's own mode for a read or a write: what a call of no run is judged by.
  ToolApprovalMode ownMode(bool readOnly) => readOnly ? _own.read : _own.write;

  /// `Agent.setToolApprovalMode`: see there for which run a looser mode reaches.
  void choose(ToolApprovalMode next, ({String? runId})? to) {
    final live = [
      for (final r in _runs)
        if (r.signal?.aborted != true) r,
    ];
    final going = [
      for (final r in live)
        if (r.started) r,
    ];
    // With no run named: the one that is going - none going, the one waiting to - if just one.
    final only = going.isNotEmpty ? going : live;
    final given = to != null
        ? [
            for (final r in _runs)
              if (to.runId != null && r.runId == to.runId) r,
          ]
        : only.length == 1
        ? only
        : const <_Run>[];
    // What the choice is compared with: the agent's mode, or where it was made if stricter.
    final before = given.fold(
      _fresh,
      (b, r) => (
        write: _stricter(b.write, r.modes.write, false),
        read: _stricter(b.read, r.modes.read, true),
      ),
    );
    _fresh = to?.runId == null ? _both(next) : _tighten(_fresh, before, next);
    _agent.mode = _fresh.write;
    _own = to != null ? _tighten(_own, before, next) : _both(next);
    for (final run in _runs) {
      run.modes = given.contains(run) ? _both(next) : _tighten(run.modes, before, next);
    }
  }
}
