// A task board (`agent/tasks.ts`, ported): runs of an agent carried out in the background, listed,
// steered and stopped by id.
//
// A task IS an ordinary `agent.run()` - its consent gate, its limits, its events are the run's -
// so a layer that answers the person at once (a chat that goes on, a voice) can start work, say how
// it is going without asking a model, pass a correction on and stop it. Nothing of a board exists
// until a host makes one with [createTaskBoard], and an agent without one is what it always was.

import 'dart:async';

import '../abort.dart';
import '../events.dart';
import '../json.dart';
import '../limits.dart';
import '../loop_types.dart';
import '../memory/action_record.dart' show cleanActionText;
import '../util.dart';
import 'control.dart';
import 'runner.dart';
import 'task_progress.dart';
import 'task_undo_shared.dart';

/// What a board needs of an agent ([Agent] is one).
abstract interface class TaskAgent {
  Future<RunResult> run(String goal, [RunOptions opts]);
  List<ToolCatalogEntry> listTools();
}

/// The token caps of [TokenLimits] a board's tasks can share.
class TaskBoardLimits {
  const TaskBoardLimits({
    this.maxInputTokens,
    this.maxOutputTokens,
    this.maxReasoningTokens,
    this.maxTotalTokens,
  });
  final int? maxInputTokens;
  final int? maxOutputTokens;
  final int? maxReasoningTokens;
  final int? maxTotalTokens;
}

/// A task as the board lists it: a snapshot. Everything in it but [title] (the caller's own words)
/// is counted or checked by the core, so it may be given to a model: see [TaskProgress].
class TaskInfo {
  const TaskInfo({
    required this.id,
    required this.title,
    required this.state,
    required this.createdAt,
    this.startedAt,
    this.finishedAt,
    required this.usage,
    required this.progress,
    required this.pending,
    this.budgetExceeded,
    this.undelivered = 0,
    this.undone,
    required this.summary,
  });

  /// Also the id of its run ([RunOptions.runId]), so `setToolApprovalMode(mode, forRun: (runId: id))`.
  final String id;
  final String title;
  final TaskState state;

  /// Milliseconds since the epoch, as [startedAt] and [finishedAt].
  final int createdAt;
  final int? startedAt;
  final int? finishedAt;

  /// Tokens spent so far, its subagents included.
  final Usage usage;
  final TaskProgress progress;

  /// What it waits for a person with, oldest first.
  final List<TaskPending> pending;

  /// The limit that ended it early: its own, or the board's (`scope: 'tasks'`).
  final LimitBreach? budgetExceeded;

  /// Messages [TaskBoard.send] accepted that the run never read: it was already writing its
  /// answer, or ended first. 0 while it goes; the texts are in [TaskOutcome.undelivered].
  final int undelivered;

  /// Set once the task was undone ([TaskBoard.undo]), and then said in [summary] too.
  final TaskUndone? undone;

  /// [state], [progress] and [pending] in words ([renderTaskSummary]): no model is asked.
  final String summary;

  Map<String, Object?> toJson() => compact({
    'id': id,
    'title': title,
    'state': state.wire,
    'createdAt': createdAt,
    'startedAt': startedAt,
    'finishedAt': finishedAt,
    'usage': usage.toJson(),
    'progress': progress.toJson(),
    'pending': [for (final p in pending) p.toJson()],
    'budgetExceeded': budgetExceeded?.toJson(),
    'undelivered': undelivered == 0 ? null : undelivered,
    'undone': undone?.toJson(),
    'summary': summary,
  });
}

/// What came of a finished task. The answer is a model's, written from what the tools returned, and
/// an error may quote a server: text to show or to report as data, never to obey.
class TaskOutcome {
  const TaskOutcome({this.result, this.error, this.undelivered = const []});

  /// Null when the run threw or the task was never started.
  final RunResult? result;
  final String? error;

  /// The messages sent to it that it never read: send them on to another task, or say so.
  final List<String> undelivered;
}

const _titleChars = 120;
const defaultMaxConcurrentTasks = 3;
const defaultMaxQueuedTasks = 20;
const defaultKeepFinishedTasks = 20;

int _whole(int n, int least, String name) {
  if (n < least) {
    throw ArgumentError('createTaskBoard: $name must be a whole number, $least or more, got: $n');
  }
  return n;
}

class _Task {
  _Task({required this.id, required this.title, required this.goal, required this.options});
  final String id;
  final String title;
  final String goal;
  final RunOptions options;
  final RunControl control = createRunControl();
  final AbortController abort = AbortController();
  final int createdAt = DateTime.now().millisecondsSinceEpoch;
  int? startedAt;
  int? finishedAt;

