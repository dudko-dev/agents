// The tools with which a fast model that talks to the person - a chat's, a realtime voice's -
// starts, follows, corrects and stops the tasks of a board, while the work runs in them
// (`agent/task-dispatcher.ts`, ported).
//
// A SECURITY BOUNDARY, on both sides:
//
//  - what the model asks for may come from overheard speech, so a call does what the board allows
//    and no more: known tools and arguments only, ids of this board only, texts cleaned and
//    limited, and nothing here approves, answers or changes how a run asks for consent;
//  - what the model reads may hold a third party's words (a task's answer, an error), so every text
//    of a task is cleaned, capped and quoted line by line ("| "), next to a note saying that it is
//    data; of the tool calls it reads catalogue names and counts.
//
// A call never throws: a refusal is a result the model can explain. `test/task_dispatcher_test.dart`
// has a test per guard ("guard: ..."); those of `task_undo` (off unless `undo` is given) are in
// `test/task_undo_test.dart`.

import 'dart:async';
import 'dart:math' as math;

import '../abort.dart';
import '../json.dart';
import '../memory/action_record.dart' show cleanActionText;
import '../page_context.dart' show cleanPageContextText;
import '../prompts.dart';
import '../tools/approval.dart' show ToolPermission, decideToolPermission;
import 'runner.dart';
import 'task_progress.dart';
import 'task_undo_shared.dart';
import 'tasks.dart';

/// A tool as a function declaration: for a realtime transport's functions or a chat model.
class TaskDispatcherTool {
  const TaskDispatcherTool({
    required this.name,
    required this.description,
    required this.parameters,
  });
  final String name;
  final String description;

  /// JSON Schema. Unknown arguments are refused by [TaskDispatcher.execute], though the schema does
  /// not say so.
  final Map<String, Object?> parameters;

  Map<String, Object?> toJson() => {
    'name': name,
    'description': description,
    'parameters': parameters,
  };
}

class TaskCallCounts {
  const TaskCallCounts({
    this.succeeded = 0,
    this.failed = 0,
    this.unanswered = 0,
    this.recovered = 0,
    this.refused = 0,
    this.retried = 0,
  });
  final int succeeded;

  /// Failures that stand; a rule, a mode or a time limit that refused is one too. Of a tool that
  /// may change something also those after which only a call with OTHER arguments succeeded
  /// ([retried]).
  final int failed;

  /// No answer came (yet). Once the task is over: it may have taken effect all the same.
  final int unanswered;

  /// Failed "on the way": the same call, with the same arguments, succeeded on a later try. For a
  /// read-only tool any later success of it is enough.
  final int recovered;

  /// Refused by the person.
  final int refused;

  /// How many of [failed] were followed by a call of the same tool that succeeded with other
  /// arguments: perhaps a corrected try, perhaps another person or item. Never for read-only tools.
  final int retried;

  TaskCallCounts _plus(TaskAction a, {required bool changing}) {
    final again = a.failure == 'retried';
    final failure = a.ok != false
        ? null
        : again
        ? (changing ? 'failed' : 'recovered')
        : (a.failure ?? 'failed');
    return TaskCallCounts(
      succeeded: succeeded + (a.ok == true ? 1 : 0),
      failed: failed + (failure == 'failed' ? 1 : 0),
      unanswered: unanswered + (a.ok == null ? 1 : 0),
      recovered: recovered + (failure == 'recovered' ? 1 : 0),
      refused: refused + (failure == 'refused' ? 1 : 0),
      retried: retried + (again && changing ? 1 : 0),
    );
  }

  Map<String, Object?> toJson() => {
    'succeeded': succeeded,
    'failed': failed,
    'unanswered': unanswered,
    if (recovered > 0) 'recovered': recovered,
    if (refused > 0) 'refused': refused,
    if (retried > 0) 'retried': retried,
  };
}

/// The calls of one named tool ([TaskCallDigest.tools]).
class TaskToolCalls {
  const TaskToolCalls({required this.name, required this.changing, required this.counts});
  final String name;
  final bool changing;
  final TaskCallCounts counts;

  Map<String, Object?> toJson() => {'name': name, 'changing': changing, ...counts.toJson()};
}

/// What a task's tool calls came to: catalogue names and counts, nothing else
/// ([TaskBoard.actions]).
class TaskCallDigest {
  const TaskCallDigest({
    required this.changing,
    required this.reads,
    required this.other,
    required this.tools,
    this.notRun = 0,
    this.uncounted = 0,
  });

  /// Calls of catalogue tools not known to be read-only.
  final TaskCallCounts changing;

  /// Calls of read-only tools.
  final TaskCallCounts reads;

  /// Calls the board does not name (one of the agent's own, a name made up): of unknown effect.
  final TaskCallCounts other;

  /// The named tools: first every one that may change something and has a failed or an unanswered
  /// call, then the others up to 8 in all.
  final List<TaskToolCalls> tools;

  /// Calls that never ran: wrong arguments, or no such tool. In no other count.
  final int notRun;

  /// Earlier calls that succeeded, of which the board no longer has the names.
  final int uncounted;

  Map<String, Object?> toJson() => compact({
    'changing': changing.toJson(),
    'reads': reads.toJson(),
    'other': other.toJson(),
    'tools': [for (final t in tools) t.toJson()],
    'notRun': notRun == 0 ? null : notRun,
    'uncounted': uncounted == 0 ? null : uncounted,
  });
}

