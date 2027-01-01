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

import 'dart:convert';
import 'dart:math' as math;

import 'package:crypto/crypto.dart' show sha256;

import '../abort.dart' show errorMessage;
import '../events.dart';
import '../json.dart';
import '../llm/tool_loop.dart' show InvalidToolInputError, NoSuchToolError;
import '../memory/action_record.dart' show cleanActionText;
import '../tiers.dart' show isDeniedOutput;
import '../tools/ask_user.dart' show askUserTool;
import '../tools/egress.dart' show isDeclinedSite, webFetchTool;

/// How far a task is: counted by the core from the run's events (see the head of this file).
class TaskProgress {
  const TaskProgress({
    this.done = 0,
    this.failed = 0,
    this.failedEver = 0,
    this.planned,
    this.active = 0,
    this.steps = const [],
    this.subagents = 0,
    this.subagentNames = const [],
    this.toolCalls = 0,
    this.lastTool,
    this.unansweredQuestions = 0,
    this.dropped,
  });

  /// Steps of the plan (nodes of the graph) that are done: not the failed ones.
  final int done;

  /// Failed steps that still stand: they ended blocked or in an error (nodes whose last visit
  /// failed). One followed by a revised plan is taken out, here and in [planned], once a step of
  /// the new plan is done; a node only by a later visit of its own.
  final int failed;

  /// Every step (node) that failed at any time, never taken back: the events do not say that a new
  /// step did the work of a failed one, so nothing here may read as a repair.
  final int failedEver;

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

  /// Questions to the person that got no answer: `ask_user` when nobody decided (a time limit, a
  /// failed handler), an MCP server's when its time ran out.
  final int unansweredQuestions;

  /// Calls `TaskBoard.actions` no longer lists (more than [taskMaxActions]), by how they ended;
  /// `failed` holds every one that did not succeed. Null when all are listed.
  final ({int succeeded, int failed, int unanswered})? dropped;

