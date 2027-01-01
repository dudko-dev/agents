// Steering a run that is already going (`agent/control.ts`): `control.send(text)` puts a message
// in front of the model at the next boundary (the next tool-calling round inside a step, or the
// end of the step, where it also forces the replanner to look at the plan); a message that came
// too late comes back in `RunResult.undelivered`. A message never cuts a tool call short.
// `control.stopSubagent(id)` stops ONE running subagent: its delegation fails with a message the
// parent model can route around, and the run carries on.

import '../events.dart';
import '../json.dart';
import '../limits.dart';
import '../page_context.dart';
import 'task_undo_shared.dart';

class QueuedMessage {
  QueuedMessage(this.id, this.text, {this.context, this.origin});
  final String id;
  final String text;

  /// The page context sent with it, as given (the run cleans it against its config).
  final Map<String, Object?>? context;

  /// 'another-tab' when another instance of the app sent it (the session relay), not this host.
  final String? origin;

  /// Internal: the nodes of the graph that read it while it waits for the wave's boundary.
  final Set<String> told = {};

  /// Internal: tools that change something, called with success by such a node after it read this.
  final Map<String, Set<String>> acted = {};
}

/// One running subagent, as the host sees it (`SubagentInfo`).
class SubagentInfo {
  const SubagentInfo({
    required this.id,
    required this.name,
    required this.task,
    this.profile,
    required this.startedAt,
    this.parentId,
    this.depth,
    this.dynamic = false,
    this.role,
  });
  final String id;

  /// The subagent tool's `name`.
  final String name;
  final String task;

  /// The profile the parent chose for this call, when it chose one.
  final String? profile;

  /// Milliseconds since the epoch.
  final int startedAt;

  /// The subagent that started it; absent when the run itself did.
  final String? parentId;

  /// 1 for the run's own subagents, 2 for theirs, ... (set for helpers the model started).
  final int? depth;

  /// Set for a helper the model started with spawn_subagent.
  final bool dynamic;
  final String? role;

  Map<String, Object?> toJson() => compact({
    'id': id,
    'name': name,
    'task': task,
    'profile': profile,
    'startedAt': startedAt,
    'parentId': parentId,
    'depth': depth,
    'dynamic': dynamic ? true : null,
    'role': role,
  });
}

class RunControl {
  int _seq = 0;
  List<QueuedMessage> _queue = [];
  void Function(AgentEvent event)? _emit;
  bool _ended = false;
  final Map<String, ({SubagentInfo info, void Function() stop})> _children = {};

  /// Queue a message for the run. false when there is nothing to deliver it to (an empty text,
  /// or the run is over). [context]: the page context sent with the message (what the screen
  /// shows now) - it replaces the run's when the message is delivered.
  bool send(String text, {Map<String, Object?>? context}) => _queueMessage(text, context, null);

  /// Internal (the runner's port): [send], for a message another instance of the app sent (the
  /// session relay) - marked as such on its events, with no page context (the screen is not
  /// this one's).
  bool sendFrom(String text, String origin) => _queueMessage(text, null, origin);

  bool _queueMessage(String text, Map<String, Object?>? context, String? origin) {
    final clean = text.trim();
    if (clean.isEmpty || _ended) return false;
    _seq += 1;
    final m = QueuedMessage('msg-$_seq', clean, context: copyPageContext(context), origin: origin);
    _queue.add(m);
    _emit?.call(MessageQueuedEvent(m.id, m.text, origin: m.origin));
    return true;
  }

  /// Messages sent and not yet delivered.
  List<String> pending() => [for (final m in _queue) m.text];

  /// The subagents running under this run right now (a snapshot; `subagent.*` events are the
  /// stream), oldest first.
  List<SubagentInfo> subagents() =>
      [for (final c in _children.values) c.info]..sort((a, b) => a.startedAt - b.startedAt);

  /// Stop ONE running subagent. false when no subagent with that id is running.
  bool stopSubagent(String id) {
    final child = _children[id];
    if (child == null) return false;
    child.stop();
    return true;
  }

  // ── the runner's side (`RunControlPort`) ──

  /// The run starts reading: from now on `send` announces itself. [restored]: the messages the
  /// checkpoint of a resumed run still had queued, put before the ones sent since.
  void attach(
    void Function(AgentEvent event) emit, [
    List<({String text, String? origin, Map<String, Object?>? context})> restored = const [],
  ]) {
    if (_ended) {
      _queue = [];
      _children.clear();
    }
    _queue = [
      for (final m in restored)
        QueuedMessage('msg-${_seq += 1}', m.text, context: m.context, origin: m.origin),
      ..._queue,
    ];
    _emit = emit;
    _ended = false;
    for (final m in _queue) {
      emit(MessageQueuedEvent(m.id, m.text, origin: m.origin));
    }
  }

  /// The run is over: whatever is still queued is returned.
  List<String> detach() {
    _emit = null;
    _ended = true;
    _children.clear();
    // One that a node read is not undelivered, though the run ended before its wave did.
    _queue.removeWhere((m) => m.told.isNotEmpty);
    return pending();
  }

  /// The messages still queued, left in the queue: what a node at work is told
  /// (`SpawnSeed.steer`), and what the graph editor is asked about (they leave the queue once its
  /// decision is on record).
  List<QueuedMessage> peek() => List.of(_queue);

  /// The budget the run shares with others (a task board's), checked with its own limits.
  SharedRunBudget? budget;

  /// The journal of what the run changes (a task board's, with `undo`); helpers and graph nodes
  /// share it, as they share the budget.
  TaskUndoJournal? undo;

  /// Take every queued message, oldest first; with [only], those of them that are still queued.
  List<QueuedMessage> drain([List<QueuedMessage>? only]) {
    final all = _queue;
    if (only == null) {
      _queue = [];
      return all;
    }
    _queue = [
      for (final m in all)
        if (!only.contains(m)) m,
    ];
    return [
      for (final m in all)
        if (only.contains(m)) m,
    ];
  }

  /// A subagent started under this run; returns what unregisters it.
  void Function() registerSubagent(SubagentInfo info, void Function() stop) {
    _children[info.id] = (info: info, stop: stop);
    return () => _children.remove(info.id);
  }
}

/// A new control for one run (`createRunControl`).
RunControl createRunControl() => RunControl();