/// A task as the model may read it: [title] and [summary] are quoted ("| ").
class TaskReport {
  const TaskReport({
    required this.id,
    required this.title,
    required this.state,
    required this.summary,
    required this.approvals,
    required this.questions,
    this.trouble = const [],
    this.undelivered = 0,
    this.budgetExceeded = false,
    required this.calls,
  });
  final String id;
  final String title;
  final TaskState state;

  /// The board's summary, and what the calls came to: "Not everything worked. ..." when so.
  final String summary;

  /// What waits for the person now (`pending`).
  final int approvals;
  final int questions;

  /// What still stands against a task that is over; empty while it goes, and when nothing does.
  /// `failed`: its state is, the run came to nothing; `failed-steps`: steps that failed and were not
  /// planned again with success; `failed-calls`: a call that may have changed something failed, and
  /// the same call did not succeed later, whatever a new plan did;
  /// `failed-lookups`: every lookup failed; `unanswered-calls`: a call that may have changed
  /// something never answered; `undelivered`; `budget`. What the person refused is not trouble.
  final List<String> trouble;
  final int undelivered;
  final bool budgetExceeded;
  final TaskCallDigest calls;

  Map<String, Object?> toJson() => compact({
    'id': id,
    'title': title,
    'state': state.wire,
    'summary': summary,
    'pending': {'approvals': approvals, 'questions': questions},
    'trouble': trouble.isEmpty ? null : trouble,
    'undelivered': undelivered == 0 ? null : undelivered,
    'budgetExceeded': budgetExceeded ? true : null,
    'calls': calls.toJson(),
  });
}

/// A task that `task_start` must not do a second time (`openTasks` of [createTaskDispatcher]).
class TaskDispatcherOpenTask {
  const TaskDispatcherOpenTask({required this.id, this.state, this.asked});

  /// Of a task of the board; another id is left out.
  final String id;

  /// What the model is told it is: `unfinished`, or a state as the board names it (the default,
  /// [TaskState.wire]).
  final String? state;

  /// What was asked of it, in the person's words.
  final String? asked;
}

/// A change of a task that is worth saying aloud.
class TaskDispatcherEvent {
  const TaskDispatcherEvent({
    required this.reason,
    required this.id,
    required this.task,
    this.tool,
    this.asked = false,
  });

  /// `finished`, `failed`, `stopped`, `needs-approval` or `needs-answer`.
  final String reason;
  final String id;

  /// The task as `task_status` gives it: may be handed to the model, with [note].
  final TaskReport task;
  String get note => taskDispatcherNote;

  /// The tool the approval is for, where it may be named.
  final String? tool;

  /// `task_stop` ended it: its answer says so.
  final bool asked;

  Map<String, Object?> toJson() => compact({
    'reason': reason,
    'tool': tool,
    'asked': asked ? true : null,
    'id': id,
    'task': task.toJson(),
    'note': note,
  });
}

const _digestTools = 8;
const _named = 3;

/// The longest error text of a failed task the model is given.
const _failureChars = 300;

/// The most of what was asked of an open task, its line marks included.
const _askedChars = 200;
const _idChars = 128;
const _nameChars = 60;

/// The longest wait of the TypeScript core's timer: the same limit here.
const _maxTimerMs = 0x7fffffff;

const _tooMany = 'No more tasks can be taken now. One must finish, or be stopped, first.';
const _noBudget = "The tasks' shared token budget is used up: nothing was started.";
const _notStarted = 'The task could not be started.';
const _noSuchTask =
    'There is no task with this id (old finished ones are dropped). task_status without an id lists them.';
const _cancelled = 'The call was taken back before it began: nothing was done.';
const _unexpected = 'The call failed. task_status shows how the tasks are.';
const _steered =
    'Accepted, not read yet: the task considers it at its next step, or not at all if it is already writing its answer.';
const _steeredQueued = 'Accepted: the task has not started yet and reads it when it does.';
const _notGoing = 'The task is over or stopping: it did not get the message.';
const _stopped = 'Stopped. What was already done is not undone.';
const _stoppedLate = 'It ended by itself before the stop took effect.';
const _failedFirst = 'It failed before the stop took effect.';
const _stopping =
    'Told to stop, but not ended yet: more may still turn out to be done. Check with task_status.';
const _nothingGoing = 'No task was running or waiting.';
const _canUndo = 'task_undo can put back what can be, if the person asks for it.';
const _notAsked =
    'Nothing was undone: the person has not clearly asked, in their own words of this turn, to undo this task. Ask them to say what to undo.';
const _notAllowed = 'Nothing was undone: it was not allowed.';
const _undoTakenBack = 'Nothing was undone: the call was taken back.';
const _undoStopped = 'The task itself was stopped.';
const _undoLater =
    'Nothing was undone: the task was told to stop but has not ended yet. Say so, and try again when it has.';
const _noText = 'The task left no answer.';
const _goingOn = 'The task is not finished: there is no result yet.';
const _whichTask = 'Give either the id of one task or "all": true.';

/// The `undo` of a `task_undo` answer: the parts of a [TaskUndoReport] that hold something
/// (`undone`, `already`, `partly`, `changed`, `unavailable`, `failed`, `busy`, `lost`), each thing
/// as "| file /report.md".
typedef TaskUndoAnswer = Map<String, List<String>>;

const _undoNamed = 10;
const _undoNameChars = 120;