  Map<String, Object?> toJson() => compact({
    'done': done,
    'failed': failed,
    'failedEver': failedEver,
    'planned': planned,
    'active': active,
    'steps': steps,
    'subagents': subagents,
    'subagentNames': subagentNames,
    'toolCalls': toolCalls,
    'lastTool': lastTool,
    'unansweredQuestions': unansweredQuestions == 0 ? null : unansweredQuestions,
    'dropped': switch (dropped) {
      final d? => {'succeeded': d.succeeded, 'failed': d.failed, 'unanswered': d.unanswered},
      null => null,
    },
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
  const TaskAction({
    this.tool,
    this.callId,
    required this.at,
    this.finishedAt,
    this.ok,
    this.failure,
  });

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

  /// With `ok: false`, when it is not simply a failure that stands:
  ///
  ///  - `'refused'`: the person said no (a rule, a mode or a time limit that refused is a failure);
  ///  - `'not-run'`: the tool was never called - the arguments were wrong, or there is no such tool;
  ///  - `'no-answer'`: a question to the person (`ask_user`) that got no answer;
  ///  - `'recovered'`: the same call - the tool and its arguments - succeeded on a later try;
  ///  - `'retried'`: a later call of the tool succeeded, with other arguments (or arguments that are
  ///    not known). Whether that made this one good nobody here knows: a corrected address, or a
  ///    mail to somebody else. For a tool that only reads it hardly matters; for another the failure
  ///    stands.
  ///
  /// A step planned again, or a node visited again, changes none of it: that later work went well
  /// does not say that the call was made up for.
  final String? failure;

  Map<String, Object?> toJson() => compact({
    'tool': tool,
    'callId': callId,
    'at': at,
    'finishedAt': finishedAt,
    'ok': ok,
    'failure': failure,
  });
}

/// Tool calls kept for one task. Beyond it the oldest that succeeded go first, then the oldest that
/// answered, and only then those without an answer; [TaskProgress.dropped] counts what is gone.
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

final _errorName = RegExp(r'^AI_\w+: ');

/// The tool was never executed: the words the tool loop itself answers with, for this very name (the
/// native mode's, or the prompted mode's). An error a tool THREW is not read: it may quote a server.
bool _neverRan(String name, Object? output) {
  final loops = output is InvalidToolInputError || output is NoSuchToolError;
  if (output is! String && !loops) return false;
  final text = errorMessage(output).replaceFirst(_errorName, '');
  return [
    'Invalid input for tool $name: ',
    "Model tried to call unavailable tool '$name'",
    'invalid args for "$name": ',
    'unknown tool "$name"',
  ].any(text.startsWith);
}

/// The value with the keys of its maps in order, and a whole number written as one. Beyond 2^53 a
/// double stays what it is: `toInt` stops at 2^63 - 1, and other numbers would look the same. A key
/// that is no text has no place in JSON: two of them may print the same.
Object? _ordered(Object? value) => switch (value) {
  Map() => {
    for (final e in value.entries.toList()..sort((a, b) => '${a.key}'.compareTo('${b.key}')))
      e.key as String: _ordered(e.value),
  },
  List() => [for (final v in value) _ordered(v)],
  double() when value.abs() < 9007199254740992 && value == value.truncateToDouble() =>
    value.toInt(),
  _ => value,
};

/// A fingerprint of a call's arguments: they are compared, never kept. Null when not known, and for
/// what JSON cannot show (`jsonEncode` throws: a `Set`, a closure, NaN).
String? _printOf(Object? input) {
  if (input == null) return null;
  try {
    return '${sha256.convert(utf8.encode(jsonEncode(_ordered(input))))}';
  } catch (_) {
    return null;
  }
}

typedef _Refusal = ({String path, String name, String? print, bool byPerson});

class _Call {
  _Call(this.key, this.name, this.path, this.print, this.refusal, this.began, this.action);
  final String key;

  /// The tool's own name: never shown, only compared.
  final String name;
  final String path;

  /// Of its arguments; null when they are not known.
  final String? print;

  /// The consent gate refused it.
  _Refusal? refusal;

  /// A question the person answered.
  bool replied = false;

  /// Its place among all calls and answers of the task, when it was called and when it answered.
  final int began;
  int ended = 0;
  TaskAction action;

  void close({required bool ok, String? failure, int? finishedAt}) => action = TaskAction(
    tool: action.tool,
    callId: action.callId,
    at: action.at,
    finishedAt: finishedAt ?? action.finishedAt,
    ok: ok,
    failure: failure,
  );
}

/// Internal: folds a run's events into its progress. An event is read as its JSON: what a node of
/// a graph forwards arrives as nothing else ([JsonAgentEvent]).
class TaskTracker {
  TaskTracker(this._labels);
  final Map<String, String> _labels;

  int _done = 0;
  int _failed = 0;
  int _failedEver = 0;
  int? _planned;

  // The first plan's titles, by step (or node) id.
  Map<String, String>? _titles;
  String? _running;
  bool _graph = false;
  final _nodes = <String>{};
  final _nodesDone = <String>{};
  final _nodesFailed = <String>{};
  final _nodesFailedEver = <String>{};

  // Failed steps a revised plan followed: [_replacing] until its first step is done, then
  // [_replaced].
  bool _lastFailed = false;
  int _replacing = 0;
  int _replaced = 0;

  bool _choseToFinish = false;

  /// The replanner (the graph editor) ended the run: it found the goal met.
  bool get choseToFinish => _choseToFinish;

  // By the path of envelopes: `<id>`, `<id>/<id of its own subagent>`.
  final _subagents = <String, String?>{};
  final _asked = <String, ({TaskPending pending, AgentEvent request})>{};
  final _calls = <_Call>[];
  int _clock = 0;

  // Refusals told of before their call was.
  final _early = <_Refusal>[];
  int _droppedOk = 0;
  int _droppedFailed = 0;
  final _droppedOpen = <({String key, String name})>[];
  int _unanswered = 0;

  // The person kept `web_fetch` from a site (`EgressPolicy.ask`).
  bool _siteRefused = false;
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
    final name = '${e['name']}';
    final print = _printOf(e['input']);
    final noId = id == null || id == '';
    final early = _early.indexWhere(
      (r) => r.path == path && r.name == name && (r.print == null || noId || r.print == print),
    );
    _calls.add(
      _Call(
        _keyOf(path, name, id),
        name,
        path,
        print,
        early < 0 ? null : _early.removeAt(early),
        _clock += 1,
        TaskAction(
          tool: _labelOf(e['name']),
          callId: id is String && _callId.hasMatch(id) ? id : null,
          at: DateTime.now().millisecondsSinceEpoch,
        ),
      ),
    );
    if (_calls.length <= taskMaxActions) return;
    final at = [
      _calls.indexWhere((c) => c.action.ok == true),
      _calls.indexWhere((c) => c.action.ok != null),
      0,
    ].firstWhere((i) => i >= 0);
    final gone = _calls.removeAt(at);
    switch (gone.action.ok) {
      case null:
        _droppedOpen.add((key: gone.key, name: gone.name));
      case true:
        _droppedOk += 1;
      case false:
        _droppedFailed += 1;
    }
  }

  List<_Call> _open(String path, String name) => [
    for (final c in _calls)
      if (c.action.ok == null && c.path == path && c.name == name) c,
  ];

  // The gate says which tool it refused, and asked with the arguments: that is the call. In the
  // prompted mode (no ids, one call at a time) it asks with the checked arguments, which may differ.
  // Only a rule or a mode refuses before the call is told of. A person's refusal of no open call was
  // of something else (a tool called by the model's code, a skill nobody loads now): it waits for
  // none.
  void _refuse(_Refusal refusal) {
    final (:path, :name, :print, byPerson: _) = refusal;
    final could = _open(
      path,
      name,
    ).where((c) => print == null || c.print == print || c.key == _keyOf(path, name, null));
    final call = could.where((c) => c.refusal == null).firstOrNull ?? could.firstOrNull;
    if (call != null) {
      call.refusal = refusal;
    } else if (!refusal.byPerson) {
      _early.add(refusal);
    }
  }

  void _reply(String path, Object? id, bool automatic) {
    final could = _open(path, askUserTool);
    final call =
        could.where((c) => c.key == _keyOf(path, askUserTool, id)).firstOrNull ?? could.firstOrNull;
    if (call != null && !automatic) call.replied = true;
    // Without its call (it is no longer listed) the answer itself counts.
    if (call == null && automatic) _unanswered += 1;
  }

  void _answered(String path, String name, Object? callId, bool succeeded, Object? output) {
    final key = _keyOf(path, name, callId);
    final call = _calls
        .where((c) => c.key == key && c.name == name && c.action.ok == null)
        .firstOrNull;
    if (call == null) {
      if (!_droppedOpen.remove((key: key, name: name))) return;
      if (succeeded) {
        _droppedOk += 1;
      } else {
        _droppedFailed += 1;
      }
      return;
    }
    // The gate's own event says who refused; the result, that it did come to nothing. A tool that
    // asks every time (`host-settings`) answers a refusal with a result.
    final refused =
        call.refusal != null &&
        (succeeded ? output is Map && output['changed'] == false : isDeniedOutput(output));
    // A "No" to a site holds for the run: a later call for it is refused without another question.
    final declined = _siteRefused && !succeeded && name == webFetchTool && isDeclinedSite(output);
    final noAnswer = succeeded && name == askUserTool && !call.replied;
    if (noAnswer) _unanswered += 1;
    final ok = succeeded && !refused && !noAnswer;
    call
      ..ended = _clock += 1
      ..close(
        ok: ok,
        failure: ok
            ? null
            : noAnswer
            ? 'no-answer'
            : declined || (refused && call.refusal!.byPerson)
            ? 'refused'
            : _neverRan(name, output)
            ? 'not-run'
            : null,
        finishedAt: DateTime.now().millisecondsSinceEpoch,
      );
    if (!ok) return;
    for (final c in _calls) {
      // Only a call made after the failure was known can be another try.
      if (c.action.ok != false || c.name != name || c.ended > call.began) continue;
      final was = c.action.failure;
      final same = c.print != null && c.print == call.print;
      if (was == null || (was == 'retried' && same)) {
        c.close(ok: false, failure: same ? 'recovered' : 'retried');
      }
    }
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
          _answered(path, event.name, event.callId, event.ok, event.output);
        } else {
          final e = json();
          _answered(path, '${e['name']}', e['callId'], e['ok'] == true, e['output']);
        }
        return true;
      case 'tool.approval-requested':
        return _ask(path, 'approval', event, json());
      case 'user.question-asked' || 'mcp.elicitation-requested':
        return _ask(path, 'question', event, json());
      case 'tool.approval-resolved':
        final e = json();
        if (e['approved'] != true) {
          final asks = _asked['$path/approval:${e['id']}']?.request;
          final request = asks is JsonAgentEvent ? asks.json : asks?.toJson();
          final skill = request?['skill'] != null;
          if (request?['site'] != null && e['automatic'] != true) _siteRefused = true;
          // An app's call is not the model's.
          if (request?['app'] == null) {
            _refuse((
              path: path,
              name: '${e['name']}',
              print: skill ? null : _printOf(request?['input']),
              byPerson: e['automatic'] != true,
            ));
          }
        }
        return _asked.remove('$path/approval:${e['id']}') != null;
      case 'user.question-answered':
        final e = json();
        _reply(path, e['id'], e['automatic'] == true);
        return _asked.remove('$path/question:${e['id']}') != null;
      case 'mcp.elicitation-answered':
        final e = json();
        if (e['reason'] == 'timeout') _unanswered += 1;
        return _asked.remove('$path/question:${e['id']}') != null;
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
        _planned = _maps(graph['nodes']).length;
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
          _failedEver += 1;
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
        _nodesFailed.remove(id);
        return true;
      case 'pipeline.node.finished':
        final e = json();
        _nodes.remove('${e['nodeId']}');
        (e['failed'] == null ? _nodesDone : _nodesFailed).add('${e['nodeId']}');
        if (e['failed'] != null) _nodesFailedEver.add('${e['nodeId']}');
        return true;
      case 'pipeline.node.failed':
        final id = '${json()['nodeId']}';
        _nodes.remove(id);
        _nodesFailed.add(id);
        _nodesFailedEver.add(id);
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
      failedEver: _graph ? _nodesFailedEver.length : _failedEver,
      // An empty plan is an answer without steps: nothing to count.
      planned: _planned == 0 ? null : _planned,
      active: at.length,
      steps: [for (final id in at) ?_titles?[id]],
      subagents: _subagents.length,
      subagentNames: {..._subagents.values.nonNulls}.toList(),
      toolCalls: _toolCalls,
      lastTool: _lastTool,
      unansweredQuestions: _unanswered,
      dropped: _droppedOk + _droppedFailed + _droppedOpen.length == 0
          ? null
          : (succeeded: _droppedOk, failed: _droppedFailed, unanswered: _droppedOpen.length),
    );
  }

  List<TaskPending> pending() => [for (final a in _asked.values) a.pending];
  List<TaskAction> actions() => [for (final c in _calls) c.action];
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
  final earlier = p.failedEver - p.failed;
  final late = p.unansweredQuestions;
  final steps = [
    if (planned != null)
      '${math.min(p.done, planned)} of $planned steps done'
          '${p.failed > 0 ? ', ${p.failed} failed' : ''}',
    // Never dropped: whether later work made up for it, nobody here knows.
    if (earlier > 0) '$earlier step${earlier == 1 ? '' : 's'} failed earlier',
  ].join('; ');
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
        '${late == 0 ? '' : ' $late question${late == 1 ? '' : 's'} to the person got no answer.'}'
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
