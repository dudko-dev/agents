// Steering a run that is already going (`agent/control.ts`): `control.send(text)` puts a message
// in front of the model at the next boundary (the next tool-calling round inside a step, or the
// end of the step, where it also forces the replanner to look at the plan); a message that came
// too late comes back in `RunResult.undelivered`. A message never cuts a tool call short.

import '../events.dart';

class QueuedMessage {
  const QueuedMessage(this.id, this.text);
  final String id;
  final String text;
}

class RunControl {
  int _seq = 0;
  List<QueuedMessage> _queue = [];
  void Function(AgentEvent event)? _emit;
  bool _ended = false;

  /// Queue a message for the run. false when there is nothing to deliver it to (an empty text,
  /// or the run is over).
  bool send(String text) {
    final clean = text.trim();
    if (clean.isEmpty || _ended) return false;
    _seq += 1;
    final m = QueuedMessage('msg-$_seq', clean);
    _queue.add(m);
    _emit?.call(MessageQueuedEvent(m.id, m.text));
    return true;
  }

  /// Messages sent and not yet delivered.
  List<String> pending() => [for (final m in _queue) m.text];

  // ── the runner's side (`RunControlPort`) ──

  /// The run starts reading: from now on `send` announces itself.
  void attach(void Function(AgentEvent event) emit) {
    if (_ended) _queue = [];
    _emit = emit;
    _ended = false;
    for (final m in _queue) {
      emit(MessageQueuedEvent(m.id, m.text));
    }
  }

  /// The run is over: whatever is still queued is returned.
  List<String> detach() {
    _emit = null;
    _ended = true;
    return pending();
  }

  /// Take every queued message, oldest first.
  List<QueuedMessage> drain() {
    final out = _queue;
    _queue = [];
    return out;
  }
}

/// A new control for one run (`createRunControl`).
RunControl createRunControl() => RunControl();