TaskUndoAnswer _undoAnswerOf(TaskUndoReport report) => {
  for (final (kind, items) in [
    ('undone', report.undone),
    ('already', report.already),
    ('partly', report.partly),
    ('changed', report.changed),
    ('unavailable', report.unavailable),
    ('failed', report.failed),
    ('busy', report.busy),
    ('denied', report.denied),
    ('lost', report.lost),
  ])
    if (items.isNotEmpty)
      kind: [
        for (final item in items.take(_undoNamed))
          '| ${item.kind} ${cleanActionText(item.name, _undoNameChars)}',
      ],
};

Map<String, Object?> _string(String description, [int? maxLength]) =>
    compact({'type': 'string', 'description': description, 'maxLength': maxLength});
Map<String, Object?> _object(Map<String, Object?> properties, [List<String> required = const []]) =>
    {'type': 'object', 'properties': properties, if (required.isNotEmpty) 'required': required};

int _whole(int n, int least, String name) {
  if (n < least) {
    throw ArgumentError(
      'createTaskDispatcher: $name must be a whole number, $least or more, got: $n',
    );
  }
  return n;
}

// What the page context's cleaner leaves of the characters nobody sees (tags, variation selectors,
// fillers); the line and paragraph separators and lone surrogates too.
final _separators = RegExp('[\\u2028\\u2029]');
final _unseen = RegExp(r'\p{Default_Ignorable_Code_Point}|\p{Surrogate}', unicode: true);
String _cleanLines(String text) =>
    cleanPageContextText(text.replaceAll(_separators, '\n').replaceAll(_unseen, ''));

/// A task's text as data: cleaned, every line marked, at most [max] characters in all.
({String text, bool truncated}) _quote(String value, int max) {
  final lines = _cleanLines(value);
  if (lines.isEmpty) return (text: '', truncated: false);
  final text = '| ${lines.replaceAll('\n', '\n| ')}';
  if (text.length <= max) return (text: text, truncated: false);
  // Not between the halves of a pair.
  final high = text.codeUnitAt(max - 1);
  return (
    text: text.substring(0, high >= 0xd800 && high <= 0xdbff ? max - 1 : max),
    truncated: true,
  );
}

bool _isOver(TaskState state) =>
    state == TaskState.done || state == TaskState.failed || state == TaskState.stopped;

TaskCallDigest _digestOf(
  List<TaskAction> actions,
  ({int succeeded, int failed, int unanswered})? dropped,
  Set<String> readOnly,
) {
  var changing = const TaskCallCounts();
  var reads = const TaskCallCounts();
  // Of the dropped ones the names are gone: what they may have changed is not known.
  var other = TaskCallCounts(failed: dropped?.failed ?? 0, unanswered: dropped?.unanswered ?? 0);
  final byName = <String, TaskToolCalls>{};
  var notRun = 0;
  for (final a in actions) {
    if (a.failure == 'not-run') {
      notRun += 1;
      continue;
    }
    // A question is no work; the board's summary says that it got no answer.
    if (a.failure == 'no-answer') continue;
    final tool = a.tool;
    if (tool == null) {
      other = other._plus(a, changing: true);
      continue;
    }
    final changes = !readOnly.contains(tool);
    if (changes) {
      changing = changing._plus(a, changing: true);
    } else {
      reads = reads._plus(a, changing: false);
    }
    byName[tool] = TaskToolCalls(
      name: tool,
      changing: changes,
      counts: (byName[tool]?.counts ?? const TaskCallCounts())._plus(a, changing: changes),
    );
  }
  int rank(TaskToolCalls t) =>
      (t.counts.failed + t.counts.unanswered > 0
          ? 0
          : t.counts.recovered + t.counts.refused > 0
          ? 2
          : 4) +
      (t.changing ? 0 : 1);
  final sorted = [for (var r = 0; r < 6; r += 1) ...byName.values.where((t) => rank(t) == r)];
  // A write that failed is never left out.
  final most = math.max(_digestTools, sorted.where((t) => rank(t) == 0).length);
  return TaskCallDigest(
    changing: changing,
    reads: reads,
    other: other,
    tools: sorted.take(most).toList(),
    notRun: notRun,
    uncounted: dropped?.succeeded ?? 0,
  );
}

/// The calls in words, from a template: '' when there is nothing to say.
String _wordsOf(TaskCallDigest calls, bool over) {
  String names(int Function(TaskCallCounts c) kind, {bool? changing, bool all = false}) {
    final used = [
      for (final t in calls.tools)
        if ((changing == null || t.changing == changing) && kind(t.counts) > 0) t.name,
    ];
    final most = all ? used.length : _named;
    return used.isEmpty
        ? ''
        : ' (${used.take(most).join(', ')}${used.length > most ? ' and more' : ''})';
  }

  String line(String head, TaskCallCounts counts, bool named) {
    // A write that failed or may have happened is always named.
    String part(int Function(TaskCallCounts c) kind, String words, {bool all = true}) =>
        kind(counts) == 0
        ? ''
        : '${kind(counts)} $words${named ? names(kind, changing: true, all: all) : ''}';
    final parts = [
      part((c) => c.failed, 'failed'),
      part(
        (c) => c.unanswered,
        over ? 'never answered and may have taken effect' : 'not answered yet',
      ),
      part((c) => c.succeeded, 'succeeded', all: false),
    ].where((p) => p.isNotEmpty);
    return parts.isEmpty ? '' : '$head: ${parts.join(', ')}.';
  }

  final TaskCallDigest(:changing, :reads, :other, :notRun, :uncounted) = calls;
  String plural(int n, String word) => '$n $word${n == 1 ? '' : 's'}';
  final recovered = changing.recovered + reads.recovered + other.recovered;
  final refused = changing.refused + reads.refused + other.refused;
  final retried = changing.retried + other.retried;
  return [
    line('Calls that may change something', changing, true),
    line('Other calls', other, false),
    if (retried > 0)
      'After ${plural(retried, 'failed call')}${names((c) => c.retried)} a later one with '
          'other details worked, so it is not certain that what failed was made good.',
    if (reads.failed > 0)
      '${plural(reads.failed, 'lookup')} failed${names((c) => c.failed, changing: false)}.',
    if (recovered > 0)
      '${plural(recovered, 'call')} failed on the way${names((c) => c.recovered)}.',
    if (refused > 0) 'The person refused ${plural(refused, 'call')}${names((c) => c.refused)}.',
    if (notRun > 0)
      '${plural(notRun, 'call')} never ran: wrong arguments, or a tool that does not exist.',
    if (uncounted > 0) 'Not counted here: $uncounted earlier that succeeded.',
  ].where((p) => p.isNotEmpty).join(' ');
}

