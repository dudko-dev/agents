// How a background task is going, read from its run's own events and from nothing else
// (`agent/task-progress.ts`, ported).
//
// A SECURITY BOUNDARY. What comes out of here is read by a model that talks to the person and can
// start, steer and stop tasks, so nothing a third party wrote may be in it. It is built from
// numbers counted here and from three kinds of names, each checked:
//
//  - the titles of the FIRST plan (or graph) of the run: written by the planner before any tool of
//    the run was called. A plan or graph revised later was written by a model that had read tool
//    results, so its steps are counted and never named; so is the one step of a run without a
//    planner, whose text is the goal (a transcript of an attached recording may be in it);
//  - the names of tools and of the host's subagents that are in the agent's own catalogue. A tool
//    of an MCP server (`server__tool`) shows as the server's label, which the host wrote; a name
//    the model made up is not named;
//  - never a tool's arguments or result, a subagent's task, role or answer, the text of a question
//    or of a request, an error, a reason, a thought, a node's id.
//
// Every name is one short, cleaned line. `test/tasks_test.dart` has a test per guard ("guard: ...").

import 'dart:math' as math;

import '../events.dart';
import '../json.dart';
import '../memory/action_record.dart' show cleanActionText;

/// How far a task is: counted by the core from the run's events (see the head of this file).
class TaskProgress {
  const TaskProgress({
    this.done = 0,
    this.failed = 0,
    this.planned,
    this.active = 0,
    this.steps = const [],
    this.subagents = 0,
    this.subagentNames = const [],
    this.toolCalls = 0,
    this.lastTool,
  });

  /// Steps of the plan (nodes of the graph) that are done: not the failed ones.
  final int done;

  /// Steps that ended blocked or in an error (nodes whose last visit failed).
  final int failed;

  /// Steps of the plan as it stands now. Null before there is one.
  final int? planned;

  /// Steps running now: 0 or 1, or the nodes of the graph at work.
  final int active;

  /// The titles of the running steps, where they may be shown.
  final List<String> steps;

  /// Subagents at work now, at any depth (a graph's nodes are steps, not subagents).
  final int subagents;

  /// The names of those the host defined.
  final List<String> subagentNames;

  /// Tool calls that have answered, a subagent's included.
  final int toolCalls;

  /// The last tool called that may be named: its name, or its MCP server's label.
  final String? lastTool;

  Map<String, Object?> toJson() => compact({
    'done': done,
    'failed': failed,
    'planned': planned,
    'active': active,
    'steps': steps,
    'subagents': subagents,
    'subagentNames': subagentNames,
    'toolCalls': toolCalls,
    'lastTool': lastTool,
  });
}

/// `TaskState`; [wire] is the TypeScript core's word.
enum TaskState {
  queued('queued'),
  running('running'),
  waitingForApproval('waiting-for-approval'),
  waitingForAnswer('waiting-for-answer'),
  done('done'),
  failed('failed'),
  stopped('stopped');

  const TaskState(this.wire);
  final String wire;
}

/// What the task waits for a person with. The request itself is `TaskBoard.requests(id)`.
class TaskPending {
  const TaskPending({required this.kind, required this.id, this.tool});

  /// 'approval': a consent request; 'question': `ask_user`, or an MCP server's question.
  final String kind;

  /// The `id` of the request's event.
  final String id;

  /// The tool the approval is for, where it may be named (the rules of [TaskProgress.lastTool]).
  final String? tool;

  Map<String, Object?> toJson() => compact({'kind': kind, 'id': id, 'tool': tool});
}

/// One tool call of the task, a subagent's included: `TaskBoard.actions(id)`.
class TaskAction {
  const TaskAction({this.tool, this.callId, required this.at, this.finishedAt, this.ok});

  /// The tool, where it may be named (the rules of [TaskProgress.lastTool]).
  final String? tool;

  /// The id the tool was called with (`callId` of the events), when it is a plain id.
  final String? callId;

  /// When it was called, and when it answered (milliseconds since the epoch).
  final int at;
  final int? finishedAt;

  /// false: it failed or was refused. Null: no answer came (yet) - after a stop, a call that may
  /// have taken effect all the same.
  final bool? ok;

  Map<String, Object?> toJson() =>
      compact({'tool': tool, 'callId': callId, 'at': at, 'finishedAt': finishedAt, 'ok': ok});
}

/// Tool calls kept for one task, the newest; [TaskProgress.toolCalls] counts every answered one.
const taskMaxActions = 200;
final _callId = RegExp(r'^[A-Za-z0-9_.:-]{1,128}$');