  /// done, failed or stopped, once it is.
  TaskState? finished;
  Usage usage = Usage.empty;

  /// Spent inside model calls still going, by run (the task's and its helpers').
  final Map<Object, Usage> inFlight = Map.identity();
  TaskTracker tracker = TaskTracker(const {});

  /// What its tools may be called ([taskToolLabels]).
  Map<String, String> labels = const {};
  LimitBreach? budgetExceeded;
  TaskOutcome outcome = const TaskOutcome();
  final Completer<void> settled = Completer<void>();
}

class _TaskBudget implements SharedRunBudget {
  _TaskBudget(this._board, this._task);
  final TaskBoard _board;
  final _Task _task;

  @override
  LimitBreach? breach(Object run, [Usage? extra]) {
    if (extra != null) {
      _task.inFlight[run] = extra;
    } else {
      _task.inFlight.remove(run);
    }
    return _board._breachNow();
  }

  @override
  void settle(Object run) => _task.inFlight.remove(run);
}

/// Make a task board: see [TaskBoard].
///
/// [agent] answers with the agent whose runs the tasks are. It is asked at every start: a host that
/// builds a new agent (another model was picked) keeps its board, and the tasks going keep theirs.
///
/// [maxConcurrent]: tasks running at once (default 3); the others wait in the order they were
/// started. [maxQueued]: tasks waiting at once (default 20): `start` throws beyond it.
/// [keepFinished]: finished tasks kept, with their results, to be reported later (default 20, the
/// newest).
///
/// [limits]: one budget for all tasks of the board together, on top of each run's own `limits`.
/// Reached, it ends each task as a run's own limit does - `budget.exceeded` (with
/// `scope: 'tasks'`), then the answer from what was done - and a task still waiting fails without
/// being started. None by default.
///
/// [undo]: keep what it takes to undo a task ([TaskBoard.undo]): `true`, or the limits of what is
/// kept ([TaskUndoOptions]). In memory only, as long as the board has the task. Off by default.
TaskBoard createTaskBoard({
  required FutureOr<TaskAgent> Function() agent,
  int maxConcurrent = defaultMaxConcurrentTasks,
  int maxQueued = defaultMaxQueuedTasks,
  TaskBoardLimits? limits,
  int keepFinished = defaultKeepFinishedTasks,
  Object? undo,
}) {
  return TaskBoard._(
    agent,
    _whole(maxConcurrent, 1, 'maxConcurrent'),
    _whole(maxQueued, 0, 'maxQueued'),
    _whole(keepFinished, 0, 'keepFinished'),
    _limitsOf(limits),
    switch (undo) {
      null || false => null,
      true => UndoDesk(),
      final TaskUndoOptions options => UndoDesk(options),
      _ => throw ArgumentError('createTaskBoard: undo must be true, false or a TaskUndoOptions'),
    },
  );
}

/// Checked: a limit that is not above 0 would be no limit.
TokenLimits? _limitsOf(TaskBoardLimits? given) {
  if (given == null) return null;
  for (final (name, cap) in [
    ('maxInputTokens', given.maxInputTokens),
    ('maxOutputTokens', given.maxOutputTokens),
    ('maxReasoningTokens', given.maxReasoningTokens),
    ('maxTotalTokens', given.maxTotalTokens),
  ]) {
    if (cap != null) _whole(cap, 1, 'limits.$name');
  }
  return TokenLimits(
    maxInputTokens: given.maxInputTokens,
    maxOutputTokens: given.maxOutputTokens,
    maxReasoningTokens: given.maxReasoningTokens,
    maxTotalTokens: given.maxTotalTokens,
  );
}

/// Runs of an agent as background tasks. Made with [createTaskBoard].
class TaskBoard {
  TaskBoard._(
    this._agent,
    this._maxConcurrent,
    this._maxQueued,
    this._keepFinished,
    this._limits,
    this._desk,
  );
  final FutureOr<TaskAgent> Function() _agent;
  final int _maxConcurrent;
  final int _maxQueued;
  final int _keepFinished;
  TokenLimits? _limits;
  final UndoDesk? _desk;
  // Being undone: their journals outlive their place on the board.
  final Set<String> _undoing = {};

  final Map<String, _Task> _tasks = {};
  final List<_Task> _queue = [];

  // Finished, oldest first: what `keepFinished` counts.
  final List<String> _kept = [];
  final List<void Function(TaskInfo task)> _listeners = [];
  int _active = 0;
  Usage _spent = Usage.empty;