typedef _Json = Map<String, Object?>;

_Json _refusal(String error, String message) => {'ok': false, 'error': error, 'message': message};

class _Refused implements Exception {
  _Refused(this.result);
  factory _Refused.invalid(String message) => _Refused(_refusal('invalid-arguments', message));
  final _Json result;
}

/// Make the tools of a model that manages the tasks of [board]: see [TaskDispatcher].
///
/// [tools] answers with the catalogue of the agent whose runs the tasks are:
/// `() => agent.listTools()`. It tells the calls that only read from those that may have changed
/// something; a tool that is not in it, or is not marked read-only, may have. Of an MCP server's
/// tools all must be.
///
/// [agentName]: what the person calls the agent, said in the prompt, so that the model knows when it
/// is addressed. One line, at most 60 characters are kept. None by default.
///
/// [runOptions]: the options of every task it starts, asked at each start. The model sets none of
/// them.
///
/// [maxTitleChars]: the longest title kept (120, what the board keeps); a longer one is cut.
/// [maxInstructionsChars] (8000), [maxMessageChars] (2000): longer ones are refused, never cut.
/// [maxResultChars]: the longest result text the model is given (2000), its line marks included.
/// [maxTasks]: tasks described in one answer (10): those going first, then the newest finished.
/// [stopWaitMs]: how long `task_stop` waits for a run to wind down before it answers (5000;
/// no more than 2^31 - 1).
///
/// [openTasks]: the tasks that `task_start` must not do a second time, asked at each start: those
/// going, and those the host holds unfinished. With it given, `task_start` takes `separate`, and
/// without it nothing is started while one is listed: the answer names them (`open`), and the model
/// either passes what was said on with `task_steer` or starts again with `separate: true`. A task
/// listed must take a `task_steer`: a finished one only where the host goes on with it. None by
/// default: every `task_start` starts.
///
/// [undo]: the tool `task_undo`, which puts back what a task changed when the person asks for it.
/// The board must keep what that takes (`createTaskBoard(undo: true)`). Off by default.
TaskDispatcher createTaskDispatcher({
  required TaskBoard board,
  required List<ToolCatalogEntry> Function() tools,
  String? agentName,
  RunOptions Function()? runOptions,
  int maxTitleChars = 120,
  int maxInstructionsChars = 8000,
  int maxMessageChars = 2000,
  int maxResultChars = 2000,
  int maxTasks = 10,
  int stopWaitMs = 5000,
  List<TaskDispatcherOpenTask> Function()? openTasks,
  TaskDispatcherUndo? undo,
}) {
  if (undo != null && !board.keepsUndo) {
    throw ArgumentError(
      'createTaskDispatcher: `undo` needs a board made with createTaskBoard(undo: ...)',
    );
  }
  return TaskDispatcher._(
    board,
    tools,
    cleanActionText((agentName ?? '').replaceAll('"', "'"), _nameChars),
    runOptions,
    _whole(maxTitleChars, 2, 'maxTitleChars'),
    _whole(maxInstructionsChars, 1, 'maxInstructionsChars'),
    _whole(maxMessageChars, 1, 'maxMessageChars'),
    _whole(maxResultChars, 10, 'maxResultChars'),
    _whole(maxTasks, 1, 'maxTasks'),
    math.min(_whole(stopWaitMs, 0, 'stopWaitMs'), _maxTimerMs),
    openTasks,
    undo,
  );
}

/// The tools of a model that talks to the person and manages background tasks. Made with
/// [createTaskDispatcher].
class TaskDispatcher {
  TaskDispatcher._(
    this._board,
    this._catalog,
    this._name,
    this._runOptions,
    this._maxTitle,
    this._maxInstructions,
    this._maxMessage,
    this._maxResult,
    this._maxTasks,
    this._stopWaitMs,
    this._openTasks,
    this._undo,
  ) : _askUndo = _undo == null ? null : createUndoAsk(_undo);
  final TaskBoard _board;
  final List<ToolCatalogEntry> Function() _catalog;
  final String _name;
  final RunOptions Function()? _runOptions;
  final int _maxTitle;
  final int _maxInstructions;
  final int _maxMessage;
  final int _maxResult;
  final int _maxTasks;
  final int _stopWaitMs;
  final List<TaskDispatcherOpenTask> Function()? _openTasks;
  final TaskDispatcherUndo? _undo;
  final Future<bool> Function(String id, String title, List<String> others, [AbortSignal? signal])?
  _askUndo;