/// The longest title of a step, and name of a tool.
const taskStepTitleChars = 80;
const _nameChars = 64;

/// Running steps and subagents the summary names; the others are counted.
const _named = 3;

final _name = RegExp(r'^[A-Za-z0-9_.-]+$');

/// Internal: what each tool of the catalogue may be called in a summary.
Map<String, String> taskToolLabels(Iterable<String> catalog) {
  final labels = <String, String>{};
  for (final name in catalog) {
    final sep = name.indexOf('__');
    final label = sep < 0 ? name : name.substring(0, sep);
    if (label.isNotEmpty && label.length <= _nameChars && _name.hasMatch(label)) {
      labels[name] = label;
    }
  }
  return labels;
}

String? _titleOf(Object? value) {
  if (value is! String) return null;
  final text = cleanActionText(value.replaceAll('"', "'"), taskStepTitleChars);
  return text == '?' ? null : text;
}

List<Map<Object?, Object?>> _maps(Object? value) => [
  if (value is List)
    for (final v in value)
      if (v is Map) v,
];

/// Internal: folds a run's events into its progress. An event is read as its JSON: what a node of
/// a graph forwards arrives as nothing else ([JsonAgentEvent]).
class TaskTracker {
  TaskTracker(this._labels);
  final Map<String, String> _labels;

  int _done = 0;
  int _failed = 0;
  int? _planned;

  // The first plan's titles, by step (or node) id.
  Map<String, String>? _titles;
  String? _running;
  bool _graph = false;
  final _nodes = <String>{};
  final _nodesDone = <String>{};
  final _nodesFailed = <String>{};

  // Failed steps a revised plan replaced: [_replacing] until its first step is done, then
  // [_replaced].
  bool _lastFailed = false;
  int _replacing = 0;
  int _replaced = 0;

  // The same of a graph: failed nodes and the nodes an edit added for them.
  final _nodesReplacing = <({List<String> failed, List<String> by})>[];
  final _nodesReplaced = <String>{};

  // The ids of the plan (the graph's nodes) so far.
  final _known = <String>{};
  bool _choseToFinish = false;

  /// The replanner (the graph editor) ended the run: it found the goal met.
  bool get choseToFinish => _choseToFinish;

  // By the path of envelopes: `<id>`, `<id>/<id of its own subagent>`.
  final _subagents = <String, String?>{};
  final _asked = <String, ({TaskPending pending, AgentEvent request})>{};
  final _actions = <({String key, TaskAction action})>[];
  int _toolCalls = 0;
  String? _lastTool;
  bool _waitsForSession = false;

  /// The run waits for its session (`session.busy`): it has not started.
  bool get waitsForSession => _waitsForSession;

  String? _labelOf(Object? name) => name is String ? _labels[name] : null;

  void _forget(String path) {
    bool under(String key, Object? _) => key == path || key.startsWith('$path/');
    _subagents.removeWhere(under);
    _asked.removeWhere(under);
  }

  bool _ask(String path, String kind, AgentEvent request, Map<Object?, Object?> e) {
    final id = '${e['id']}';
    final tool = request.type == 'tool.approval-requested' ? _labelOf(e['name']) : null;
    _asked['$path/$kind:$id'] = (
      pending: TaskPending(kind: kind, id: id, tool: tool),
      request: request,
    );
    return true;
  }

  // A call and its result share the id; without one (the prompted mode: a call at a time) the name.
  String _keyOf(String path, String name, Object? callId) =>
      callId == null || callId == '' ? '$path/$name' : '$path/#$callId';

  void _called(String path, Map<Object?, Object?> e) {
    final id = e['callId'];
    _actions.add((
      key: _keyOf(path, '${e['name']}', id),
      action: TaskAction(
        tool: _labelOf(e['name']),
        callId: id is String && _callId.hasMatch(id) ? id : null,
        at: DateTime.now().millisecondsSinceEpoch,
      ),
    ));
    if (_actions.length > taskMaxActions) _actions.removeAt(0);
  }

  void _answered(String path, String name, Object? callId, bool ok) {
    final key = _keyOf(path, name, callId);
    final at = _actions.indexWhere((a) => a.key == key && a.action.ok == null);
    if (at < 0) return;
    final a = _actions[at].action;
    _actions[at] = (
      key: key,
      action: TaskAction(
        tool: a.tool,
        callId: a.callId,
        at: a.at,
        finishedAt: DateTime.now().millisecondsSinceEpoch,
        ok: ok,
      ),
    );
  }