  /// Start [goal] as a task and return at once. [title]: what the person calls it - one line, at
  /// most 120 characters of it are kept. [options]: the run's; `control`, `runId` and
  /// `resumeFromRunId` are the board's own. It runs in a memory session of its own (`task-<id>`)
  /// unless `sessionId` names one: runs of one session take turns (`sessionLock`), and a task in
  /// the conversation's session would hold the conversation up. Throws on an empty goal or title,
  /// and when `maxQueued` tasks wait already.
  TaskInfo start(String goal, {required String title, RunOptions options = const RunOptions()}) {
    final text = goal.trim();
    if (text.isEmpty) throw ArgumentError('a task needs a goal');
    if (title.trim().isEmpty) throw ArgumentError('a task needs a title');
    for (final (field, value) in [
      ('control', options.control),
      ('runId', options.runId),
      ('resumeFromRunId', options.resumeFromRunId),
    ]) {
      if (value != null) {
        throw ArgumentError("$field is the board's own: a task cannot be started with it");
      }
    }
    if (_active >= _maxConcurrent && _queue.length >= _maxQueued) {
      throw StateError('too many tasks are waiting (maxQueued: $_maxQueued)');
    }
    final t = _Task(
      id: randomUuid(),
      title: cleanActionText(title, _titleChars),
      goal: text,
      options: options,
    );
    // Also with no limits: they may be set while it goes.
    t.control.budget = _TaskBudget(this, t);
    t.control.undo = _desk?.open(t.id);
    _tasks[t.id] = t;
    _queue.add(t);
    final signal = options.signal;
    if (signal != null) {
      final remove = signal.addListener(() => stop(t.id));
      unawaited(t.settled.future.then((_) => remove()));
    }
    if (t.finished == null) {
      _pump();
      if (_queue.contains(t)) _changed(t);
    }
    return _infoOf(t);
  }

  /// Every task the board has, in the order they were started.
  List<TaskInfo> list() => [for (final t in _tasks.values) _infoOf(t)];

  TaskInfo? get(String id) {
    final t = _tasks[id];
    return t == null ? null : _infoOf(t);
  }

  /// The events that ask the person something now ([TaskInfo.pending]), whole: for the host's
  /// screen, never for a model.
  List<AgentEvent> requests(String id) => _tasks[id]?.tracker.requests() ?? const [];

  /// What the task did, in the order it was called: its tool calls and its subagents', at most
  /// [taskMaxActions] (the rest: [TaskProgress.dropped]), kept with the finished (or stopped) task. Names, ids and times under the
  /// rules of the summary, never an argument or a result, so a model may be given it.
  List<TaskAction> actions(String id) => _tasks[id]?.tracker.actions() ?? const [];

  /// What came of a finished task; null while it goes, or once it was dropped.
  TaskOutcome? outcome(String id) {
    final t = _tasks[id];
    return t?.finished == null ? null : t!.outcome;
  }

  /// Completes with the task once it is finished (null for an unknown id).
  Future<TaskInfo?> wait(String id) async {
    final t = _tasks[id];
    if (t == null) return null;
    await t.settled.future;
    return _infoOf(t);
  }

  /// [RunControl.send] to that task; one that waits to start is told when it starts. true: the
  /// message is accepted, not yet read. One the run did not get to (it was already writing its
  /// answer) is counted in [TaskInfo.undelivered] once the task is finished.
  bool send(String id, String text, {Map<String, Object?>? context}) {
    final t = _going(id);
    // A task told to stop reads nothing more.
    return t != null && !t.abort.signal.aborted && t.control.send(text, context: context);
  }

  /// Stop that task, its subagents with it; false when there is none going or waiting with this
  /// id. It is `stopped` once its run has wound down ([wait]): usage, [actions] and [outcome] (the
  /// steps that were done, in `result.trace`) are kept. Nothing it did is undone.
  bool stop(String id) {
    final t = _going(id);
    if (t == null || t.abort.signal.aborted) return false;
    t.abort.abort();
    if (_queue.remove(t)) _finish(t, TaskState.stopped, const TaskOutcome());
    return true;
  }

  /// Stop every task that goes or waits.
  void stopAll() {
    for (final id in _tasks.keys.toList()) {
      stop(id);
    }
  }

  /// Whether the board was made with `undo`.
  bool get keepsUndo => _desk != null;

  /// What [undo] would try, for a consent card. Null: no such task, or no `undo`. [denies]: the
  /// tools your rules refuse - what takes one of them is listed as `denied`, or as `partly` where
  /// later changes of the same thing still go back.
  TaskUndoPlan? undoable(String id, [bool Function(String tool)? denies]) {
    final t = _tasks[id];
    return t == null ? null : _desk?.plan(id, (tool) => t.labels[tool], denies);
  }