  static const _idOf = 'The id of the task, as task_start or task_status gave it.';

  /// For the model's system prompt, next to the host's own words: [taskDispatcherPrompt], after a
  /// line with the agent's name when it has one.
  String get prompt => [
    if (_name != '?') taskDispatcherName.replaceFirst('{name}', _name),
    taskDispatcherPrompt,
    if (_openTasks != null) taskOpenPrompt,
    if (_undo != null) taskUndoPrompt,
  ].join('\n');

  late final List<TaskDispatcherTool> tools = List.unmodifiable([
    TaskDispatcherTool(
      name: 'task_start',
      description: _openTasks == null
          ? taskStartDescription
          : '$taskStartDescription $taskStartOpenDescription',
      parameters: _object(
        {
          'title': _string('A few words the person knows the work by.'),
          'instructions': _string(
            'All the task needs to know: it does not hear the conversation.',
            _maxInstructions,
          ),
          if (_openTasks != null)
            'separate': {'type': 'boolean', 'description': taskSeparateDescription},
        },
        ['title', 'instructions'],
      ),
    ),
    TaskDispatcherTool(
      name: 'task_status',
      description: taskStatusDescription,
      parameters: _object({'id': _string('$_idOf Leave it out for all tasks.')}),
    ),
    TaskDispatcherTool(
      name: 'task_steer',
      description: _openTasks == null ? taskSteerDescription : taskSteerOpenDescription,
      parameters: _object(
        {
          'id': _string(_idOf),
          'message': _string('What the task is to take into account.', _maxMessage),
        },
        ['id', 'message'],
      ),
    ),
    TaskDispatcherTool(
      name: 'task_stop',
      description: taskStopDescription,
      parameters: _object({
        'id': _string(_idOf),
        'all': {'type': 'boolean', 'description': 'true: stop every task.'},
      }),
    ),
    TaskDispatcherTool(
      name: 'task_result',
      description: taskResultDescription,
      parameters: _object({'id': _string(_idOf)}, ['id']),
    ),
    if (_undo != null)
      TaskDispatcherTool(
        name: 'task_undo',
        description: taskUndoDescription,
        parameters: _object({'id': _string(_idOf)}, ['id']),
      ),
  ]);

  /// Carry out a call of the model: what it answers is handed to the model as it is. `ok: false`
  /// comes with an `error` (`unknown-tool`, `invalid-arguments`, `too-long`, `unknown-task`,
  /// `busy`, `open-tasks`, `budget`, `not-started`, `not-running`, `not-finished`, `not-asked`,
  /// `not-allowed`, `cancelled`, `failed`) and a `message`. Never throws. An aborted [signal] (the
  /// model took the call back) keeps a call that has not begun from doing anything and ends the
  /// waiting of `task_stop`; it never stops a task. `task_undo`'s answer has `undo`: what became of
  /// each thing, names quoted, at most 10 of a kind.
  Future<Map<String, Object?>> execute(String name, Object? args, {AbortSignal? signal}) async {
    if (!tools.any((t) => t.name == name)) {
      return _refusal(
        'unknown-tool',
        'There is no such tool. There are: ${tools.map((t) => t.name).join(', ')}.',
      );
    }
    if (signal?.aborted ?? false) return _refusal('cancelled', _cancelled);
    try {
      final given = _read(name, args);
      return switch (name) {
        'task_start' => _start(given),
        'task_status' => _status(given),
        'task_steer' => _steer(given),
        'task_stop' => await _stop(given, signal),
        'task_undo' => await _takeBack(given, signal),
        _ => _result(given),
      };
    } on _Refused catch (e) {
      return e.result;
    } catch (_) {
      return _refusal('failed', _unexpected);
    }
  }

  // ── what the model reads ──

  /// The names under which nothing but read-only tools go.
  Set<String> _readOnlyNames() {
    try {
      final catalog = _catalog();
      final labels = taskToolLabels([for (final e in catalog) e.name]);
      final names = labels.values.toSet();
      for (final e in catalog) {
        if (!e.readOnly) names.remove(labels[e.name]);
      }
      return names;
    } catch (_) {
      // No catalogue: every call may have changed something.
      return const {};
    }
  }

  TaskReport _reportOf(TaskInfo info) {
    final over = _isOver(info.state);
    final calls = _digestOf(_board.actions(info.id), info.progress.dropped, _readOnlyNames());
    final TaskCallDigest(:changing, :reads, :other) = calls;
    // Only of a task that is over: one that goes may still put right what failed.
    final trouble = [
      if (over) ...[
        if (info.state == TaskState.failed) 'failed',
        if (info.progress.failed > 0) 'failed-steps',
        if (changing.failed + other.failed > 0) 'failed-calls',
        if (reads.failed > 0 && reads.succeeded == 0 && calls.uncounted == 0) 'failed-lookups',
        if (changing.unanswered + other.unanswered > 0) 'unanswered-calls',
        if (info.undelivered > 0) 'undelivered',
        if (info.budgetExceeded != null) 'budget',
      ],
    ];
    final summary = [
      // The board counts steps, and a step may end well around a call that did not.
      if (info.state == TaskState.done && trouble.isNotEmpty) 'Not everything worked.',
      info.summary,
      _wordsOf(calls, over),
    ].where((p) => p.isNotEmpty).join(' ');
    int waits(String kind) => info.pending.where((p) => p.kind == kind).length;
    return TaskReport(
      id: info.id,
      title: '| ${cleanActionText(info.title, _maxTitle)}',
      state: info.state,
      summary: '| $summary',
      approvals: waits('approval'),
      questions: waits('question'),
      trouble: trouble,
      undelivered: info.undelivered,
      budgetExceeded: info.budgetExceeded != null,
      calls: calls,
    );
  }

