// A controller for widget tests: its state is folded from the events a test gives (the real
// reducer), and every method call is recorded.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

class FakeController extends AgentController {
  /// An opened chat: its messages and what it has used so far.
  void loaded(LoadAction chat) => apply(chat);

  FakeController({
    String status = 'ready',
    super.thinking,
    super.thinkingLevels,
    super.pageContextOptions,
    super.pageContextPlatform,
  }) : super(spread(createInitialAgentState(), {'status': status}));

  final List<String> calls = [];
  String mode = 'ask-writes';
  List<Json> questions = [];
  var _at = 1700000000000;

  @override
  Json snapshotOf(Json s) => {
    ...s,
    'isRunning': s['status'] == 'running',
    'isReady': s['status'] == 'ready',
    'pendingApprovals': pendingApprovalsOf(s),
    'pendingQuestions': questions,
    'approvalMode': mode,
    'sessionId': 'chat-1',
  };

  /// Fold events (each a second after the last).
  void events(List<Json> events) {
    for (final e in events) {
      apply(EventAction(e, at: _at += 1000));
    }
  }

  void status(String s) => apply(StatusAction(s));

  void ask(List<Json> q) {
    questions = q;
    changed();
  }

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    bool byVoice = false,
  }) async {
    calls.add('run:$goal');
    lastContext = context;
    lastByVoice = byVoice;
    if (files != null && files.isNotEmpty) {
      calls.add('files:${files.map((f) => '${f.name}|${f.mediaType}').join(',')}');
    }
    lastFiles = files;
    return null;
  }

  List<RunFile>? lastFiles;
  bool lastByVoice = false;
  Map<String, Object?>? lastContext;
  List<Map<String, Object?>> skillList = const [];
  ({bool? images, bool? pdf, bool? files})? caps;

  @override
  List<Map<String, Object?>> get skills => skillList;

  @override
  ({bool? images, bool? pdf, bool? files})? get capabilities => caps;

  @override
  Future<CompactResult?> compact() async {
    calls.add('compact');
    return const CompactResult();
  }

  @override
  bool send(String text, {Map<String, Object?>? context}) {
    calls.add('send:$text');
    lastContext = context;
    return true;
  }

  @override
  void stop() => calls.add('stop');
  @override
  void approve(String id, {bool remember = false}) => calls.add('approve:$id:$remember');
  @override
  void deny(String id, [String? reason]) => calls.add('deny:$id');
  @override
  bool answerQuestion(String id, QuestionAnswer answer) {
    calls.add('answer:$id:${answer.toJson()}');
    return true;
  }

  @override
  void setApprovalMode(String m) {
    calls.add('mode:$m');
    mode = m;
    changed();
  }

  @override
  void reset() => calls.add('reset');
  @override
  void reload() => calls.add('reload');
  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) =>
      calls.add('load:$sessionId');
  @override
  void sendUndelivered() => calls.add('sendUndelivered');
  @override
  bool stopSubagent(String id) {
    calls.add('stopSubagent:$id');
    return true;
  }
}

const _step = {'id': 's1', 'description': 'Look up the order', 'expectedOutcome': 'Its state'};
const _step2 = {'id': 's2', 'description': 'Write the answer with a long description that wraps'};