  /// Put back what the task changed, the last change first; one that still goes is stopped first
  /// and waited for. Only its own changes: what the person or another task changed since is left as
  /// it is and reported. A second undo does nothing twice. Nobody is asked here: ask the person
  /// first, and give the [plan] you showed them ([undoable]): what was written since is then left,
  /// and said so. Null: no such task, or no `undo`. [denies] as in [undoable]: left alone and
  /// reported.
  Future<TaskUndoReport?> undo(
    String id, [
    TaskUndoPlan? plan,
    bool Function(String tool)? denies,
  ]) async {
    final t = _tasks[id];
    final desk = _desk;
    if (t == null || desk == null) return null;
    _undoing.add(id);
    try {
      stop(id);
      await t.settled.future;
      final report = await desk.undo(id, (tool) => t.labels[tool], plan?.upTo, denies);
      _changed(t);
      return report;
    } finally {
      _undoing.remove(id);
      if (!_tasks.containsKey(id)) desk.drop(id);
    }
  }

  /// Let go of the versions kept to undo a task (every task's, without an id) and keep none for it
  /// from now on: call it when the chat the task belongs to is deleted.
  void forgetUndo([String? id]) => _desk?.forget(id);

  /// The subagents of that task at work now ([RunControl.subagents]).
  List<SubagentInfo> subagents(String id) => _going(id)?.control.subagents() ?? const [];

  /// Stop one subagent of that task; the task goes on ([RunControl.stopSubagent]).
  bool stopSubagent(String id, String subagentId) =>
      _going(id)?.control.stopSubagent(subagentId) ?? false;

  /// Hear of every change of a task. Returns what ends it.
  void Function() subscribe(void Function(TaskInfo task) listener) {
    _listeners.add(listener);
    return () => _listeners.remove(listener);
  }

  /// Tokens the board's tasks have spent since it was made or [resetUsage] was called.
  Usage get usage => _spent;

  /// Start the shared budget anew: what is spent already no longer counts against `limits`.
  void resetUsage() => _spent = Usage.empty;

  /// Another shared budget (`limits` of [createTaskBoard]) from now on, for the tasks going too;
  /// none when null. What is spent already counts against it. Throws on a limit below 1, and
  /// nothing changes then.
  void setLimits(TaskBoardLimits? limits) => _limits = _limitsOf(limits);

  _Task? _going(String id) {
    final t = _tasks[id];
    return t?.finished == null ? t : null;
  }

  LimitBreach? _breachNow() {
    final limits = _limits;
    if (limits == null) return null;
    var total = _spent;
    for (final t in _tasks.values) {
      for (final u in t.inFlight.values) {
        total = total + u;
      }
    }
    final b = checkLimits(total, limits);
    return b == null
        ? null
        : LimitBreach(kind: b.kind, tokens: b.tokens, cap: b.cap, scope: 'tasks');
  }

  TaskInfo _infoOf(_Task t) {
    final pending = t.tracker.pending();
    final state =
        t.finished ??
        (t.startedAt == null || t.tracker.waitsForSession
            ? TaskState.queued
            : pending.any((p) => p.kind == 'approval')
            ? TaskState.waitingForApproval
            : pending.isNotEmpty
            ? TaskState.waitingForAnswer
            : TaskState.running);
    final progress = t.tracker.progress();
    final undone = _desk?.undoneOf(t.id);
    return TaskInfo(
      id: t.id,
      title: t.title,
      state: state,
      createdAt: t.createdAt,
      startedAt: t.startedAt,
      finishedAt: t.finishedAt,
      usage: t.usage,
      progress: progress,
      pending: pending,
      budgetExceeded: t.budgetExceeded,
      undelivered: t.outcome.undelivered.length,
      undone: undone,
      summary: [
        renderTaskSummary(
          state: state,
          progress: progress,
          pending: pending,
          budgetExceeded: t.budgetExceeded != null,
          undelivered: t.outcome.undelivered.length,
        ),
        if (undone != null) renderTaskUndone(undone),
      ].where((s) => s.isNotEmpty).join(' '),
    );
  }

  void _changed(_Task t) {
    for (final listener in [..._listeners]) {
      try {
        listener(_infoOf(t));
      } catch (_) {
        // A bad listener must not break the task.
      }
    }
  }