  _Json _listed(List<TaskReport> reports) => {
    'ok': true,
    if (reports.isNotEmpty) 'note': taskDispatcherNote,
    'tasks': [for (final r in reports.take(_maxTasks)) r.toJson()],
    if (reports.length > _maxTasks) 'omitted': reports.length - _maxTasks,
  };

  // ── what the model asks ──

  _Json _read(String name, Object? args) {
    final parameters = tools.firstWhere((t) => t.name == name).parameters;
    final properties = parameters['properties']! as Map<String, Object?>;
    final given = args ?? const <String, Object?>{};
    if (given is! Map) throw _Refused.invalid('The arguments must be an object.');
    final out = <String, Object?>{};
    for (final MapEntry(:key, :value) in given.entries) {
      // Models send null for "none".
      if (value == null) continue;
      final property = properties[key];
      if (property is! Map) {
        throw _Refused.invalid('$name takes only: ${properties.keys.join(', ')}.');
      }
      final type = property['type'];
      if (type == 'boolean' ? value is! bool : value is! String) {
        throw _Refused.invalid('"$key" must be a $type.');
      }
      out['$key'] = value;
    }
    for (final key in (parameters['required'] as List<String>?) ?? const <String>[]) {
      if (out[key] == null) throw _Refused.invalid('"$key" is missing.');
    }
    return out;
  }

  String _textOf(Object? value, String key, int max) {
    final text = _cleanLines(value! as String);
    if (text.isEmpty) throw _Refused.invalid('"$key" is empty.');
    if (text.length > max) {
      throw _Refused(
        _refusal('too-long', '"$key" is too long: at most $max characters. Say it shorter.'),
      );
    }
    return text;
  }

  TaskInfo _taskOf(Object? id) {
    final key = (id! as String).trim();
    final info = key.isNotEmpty && key.length <= _idChars ? _board.get(key) : null;
    if (info == null) throw _Refused(_refusal('unknown-task', _noSuchTask));
    return info;
  }

  List<TaskInfo> _going() => [
    for (final t in _board.list())
      if (!_isOver(t.state)) t,
  ];

  /// The tasks the host says must not be started again, as the model reads them.
  List<_Json> _openNow() {
    final open = <_Json>[];
    for (final task in _openTasks?.call() ?? const <TaskDispatcherOpenTask>[]) {
      final info = _board.get(task.id);
      if (info == null) continue;
      final said = _quote(task.asked ?? '', _askedChars).text;
      open.add({
        'id': info.id,
        'title': '| ${cleanActionText(info.title, _maxTitle)}',
        'state': task.state ?? info.state.wire,
        if (said.isNotEmpty) 'asked': said,
      });
    }
    return open;
  }

  _Json _start(_Json args) {
    final title = cleanActionText(args['title'], _maxTitle);
    if (title == '?') throw _Refused.invalid('"title" is empty.');
    final instructions = _textOf(args['instructions'], 'instructions', _maxInstructions);
    // Asked for the rest of a task, or for it again: that one goes on, no second one begins.
    final open = args['separate'] == true ? const <_Json>[] : _openNow();
    if (open.isNotEmpty) {
      return {
        ..._refusal('open-tasks', taskOpenMessage),
        'note': taskDispatcherNote,
        'open': open.take(_maxTasks).toList(),
        if (open.length > _maxTasks) 'omitted': open.length - _maxTasks,
      };
    }
    // What the board says of a task that ended at once: this answer says it, not an event too.
    final heard = _startHeard = <TaskInfo>[];
    TaskInfo? started;
    try {
      started = _board.start(
        instructions,
        title: title,
        options: _runOptions?.call() ?? const RunOptions(),
      );
    } catch (err) {
      // The board's own refusal; anything else is the host's options, and not for the model.
      if (err is! StateError || !err.message.startsWith('too many tasks are waiting')) {
        return _refusal('not-started', _notStarted);
      }
      final now = _going();
      final running = now.where((t) => t.startedAt != null).length;
      return {..._refusal('busy', _tooMany), 'running': running, 'waiting': now.length - running};
    } finally {
      _startHeard = null;
      for (final t in heard) {
        // Null when the board refused.
        if (t.id == started?.id) {
          _told.add(t.id);
        } else {
          _hear(t);
        }
      }
    }
    final info = started;
    if (_isOver(info.state)) {
      return info.budgetExceeded != null
          ? _refusal('budget', _noBudget)
          : _refusal('not-started', _notStarted);
    }
    return {'ok': true, 'id': info.id, 'state': info.state.wire};
  }

  _Json _status(_Json args) {
    if (args['id'] != null) {
      return {
        'ok': true,
        'note': taskDispatcherNote,
        'task': _reportOf(_taskOf(args['id'])).toJson(),
      };
    }
    final over = [
      for (final (at, t) in _board.list().indexed)
        if (_isOver(t.state)) (at: at, task: t),
    ];
    over.sort((a, b) {
      final by = (b.task.finishedAt ?? 0).compareTo(a.task.finishedAt ?? 0);
      return by != 0 ? by : a.at.compareTo(b.at);
    });
    return _listed([
      for (final t in [..._going(), for (final o in over) o.task]) _reportOf(t),
    ]);
  }

