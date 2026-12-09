// The consent queue and the question queue behind a local controller's `approve` / `deny` /
// `answerQuestion`: ports of @dudko.dev/agent-web-ui's `createApprovalQueue` and
// `createQuestionQueue`. A request leaves a queue exactly once - answered, settled, or dropped
// when the core no longer wants the answer (its signal aborted). The question queue never keeps
// an answer: it passes it straight to the core's resolver.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';

/// The consent requests waiting for a person, by request id.
class ApprovalQueue {
  final Map<String, void Function(ToolApprovalDecision)> _waiting = {};

  /// The core's `toolApproval.onRequest`.
  Future<ToolApprovalDecision> handler(ToolApprovalRequest req, ToolApprovalContext ctx) {
    final done = Completer<ToolApprovalDecision>();
    final signal = ctx.signal;
    if (signal.aborted) {
      return Future.value(const ToolApprovalDecision(false, reason: 'no longer asked'));
    }
    late void Function() off;
    void settle(ToolApprovalDecision decision) {
      _waiting.remove(req.id);
      off();
      if (!done.isCompleted) done.complete(decision);
    }

    off = signal.addListener(() {
      if (!identical(_waiting[req.id], settle)) return;
      settle(const ToolApprovalDecision(false, reason: 'no longer asked'));
    });
    _waiting[req.id] = settle;
    return done.future;
  }

  bool _answer(String id, ToolApprovalDecision decision) {
    final settle = _waiting[id];
    if (settle == null) return false;
    settle(decision);
    return true;
  }

  /// Allow one. False when no such request is waiting.
  bool approve(String id, {bool remember = false}) =>
      _answer(id, ToolApprovalDecision(true, remember: remember));

  /// Deny one. False when no such request is waiting.
  bool deny(String id, [String? reason]) =>
      _answer(id, ToolApprovalDecision(false, reason: reason));

  /// Answer every waiting request with [decision].
  void settleAll(ToolApprovalDecision decision) {
    for (final settle in _waiting.values.toList()) {
      settle(decision);
    }
  }

  /// The ids waiting, oldest first.
  List<String> pending() => _waiting.keys.toList();
}

/// A question waiting for the person, as the snapshot shows it.
Map<String, Object?> pendingQuestionJson(AskUserRequest r, int? expiresAt) => {
  'id': r.id,
  'question': r.question,
  'options': [for (final o in r.options) o.toJson()],
  'multiple': r.multiple,
  'allowOther': r.allowOther,
  if (r.step != null) 'step': r.step!.toJson(),
  if (r.subagent != null) 'subagent': {'id': r.subagent!.id, 'depth': r.subagent!.depth},
  'expiresAt': ?expiresAt,
};

class _Waiting {
  _Waiting(this.json, this.settle);
  final Map<String, Object?> json;
  final void Function(AskUserAnswer) settle;
}

/// The model's questions waiting for the person (`createQuestionQueue`).
class QuestionQueue {
  QuestionQueue({this.timeoutMs, this.onChange, int Function()? now})
    : _now = now ?? (() => DateTime.now().millisecondsSinceEpoch);

  /// How long the core waits (ms), read when a question arrives; null: no limit.
  final int? Function()? timeoutMs;
  final void Function(List<Map<String, Object?>> pending)? onChange;
  final int Function() _now;
  final Map<String, _Waiting> _waiting = {};
  bool _disposed = false;

  List<Map<String, Object?>> pending() => [for (final w in _waiting.values) w.json];

  void _changed() {
    if (!_disposed) onChange?.call(pending());
  }

  /// The core's `askUser.onQuestion`.
  Future<AskUserAnswer> handler(AskUserRequest request, AskUserContext ctx) {
    final done = Completer<AskUserAnswer>();
    final signal = ctx.signal;
    if (_disposed || signal.aborted || _waiting.containsKey(request.id)) {
      return Future.value(const AskUserDeclined());
    }
    late void Function() off;
    void settle(AskUserAnswer answer) {
      _waiting.remove(request.id);
      off();
      if (!done.isCompleted) done.complete(answer);
    }

    off = signal.addListener(() {
      if (!identical(_waiting[request.id]?.settle, settle)) return;
      settle(const AskUserDeclined());
      _changed();
    });
    final t = timeoutMs?.call();
    _waiting[request.id] = _Waiting(
      pendingQuestionJson(request, t == null ? null : _now() + t),
      settle,
    );
    _changed();
    return done.future;
  }

  /// Answer one. False when no such question is waiting.
  bool answer(String id, AskUserAnswer answer) {
    final entry = _waiting[id];
    if (entry == null) return false;
    entry.settle(answer);
    _changed();
    return true;
  }

  /// Take the waiting questions down as declined (the run ended, it was stopped).
  void cancel() {
    if (_waiting.isEmpty) return;
    for (final w in _waiting.values.toList()) {
      w.settle(const AskUserDeclined());
    }
    _changed();
  }

  /// Cancel everything and stop reporting.
  void dispose() {
    _disposed = true;
    for (final w in _waiting.values.toList()) {
      w.settle(const AskUserDeclined());
    }
  }
}

/// How long the core waits for an answer with this `askUser` (null: no limit of its own).
int? questionTimeoutOf(Object? askUser) {
  if (askUser == null || askUser == false) return null;
  final raw = askUser is AskUserConfig ? askUser.timeoutMs : null;
  if (raw == null) return askUserTimeoutMs;
  if (raw <= 0 || raw > askUserTimeoutMaxMs) return null;
  return raw;
}