/// A finished conversation: a plan of two steps, tool calls, thoughts, usage, a Markdown answer.
List<Json> conversation() => [
  {'type': 'run.start', 'goal': 'Where is my order 42? Please check the warehouse too.'},
  {
    'type': 'plan.created',
    'plan': {
      'thought': 'Two steps.',
      'steps': [_step, _step2],
    },
  },
  {'type': 'step.start', 'step': _step, 'index': 1, 'total': 2},
  {'type': 'step.reasoning-delta', 'step': _step, 'delta': 'The order id is 42.'},
  {
    'type': 'step.tool-call',
    'step': _step,
    'name': 'lookup_order',
    'input': {
      'id': 42,
      'fields': ['state', 'warehouse', 'eta'],
    },
  },
  {
    'type': 'step.tool-result',
    'step': _step,
    'name': 'lookup_order',
    'ok': true,
    'output': {'state': 'shipped', 'warehouse': 'Minsk', 'eta': '2026-12-12'},
  },
  {
    'type': 'step.complete',
    'step': _step,
    'result': {
      'summary': 'Shipped.',
      'blocked': false,
      'toolCalls': [
        {
          'name': 'lookup_order',
          'input': {'id': 42},
          'output': {'state': 'shipped'},
          'ok': true,
        },
      ],
    },
  },
  {'type': 'step.start', 'step': _step2, 'index': 2, 'total': 2},
  {
    'type': 'final',
    'text':
        '## Order 42\n\nIt is **shipped** from *Minsk* and arrives on `2026-12-12`.\n\n'
        '| Field | Value |\n|---|---:|\n| state | shipped |\n| eta | 12 Dec |\n\n'
        '- tracked at [the carrier](https://carrier.example/track/42)\n- details in [the note](/orders/42.md)\n\n'
        '```json\n{"id": 42, "state": "shipped"}\n```',
  },
  {
    'type': 'usage',
    'usage': {
      'inputTokens': 12345,
      'outputTokens': 456,
      'totalTokens': 12801,
      'reasoningTokens': 120,
      'cachedInputTokens': 9000,
    },
  },
];

/// A run that waits for a person: a write to approve.
List<Json> waitingForApproval() => [
  {'type': 'run.start', 'goal': 'Note: buy milk.'},
  {'type': 'step.start', 'step': _step, 'index': 1, 'total': 1},
  {
    'type': 'step.tool-call',
    'step': _step,
    'name': 'write_note',
    'input': {'text': 'buy milk'},
  },
  {
    'type': 'tool.approval-requested',
    'id': 'p1',
    'name': 'write_note',
    'input': {'text': 'buy milk'},
    'readOnly': false,
    'step': _step,
  },
];

/// A question waiting for the person (the snapshot's `pendingQuestions` entry).
Json question({bool multiple = false, bool allowOther = true}) => {
  'id': 'q1',
  'question': 'Which colour should the note be?',
  'options': [
    {'label': 'Red'},
    {'label': 'Blue', 'description': 'calmer'},
    {'label': 'Green'},
  ],
  'multiple': multiple,
  'allowOther': allowOther,
  'expiresAt': DateTime.now().millisecondsSinceEpoch + 299000,
};

/// A run at work with two agents: a host-defined subagent that finished, and a helper the
/// model started (with a helper of its own) still running.
List<Json> withAgents() => [
  {'type': 'run.start', 'goal': 'Research two things.', 'runId': 'run-1'},
  {
    'type': 'plan.created',
    'plan': {
      'thought': 'One step.',
      'steps': [_step],
    },
  },
  {'type': 'step.start', 'step': _step, 'index': 1, 'total': 1},
  {
    'type': 'subagent.start',
    'id': 'researcher-1',
    'name': 'researcher',
    'task': 'Find the price of the order',
    'profile': 'deep',
    'parentId': 'run-1',
    'depth': 1,
  },
  {
    'type': 'subagent.complete',
    'id': 'researcher-1',
    'name': 'researcher',
    'text': 'It costs 12 euros.',
    'usage': {'inputTokens': 10, 'outputTokens': 5, 'totalTokens': 15},
  },
  {
    'type': 'subagent.start',
    'id': 'h1',
    'name': 'spawn_subagent',
    'task': 'Check the warehouse for order 42',
    'parentId': 'run-1',
    'depth': 1,
    'dynamic': true,
    'role': 'a careful clerk',
    'tools': ['lookup_order'],
  },
  {
    'type': 'subagent.event',
    'id': 'h1',
    'name': 'spawn_subagent',
    'event': {
      'type': 'subagent.start',
      'id': 'h2',
      'name': 'spawn_subagent',
      'task': 'Count the boxes',
      'parentId': 'h1',
      'depth': 2,
      'dynamic': true,
      'tools': <Object?>[],
    },
  },
];