  _Json _steer(_Json args) {
    final message = _textOf(args['message'], 'message', _maxMessage);
    final TaskInfo(:id, :state) = _taskOf(args['id']);
    if (!_board.send(id, message)) {
      return {..._refusal('not-running', _notGoing), 'state': state.wire};
    }
    return {
      'ok': true,
      'state': state.wire,
      'message': state == TaskState.queued ? _steeredQueued : _steered,
    };
  }

  // The tasks `task_stop` is ending, and in how many calls, for the events.
  final _asked = <String, int>{};

  /// Stop these and say how each ended - or still goes, when it takes longer than [_stopWaitMs].
  Future<List<TaskReport>> _stopAndWait(List<String> ids, AbortSignal? signal) async {
    // Read at the end itself: a board that keeps few finished tasks may drop it right after.
    final ended = <String, TaskReport>{};
    final unsubscribe = _board.subscribe((t) {
      if (ids.contains(t.id) && _isOver(t.state)) ended[t.id] = _reportOf(t);
    });
    try {
      for (final id in ids) {
        _asked[id] = (_asked[id] ?? 0) + 1;
        _board.stop(id);
      }
      final waited = Completer<void>();
      void finish() {
        if (!waited.isCompleted) waited.complete();
      }

      final timer = Timer(Duration(milliseconds: _stopWaitMs), finish);
      final release = signal?.addListener(finish);
      unawaited(Future.wait([for (final id in ids) _board.wait(id)]).then((_) => finish()));
      await waited.future;
      timer.cancel();
      release?.call();
      final reports = <TaskReport>[];
      for (final id in ids) {
        final info = _board.get(id);
        final report = ended[id] ?? (info == null ? null : _reportOf(info));
        if (report != null) reports.add(report);
      }
      return reports;
    } finally {
      unsubscribe();
      // One that ends after this answer was not told of in it.
      for (final id in ids) {
        final calls = (_asked[id] ?? 1) - 1;
        if (calls > 0) {
          _asked[id] = calls;
        } else {
          _asked.remove(id);
        }
      }
    }
  }

  String get _stoppedWords => _undo == null ? _stopped : '$_stopped $_canUndo';

  Future<_Json> _stop(_Json args, AbortSignal? signal) async {
    if ((args['id'] == null) == (args['all'] != true)) throw _Refused.invalid(_whichTask);
    if (args['id'] != null) {
      final task = (await _stopAndWait([_taskOf(args['id']).id], signal)).first;
      final message = task.state == TaskState.stopped
          ? _stoppedWords
          : task.state == TaskState.failed
          ? _failedFirst
          : _isOver(task.state)
          ? _stoppedLate
          : _stopping;
      return {'ok': true, 'note': taskDispatcherNote, 'message': message, 'task': task.toJson()};
    }
    // Those that began first: the others have done nothing.
    final now = _going();
    final ids = [
      for (final t in now)
        if (t.startedAt != null) t.id,
      for (final t in now)
        if (t.startedAt == null) t.id,
    ];
    if (ids.isEmpty) return {..._listed(const []), 'message': _nothingGoing};
    final reports = await _stopAndWait(ids, signal);
    final stopped = reports.where((t) => t.state == TaskState.stopped).length;
    final goes = reports.where((t) => !_isOver(t.state)).length;
    final failed = reports.where((t) => t.state == TaskState.failed).length;
    final late = reports.length - stopped - goes - failed;
    final message = stopped == reports.length
        ? _stoppedWords
        : [
            if (stopped > 0) '$stopped stopped.',
            if (failed > 0) '$failed failed first.',
            if (late > 0) '$late ended by ${late == 1 ? 'itself' : 'themselves'} first.',
            if (goes > 0)
              '$goes told to stop, but not ended yet: more may still turn out to be done, check with task_status.',
            'What was already done is not undone.',
            if (_undo != null) _canUndo,
          ].join(' ');
    return {..._listed(reports), 'message': message};
  }

