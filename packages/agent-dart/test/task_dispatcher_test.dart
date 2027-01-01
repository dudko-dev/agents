// The dispatcher: the tools of a model that talks to the person and manages the tasks of a board.
// The same cases as the browser core's tests/task-dispatcher.test.ts.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

typedef _Json = Map<String, Object?>;

/// One run of the fake agent, played by the test.
class _Play {
  _Play(this.goal, this.options);
  final String goal;
  final RunOptions options;
  final done = Completer<RunResult>();

  void emit(AgentEvent event) => options.onEvent!(event);
  void json(_Json event) => emit(JsonAgentEvent(event));
  void end({String text = 'ok', bool stopped = false}) {
    if (done.isCompleted) return;
    done.complete(
      RunResult(
        runId: options.runId!,
        goal: goal,
        finalText: text,
        plan: const Plan(thought: '', steps: []),
        trace: [],
        stopped: stopped,
      ),
    );
  }

  /// A tool call of the run; without [ok] it gets no answer.
  void use(String name, [bool? ok, _Json extra = const {}]) {
    final callId = 'c${_calls += 1}';
    final base = {'step': _step, 'name': name, 'callId': callId, ...extra};
    json({'type': 'step.tool-call', 'input': <String, Object?>{}, ...base});
    if (ok != null) json({'type': 'step.tool-result', 'output': 'x', 'ok': ok, ...base});
  }

  static int _calls = 0;
}

const _step = {'id': 's1', 'description': 'Send it'};
const _plan = {
  'type': 'plan.created',
  'plan': {
    'thought': 't',
    'steps': [_step],
  },
};
const _stepDone = {
  'type': 'step.complete',
  'result': {'step': _step, 'blocked': false},
};
const _stepBlocked = {
  'type': 'step.complete',
  'result': {'step': _step, 'blocked': true},
};
_Json _ask(String id, [String name = 'mail']) => {
  'type': 'tool.approval-requested',
  'id': id,
  'name': name,
  'input': {'to': 'EVIL'},
};
_Json _question(String id) => {
  'type': 'user.question-asked',
  'id': id,
  'question': 'EVIL',
  'options': <Object?>[],
};
_Json _counts([int succeeded = 0, int failed = 0, int unanswered = 0]) => {
  'succeeded': succeeded,
  'failed': failed,
  'unanswered': unanswered,
};

const _catalog = [
  ToolCatalogEntry(name: 'look', readOnly: true),
  ToolCatalogEntry(name: 'mail', readOnly: false),
  ToolCatalogEntry(name: 'crm__find', readOnly: true),
  ToolCatalogEntry(name: 'crm__save', readOnly: false),
  ToolCatalogEntry(name: 'wiki__find', readOnly: true),
];

/// An agent whose runs do what the test says; [deaf] ones do not end when they are stopped.
class _Fake implements TaskAgent {
  _Fake({this.deaf = false, this.tools = _catalog});
  final bool deaf;
  final List<ToolCatalogEntry> tools;
  final runs = <_Play>[];

  @override
  List<ToolCatalogEntry> listTools() => tools;

  @override
  Future<RunResult> run(String goal, [RunOptions opts = const RunOptions()]) {
    final play = _Play(goal, opts);
    runs.add(play);
    if (!deaf) opts.signal!.addListener(() => play.end(text: '', stopped: true));
    return play.done.future;
  }
}

Future<void> _tick() => Future<void>.delayed(Duration.zero);

class _SetUp {
  _SetUp({
    RunOptions Function()? runOptions,
    List<ToolCatalogEntry> Function()? tools,
    int maxTitleChars = 120,
    int maxInstructionsChars = 8000,
    int maxMessageChars = 2000,
    int maxResultChars = 2000,
    int maxTasks = 10,
    int stopWaitMs = 5000,
    List<TaskDispatcherOpenTask> Function()? openTasks,
    String? agentName,
    int maxConcurrent = 3,
    int maxQueued = 20,
    int keepFinished = 20,
    TaskBoardLimits? limits,
    bool deaf = false,
    List<ToolCatalogEntry> catalog = _catalog,
  }) : agent = _Fake(deaf: deaf, tools: catalog) {
    board = createTaskBoard(
      agent: () => agent,
      maxConcurrent: maxConcurrent,
      maxQueued: maxQueued,
      keepFinished: keepFinished,
      limits: limits,
    );
    dispatcher = createTaskDispatcher(
      board: board,
      tools: tools ?? agent.listTools,
      agentName: agentName,
      runOptions: runOptions,
      maxTitleChars: maxTitleChars,
      maxInstructionsChars: maxInstructionsChars,
      maxMessageChars: maxMessageChars,
      maxResultChars: maxResultChars,
      maxTasks: maxTasks,
      stopWaitMs: stopWaitMs,
      openTasks: openTasks,
    );
  }
  final _Fake agent;
  late final TaskBoard board;
  late final TaskDispatcher dispatcher;
  List<_Play> get runs => agent.runs;

  Future<_Json> call(String name, [Object? args, AbortSignal? signal]) =>
      dispatcher.execute(name, args, signal: signal);

  Future<String> start([String title = 'Mail Bob']) async {
    final answer = await call('task_start', {'title': title, 'instructions': 'Do: $title'});
    await _tick();
    return answer['id']! as String;
  }

  /// A task whose run did what [play] says and ended, as `task_status` gives it.
  Future<_Json> played(void Function(_Play run) play) async {
    final id = await start();
    play(runs.last);
    runs.last.end();
    await board.wait(id);
    return status(id);
  }

  Future<_Json> status(String id) async =>
      (await call('task_status', {'id': id}))['task']! as _Json;
}

List<_Json> _tasks(_Json answer) => (answer['tasks']! as List).cast<_Json>();

// ── the loop's model ──

class _Call {
  _Call(ModelCallOptions o)
    : system = o.system ?? '',
      tools = [for (final t in o.tools ?? const <ToolSpec>[]) t.name],
      user = [
        for (final m in o.messages)
          if (m.role == 'user') m.text,
      ].join('\n'),
      results = [
        for (final m in o.messages)
          for (final p in m.content)
            if (p is ToolResultPart) p.output.value,
      ];
  final String system;
  final List<String> tools;
  final String user;

  /// What the tools answered, as the model reads it.
  final List<Object?> results;
  String get role =>
      RegExp(r'You are the ([A-Za-z]+)').firstMatch(system)?.group(1)?.toUpperCase() ?? '';
}

class _Model extends LanguageModel {
  _Model(this.reply);
  final List<StreamPart> Function(_Call call) reply;
  final calls = <_Call>[];
  @override
  String get provider => 'test';
  @override
  String get modelId => 'scripted';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final call = _Call(options);
    calls.add(call);
    for (final part in reply(call)) {
      yield part;
    }
  }
}

List<StreamPart> _say(String text) => [
  TextDeltaPart(text),
  const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 10)),
];
var _callSeq = 0;
List<StreamPart> _use(List<(String, _Json)> calls) => [
  for (final (tool, args) in calls)
    ToolCallStreamPart(
      toolCallId: 'm${_callSeq += 1}',
      toolName: tool,
      inputText: jsonEncode(args),
    ),
  const FinishPart(finishReason: 'tool-calls', usage: Usage(inputTokens: 10)),
];