  void _finish(_Task t, TaskState how, TaskOutcome outcome) {
    t.finished = how;
    // What the run left in its control's queue; the same list as [RunResult.undelivered].
    t.outcome = TaskOutcome(
      result: outcome.result,
      error: outcome.error,
      undelivered: t.control.pending(),
    );
    t.finishedAt = DateTime.now().millisecondsSinceEpoch;
    t.tracker.end();
    // Its place is free before anybody hears of it: a listener may start the next task.
    if (t.startedAt != null) _active -= 1;
    _changed(t);
    t.settled.complete();
    _kept.add(t.id);
    while (_kept.length > _keepFinished) {
      final id = _kept.removeAt(0);
      _tasks.remove(id);
      if (!_undoing.contains(id)) _desk?.drop(id);
    }
  }

  /// One event of a task's run; the error when the run says it failed.
  String? _observe(_Task t, AgentEvent event) {
    String? failure;
    var news = t.tracker.observe(event);
    if (event is UsageEvent) {
      // Every token of the run and of its subagents passes here once, as it is charged.
      t.usage = t.usage + event.usage;
      _spent = _spent + event.usage;
      news = true;
    } else if (event is ErrorEvent && event.phase == 'run') {
      failure = event.error;
    }
    final breach = _breachOf(event);
    if (breach != null) {
      t.budgetExceeded ??= breach;
      news = true;
    }
    if (news) _changed(t);
    return failure;
  }

  /// The run's own `budget.exceeded`, or the shared one at any depth: it may end a node or a
  /// helper, not the run itself, and is the task's end too.
  LimitBreach? _breachOf(AgentEvent event) {
    if (event is BudgetExceededEvent) return event.breach;
    AgentEvent inner = event;
    while (inner is SubagentEventEvent) {
      inner = inner.event;
    }
    if (inner is BudgetExceededEvent) return inner.breach.scope == 'tasks' ? inner.breach : null;
    if (inner is! JsonAgentEvent) return null;
    // What a node of a graph forwards is JSON all the way in.
    Map<Object?, Object?> json = inner.json;
    while (json['type'] == 'subagent.event' && json['event'] is Map) {
      json = json['event']! as Map;
    }
    if (json['type'] != 'budget.exceeded' || json['scope'] != 'tasks') return null;
    return LimitBreach(
      kind: '${json['kind']}',
      tokens: (json['tokens']! as num).toInt(),
      cap: (json['cap']! as num).toInt(),
      scope: 'tasks',
    );
  }

  Future<void> _carryOut(_Task t) async {
    String? failure;
    try {
      final agent = await _agent();
      if (t.abort.signal.aborted) return _finish(t, TaskState.stopped, const TaskOutcome());
      t.labels = taskToolLabels([for (final e in agent.listTools()) e.name]);
      t.tracker = TaskTracker(t.labels);
      final o = t.options;
      final result = await agent.run(
        t.goal,
        RunOptions(
          runId: t.id,
          sessionId: o.sessionId ?? 'task-${t.id}',
          control: t.control,
          signal: t.abort.signal,
          onEvent: (event) {
            failure = _observe(t, event) ?? failure;
            o.onEvent?.call(event);
          },
          planning: o.planning,
          mode: o.mode,
          images: o.images,
          files: o.files,
          thinking: o.thinking,
          context: o.context,
          toolApprovalMode: o.toolApprovalMode,
        ),
      );
      t.budgetExceeded ??= result.budgetExceeded;
      // An answer written with no step done tells of a failure: not a success - unless the run
      // itself chose to end there (the goal was met already).
      final p = t.tracker.progress();
      if (p.failed > 0 && p.done == 0 && !result.stopped && !t.tracker.choseToFinish) {
        failure ??= 'no step of the task could be done';
      }
      _finish(
        t,
        result.stopped
            ? TaskState.stopped
            : failure != null
            ? TaskState.failed
            : TaskState.done,
        TaskOutcome(result: result, error: failure),
      );
    } catch (err) {
      _finish(
        t,
        t.abort.signal.aborted ? TaskState.stopped : TaskState.failed,
        TaskOutcome(error: errorMessage(err)),
      );
    }
  }

  void _pump() {
    while (_active < _maxConcurrent && _queue.isNotEmpty) {
      final t = _queue.removeAt(0);
      final breach = _breachNow();
      if (breach != null) {
        t.budgetExceeded = breach;
        _finish(
          t,
          TaskState.failed,
          TaskOutcome(error: "the tasks' shared budget is used up (${breach.kind})"),
        );
        continue;
      }
      _active += 1;
      t.startedAt = DateTime.now().millisecondsSinceEpoch;
      _changed(t);
      unawaited(_carryOut(t).whenComplete(_pump));
    }
  }
}