  Future<_Json> _takeBack(_Json args, AbortSignal? signal) async {
    final undo = _undo!;
    final TaskInfo(:id, :title) = _taskOf(args['id']);
    // What the chat's rules and mode say of a change made with each of these tools.
    ToolPermission permission(List<String> names, [List<TaskUndoItem> items = const []]) {
      final mode = undo.mode();
      return undoPermission(
        names,
        (tool) =>
            decideToolPermission(toolName: tool, readOnly: false, mode: mode, rules: undo.rules),
        items,
      );
    }

    // Refused by the mode or a rule: the task is not even stopped.
    if (permission(['task_undo']) == ToolPermission.deny) {
      return _refusal('not-allowed', _notAllowed);
    }
    // What else the words could mean: the other tasks that changed something, newest first - also
    // one with nothing that can be put back, or "undo that" meant for it would take an older one.
    bool changedSomething(String other) {
      final p = _board.undoable(other);
      return p != null &&
          [p.items, p.partly, p.irreversible, p.lost].any((list) => list.isNotEmpty);
    }

    final others = [
      for (final t in _board.list().reversed)
        if (t.id != id && changedSomething(t.id)) t.title,
    ];
    if (!await _askUndo!(id, title, others, signal)) {
      return (signal?.aborted ?? false)
          ? _refusal('cancelled', _cancelled)
          : _refusal('not-asked', _notAsked);
    }
    if (signal?.aborted ?? false) return _refusal('cancelled', _cancelled);
    // A refusal after this says that the task was stopped for the undo.
    var stopped = '';
    if (!_isOver(_taskOf(id).state)) {
      final task = (await _stopAndWait([id], signal)).first;
      if (!_isOver(task.state)) {
        return {
          ..._refusal('not-finished', _undoLater),
          'note': taskDispatcherNote,
          'task': task.toJson(),
        };
      }
      stopped = ' $_undoStopped';
    }
    // What putting a thing back takes may be refused where making the change was not.
    bool denies(String tool) => permission([tool]) == ToolPermission.deny;
    final plan = _board.undoable(id, denies);
    if (plan == null) return _refusal('unknown-task', '$_noSuchTask$stopped');
    final back = [...plan.items, ...plan.partly];
    if (back.isEmpty && plan.denied.isNotEmpty) {
      return _refusal('not-allowed', '$_notAllowed$stopped');
    }
    // With nothing to put back nobody is asked: the answer only says what there was.
    if (back.isNotEmpty) {
      final needs = permission(['task_undo', ...plan.tools], back);
      final allowed =
          needs == ToolPermission.allow ||
          needs == ToolPermission.ask &&
              await personAllowsUndo(
                undo,
                TaskUndoRequest(id: id, title: title, plan: plan),
                signal,
              );
      if (!allowed) return _refusal('not-allowed', '$_notAllowed$stopped');
    }
    if (signal?.aborted ?? false) return _refusal('cancelled', '$_undoTakenBack$stopped');
    // Only what was asked about: a tool still writing while the card was open is left for later.
    final report = await _board.undo(id, plan, denies);
    if (report == null) return _refusal('unknown-task', '$_noSuchTask$stopped');
    return {
      'ok': true,
      'note': taskDispatcherNote,
      'message': renderTaskUndo(report),
      'undo': _undoAnswerOf(report),
    };
  }

  _Json _result(_Json args) {
    final info = _taskOf(args['id']);
    final outcome = _board.outcome(info.id);
    final task = _reportOf(info).toJson();
    if (outcome == null) {
      return {..._refusal('not-finished', _goingOn), 'note': taskDispatcherNote, 'task': task};
    }
    final answer = _quote(outcome.result?.finalText ?? '', _maxResult);
    final failure = _quote(
      outcome.error ?? '',
      _failureChars < _maxResult ? _failureChars : _maxResult,
    );
    return {
      'ok': true,
      'note': taskDispatcherNote,
      'task': task,
      if (answer.text.isNotEmpty) ...{
        'result': answer.text,
        'truncated': answer.truncated,
      } else
        'message': _noText,
      if (failure.text.isNotEmpty) 'failure': failure.text,
    };
  }

  // ── what the host hears ──

  final _listeners = <void Function(TaskDispatcherEvent event)>[];

  // The finished tasks that were told of (a run may still emit after its end), and the requests
  // each task waits with: `kind:id`, as often as it is there.
  final _told = <String>{};
  final _waiting = <String, List<String>>{};
  void Function()? _unsubscribe;

  // Set while `task_start` asks the board: tasks that ended meanwhile wait here.
  List<TaskInfo>? _startHeard;

  /// Hear when a task finishes, fails, is stopped or needs the person, once each, from now on.
  /// Returns what ends it.
  void Function() subscribe(void Function(TaskDispatcherEvent event) listener) {
    // One subscription per call, also for a function given twice.
    void own(TaskDispatcherEvent event) => listener(event);
    if (_listeners.isEmpty) {
      // From now on: what is over or waits already is no change.
      _told.clear();
      _waiting.clear();
      for (final info in _board.list()) {
        if (_isOver(info.state)) {
          _told.add(info.id);
        } else {
          _waiting[info.id] = _requestsOf(info);
        }
      }
      _unsubscribe = _board.subscribe(_hear);
    }
    _listeners.add(own);
    return () {
      if (_listeners.remove(own) && _listeners.isEmpty) _unsubscribe?.call();
    };
  }

  List<String> _requestsOf(TaskInfo info) => [for (final p in info.pending) '${p.kind}:${p.id}'];

  void _tell(TaskInfo info, String reason, {String? tool, bool asked = false}) {
    final event = TaskDispatcherEvent(
      reason: reason,
      id: info.id,
      task: _reportOf(info),
      tool: tool,
      asked: asked,
    );
    for (final listener in [..._listeners]) {
      // One before it may have ended this one.
      if (!_listeners.contains(listener)) continue;
      try {
        listener(event);
      } catch (_) {
        // A bad listener must not break the others.
      }
    }
  }

  void _hear(TaskInfo info) {
    final TaskInfo(:id, :state) = info;
    if (_told.contains(id)) return;
    if (_isOver(state)) {
      if (_startHeard case final heard?) return heard.add(info);
      _told.add(id);
      _waiting.remove(id);
      final byModel = _asked.containsKey(id) && state == TaskState.stopped;
      return _tell(info, state == TaskState.done ? 'finished' : state.wire, asked: byModel);
    }
    final before = [...?_waiting[id]];
    _waiting[id] = _requestsOf(info);
    for (final p in info.pending) {
      if (before.remove('${p.kind}:${p.id}')) continue;
      _tell(info, p.kind == 'approval' ? 'needs-approval' : 'needs-answer', tool: p.tool);
    }
  }
}