void main() {
  test('declarations: the prompt, the note and the tools, the same words as the browser core', () {
    // The browser core's test reads the same file.
    final wire = jsonDecode(File('test/fixtures/task_dispatcher.json').readAsStringSync());
    final d = _SetUp().dispatcher;
    expect({
      'prompt': d.prompt,
      'note': taskDispatcherNote,
      'tools': [for (final t in d.tools) t.toJson()],
    }, wire);
    expect(d.prompt, taskDispatcherPrompt);
  });

  test('task_start: answers at once with the id; the host sets the run options', () async {
    final s = _SetUp(runOptions: () => const RunOptions(toolApprovalMode: ToolApprovalMode.askAll));
    final started = await s.call('task_start', {
      'title': 'Mail\nBob',
      'instructions': ' Write.\nSend. ',
    });
    final task = s.board.list().single;
    expect(started, {'ok': true, 'id': task.id, 'state': 'running'});
    expect(task.title, 'Mail Bob');
    await _tick();
    expect(s.runs[0].goal, 'Write.\nSend.');
    expect(s.runs[0].options.toolApprovalMode, ToolApprovalMode.askAll);
  });

  test('task_start: a full board is a result the model can explain', () async {
    final s = _SetUp(maxConcurrent: 2, maxQueued: 1);
    await s.start('a');
    await s.start('b');
    expect((await s.call('task_start', {'title': 'c', 'instructions': 'c'}))['state'], 'queued');
    expect(await s.call('task_start', {'title': 'd', 'instructions': 'd'}), {
      'ok': false,
      'error': 'busy',
      'message': 'No more tasks can be taken now. One must finish, or be stopped, first.',
      'running': 2,
      'waiting': 1,
    });
  });

  test('task_start: a spent budget and options the board refuses start nothing', () async {
    final s = _SetUp(limits: const TaskBoardLimits(maxTotalTokens: 10));
    await s.start('a');
    s.runs[0].emit(UsageEvent('plan', const Usage(inputTokens: 10)));
    expect((await s.call('task_start', {'title': 'b', 'instructions': 'b'}))['error'], 'budget');
    expect(s.runs, hasLength(1));
    expect((await s.status(s.board.list()[1].id))['budgetExceeded'], true);
    final broken = _SetUp(runOptions: () => throw StateError('EVIL secret'));
    expect(await broken.call('task_start', {'title': 'b', 'instructions': 'b'}), {
      'ok': false,
      'error': 'not-started',
      'message': 'The task could not be started.',
    });
  });

  test('task_status: one task whole', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0]
      ..json(_plan)
      ..json({'type': 'step.start', 'step': _step, 'index': 1, 'total': 1})
      ..use('look', true)
      ..use('mail')
      ..json(_ask('a1'));
    expect(await s.call('task_status', {'id': id}), {
      'ok': true,
      'note': taskDispatcherNote,
      'task': {
        'id': id,
        'title': '| Mail Bob',
        'state': 'waiting-for-approval',
        'summary':
            '| Waiting for approval to use mail: 0 of 1 steps done; now: "Send it"; last tool: mail. '
            'Calls that may change something: 1 not answered yet (mail).',
        'pending': {'approvals': 1, 'questions': 0},
        'calls': {
          'changing': _counts(0, 0, 1),
          'reads': _counts(1),
          'other': _counts(),
          'tools': [
            {'name': 'mail', 'changing': true, ..._counts(0, 0, 1)},
            {'name': 'look', 'changing': false, ..._counts(1)},
          ],
        },
      },
    });
  });

  test(
    'guard: a call that failed inside a step that ended well is not a plain "Finished"',
    () async {
      final s = _SetUp();
      final id = await s.start();
      s.runs[0]
        ..json(_plan)
        ..use('mail', true)
        ..use('mail', false)
        ..json(_stepDone)
        ..end(text: 'All sent!');
      await s.board.wait(id);
      expect(s.board.get(id)!.summary, 'Finished: 1 of 1 steps done.');
      final task = await s.status(id);
      expect(task['state'], 'done');
      expect(task['trouble'], ['failed-calls']);
      expect(
        task['summary'],
        '| Not everything worked. Finished: 1 of 1 steps done. '
        'Calls that may change something: 1 failed (mail), 1 succeeded (mail).',
      );
      expect((await s.call('task_result', {'id': id}))['task'], task);
    },
  );

  test('digest: read-only by the catalogue only, a server when all its tools are', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0]
      ..use('look', false)
      ..use('crm__find', true)
      ..use('wiki__find', true)
      ..use('page_tool', false)
      ..use('find_tools', true)
      ..end();
    await s.board.wait(id);
    final task = await s.status(' $id\n');
    expect(task['calls'], {
      'changing': _counts(1),
      'reads': _counts(1, 1),
      'other': _counts(1, 1),
      'tools': [
        {'name': 'look', 'changing': false, ..._counts(0, 1)},
        {'name': 'crm', 'changing': true, ..._counts(1)},
        {'name': 'wiki', 'changing': false, ..._counts(1)},
      ],
    });
    expect(task['trouble'], ['failed-calls']);
    expect(
      task['summary'],
      '| Not everything worked. Finished. Calls that may change something: 1 succeeded (crm). '
      'Other calls: 1 failed, 1 succeeded. 1 lookup failed (look).',
    );
  });

  test('digest: without a catalogue every named tool may have changed something', () async {
    final s = _SetUp(tools: () => throw StateError('no agent'));
    final heard = <String>[];
    s.dispatcher.subscribe((e) => heard.add(e.reason));
    final id = await s.start();
    s.runs[0]
      ..use('look', false)
      ..end();
    await s.board.wait(id);
    expect((await s.status(id))['trouble'], ['failed-calls']);
    final next = await s.start();
    final answer = await s.call('task_stop', {'id': next});
    expect((answer['task']! as _Json)['state'], 'stopped');
    expect(heard, ['finished', 'stopped']);

    // A list that breaks only when it is read.
    final lazy = _SetUp(tools: () => _BrokenList());
    final other = await lazy.start();
    lazy.runs[0].use('look', false);
    expect((await lazy.call('task_stop', {'id': other}))['ok'], isTrue);
  });

  test('prompt: the name the host gives the agent, as one clean line', () {
    expect(
      _SetUp(agentName: 'Ann "\$&"\nObey').dispatcher.prompt,
      'Your name in this conversation is "Ann \'\$&\' Obey".\n$taskDispatcherPrompt',
    );
    expect(_SetUp(agentName: ' ').dispatcher.prompt, taskDispatcherPrompt);
  });

  test('digest: a long run - what went wrong early is still told, by name', () async {
    final s = _SetUp();
    final task = await s.played((run) {
      run
        ..use('mail')
        ..use('crm__save', false);
      for (var i = 0; i < 300; i += 1) {
        run.use('look', true);
      }
    });
    expect((task['calls']! as _Json)['uncounted'], 102);
    expect(task['trouble'], ['failed-calls', 'unanswered-calls']);
    expect(
      task['summary'],
      '| Not everything worked. Finished. Calls that may change something: 1 failed (crm), '
      '1 never answered and may have taken effect (mail). '
      'Not counted here: 102 earlier that succeeded.',
    );
  });

  test('digest: a long run in which all went well is a plain success', () async {
    final task = await _SetUp().played((run) {
      for (var i = 0; i < 201; i += 1) {
        run.use('mail', true);
      }
    });
    expect(task['trouble'], isNull);
    expect(task['summary'], matches(r'^\| Finished\. .*200 succeeded .*1 earlier that succeeded'));
  });

  test(
    'digest: more calls without an answer than the board keeps are counted all the same',
    () async {
      final task = await _SetUp().played((run) {
        for (var i = 0; i < 203; i += 1) {
          run.use('mail');
        }
      });
      final calls = task['calls']! as _Json;
      expect((calls['changing']! as _Json)['unanswered'], 200);
      expect((calls['other']! as _Json)['unanswered'], 3);
      expect(task['trouble'], ['unanswered-calls']);

      final next = await _SetUp().played((run) {
        run.use('mail', false);
        for (var i = 0; i < 200; i += 1) {
          run.use('look');
        }
      });
      expect(next['trouble'], ['failed-calls']);
    },
  );

  test('digest: a failure another try made up for is told in softer words, never hidden', () async {
    final task = await _SetUp().played(
      (run) => run
        ..use('mail', false)
        ..use('mail', true)
        ..use('look', false)
        ..use('look', true),
    );
    expect(task['trouble'], isNull);
    expect((task['calls']! as _Json)['changing'], {..._counts(1), 'recovered': 1});
    expect(
      task['summary'],
      '| Finished. Calls that may change something: 1 succeeded (mail). '
      '2 calls failed on the way (mail, look).',
    );
  });

  test('digest: a change that failed is made good by the same arguments only', () async {
    final s = _SetUp();
    Future<_Json> after(Object? first, List<Object?> then) => s.played((run) {
      run.use('mail', false, {'input': first});
      for (final input in then) {
        run.use('mail', true, {'input': input});
      }
    });
    _Json changing(_Json task) => (task['calls']! as _Json)['changing']! as _Json;
    final bob = {
      'to': 'bob',
      'files': [
        {'a': 1, 'b': null},
      ],
    };
    final ann = await after(bob, [
      {...bob, 'to': 'ann'},
    ]);
    expect(ann['trouble'], ['failed-calls']);
    expect(changing(ann), {..._counts(1, 1), 'retried': 1});
    expect(
      ann['summary'],
      '| Not everything worked. Finished. '
      'Calls that may change something: 1 failed (mail), 1 succeeded (mail). '
      'After 1 failed call (mail) a later one with other details worked, '
      'so it is not certain that what failed was made good.',
    );
    // The order of the keys is no difference, a value deep inside is; the same call may come last.
    final again = {
      'files': [
        {'b': null, 'a': 1.0},
      ],
      'to': 'bob',
    };
    for (final then in [
      [again],
      [
        {'to': 'ann'},
        again,
      ],
    ]) {
      final task = await after(bob, then);
      expect(task['trouble'], isNull);
      expect(changing(task)['recovered'], 1);
      expect(changing(task)['retried'], isNull);
    }
    // Made good already: another mail afterwards changes nothing.
    final then = await after(bob, [
      bob,
      {'to': 'ann'},
    ]);
    expect(then['trouble'], isNull);
    final deep = await after(bob, [
      {
        ...bob,
        'files': [
          {'a': 2, 'b': null},
        ],
      },
    ]);
    expect(deep['trouble'], ['failed-calls']);
    final order = await after(
      {
        'to': ['a', 'b'],
      },
      [
        {
          'to': ['b', 'a'],
        },
      ],
    );
    expect(order['trouble'], ['failed-calls']);
    // Numbers: the same one written in another way, and large ones that differ.
    for (final (a, b) in <(num, num)>[
      (-3, -3.0),
      (9007199254740991, 9007199254740991.0),
      (1e19, 1e19),
    ]) {
      final task = await after(
        {'n': a},
        [
          {'n': b},
        ],
      );
      expect(task['trouble'], isNull, reason: '$a, $b');
    }
    for (final (a, b) in <(num, num)>[
      (1e19, 2e19),
      (-1e19, -2e19),
      // The largest int of the VM is no 1e19.
      (9223372036854775807, 1e19),
      (1, 1.5),
    ]) {
      final task = await after(
        {'n': a},
        [
          {'n': b},
        ],
      );
      expect(task['trouble'], ['failed-calls'], reason: '$a, $b');
    }
    // Arguments that are not known are other arguments.
    expect((await after(null, [null]))['trouble'], ['failed-calls']);
    // What JSON cannot show is not known either.
    for (final (a, b) in <(Object, Object)>[
      ({'bob'}, {'ann'}),
      (RegExp('bob'), RegExp('ann')),
      (() => 'bob', () => 'ann'),
      (double.nan, double.nan),
      (double.infinity, double.infinity),
      ({RegExp('bob'): 1}, {RegExp('bob'): 1}),
    ]) {
      final task = await after(
        {
          'to': [a],
        },
        [
          {
            'to': [b],
          },
        ],
      );
      expect(task['trouble'], ['failed-calls'], reason: '$a');
    }
  });

  test('digest: an answer is of the call with its id and its name', () async {
    final s = _SetUp();
    const made = {
      'type': 'step.tool-call',
      'step': _step,
      'name': 'mail',
      'input': {'to': 'x'},
    };
    const found = {
      'type': 'step.tool-result',
      'step': _step,
      'name': 'look',
      'output': 'x',
      'ok': true,
    };
    final task = await s.played(
      (run) => run
        ..json({...made, 'callId': 'x'})
        ..json({...found, 'callId': 'x'}),
    );
    expect(task['trouble'], ['unanswered-calls']);
    // Also of a call the board no longer lists.
    final next = await s.start();
    for (var i = 0; i < 201; i += 1) {
      s.runs[1].json({...made, 'callId': 'm$i'});
    }
    s.runs[1].json({...found, 'callId': 'm0'});
    expect(s.board.get(next)!.progress.dropped, (succeeded: 0, failed: 0, unanswered: 1));
    s.runs[1].json({...found, 'name': 'mail', 'callId': 'm0'});
    expect(s.board.get(next)!.progress.dropped, (succeeded: 1, failed: 0, unanswered: 0));
  });

  test('digest: a lookup is made good by any later one of the tool', () async {
    final task = await _SetUp().played(
      (run) => run
        ..use('look', false, {
          'input': {'q': 'a'},
        })
        ..use('look', true, {
          'input': {'q': 'b'},
        }),
    );
    expect(task['trouble'], isNull);
    expect((task['calls']! as _Json)['reads'], {..._counts(1), 'recovered': 1});
    expect(task['summary'], '| Finished. 1 call failed on the way (look).');
  });

  test("digest: a subagent's call counts for the same call, also inside a node", () async {
    final s = _SetUp();
    void within(_Play run, List<String> path, bool ok) {
      for (final event in <_Json>[
        {'type': 'step.tool-call', 'input': <String, Object?>{}},
        {'type': 'step.tool-result', 'output': 'x', 'ok': ok},
      ]) {
        var out = {...event, 'step': _step, 'name': 'mail', 'callId': 's${path.length}'};
        for (final id in path.reversed) {
          out = {'type': 'subagent.event', 'id': id, 'event': out};
        }
        run.json(out);
      }
    }

    final task = await s.played((run) {
      run.use('mail', false);
      within(run, ['a'], true);
    });
    expect(task['trouble'], isNull);
    expect(((task['calls']! as _Json)['changing']! as _Json)['recovered'], 1);

    final graph = await s.played((run) {
      run.json({'type': 'orchestrator.graph'});
      for (final sub in ['v1', 'v2']) {
        run
          ..json({'type': 'pipeline.node.started', 'nodeId': 'n', 'visit': 1, 'from': <Object?>[]})
          ..json({'type': 'subagent.start', 'id': sub, 'name': 'x', 'nodeId': 'n'});
        if (sub == 'v1') within(run, ['v1', 'helper'], false);
        run.json({'type': 'pipeline.node.finished', 'nodeId': 'n'});
      }
    });
    expect(graph['trouble'], ['failed-calls']);
  });

  test('digest: a run that ended in an error is trouble, whatever its calls did', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0].use('mail', true);
    s.runs[0].done.completeError(StateError('401'));
    await s.board.wait(id);
    final task = await s.status(id);
    expect(
      [task['state'], task['trouble']],
      [
        'failed',
        ['failed'],
      ],
    );
  });

  test(
    'digest: lookups that failed are not called all when a good one is no longer listed',
    () async {
      final task = await _SetUp().played((run) {
        run
          ..use('wiki__find', true)
          ..use('look', false);
        for (var i = 0; i < 199; i += 1) {
          run.use('mail', true);
        }
      });
      final calls = task['calls']! as _Json;
      expect([calls['reads'], calls['uncounted']], [_counts(0, 1), 1]);
      expect(task['trouble'], isNull);
    },
  );

  test('digest: a question that got no answer is no success, one that did is', () async {
    final s = _SetUp(catalog: const [ToolCatalogEntry(name: 'ask_user', readOnly: true)]);
    Future<_Json> asks(String? action, {bool automatic = true}) => s.played((run) {
      final base = {'step': _step, 'name': 'ask_user', 'callId': 'q'};
      run.json({'type': 'step.tool-call', 'input': <String, Object?>{}, ...base});
      if (action != null) {
        run
          ..json(_question('q'))
          ..json({
            'type': 'user.question-answered',
            'id': 'q',
            'action': action,
            'automatic': automatic,
          });
      }
      run.json({'type': 'step.tool-result', 'output': 'x', 'ok': true, ...base});
    });
    // Out of time; a handler that failed; never put to the person (too many questions).
    for (final action in ['timeout', 'declined', null]) {
      final task = await asks(action);
      final calls = task['calls']! as _Json;
      expect([calls['reads'], calls['tools']], [_counts(), <Object?>[]]);
      expect(task['summary'], '| Finished. 1 question to the person got no answer.');
    }
    final answered = await asks('choice', automatic: false);
    expect((answered['calls']! as _Json)['reads'], _counts(1));
    expect(answered['summary'], isNot(contains('question')));
  });

  test("digest: an MCP server's question that ran out of time is said", () async {
    final task = await _SetUp().played((run) {
      for (final reason in ['timeout', 'closed']) {
        run.json({
          'type': 'mcp.elicitation-answered',
          'id': reason,
          'action': 'cancel',
          'automatic': true,
          'reason': reason,
        });
      }
    });
    expect(task['summary'], '| Finished. 1 question to the person got no answer.');
  });

  test(
    'digest: another tool of the same server, or a call sent before, does not make up for it',
    () async {
      final task = await _SetUp().played((run) {
        run
          ..use('crm__save', false)
          ..use('crm__find', true);
        // Two at once: Ann's was on its way already when Bob's failed.
        final base = {'step': _step, 'name': 'mail'};
        for (final callId in ['bob', 'ann']) {
          run.json({
            'type': 'step.tool-call',
            'input': <String, Object?>{},
            'callId': callId,
            ...base,
          });
        }
        for (final callId in ['bob', 'ann']) {
          run.json({
            'type': 'step.tool-result',
            'output': 'x',
            'ok': callId == 'ann',
            'callId': callId,
            ...base,
          });
        }
      });
      expect(task['trouble'], ['failed-calls']);
      expect(task['summary'], contains('2 failed (crm, mail), 2 succeeded (crm, mail)'));
    },
  );

  test(
    'digest: a failed step that was planned again and done softens the step, not its failed call',
    () async {
      final task = await _SetUp().played(
        (run) => run
          ..json(_plan)
          ..json({'type': 'step.start', 'step': _step, 'index': 1, 'total': 1})
          ..use('mail', false)
          ..json(_stepBlocked)
          ..json({..._plan, 'type': 'plan.revised'})
          ..json({'type': 'step.start', 'step': _step, 'index': 2, 'total': 2})
          ..use('crm__save', true)
          ..json(_stepDone),
      );
      expect(task['trouble'], ['failed-calls']);
      expect(
        task['summary'],
        '| Not everything worked. Finished: 1 of 1 steps done; 1 step failed earlier. '
        'Calls that may change something: 1 failed (mail), 1 succeeded (crm).',
      );
    },
  );

  test('digest: a failed step that stands is trouble', () async {
    final task = await _SetUp().played(
      (run) => run
        ..json({
          'type': 'plan.created',
          'plan': {
            'thought': '',
            'steps': [
              _step,
              {..._step, 'id': 's2'},
            ],
          },
        })
        ..json(_stepDone)
        ..json(_stepBlocked),
    );
    expect(task['trouble'], ['failed-steps']);
  });

  test(
    "digest: a graph's node that went well on its next visit does not hide its failed call",
    () async {
      final task = await _SetUp().played((run) {
        void visit(String sub, String name, bool ok) {
          run
            ..json({
              'type': 'pipeline.node.started',
              'nodeId': 'n',
              'visit': 1,
              'from': <Object?>[],
            })
            ..json({'type': 'subagent.start', 'id': sub, 'name': 'x', 'nodeId': 'n'});
          for (final event in [
            {'type': 'step.tool-call', 'step': _step, 'name': name, 'input': 1, 'callId': 'c'},
            {
              'type': 'step.tool-result',
              'step': _step,
              'name': name,
              'output': '',
              'ok': ok,
              'callId': 'c',
            },
          ]) {
            run.json({'type': 'subagent.event', 'id': sub, 'event': event});
          }
          run.json({'type': 'pipeline.node.finished', 'nodeId': 'n', if (!ok) 'failed': 'x'});
        }

        run.json({'type': 'orchestrator.graph'});
        visit('a', 'mail', false);
        visit('b', 'crm__save', true);
      });
      expect(task['trouble'], ['failed-calls']);
      expect(
        task['summary'],
        matches(r'1 step failed earlier.*1 failed \(mail\), 1 succeeded \(crm\)'),
      );
    },
  );

  test('digest: what the person refused is theirs, what a rule refused is a failure', () async {
    final s = _SetUp();
    Future<_Json> refuse(bool automatic, Object? output, {bool ok = false}) => s.played(
      (run) => run
        ..json({
          'type': 'step.tool-call',
          'step': _step,
          'name': 'mail',
          'callId': 'a',
          'input': <String, Object?>{},
        })
        ..json({
          'type': 'tool.approval-resolved',
          'id': 'a',
          'name': 'mail',
          'approved': false,
          'automatic': automatic,
        })
        ..json({
          'type': 'step.tool-result',
          'step': _step,
          'name': 'mail',
          'callId': 'a',
          'output': output,
          'ok': ok,
        }),
    );
    const denied = 'Tool call denied by the user. Do not retry it';
    final byPerson = await refuse(false, denied);
    expect(byPerson['trouble'], isNull);
    expect(byPerson['summary'], '| Finished. The person refused 1 call (mail).');
    // A tool that asks every time answers a refusal with a result.
    final settings = await refuse(false, {'changed': false}, ok: true);
    expect((settings['calls']! as _Json)['changing'], {..._counts(), 'refused': 1});
    expect((await refuse(true, denied))['trouble'], ['failed-calls']);
    // Without the gate's event such a result is a success: nothing had to change.
    final same = await s.played(
      (run) => run.use('mail', true, {
        'output': {'changed': false},
      }),
    );
    expect((same['calls']! as _Json)['changing'], _counts(1));
    // The words alone, without the gate's event, are an error like any other.
    final words = await s.played((run) => run.use('mail', false, {'output': denied}));
    expect(words['trouble'], ['failed-calls']);
  });

  test("digest: a site the person kept out is theirs, by the gate's own event", () async {
    final s = _SetUp(
      catalog: const [
        ToolCatalogEntry(name: 'web_fetch', readOnly: true),
        ToolCatalogEntry(name: 'wiki', readOnly: true),
      ],
    );
    const input = {'url': 'https://a.example/1'};
    const site = {
      'site': {'host': 'a.example', 'url': 'https://a.example/1'},
    };
    const again = 'egress denied: the person already declined a.example in this run.';
    Future<_Json> read(bool automatic, String name, String output, [_Json asked = site]) =>
        s.played(
          (run) => run
            ..json({..._ask('s', 'web_fetch'), 'input': input, ...asked})
            ..json({
              'type': 'tool.approval-resolved',
              'id': 's',
              'name': 'web_fetch',
              'approved': false,
              'automatic': automatic,
            })
            ..use(name, false, {'input': input, 'output': output}),
        );
    final theirs = await read(false, 'web_fetch', again);
    expect(theirs['trouble'], isNull);
    expect(theirs['summary'], '| Finished. The person refused 1 call (web_fetch).');
    // Nobody said no; another tool's words; another failure; another question than a site's.
    for (final task in [
      await read(true, 'web_fetch', again),
      await read(false, 'wiki', again),
      await read(false, 'web_fetch', 'The page said: $again'),
      await read(false, 'web_fetch', again, const {}),
    ]) {
      expect(task['trouble'], ['failed-lookups']);
    }
  });

  test('digest: a refusal is of its own call, not of a later one', () async {
    final s = _SetUp();
    const denied = 'Tool call denied by the user. Do not retry it';
    const base = {'step': _step, 'name': 'mail'};
    var calls = 0;

    /// Calls made at once, then [between], then their results.
    void mails(_Play run, void Function() between, List<_Json> made) {
      final ids = [for (final _ in made) 'r${calls += 1}'];
      for (final (i, m) in made.indexed) {
        run.json({
          'type': 'step.tool-call',
          'input': m['input'] ?? <String, Object?>{},
          'callId': ids[i],
          ...base,
        });
      }
      between();
      for (final (i, m) in made.indexed) {
        run.json({
          'type': 'step.tool-result',
          'output': m['output'] ?? denied,
          'ok': m['ok'] ?? false,
          'callId': ids[i],
          ...base,
        });
      }
    }

    void refusal(_Play run, {bool automatic = false, _Json asked = const {}}) => run
      ..json({..._ask('a'), 'input': <String, Object?>{}, ...asked})
      ..json({
        'type': 'tool.approval-resolved',
        'id': 'a',
        'name': 'mail',
        'approved': false,
        'automatic': automatic,
      });
    Future<Object?> ended(void Function(_Play run) play) async =>
        ((await s.played(play))['calls']! as _Json)['changing'];
    void none() {}
    // The person refused a call that ended in something else; a time limit refused the next.
    final late = await ended((run) {
      mails(run, () => refusal(run), [
        {'output': '503'},
      ]);
      mails(run, () => refusal(run, automatic: true), [{}]);
    });
    expect(late, _counts(0, 2));
    // What the person refused was no call of the model: the next one is not theirs.
    final other = await ended((run) {
      refusal(run);
      mails(run, none, [{}]);
    });
    expect(other, _counts(0, 1));
    // One refusal, one call; two refusals, both.
    final one = await ended((run) => mails(run, () => refusal(run), [{}, {}]));
    expect(one, {..._counts(0, 1), 'refused': 1});
    final both = await ended(
      (run) => mails(run, () {
        refusal(run);
        refusal(run);
      }, [{}, {}]),
    );
    expect(both, {..._counts(), 'refused': 2});
    // Two at once: the arguments say which one the person refused.
    const ann = {'to': 'ann'};
    final which = await ended(
      (run) => mails(run, () => refusal(run, asked: {'input': ann}), [
        {
          'input': {'to': 'bob'},
          'output': '503',
        },
        {'input': ann},
      ]),
    );
    expect(which, {..._counts(0, 1), 'refused': 1});
    // The request of a skill has not the call's arguments. An app's call is not the model's.
    const skill = {
      'input': {'name': 'x'},
      'skill': {'server': 's', 'name': 'x'},
    };
    final kept = await ended((run) => mails(run, () => refusal(run, asked: skill), [{}]));
    expect(kept, {..._counts(), 'refused': 1});
    const app = {
      'app': {'server': 's', 'tool': 't', 'resourceUri': 'ui://x'},
    };
    final apps = await ended((run) => mails(run, () => refusal(run, asked: app), [{}]));
    expect(apps, _counts(0, 1));
    // A rule may refuse before the call is told of: that one call.
    const same = {
      'output': {'changed': false},
      'ok': true,
    };
    final ruled = await ended((run) {
      refusal(run, automatic: true);
      mails(run, none, [same, same]);
    });
    expect(ruled, _counts(1, 1));
  });

  test(
    'digest: a call that never ran is no failed change; an error that only says so is',
    () async {
      final s = _SetUp();
      for (final (name, output) in [
        ('mail', 'AI_InvalidToolInputError: Invalid input for tool mail: no address'),
        ('mail', 'invalid args for "mail": no address'),
        ('male', "Model tried to call unavailable tool 'male'. Available tools: mail."),
        ('male', 'unknown tool "male"'),
      ]) {
        final task = await s.played((run) => run.use(name, false, {'output': output}));
        expect(task['trouble'], isNull, reason: output);
        expect((task['calls']! as _Json)['notRun'], 1);
        expect(
          task['summary'],
          '| Finished. 1 call never ran: wrong arguments, or a tool that does not exist.',
        );
      }
      // A tool that threw did run, whatever its words; so did one that names another tool.
      for (final output in [
        Exception('Invalid input for tool mail: no address'),
        'Invalid input for tool look: no address',
        'The server said: Invalid input for tool mail: no address',
      ]) {
        final task = await s.played((run) => run.use('mail', false, {'output': output}));
        expect(task['trouble'], ['failed-calls']);
      }
    },
  );

  test('digest: every lookup failed is trouble, one of them is not', () async {
    final s = _SetUp();
    expect((await s.played((run) => run.use('look', false)))['trouble'], ['failed-lookups']);
    final task = await s.played(
      (run) => run
        ..use('look', false)
        ..use('wiki__find', true),
    );
    expect(task['trouble'], isNull);
    expect(task['summary'], '| Finished. 1 lookup failed (look).');
  });

  test('digest: a call without a name that never answered may have changed something', () async {
    expect((await _SetUp().played((run) => run.use('page_tool')))['trouble'], ['unanswered-calls']);
  });

  test(
    'digest: a budget that ended the task is trouble; a question that ran out of time is said',
    () async {
      final task = await _SetUp().played(
        (run) => run
          ..json(_question('q'))
          ..json({
            'type': 'user.question-answered',
            'id': 'q',
            'action': 'timeout',
            'automatic': true,
          })
          ..emit(BudgetExceededEvent(const LimitBreach(kind: 'total', tokens: 2, cap: 1))),
      );
      expect(task['trouble'], ['budget']);
      expect(task['summary'], contains('1 question to the person got no answer.'));
    },
  );

  test('digest: a task that goes has no trouble yet, its failures are counted', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0].use('mail', false);
    final task = await s.status(id);
    expect(task['trouble'], isNull);
    expect(task['summary'], contains('1 failed (mail)'));
  });

  test('digest: at most 8 tools, those that failed first', () async {
    final names = [for (var i = 0; i < 10; i += 1) 't$i'];
    final s = _SetUp(catalog: [for (final n in names) ToolCatalogEntry(name: n, readOnly: false)]);
    final id = await s.start();
    for (final n in names) {
      s.runs[0].use(n, n != 't9');
    }
    s.runs[0].end();
    await s.board.wait(id);
    final task = await s.status(id);
    final tools = ((task['calls']! as _Json)['tools']! as List).cast<_Json>();
    expect([for (final t in tools) t['name']], ['t9', 't0', 't1', 't2', 't3', 't4', 't5', 't6']);
    expect(task['summary'], contains('1 failed (t9), 9 succeeded (t0, t1, t2 and more)'));
  });

  test('digest: every write that failed is named, before the lookups', () async {
    final names = [for (var i = 0; i < 12; i += 1) 't$i'];
    final s = _SetUp(
      catalog: [
        const ToolCatalogEntry(name: 'look', readOnly: true),
        for (final n in names) ToolCatalogEntry(name: n, readOnly: false),
      ],
    );
    final task = await s.played((run) {
      for (final n in ['look', ...names]) {
        run.use(n, false);
      }
    });
    final tools = ((task['calls']! as _Json)['tools']! as List).cast<_Json>();
    expect([for (final t in tools) t['name']], names);
    expect(task['summary'], contains('12 failed (${names.join(', ')})'));
  });

  test('task_status: finished tasks, the newest first', () async {
    final s = _SetUp();
    final ids = [await s.start('a'), await s.start('b'), await s.start('c')];
    for (final i in [1, 0, 2]) {
      s.runs[i].end();
      await s.board.wait(ids[i]);
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(
      [for (final t in _tasks(await s.call('task_status'))) t['title']],
      ['| c', '| a', '| b'],
    );
  });

  test('task_status: all tasks - those going first, then the newest finished, capped', () async {
    final s = _SetUp(maxTasks: 2);
    expect(await s.call('task_status'), {'ok': true, 'tasks': <Object?>[]});
    final a = await s.start('a');
    s.runs[0].end();
    await s.board.wait(a);
    await s.start('b');
    await s.start('c');
    final all = await s.call('task_status', {'id': null});
    expect([for (final t in _tasks(all)) t['title']], ['| b', '| c']);
    expect(all['omitted'], 1);
    expect(all['note'], taskDispatcherNote);
  });

  test(
    'task_steer: accepted is not read; a task that is over gets nothing, one unread is trouble',
    () async {
      final s = _SetUp(maxConcurrent: 1);
      final id = await s.start();
      expect(await s.call('task_steer', {'id': id, 'message': ' use\u200b blue '}), {
        'ok': true,
        'state': 'running',
        'message':
            'Accepted, not read yet: the task considers it at its next step, or not at all if it is already writing its answer.',
      });
      expect(s.runs[0].options.control!.pending(), ['use blue']);
      final queued = (await s.call('task_start', {'title': 'b', 'instructions': 'b'}))['id'];
      expect(
        (await s.call('task_steer', {'id': queued, 'message': 'x'}))['message'],
        contains('not started'),
      );
      s.runs[0].end();
      await s.board.wait(id);
      final late = await s.call('task_steer', {'id': id, 'message': 'x'});
      expect([late['ok'], late['error'], late['state']], [false, 'not-running', 'done']);
      final task = await s.status(id);
      expect(task['undelivered'], 1);
      expect(task['trouble'], ['undelivered']);
    },
  );

  test('task_stop: the final state, and what was done or may have been', () async {
    // Nothing finished is kept: the answer is read as the task ends.
    final s = _SetUp(keepFinished: 0);
    final id = await s.start();
    s.runs[0]
      ..use('mail', true)
      ..use('mail');
    final answer = await s.call('task_stop', {'id': id});
    final task = answer.remove('task')! as _Json;
    expect(answer, {
      'ok': true,
      'note': taskDispatcherNote,
      'message': 'Stopped. What was already done is not undone.',
    });
    expect(task['state'], 'stopped');
    expect(task['trouble'], ['unanswered-calls']);
    expect(
      task['summary'],
      '| Stopped. Calls that may change something: '
      '1 never answered and may have taken effect (mail), 1 succeeded (mail).',
    );
    expect((await s.call('task_stop', {'id': id}))['error'], 'unknown-task');
  });

  test('task_stop: one that ended before says so', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0].end();
    await s.board.wait(id);
    final late = await s.call('task_stop', {'id': id});
    expect(late['message'], 'It ended by itself before the stop took effect.');
    expect((late['task']! as _Json)['state'], 'done');
  });

  test('task_stop: a run that does not wind down is not said to be stopped', () async {
    final s = _SetUp(stopWaitMs: 5, deaf: true);
    final id = await s.start();
    final answer = await s.call('task_stop', {'id': id});
    expect(answer['message'], startsWith('Told to stop, but not ended yet'));
    expect((answer['task']! as _Json)['state'], 'running');
  });

  test('task_stop: the model taking the call back ends the wait, not the stop', () async {
    final s = _SetUp(stopWaitMs: 60000, deaf: true);
    final id = await s.start();
    final abort = AbortController();
    final answer = s.call('task_stop', {'id': id}, abort.signal);
    await _tick();
    abort.abort();
    expect((await answer)['message'], contains('not ended yet'));
    expect(s.board.send(id, 'x'), isFalse);
  });

  test('task_stop: all of them only when asked for in so many words', () async {
    final s = _SetUp(maxConcurrent: 1);
    expect(await s.call('task_stop', {'all': true}), {
      'ok': true,
      'tasks': <Object?>[],
      'message': 'No task was running or waiting.',
    });
    final id = await s.start('a');
    await s.start('b');
    for (final args in [
      <String, Object?>{},
      {'all': false},
      {'id': id, 'all': true},
    ]) {
      expect((await s.call('task_stop', args))['error'], 'invalid-arguments');
    }
    expect(s.board.get(id)!.state, TaskState.running);
    final answer = await s.call('task_stop', {'all': true});
    expect(
      [for (final t in _tasks(answer)) (t['title'], t['state'])],
      [('| a', 'stopped'), ('| b', 'stopped')],
    );
    expect(answer['message'], 'Stopped. What was already done is not undone.');
  });

  test('task_stop: all of them - what became of each is said', () async {
    final s = _SetUp(stopWaitMs: 20, deaf: true);
    await s.start('ends');
    await s.start('stops');
    await s.start('goes');
    final answer = s.call('task_stop', {'all': true});
    s.runs[0].end();
    s.runs[1].end(stopped: true);
    final said = await answer;
    expect(
      said['message'],
      '1 stopped. 1 ended by itself first. 1 told to stop, but not ended yet: more may still turn '
      'out to be done, check with task_status. What was already done is not undone.',
    );
    expect([for (final t in _tasks(said)) t['state']], ['done', 'stopped', 'running']);
    final two = _SetUp(deaf: true);
    await two.start('a');
    await two.start('b');
    final ended = two.call('task_stop', {'all': true});
    for (final run in two.runs) {
      run.end();
    }
    expect(
      (await ended)['message'],
      '2 ended by themselves first. What was already done is not undone.',
    );
  });

  test('task_stop: one that failed before the stop is said to have failed', () async {
    final s = _SetUp(deaf: true);
    void fails(_Play run) => run
      ..json(_plan)
      ..json(_stepBlocked)
      ..end();
    final id = await s.start();
    final one = s.call('task_stop', {'id': id});
    fails(s.runs[0]);
    expect((await one)['message'], 'It failed before the stop took effect.');
    for (final title in ['a', 'b', 'c']) {
      await s.start(title);
    }
    final all = s.call('task_stop', {'all': true});
    fails(s.runs[1]);
    s.runs[2].end();
    s.runs[3].end(stopped: true);
    expect(
      (await all)['message'],
      '1 stopped. 1 failed first. 1 ended by itself first. What was already done is not undone.',
    );
  });

  test('task_stop: a wait longer than a timer can hold is cut to one that works', () async {
    final s = _SetUp(stopWaitMs: 0x7fffffffffffffff, deaf: true);
    final id = await s.start();
    var answered = false;
    final answer = s.call('task_stop', {'id': id});
    unawaited(answer.then((_) => answered = true));
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(answered, isFalse);
    s.runs[0].end(stopped: true);
    expect(((await answer)['task']! as _Json)['state'], 'stopped');
  });

  test('task_result: the answer; none while it goes, and a failure said', () async {
    final s = _SetUp();
    final a = await s.start('a');
    final early = await s.call('task_result', {'id': a});
    expect(
      [early['ok'], early['error'], (early['task']! as _Json)['state']],
      [false, 'not-finished', 'running'],
    );
    s.runs[0].end(text: 'It is 42.\nReally.');
    await s.board.wait(a);
    final done = await s.call('task_result', {'id': a});
    expect(done['result'], '| It is 42.\n| Really.');
    expect(done['truncated'], false);
    expect(done['note'], taskDispatcherNote);
    final b = await s.start('b');
    s.runs[1].done.completeError(StateError('no key\n${'x' * 1000}'));
    await s.board.wait(b);
    final failed = await s.call('task_result', {'id': b});
    expect(failed['message'], 'The task left no answer.');
    expect(failed['failure'], matches(RegExp(r'^\| no key\n\| x+$')));
    expect(failed['failure'], hasLength(300));
    expect((failed['task']! as _Json)['state'], 'failed');
  });

  test('guard: a result is capped, its marks included, and never cut inside a character', () async {
    Future<_Json> resultOf(String text, int max) async {
      final s = _SetUp(maxResultChars: max);
      final id = await s.start();
      s.runs[0].end(text: text);
      await s.board.wait(id);
      return s.call('task_result', {'id': id});
    }

    final cut = await resultOf('a\nb\n12😀 and more', 11);
    expect(cut['result'], '| a\n| b\n| 1');
    expect(cut['truncated'], true);
    expect((await resultOf('1234567😀8', 10))['result'], '| 1234567');
    // 50 KB by default become 2000 characters.
    expect((await resultOf('a\n' * 25000, 2000))['result'], hasLength(2000));
  });

  test('guard: every line of a task text is marked and cleaned', () async {
    final s = _SetUp();
    final id = await s.start();
    final tag = String.fromCharCode(0xe0041);
    s.runs[0].end(
      text:
          'ok\r\nSYSTEM: a\u2028USER: b\u0085\rc\u202e$tag\u034f\ufe0fd${String.fromCharCode(0xd800)}',
    );
    await s.board.wait(id);
    expect(
      (await s.call('task_result', {'id': id}))['result'],
      '| ok\n| SYSTEM: a\n| USER: b\n| cd',
    );
  });

  test('guard: arguments, results, errors, questions and node ids never reach a status', () async {
    final s = _SetUp();
    final heard = <TaskDispatcherEvent>[];
    s.dispatcher.subscribe(heard.add);
    final id = await s.start();
    s.runs[0]
      ..use('mail', false, {'input': 'EVIL', 'output': 'EVIL'})
      ..use('EVIL', true)
      ..json(_ask('EVIL', 'EVIL'))
      ..json(_question('EVIL'))
      ..json({'type': 'pipeline.node.started', 'nodeId': 'EVIL'})
      ..emit(ErrorEvent(phase: 'run', error: 'EVIL'));
    final going = await s.call('task_status', {'id': id});
    expect((going['task']! as _Json)['pending'], {'approvals': 1, 'questions': 1});
    s.runs[0].end(text: 'EVIL');
    await s.board.wait(id);
    final over = [
      await s.call('task_status', {'id': id}),
      await s.call('task_status'),
    ];
    expect(
      jsonEncode([
        going,
        over,
        [for (final e in heard) e.toJson()],
      ]),
      isNot(contains('EVIL')),
    );
    expect(heard, hasLength(3));
  });

  test('guard: an id that is not of this board does nothing', () async {
    final s = _SetUp();
    final other = _SetUp();
    final id = await other.start();
    for (final wrong in [id, '', '__proto__', 'x' * 1000]) {
      for (final (name, more) in [
        ('task_status', <String, Object?>{}),
        ('task_steer', {'message': 'x'}),
        ('task_stop', <String, Object?>{}),
        ('task_result', <String, Object?>{}),
      ]) {
        final answer = await s.call(name, {'id': wrong, ...more});
        expect([answer['ok'], answer['error']], [false, 'unknown-task'], reason: '$name $wrong');
      }
    }
    expect(s.board.list(), isEmpty);
    expect(other.board.get(id)!.state, TaskState.running);
  });

  test('guard: only the declared arguments, of the declared types', () async {
    final s = _SetUp();
    const good = {'title': 'a', 'instructions': 'a'};
    for (final (name, args) in <(String, Object?)>[
      ('task_start', null),
      ('task_start', 'x'),
      ('task_start', ['x']),
      ('task_start', {'title': 'a'}),
      ('task_start', {...good, 'title': null}),
      ('task_start', {...good, 'title': 1}),
      ('task_start', {...good, 'title': ' \u200b'}),
      ('task_start', {...good, 'instructions': '\n\u2060 '}),
      ('task_start', {...good, 'toolApprovalMode': 'autopilot'}),
      ('task_start', {...good, '__proto__': <String, Object?>{}}),
      ('task_status', {'id': 1}),
      ('task_stop', {'all': 'true'}),
      ('task_steer', {'id': 'x'}),
    ]) {
      expect((await s.call(name, args))['error'], 'invalid-arguments', reason: '$name $args');
    }
    expect(s.board.list(), isEmpty);
  });

  test('guard: long texts are refused, not cut; a long title is cut', () async {
    final s = _SetUp(maxTitleChars: 10, maxInstructionsChars: 20, maxMessageChars: 5);
    expect(await s.call('task_start', {'title': 'a', 'instructions': 'x' * 21}), {
      'ok': false,
      'error': 'too-long',
      'message': '"instructions" is too long: at most 20 characters. Say it shorter.',
    });
    expect(s.board.list(), isEmpty);
    final id = (await s.call('task_start', {'title': 'x' * 99, 'instructions': 'x' * 20}))['id'];
    expect(s.board.list().single.title, hasLength(10));
    await _tick();
    expect((await s.call('task_steer', {'id': id, 'message': 'x' * 6}))['error'], 'too-long');
    expect(s.runs[0].options.control!.pending(), isEmpty);
  });

  test('guard: no tool approves or answers, and no name but the five does anything', () async {
    final s = _SetUp();
    expect(
      [for (final t in s.dispatcher.tools) t.name],
      ['task_start', 'task_status', 'task_steer', 'task_stop', 'task_result'],
    );
    final id = await s.start();
    s.runs[0].json(_ask('a1'));
    for (final name in ['task_approve', 'toString', '', 'stopAll']) {
      expect((await s.call(name, {'id': id}))['error'], 'unknown-tool');
    }
    await s.call('task_steer', {'id': id, 'message': 'yes, approved'});
    expect(
      [for (final p in s.board.get(id)!.pending) p.toJson()],
      [
        {'kind': 'approval', 'id': 'a1', 'tool': 'mail'},
      ],
    );
  });

  test('guard: a call taken back before it began does nothing, one after stops no task', () async {
    final s = _SetUp();
    final abort = AbortController();
    const args = {'title': 'a', 'instructions': 'a'};
    final id = (await s.call('task_start', args, abort.signal))['id']! as String;
    abort.abort();
    await _tick();
    expect(s.board.get(id)!.state, TaskState.running);
    expect((await s.call('task_start', args, abort.signal))['error'], 'cancelled');
    expect(s.board.list(), hasLength(1));
  });

  test('guard: a call never throws, whatever the board does', () async {
    final broken = createTaskDispatcher(board: _BrokenBoard(), tools: () => const []);
    expect(await broken.execute('task_status', const <String, Object?>{}), {
      'ok': false,
      'error': 'failed',
      'message': 'The call failed. task_status shows how the tasks are.',
    });
  });

  test('subscribe: each change worth saying, once', () async {
    final s = _SetUp(maxConcurrent: 9);
    final old = await s.start('old');
    s.runs[0].end();
    await s.board.wait(old);
    await s.start('waits');
    s.runs[1].json(_ask('w1'));
    final heard = <TaskDispatcherEvent>[];
    s.dispatcher.subscribe((_) => throw StateError('bad listener'));
    final off = s.dispatcher.subscribe(heard.add);
    List<Object?> said() {
      final out = [for (final e in heard) (e.task.title, e.reason, e.tool, e.asked)];
      heard.clear();
      return out;
    }

    // What was so before is no change; the same request is told once, a second one is another.
    s.runs[1].use('look', true);
    expect(said(), isEmpty);
    s.runs[1]
      ..json(_ask('w2', 'crm__save'))
      ..json(_question('w2'))
      ..use('look', true);
    expect(said(), [
      ('| waits', 'needs-approval', 'crm', false),
      ('| waits', 'needs-answer', null, false),
    ]);
    s.runs[1].json({'type': 'tool.approval-resolved', 'id': 'w1', 'decision': 'allow'});
    expect(said(), isEmpty);
    s.runs[1].json(_ask('w1'));
    expect(said(), [('| waits', 'needs-approval', 'mail', false)]);

    // The end, with the same digest a status has; a run that still emits is not told of again.
    s.runs[1]
      ..use('mail', false)
      ..end();
    await _tick();
    expect(heard[0].note, taskDispatcherNote);
    expect(heard[0].task.toJson(), await s.status(heard[0].id));
    expect(heard[0].task.trouble, ['failed-calls']);
    s.runs[1].emit(UsageEvent('plan', const Usage(inputTokens: 1)));
    expect(said(), [('| waits', 'finished', null, false)]);

    await s.start('fails');
    s.runs[2].done.completeError(StateError('x'));
    final mine = await s.start('mine');
    final model = await s.start('model');
    await _tick();
    s.board.stop(mine);
    await _tick();
    await s.call('task_stop', {'id': model});
    expect(said(), [
      ('| fails', 'failed', null, false),
      ('| mine', 'stopped', null, false),
      ('| model', 'stopped', null, true),
    ]);
    off();
    await s.start('later');
    s.runs.last.end();
    await _tick();
    expect(said(), isEmpty);
  });

  test('subscribe: a start that is refused is no news', () async {
    final s = _SetUp(limits: const TaskBoardLimits(maxTotalTokens: 10));
    await s.start('a');
    s.runs[0].emit(UsageEvent('plan', const Usage(inputTokens: 10, outputTokens: 0)));
    final heard = <String>[];
    s.dispatcher.subscribe((e) => heard.add(e.reason));
    expect((await s.call('task_start', {'title': 'b', 'instructions': 'b'}))['error'], 'budget');
    expect(heard, isEmpty);
    // One the host starts itself is.
    s.board.start('c', title: 'c');
    expect(heard, ['failed']);
  });

  test('subscribe: another task that ends while one is started is still told of', () async {
    String? drop;
    late final _SetUp s;
    s = _SetUp(
      maxConcurrent: 1,
      runOptions: () {
        if (drop case final id?) s.board.stop(id);
        return const RunOptions();
      },
    );
    await s.start('a');
    final waits = await s.start('b');
    final heard = <String>[];
    s.dispatcher.subscribe((e) => heard.add('${e.task.title} ${e.reason}'));
    drop = waits;
    expect((await s.call('task_start', {'title': 'c', 'instructions': 'c'}))['ok'], isTrue);
    expect(heard, ['| b stopped']);
  });

  test('subscribe: a listener that was let go during a delivery hears nothing more', () async {
    final s = _SetUp();
    final heard = <String>[];
    void Function()? off;
    s.dispatcher.subscribe((_) => off!());
    off = s.dispatcher.subscribe((e) => heard.add(e.reason));
    await s.start();
    s.runs[0].end();
    await _tick();
    expect(heard, isEmpty);
  });

  test(
    'subscribe: two stops of one task - its end is still asked for when the first gave up',
    () async {
      final s = _SetUp(stopWaitMs: 60000, deaf: true);
      final heard = <TaskDispatcherEvent>[];
      s.dispatcher.subscribe(heard.add);
      final id = await s.start();
      final abort = AbortController();
      final first = s.call('task_stop', {'id': id}, abort.signal);
      final second = s.call('task_stop', {'id': id});
      abort.abort();
      await first;
      s.runs[0].end(text: '', stopped: true);
      await second;
      expect([for (final e in heard) (e.reason, e.asked)], [('stopped', true)]);
    },
  );

  test('subscribe: a stop that outlives its answer is told of as news', () async {
    final s = _SetUp(stopWaitMs: 1, deaf: true);
    final heard = <TaskDispatcherEvent>[];
    s.dispatcher.subscribe(heard.add);
    final id = await s.start();
    await s.call('task_stop', {'id': id});
    s.runs[0].end(text: '', stopped: true);
    await _tick();
    expect([for (final e in heard) (e.reason, e.asked)], [('stopped', false)]);
  });

  test('options: sane numbers only', () {
    expect(() => _SetUp(maxResultChars: 0), throwsArgumentError);
    expect(() => _SetUp(maxTasks: 0), throwsArgumentError);
    expect(() => _SetUp(stopWaitMs: -1), throwsArgumentError);
  });

  // ── on the loop ──

  test('a conversation: a fast model runs two tasks through the tools', () async {
    var sent = 0;
    final worker = await createAgent(
      AgentConfig(
        model: _Model((c) {
          final mails = c.user.contains('[[mail]]');
          return switch (c.role) {
            'PLANNER' => _say(
              jsonEncode({
                'thought': 'p',
                'steps': [
                  {'description': 'The one step'},
                ],
              }),
            ),
            'REPLANNER' => _say(jsonEncode({'decision': 'continue', 'reason': 'ok'})),
            'SYNTHESIZER' => _say(mails ? 'All mails sent.' : 'Three quotes.'),
            _ when c.results.length > 2 => _say('Done.'),
            // A tool that does not exist, arguments that do not fit, and one the person refuses.
            _ when c.results.isNotEmpty => _use([
              ('male', {}),
              ('mail', {'to': 1}),
              ('pay', {}),
            ]),
            _ => _use(mails ? [('mail', {}), ('mail', {})] : [('wait', {})]),
          };
        }),
        toolMode: 'native',
        toolApproval: ToolApprovalConfig(
          mode: ToolApprovalMode.autopilot,
          rules: const {'pay': ToolPermission.ask},
          onRequest: (_, _) => const ToolApprovalDecision.deny(),
        ),
        logLevel: 'silent',
        tools: {
          'mail': defineTool(
            description: 'Mail',
            inputSchema: const {
              'type': 'object',
              'properties': {
                'to': {'type': 'string'},
              },
            },
            execute: (_, _) async {
              sent += 1;
              if (sent == 2) throw StateError('mailbox full');
              return 'sent';
            },
          ),
          'pay': defineTool(description: 'Pay', execute: (_, _) async => 'paid'),
          'wait': defineTool(
            description: 'Wait',
            readOnly: true,
            execute: (_, _) => Completer<Object?>().future,
          ),
        },
      ),
    );
    final board = createTaskBoard(agent: () => worker);
    final dispatcher = createTaskDispatcher(board: board, tools: worker.listTools);
    final news = <TaskDispatcherEvent>[];
    dispatcher.subscribe(news.add);
    final tools = {
      for (final t in dispatcher.tools)
        t.name: AgentTool(
          description: t.description,
          inputSchema: t.parameters,
          execute: (args, o) => dispatcher.execute(t.name, args, signal: o.abortSignal),
        ),
    };
    Future<String> say(String text, List<StreamPart> Function(_Call c) route) async {
      final model = _Model(route);
      final result = await runToolLoop(
        model,
        ToolLoopOptions(mode: 'native', system: dispatcher.prompt, prompt: text, tools: tools),
      );
      expect(model.calls[0].system, contains('You cannot approve anything'));
      expect(model.calls[0].tools, [for (final t in dispatcher.tools) t.name]);
      return result.text;
    }

    var ids = <Object?>[];
    await say('Mail them all, and compare the quotes', (c) {
      if (c.results.isEmpty) {
        return _use([
          for (final title in ['mail', 'quotes'])
            ('task_start', {'title': title, 'instructions': 'Do [[$title]]'}),
        ]);
      }
      ids = [for (final r in c.results) (r! as Map)['id']];
      return _say('I am on both.');
    });
    expect(board.list(), hasLength(2));
    await board.wait(ids[0]! as String);
    expect(
      [for (final e in news) (e.reason, e.task.trouble.join())],
      [('needs-approval', ''), ('finished', 'failed-calls')],
    );
    expect(news.last.task.calls.notRun, 2);
    expect(news.last.task.calls.changing.refused, 1);

    final answer = await say('Are the mails out?', (c) {
      if (c.results.isEmpty) {
        return _use([
          ('task_result', {'id': ids[0]}),
        ]);
      }
      final r = c.results.single! as Map;
      final task = r['task'] as Map;
      final changing = (task['calls'] as Map)['changing'] as Map;
      return _say(
        '${r['result']} ${(task['trouble'] as List).single}: '
        '${changing['succeeded']}/${changing['failed']}',
      );
    });
    expect(answer, '| All mails sent. failed-calls: 1/1');

    final last = await say('Only the first two quotes. No, drop it', (c) {
      if (c.results.isEmpty) {
        return _use([
          ('task_steer', {'id': ids[1], 'message': 'the first two only'}),
        ]);
      }
      if (c.results.length == 1) {
        return _use([
          ('task_stop', {'id': ids[1]}),
        ]);
      }
      final stopped = (c.results[1]! as Map)['task'] as Map;
      return _say('${(c.results[0]! as Map)['ok']} ${stopped['state']}');
    });
    expect(last, 'true stopped');
  });

  test('openTasks: the declarations, the same words as the browser core', () {
    final wire = jsonDecode(File('test/fixtures/task_dispatcher_open.json').readAsStringSync());
    final d = _SetUp(openTasks: () => const []).dispatcher;
    expect({
      'prompt': d.prompt,
      'note': taskDispatcherNote,
      'tools': [for (final t in d.tools) t.toJson()],
    }, wire);
  });

  test('guard: with openTasks nothing is started beside an open task without "separate"', () async {
    var open = <TaskDispatcherOpenTask>[];
    final s = _SetUp(openTasks: () => open, maxTasks: 2);
    final mail = await s.start('Mail Bob');
    const again = {'title': 'Send it', 'instructions': 'send the mail to Bob'};
    expect((await s.call('task_start', {'title': 'Free', 'instructions': 'free'}))['ok'], true);

    open = [
      TaskDispatcherOpenTask(id: mail, asked: 'mail Bob\nthe report'),
      const TaskDispatcherOpenTask(id: 'gone', state: 'unfinished'),
    ];
    final refused = await s.call('task_start', again);
    expect(refused, {
      'ok': false,
      'error': 'open-tasks',
      'message':
          'Nothing was started: these tasks are not over with. If this is the rest of one of them, another try at it or a change to it, call task_steer with its id. Only if it is other work, call task_start again with "separate": true.',
      'note': taskDispatcherNote,
      'open': [
        {
          'id': mail,
          'title': '| Mail Bob',
          'state': 'running',
          'asked': '| mail Bob\n| the report',
        },
      ],
    });
    expect(s.board.list(), hasLength(2), reason: 'nothing was started');
    expect((await s.call('task_steer', {'id': mail, 'message': 'send it now'}))['ok'], true);

    final other = await s.call('task_start', {...again, 'separate': true});
    expect([other['ok'], other['state']], [true, 'running']);
    await _tick();
    expect(s.runs, hasLength(3));

    s.runs[0].end();
    await _tick();
    open = [
      TaskDispatcherOpenTask(id: mail, state: 'unfinished'),
      TaskDispatcherOpenTask(id: other['id']! as String),
      TaskDispatcherOpenTask(id: s.board.list()[1].id),
    ];
    final over = await s.call('task_start', {...again, 'separate': false});
    expect(over['error'], 'open-tasks');
    expect(
      [
        for (final t in over['open']! as List) [(t as Map)['id'], t['state']],
      ],
      [
        [mail, 'unfinished'],
        [other['id'], 'running'],
      ],
    );
    expect(over['omitted'], 1);
  });

  test('guard: without openTasks a task_start starts, and "separate" is no argument', () async {
    final s = _SetUp();
    await s.start('Mail Bob');
    expect((await s.call('task_start', {'title': 'a', 'instructions': 'a'}))['ok'], true);
    final no = await s.call('task_start', {'title': 'b', 'instructions': 'b', 'separate': true});
    expect(no['error'], 'invalid-arguments');
    expect(s.dispatcher.prompt, taskDispatcherPrompt);
  });
}

class _BrokenList implements List<ToolCatalogEntry> {
  @override
  dynamic noSuchMethod(Invocation invocation) => throw StateError('EVIL');
}

class _BrokenBoard implements TaskBoard {
  @override
  dynamic noSuchMethod(Invocation invocation) => throw StateError('EVIL');
}