  /// Take one event of the run; true when something of the task changed.
  bool observe(AgentEvent event) => _observe(event, '');

  bool _observe(AgentEvent event, String path) {
    // The JSON only of what is read below: a delta or a tool's result is not copied.
    Map<Object?, Object?> json() => event is JsonAgentEvent ? event.json : event.toJson();
    switch (event.type) {
      case 'subagent.event':
        if (event is SubagentEventEvent) return _observe(event.event, '$path/${event.id}');
        final e = json();
        final inner = e['event'];
        return inner is Map &&
            _observe(JsonAgentEvent(inner.cast<String, Object?>()), '$path/${e['id']}');
      case 'subagent.start':
        final e = json();
        // A node of the graph is a step of the task, not a subagent of it.
        if (_graph && path.isEmpty && e['nodeId'] != null) return false;
        // A helper the model started has a name and a role of the model's: counted, not named.
        _subagents['$path/${e['id']}'] = e['dynamic'] == true ? null : _labelOf(e['name']);
        return true;
      case 'subagent.complete' || 'subagent.error':
        _forget('$path/${json()['id']}');
        return true;
      case 'step.tool-call':
        final e = json();
        _lastTool = _labelOf(e['name']) ?? _lastTool;
        _called(path, e);
        return true;
      case 'step.tool-result':
        _toolCalls += 1;
        if (event is StepToolResultEvent) {
          _answered(path, event.name, event.callId, event.ok);
        } else {
          final e = json();
          _answered(path, '${e['name']}', e['callId'], e['ok'] == true);
        }
        return true;
      case 'tool.approval-requested':
        return _ask(path, 'approval', event, json());
      case 'user.question-asked' || 'mcp.elicitation-requested':
        return _ask(path, 'question', event, json());
      case 'tool.approval-resolved':
        return _asked.remove('$path/approval:${json()['id']}') != null;
      case 'user.question-answered' || 'mcp.elicitation-answered':
        return _asked.remove('$path/question:${json()['id']}') != null;
    }
    // The plan and its steps are the run's own; a subagent's are not the task's.
    if (path.isNotEmpty) return false;
    switch (event.type) {
      case 'session.busy':
        _waitsForSession = true;
        return true;
      case 'session.acquired':
        _waitsForSession = false;
        return true;
      case 'orchestrator.graph':
        _graph = true;
        return false;
      case 'plan.created':
        final steps = _stepsOf(json());
        _planned = steps.length;
        _known.addAll([for (final s in steps) '${s['id']}']);
        _titles ??= {
          for (final s in steps)
            if (s['direct'] != true) '${s['id']}': ?_titleOf(s['description']),
        };
        return true;
      case 'plan.revised':
        if (_lastFailed) _replacing += 1;
        _lastFailed = false;
        _planned = _done + _failed + _stepsOf(json()).length;
        _titles = {};
        return true;
      case 'replan.decision':
        final e = json();
        if (e['mode'] == 'finish' && e['failed'] != true) _choseToFinish = true;
        return false;
      case 'orchestrator.edit':
        final e = json();
        final graph = e['graph'];
        if (e['status'] != 'applied') return false;
        if (e['mode'] == 'finish') _choseToFinish = true;
        if (graph is! Map) return false;
        final ids = [for (final n in _maps(graph['nodes'])) '${n['id']}'];
        _planned = ids.length;
        if (e['trigger'] == 'failure') {
          final by = [
            for (final id in ids)
              if (!_known.contains(id)) id,
          ];
          if (by.isNotEmpty) _nodesReplacing.add((failed: [..._nodesFailed], by: by));
        }
        _known.addAll(ids);
        return true;
      case 'step.start':
        final e = json();
        _running = '${(e['step'] as Map?)?['id']}';
        _planned = math.max((e['total'] as num).toInt(), (e['index'] as num).toInt()) - _replaced;
        return true;
      case 'step.complete':
        _running = null;
        // Blocked: the step ended in an error, or its model could not do it.
        _lastFailed = (json()['result'] as Map?)?['blocked'] == true;
        if (_lastFailed) {
          _failed += 1;
          return true;
        }
        _done += 1;
        _failed -= _replacing;
        _replaced += _replacing;
        if (_planned case final planned?) _planned = planned - _replacing;
        _replacing = 0;
        return true;
      case 'pipeline.node.started':
        final id = '${json()['nodeId']}';
        _nodes.add(id);
        // Another visit: its work is not done after all.
        _nodesDone.remove(id);
        _nodesReplaced.remove(id);
        _nodesFailed.remove(id);
        return true;
      case 'pipeline.node.finished':
        final e = json();
        _nodes.remove('${e['nodeId']}');
        (e['failed'] == null ? _nodesDone : _nodesFailed).add('${e['nodeId']}');
        _nodesReplacing.removeWhere((r) {
          if (!_nodesDone.containsAll(r.by)) return false;
          _nodesReplaced.addAll(r.failed.where(_nodesFailed.remove));
          return true;
        });
        return true;
      case 'pipeline.node.failed':
        final id = '${json()['nodeId']}';
        _nodes.remove(id);
        _nodesFailed.add(id);
        return true;
      default:
        return false;
    }
  }

