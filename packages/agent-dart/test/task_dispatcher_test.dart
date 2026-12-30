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
      runOptions: runOptions,
      maxTitleChars: maxTitleChars,
      maxInstructionsChars: maxInstructionsChars,
      maxMessageChars: maxMessageChars,
      maxResultChars: maxResultChars,
      maxTasks: maxTasks,
      stopWaitMs: stopWaitMs,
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
        'Calls that may change something: 1 succeeded (mail), 1 failed or refused (mail).',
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
    final task = await s.status(id);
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
      'Other calls: 1 succeeded, 1 failed or refused. 1 lookup failed (look).',
    );
  });

  test('digest: without a catalogue every named tool may have changed something', () async {
    final s = _SetUp(tools: () => throw StateError('no agent'));
    final id = await s.start();
    s.runs[0]
      ..use('look', false)
      ..end();
    await s.board.wait(id);
    expect((await s.status(id))['trouble'], ['failed-calls']);
  });

  test('digest: calls the board no longer lists are said, not taken for successes', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0].use('mail', false);
    for (var i = 0; i < 200; i += 1) {
      s.runs[0].use('look', true);
    }
    s.runs[0].end();
    await s.board.wait(id);
    final task = await s.status(id);
    expect((task['calls']! as _Json)['uncounted'], 1);
    expect(task['trouble'], ['uncounted-calls']);
    expect(task['summary'], '| Not everything worked. Finished. Not counted here: 1 earlier.');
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
    expect(
      task['summary'],
      contains('9 succeeded (t0, t1, t2 and more), 1 failed or refused (t9)'),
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
      '| Stopped. Calls that may change something: 1 succeeded (mail), '
      '1 never answered and may have taken effect (mail).',
    );
    expect((await s.call('task_stop', {'id': id}))['error'], 'unknown-task');
  });

  test('task_stop: one that ended before says so', () async {
    final s = _SetUp();
    final id = await s.start();
    s.runs[0].end();
    await s.board.wait(id);
    final late = await s.call('task_stop', {'id': id});
    expect(late['message'], 'It had already ended when the stop came.');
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
            _ when c.results.isNotEmpty => _say('Done.'),
            _ => _use(mails ? [('mail', {}), ('mail', {})] : [('wait', {})]),
          };
        }),
        toolMode: 'native',
        toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.autopilot),
        logLevel: 'silent',
        tools: {
          'mail': defineTool(
            description: 'Mail',
            execute: (_, _) async {
              sent += 1;
              if (sent == 2) throw StateError('mailbox full');
              return 'sent';
            },
          ),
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
      [for (final e in news) (e.reason, e.task.trouble.single)],
      [('finished', 'failed-calls')],
    );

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
}

class _BrokenBoard implements TaskBoard {
  @override
  dynamic noSuchMethod(Invocation invocation) => throw StateError('EVIL');
}