  List<Map<Object?, Object?>> _stepsOf(Map<Object?, Object?> e) =>
      _maps((e['plan'] as Map?)?['steps']);

  TaskProgress progress() {
    final at = _graph ? [..._nodes] : [?_running];
    return TaskProgress(
      done: _graph ? _nodesDone.length : _done,
      failed: _graph ? _nodesFailed.length : _failed,
      // An empty plan is an answer without steps: nothing to count.
      planned: switch (_planned) {
        null || 0 => null,
        final n => n - _nodesReplaced.length,
      },
      active: at.length,
      steps: [for (final id in at) ?_titles?[id]],
      subagents: _subagents.length,
      subagentNames: {..._subagents.values.nonNulls}.toList(),
      toolCalls: _toolCalls,
      lastTool: _lastTool,
    );
  }

  List<TaskPending> pending() => [for (final a in _asked.values) a.pending];
  List<TaskAction> actions() => [for (final a in _actions) a.action];
  List<AgentEvent> requests() => [for (final a in _asked.values) a.request];

  /// The run is over: nothing is running and nobody is asked any more.
  void end() {
    _running = null;
    _waitsForSession = false;
    _nodes.clear();
    _subagents.clear();
    _asked.clear();
  }
}

/// The first few names, and how many more there are ('' when none may be shown).
String _listed(List<String> names, int all) {
  final shown = names.take(_named).toList();
  if (shown.isEmpty) return '';
  final more = all - shown.length;
  return '${shown.join(', ')}${more > 0 ? ' and $more more' : ''}';
}

/// The task's state in one or two short English sentences, from a template: the same state and
/// progress always give the same words (`renderTaskSummary`). A host that speaks another language
/// builds its own from the state, the progress and what is pending, which carry nothing else.
String renderTaskSummary({
  required TaskState state,
  required TaskProgress progress,
  List<TaskPending> pending = const [],
  bool budgetExceeded = false,
  int undelivered = 0,
}) {
  final p = progress;
  final planned = p.planned;
  final steps = planned != null
      ? '${math.min(p.done, planned)} of $planned steps done'
            '${p.failed > 0 ? ', ${p.failed} failed' : ''}'
      : '';
  final head = switch (state) {
    TaskState.queued => 'Waiting to start.',
    TaskState.done => p.failed > 0 ? 'Finished with failures' : 'Finished',
    TaskState.failed => 'Failed',
    TaskState.stopped => 'Stopped',
    TaskState.running => 'Working',
    TaskState.waitingForAnswer => 'Waiting for an answer to a question',
    TaskState.waitingForApproval => switch (pending
        .where((w) => w.kind == 'approval')
        .firstOrNull
        ?.tool) {
      final String tool => 'Waiting for approval to use $tool',
      null => 'Waiting for approval',
    },
  };
  if (state == TaskState.queued) return head;
  if (state == TaskState.done || state == TaskState.failed || state == TaskState.stopped) {
    return '$head${steps.isEmpty ? '' : ': $steps'}.'
        '${budgetExceeded ? ' It ended early: the budget was used up.' : ''}'
        '${undelivered == 0 ? '' : ' $undelivered message${undelivered == 1 ? '' : 's'} sent to it came too late and ${undelivered == 1 ? 'was' : 'were'} not delivered.'}';
  }
  final names = _listed(p.subagentNames, p.subagentNames.length);
  final parts = [
    if (steps.isNotEmpty) steps,
    if (p.steps.isNotEmpty) 'now: ${_listed([for (final s in p.steps) '"$s"'], p.active)}',
    if (p.subagents > 0)
      '${p.subagents} subagent${p.subagents == 1 ? '' : 's'} at work'
          '${names.isEmpty ? '' : ' ($names)'}',
    if (p.lastTool != null) 'last tool: ${p.lastTool}',
  ];
  return '$head${parts.isEmpty ? '' : ': ${parts.join('; ')}'}.';
}
