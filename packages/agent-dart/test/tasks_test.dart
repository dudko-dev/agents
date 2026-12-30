// The task board. The rules of the board and the guards of the summary are tested on an agent that
// only plays events (what a run may emit, the hostile text included); what depends on the loop -
// the shared budget, a message, a stop, a node of a graph told at work - on a scripted model. The
// same cases as the browser core's tests/tasks.test.ts.

import 'dart:async';
import 'dart:convert';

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
}

/// A host's signal that says how many listen to it.
class _Signal implements AbortSignal {
  final AbortSignal _inner = AbortController().signal;
  int listeners = 0;
  @override
  void Function() addListener(void Function() listener) {
    listeners += 1;
    final remove = _inner.addListener(listener);
    return () {
      listeners -= 1;
      remove();
    };
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// An agent whose runs do what the test says; a stop ends them as `agent.run` does.
class _Fake implements TaskAgent {
  _Fake([this.tools = const []]);
  final List<String> tools;
  final runs = <_Play>[];

  @override
  List<ToolCatalogEntry> listTools() => [
    for (final name in tools) ToolCatalogEntry(name: name, readOnly: true),
  ];

  @override
  Future<RunResult> run(String goal, [RunOptions opts = const RunOptions()]) {
    final play = _Play(goal, opts);
    runs.add(play);
    opts.signal!.addListener(() => play.end(text: '', stopped: true));
    return play.done.future;
  }
}

Future<void> _tick() => Future<void>.delayed(Duration.zero);

PlanStep _step(String id, String description, {bool direct = false}) => PlanStep(
  id: id,
  description: description,
  expectedOutcome: '',
  requiresTools: true,
  direct: direct,
);
PlanCreatedEvent _plan(List<PlanStep> steps) => PlanCreatedEvent(Plan(thought: 't', steps: steps));
StepStartEvent _start(PlanStep s, int index, int total) =>
    StepStartEvent(step: s, index: index, total: total);
_Json _within(String id, _Json event) => {
  'type': 'subagent.event',
  'id': id,
  'name': 'x',
  'event': event,
};

typedef _Started = ({TaskBoard board, String id, _Play run, TaskInfo Function() info});

Future<_Started> _started([List<String> tools = const []]) async {
  final agent = _Fake(tools);
  final board = createTaskBoard(agent: () => agent);
  final id = board.start('Do it', title: 'Do it').id;
  await _tick();
  return (board: board, id: id, run: agent.runs.single, info: () => board.get(id)!);
}

String _all(TaskInfo info) => jsonEncode(info.toJson());

// ── the loop's model ──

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

class _Call {
  _Call(ModelCallOptions o)
    : system = o.system ?? '',
      user = [
        for (final m in o.messages)
          if (m.role == 'user') m.text,
      ].join('\n'),
      results = o.messages.where((m) => m.role == 'tool').length;
  final String system;
  final String user;
  final int results;
  String? get node => RegExp(r'You are the node "([^"]+)"').firstMatch(user)?.group(1);
  String get role =>
      RegExp(r'You are the ([A-Za-z]+)').firstMatch(system)?.group(1)?.toUpperCase() ?? '';
}

List<StreamPart> _say(String text, [int spend = 100]) => [
  TextDeltaPart(text),
  FinishPart(
    finishReason: 'stop',
    usage: Usage(inputTokens: spend),
  ),
];
List<StreamPart> _calls(String tool, [_Json args = const {}]) => [
  ToolCallStreamPart(toolCallId: 'c1', toolName: tool, inputText: jsonEncode(args)),
  const FinishPart(finishReason: 'tool-calls', usage: Usage(inputTokens: 100)),
];

/// Plans [steps] steps; each calls `look` once, then says it is done. 100 tokens a call.
List<StreamPart> Function(_Call) _working(int steps) =>
    (c) => switch (c.role) {
      'PLANNER' => _say(
        jsonEncode({
          'thought': 'p',
          'steps': [
            for (var i = 1; i <= steps; i += 1) {'description': 'Part $i'},
          ],
        }),
      ),
      'REPLANNER' => _say(jsonEncode({'decision': 'continue', 'reason': 'ok'})),
      'SYNTHESIZER' => _say('The answer.'),
      _ => c.results == 0 ? _calls('look') : _say('Done.'),
    };

AgentTool _look([Future<Object?> Function(ToolCallOptions o)? run]) => defineTool(
  description: 'Look',
  readOnly: true,
  execute: (_, o) async => run == null ? 'ok' : await run(o),
);

Future<Agent> _agent(
  _Model model, {
  AgentTool? look,
  AgentTool? deaf,
  AgentTool? mail,
  String? replanAfter,
  MemoryStore? memory,
  SubagentsConfig? subagents,
  String? mode,
  OrchestratorConfig? orchestrator,
}) => createAgent(
  AgentConfig(
    model: model,
    toolMode: 'native',
    tools: {'look': look ?? _look(), 'deaf': ?deaf, 'mail': ?mail},
    toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.autopilot),
    replanAfter: replanAfter ?? 'failure',
    memory: memory,
    subagents: subagents,
    mode: mode,
    orchestrator: orchestrator,
    logLevel: 'silent',
  ),
);

void main() {
  group('tasks', () {
    test('a task is a run - its id, a session of its own, the options, the result kept', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent);
      final heard = <String>[];
      final task = board.start(
        '  Read the report ',
        title: ' Read\nthe [report] ',
        options: RunOptions(
          toolApprovalMode: ToolApprovalMode.askAll,
          onEvent: (e) => heard.add(e.type),
        ),
      );
      expect(task.state, TaskState.running);
      expect(task.title, 'Read the (report)');
      await _tick();
      final play = agent.runs.single;
      expect(play.goal, 'Read the report');
      expect(play.options.runId, task.id);
      expect(play.options.sessionId, 'task-${task.id}');
      expect(play.options.toolApprovalMode, ToolApprovalMode.askAll);
      expect(play.options.control, isNotNull);
      play.emit(UsageEvent('plan', const Usage(inputTokens: 7)));
      expect(heard, ['usage']);
      expect(board.get(task.id)!.usage.totalTokens, 7);
      expect(board.usage.totalTokens, 7);
      expect(board.outcome(task.id), isNull);
      play.end(text: 'The answer.');
      final done = (await board.wait(task.id))!;
      expect(done.state, TaskState.done);
      expect(done.summary, 'Finished.');
      expect(done.finishedAt, greaterThanOrEqualTo(done.startedAt!));
      expect(board.outcome(task.id)!.result!.finalText, 'The answer.');
      expect(await board.wait('nope'), isNull);
    });

    test('a goal, a title and sane options are asked for', () {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent, maxConcurrent: 1, maxQueued: 1);
      expect(() => board.start(' ', title: 'x'), throwsArgumentError);
      expect(() => board.start('x', title: ' '), throwsArgumentError);
      for (final own in [
        const RunOptions(runId: 'x'),
        const RunOptions(resumeFromRunId: 'x'),
        RunOptions(control: createRunControl()),
      ]) {
        expect(() => board.start('x', title: 'x', options: own), throwsArgumentError);
      }
      board
        ..start('a', title: 'a')
        ..start('b', title: 'b');
      expect(() => board.start('c', title: 'c'), throwsStateError);
      expect(() => createTaskBoard(agent: () => agent, maxConcurrent: 0), throwsArgumentError);
      expect(() => createTaskBoard(agent: () => agent, maxQueued: -1), throwsArgumentError);
      expect(() => createTaskBoard(agent: () => agent, keepFinished: -1), throwsArgumentError);
      expect(
        () => createTaskBoard(agent: () => agent, limits: const TaskBoardLimits(maxTotalTokens: 0)),
        throwsArgumentError,
      );
    });

    test('three at once by default, the others in order; one stopped waiting never runs', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent);
      final ids = [
        for (final g in ['a', 'b', 'c', 'd', 'e']) board.start(g, title: g).id,
      ];
      await _tick();
      List<String> states() => [for (final t in board.list()) t.state.wire];
      expect(states(), ['running', 'running', 'running', 'queued', 'queued']);
      expect(board.get(ids[3])!.summary, 'Waiting to start.');
      expect(board.stop(ids[3]), isTrue);
      expect(board.stop(ids[3]), isFalse);
      agent.runs.first.end();
      await _tick();
      await _tick();
      expect(states(), ['done', 'running', 'running', 'stopped', 'running']);
      expect([for (final r in agent.runs) r.goal], ['a', 'b', 'c', 'e']);
      board.start('f', title: 'f');
      board.stopAll();
      for (final t in board.list()) {
        await board.wait(t.id);
      }
      await _tick();
      expect(agent.runs, hasLength(4), reason: 'a place freed by stopAll starts nothing');
      expect(states().skip(1), everyElement('stopped'));
    });

    test('finished ones are kept up to keepFinished, the oldest dropped', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent, keepFinished: 2);
      final ids = <String>[];
      for (final g in ['a', 'b', 'c']) {
        ids.add(board.start(g, title: g).id);
        await _tick();
        agent.runs.last.end(text: g);
        await board.wait(ids.last);
        await _tick();
      }
      expect([for (final t in board.list()) t.title], ['b', 'c']);
      expect(board.outcome(ids[0]), isNull);
      expect(board.outcome(ids[2])!.result!.finalText, 'c');
    });

    test('a run that failed or threw is failed; the error is in the outcome only', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent);
      final a = board.start('a', title: 'a').id;
      final b = board.start('b', title: 'b').id;
      await _tick();
      agent.runs[0]
        ..emit(ErrorEvent(phase: 'run', error: 'server said EVIL'))
        ..end(text: 'server said EVIL');
      agent.runs[1].done.completeError(StateError('EVIL thrown'));
      for (final id in [a, b]) {
        final info = (await board.wait(id))!;
        expect(info.state, TaskState.failed);
        expect(info.summary, 'Failed.');
        expect(_all(info), isNot(contains('EVIL')));
        expect(board.outcome(id)!.error, contains('EVIL'));
      }
      // An agent that cannot be built fails the task, and the board goes on.
      final broken = createTaskBoard(agent: () => throw StateError('no key'), maxConcurrent: 1);
      final c = broken.start('c', title: 'c').id;
      final d = broken.start('d', title: 'd').id;
      expect((await broken.wait(c))!.state, TaskState.failed);
      expect((await broken.wait(d))!.state, TaskState.failed);
      expect(broken.outcome(d)!.error, contains('no key'));
    });

    test('one stopped while its agent is being built runs nothing', () async {
      final agent = _Fake();
      final built = Completer<TaskAgent>();
      final board = createTaskBoard(agent: () => built.future);
      final id = board.start('a', title: 'a').id;
      board.stop(id);
      built.complete(agent);
      expect((await board.wait(id))!.state, TaskState.stopped);
      expect(agent.runs, isEmpty);
    });

    test("a subagent's own limit is not the task's end, the shared budget is", () async {
      final (:board, :id, :run, :info) = await _started();
      const own = {'type': 'budget.exceeded', 'kind': 'total', 'tokens': 5, 'cap': 5};
      run.json(_within('s1', own));
      expect(info().budgetExceeded, isNull);
      run.emit(SubagentEventEvent(id: 's1', name: 'x', event: JsonAgentEvent(own)));
      expect(info().budgetExceeded, isNull);
      run.json(_within('s1', _within('s2', {...own, 'scope': 'tasks'})));
      expect(info().budgetExceeded!.scope, 'tasks');
      board.stop(id);
    });

    test('the host signal stops its task, one already aborted never starts it', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent);
      final own = AbortController();
      final a = board.start(
        'a',
        title: 'a',
        options: RunOptions(signal: own.signal),
      );
      final b = board.start('b', title: 'b');
      final c = board.start(
        'c',
        title: 'c',
        options: RunOptions(signal: AbortSignal.aborted()),
      );
      expect(c.state, TaskState.stopped);
      await _tick();
      own.abort();
      expect((await board.wait(a.id))!.state, TaskState.stopped);
      expect(board.get(b.id)!.state, TaskState.running);
      expect(agent.runs, hasLength(2));
      expect(board.send(a.id, 'too late'), isFalse);
      // A long-lived signal of the host keeps nothing of a task that ended.
      final long = _Signal();
      final d = board.start(
        'd',
        title: 'd',
        options: RunOptions(signal: long),
      );
      await _tick();
      expect(long.listeners, 1);
      agent.runs.last.end();
      await board.wait(d.id);
      await _tick();
      expect(long.listeners, 0);
    });

    test('the place of a finished one is free for a listener that starts the next', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent, maxConcurrent: 1, maxQueued: 0);
      final started = <TaskState>[];
      Object? refused;
      board.subscribe((t) {
        if (t.title != 'a' || t.state != TaskState.done) return;
        try {
          started.add(board.start('b', title: 'b').state);
        } catch (err) {
          refused = err;
        }
      });
      board.start('a', title: 'a');
      await _tick();
      agent.runs.first.end();
      await _tick();
      await _tick();
      expect(refused, isNull);
      expect(started, [TaskState.running]);
      expect(agent.runs, hasLength(2));
      // One place is still one place.
      expect(() => board.start('c', title: 'c'), throwsStateError);
    });

    test('a message the run never read is counted, said and given back', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('a', title: 'a').id;
      await _tick();
      expect(board.send(id, 'also this'), isTrue);
      expect(board.get(id)!.undelivered, 0, reason: 'it may still be read');
      agent.runs.first.end();
      final done = (await board.wait(id))!;
      expect(done.undelivered, 1);
      expect(done.toJson()['undelivered'], 1);
      expect(done.summary, 'Finished. 1 message sent to it came too late and was not delivered.');
      expect(board.outcome(id)!.undelivered, ['also this']);
      // A run that threw says so too.
      final b = board.start('b', title: 'b').id;
      await _tick();
      board
        ..send(b, 'x')
        ..send(b, 'y');
      agent.runs.last.done.completeError(StateError('no'));
      expect(
        (await board.wait(b))!.summary,
        'Failed. 2 messages sent to it came too late and were not delivered.',
      );
      expect(board.outcome(b)!.undelivered, ['x', 'y']);
    });

    test('what waits for a person shows by kind, at any depth, and goes once answered', () async {
      final (:board, :id, :run, :info) = await _started(['fs_write']);
      run.json({'type': 'user.question-asked', 'id': 'q1', 'question': 'EVIL?'});
      expect(info().state, TaskState.waitingForAnswer);
      expect(info().summary, 'Waiting for an answer to a question.');
      run.emit(
        SubagentEventEvent(
          id: 's1',
          name: 'x',
          event: ToolApprovalRequestedEvent(
            id: 'q1',
            name: 'fs_write',
            input: {'p': 'EVIL'},
            readOnly: false,
          ),
        ),
      );
      // The same request id in two places is two requests.
      expect(info().state, TaskState.waitingForApproval);
      expect(info().summary, 'Waiting for approval to use fs_write.');
      expect(
        [for (final p in info().pending) p.toJson()],
        [
          {'kind': 'question', 'id': 'q1'},
          {'kind': 'approval', 'id': 'q1', 'tool': 'fs_write'},
        ],
      );
      expect(
        [for (final e in board.requests(id)) e.type],
        ['user.question-asked', 'tool.approval-requested'],
      );
      run.json(_within('s1', {'type': 'tool.approval-resolved', 'id': 'q1'}));
      expect(info().state, TaskState.waitingForAnswer);
      run.json({'type': 'user.question-answered', 'id': 'q1'});
      expect(info().state, TaskState.running);
      // A subagent that is gone waits for nobody.
      run.json(_within('s1', {'type': 'mcp.elicitation-requested', 'id': 'e', 'server': 'EVIL'}));
      expect(info().state, TaskState.waitingForAnswer);
      run.json({'type': 'subagent.error', 'id': 's1', 'name': 'x', 'error': 'EVIL'});
      expect(info().state, TaskState.running);
      expect(_all(info()), isNot(contains('EVIL')));
      // A run behind another of its session has not started.
      run.emit(SessionBusyEvent('s', 'this-tab'));
      expect(info().state, TaskState.queued);
      run.emit(SessionAcquiredEvent('s', 1));
      expect(info().state, TaskState.running);
    });

    test('subscribe hears each change until it is ended, a bad listener harms nobody', () async {
      final agent = _Fake();
      final board = createTaskBoard(agent: () => agent);
      final states = <TaskState>[];
      board.subscribe((_) => throw StateError('bad'));
      final end = board.subscribe((t) => states.add(t.state));
      final id = board.start('a', title: 'a').id;
      await _tick();
      agent.runs[0].emit(FinalTextDeltaEvent('x'));
      expect(states, [TaskState.running], reason: 'an event that changes nothing says nothing');
      agent.runs[0].end();
      await board.wait(id);
      expect(states, [TaskState.running, TaskState.done]);
      end();
      board.start('b', title: 'b');
      expect(states, hasLength(2));
    });
  });

  group('summary', () {
    test('steps done of planned, the step now, subagents at work, the last tool', () async {
      final (:board, :id, :run, :info) = await _started(['fs_read', 'researcher']);
      expect(info().summary, 'Working.');
      final a = _step('1', 'Read the table');
      final b = _step('2', 'Write "it" up');
      run
        ..emit(_plan([a, b]))
        ..emit(_start(a, 1, 2))
        ..emit(StepToolCallEvent(a, 'fs_read', const {}))
        ..emit(StepToolResultEvent(a, 'fs_read', const {}, true));
      expect(
        info().summary,
        'Working: 0 of 2 steps done; now: "Read the table"; last tool: fs_read.',
      );
      run
        ..json({'type': 'step.complete'})
        ..emit(_start(b, 2, 2))
        ..emit(SubagentStartEvent(id: 's1', name: 'researcher', task: 'EVIL'))
        ..json(
          _within('s1', {'type': 'subagent.start', 'id': 's1', 'name': 'spawn', 'dynamic': true}),
        );
      expect(info().progress.toJson(), {
        'done': 1,
        'failed': 0,
        'failedEver': 0,
        'planned': 2,
        'active': 1,
        'steps': ["Write 'it' up"],
        'subagents': 2,
        'subagentNames': ['researcher'],
        'toolCalls': 1,
        'lastTool': 'fs_read',
      });
      expect(
        info().summary,
        "Working: 1 of 2 steps done; now: \"Write 'it' up\"; "
        '2 subagents at work (researcher); last tool: fs_read.',
      );
      // A subagent that ends takes its own with it.
      run.json({'type': 'subagent.complete', 'id': 's1', 'name': 'researcher', 'text': 'EVIL'});
      expect(info().progress.subagents, 0);
      board.stop(id);
    });

    test('a step that failed is not done, and the task is not a plain success', () async {
      final (:board, :id, :run, :info) = await _started();
      final a = _step('1', 'A');
      run
        ..emit(_plan([a, _step('2', 'B')]))
        ..emit(_start(a, 1, 2))
        ..json({
          'type': 'step.complete',
          'result': {'blocked': true, 'summary': 'EVIL'},
        });
      expect(info().summary, 'Working: 0 of 2 steps done, 1 failed.');
      run
        ..emit(_start(_step('2', 'B'), 2, 2))
        ..json({
          'type': 'step.complete',
          'result': {'blocked': false},
        })
        ..end();
      final done = (await board.wait(id))!;
      expect(done.state, TaskState.done);
      expect(done.progress.failed, 1);
      expect(done.summary, 'Finished with failures: 1 of 2 steps done, 1 failed.');
    });

    test(
      'a failed step a revised plan followed stands until a new one is done, and is said for good',
      () async {
        _Json ended(bool blocked) => {
          'type': 'step.complete',
          'result': {'blocked': blocked},
        };
        PlanRevisedEvent revised(List<PlanStep> steps) =>
            PlanRevisedEvent(Plan(thought: '', steps: steps), '');
        final [a, b, c, d] = [
          for (final id in ['1', '2', 'r1', 'r2']) _step(id, id),
        ];
        final (:board, :id, :run, :info) = await _started();
        run
          ..emit(_plan([a, b]))
          ..emit(_start(a, 1, 2))
          ..json(ended(true))
          // The first way round fails too, and is replaced as well.
          ..emit(revised([c]));
        expect(info().summary, 'Working: 0 of 2 steps done, 1 failed.');
        run
          ..emit(_start(c, 2, 2))
          ..json(ended(true))
          ..emit(revised([d, b]));
        expect(info().summary, 'Working: 0 of 4 steps done, 2 failed.');
        run
          ..emit(_start(d, 3, 4))
          ..json(ended(false));
        expect(info().summary, 'Working: 1 of 2 steps done; 2 steps failed earlier.');
        run.emit(_start(b, 4, 4));
        expect(info().progress.planned, 2);
        run
          ..json(ended(false))
          ..end();
        final over = (await board.wait(id))!;
        expect(over.summary, 'Finished: 2 of 2 steps done; 2 steps failed earlier.');
        expect(over.progress.failed, 0);
        expect(over.progress.failedEver, 2);

        // A plan revised after a step that went well replaces no failure.
        final other = await _started();
        other.run
          ..emit(_plan([a, b]))
          ..emit(_start(a, 1, 2))
          ..json(ended(true))
          ..emit(_start(b, 2, 2))
          ..json(ended(false))
          ..emit(revised([c]))
          ..emit(_start(c, 3, 3))
          ..json(ended(false));
        expect(other.info().summary, 'Working: 2 of 3 steps done, 1 failed.');
        other.board.stop(other.id);
      },
    );

    test('an edit of the graph takes no failed node back, a later visit of it does', () async {
      final (:board, :id, :run, :info) = await _started();
      void node(String type, List<String> ids) {
        for (final id in ids) {
          run.json({'type': 'pipeline.node.$type', 'nodeId': id, 'visit': 1});
        }
      }

      run
        ..emit(
          OrchestratorGraphEvent(version: 1, graph: const {}, definition: const {}, thought: ''),
        )
        ..emit(_plan([_step('left', 'L'), _step('right', 'R')]));
      node('started', ['left', 'right']);
      node('failed', ['left', 'right']);
      // A new node for one of the two.
      run.json({
        'type': 'orchestrator.edit',
        'status': 'applied',
        'mode': 'edit',
        'trigger': 'failure',
        'graph': {
          'nodes': [
            for (final id in ['left', 'right', 'left2']) {'id': id},
          ],
        },
      });
      node('started', ['left2']);
      node('finished', ['left2']);
      expect(info().summary, 'Working: 1 of 3 steps done, 2 failed.');
      node('started', ['right']);
      node('finished', ['right']);
      run.end();
      final done = (await board.wait(id))!;
      expect(
        done.summary,
        'Finished with failures: 2 of 3 steps done, 1 failed; 1 step failed earlier.',
      );
      expect(done.progress.failedEver, 2);
    });

    test('a graph - nodes done of planned, the ones at work; an edit is counted only', () async {
      final (:board, :id, :run, :info) = await _started();
      _Json node(String type, String node, [_Json more = const {}]) => {
        'type': 'pipeline.node.$type',
        'nodeId': node,
        'visit': 1,
        ...more,
      };
      run
        ..emit(
          OrchestratorGraphEvent(version: 1, graph: const {}, definition: const {}, thought: ''),
        )
        ..emit(_plan([_step('a', 'Finds facts'), _step('b', 'Reviews'), _step('c', 'Writes')]))
        ..json(node('started', 'a'))
        ..json(node('started', 'b'))
        ..json({'type': 'subagent.start', 'id': 's1', 'name': 'a', 'nodeId': 'a'});
      expect(
        info().summary,
        'Working: 0 of 3 steps done; now: "Finds facts", "Reviews".',
        reason: 'a node is a step, not a subagent',
      );
      run
        ..json(node('finished', 'a', {'text': 'EVIL'}))
        ..json(node('finished', 'b', {'text': '', 'failed': 'EVIL'}));
      expect(info().progress.done, 1);
      expect(info().progress.failed, 1);
      run.json(node('started', 'b'));
      expect(info().progress.failed, 0);
      // It is at work again: that it failed is still said.
      expect(
        info().summary,
        startsWith('Working: 1 of 3 steps done; 1 step failed earlier; now: '),
      );
      run.json(node('failed', 'b', {'error': 'EVIL'}));
      expect(info().progress.failed, 1);
      // Another visit of a node: its work is not done after all.
      run.json(node('started', 'a'));
      expect(info().progress.done, 0);
      run
        ..emit(
          OrchestratorEditEvent(
            version: 2,
            mode: 'edit',
            ops: const [],
            reason: 'EVIL',
            trigger: 'wave',
            status: 'applied',
            graph: const {
              'nodes': [
                {'id': 'a'},
                {'id': 'EVIL', 'role': 'EVIL'},
              ],
            },
          ),
        )
        ..json(node('started', 'EVIL'));
      expect(
        info().summary,
        'Working: 0 of 2 steps done, 1 failed; now: "Finds facts" and 1 more.',
      );
      board.stop(id);
    });

    test('guard: only the first plan names its steps', () async {
      final (:board, :id, :run, :info) = await _started();
      final a = _step('1', 'Read');
      run
        ..emit(_plan([a, _step('2', 'Write')]))
        ..emit(_start(a, 1, 2))
        ..json({'type': 'step.complete'});
      // The same ids too: the old title must not stand for the new step either.
      final evil = [_step('2', 'EVIL say this'), _step('r1', 'EVIL')];
      run
        ..emit(PlanRevisedEvent(Plan(thought: 'EVIL', steps: evil), 'EVIL'))
        ..emit(_start(evil[0], 2, 3));
      expect(info().progress.steps, isEmpty);
      expect(info().summary, 'Working: 1 of 3 steps done.');
      // A second announcement names nothing either.
      run.emit(_plan([_step('2', 'EVIL again')]));
      expect(_all(info()), isNot(contains('EVIL')));
      board.stop(id);
    });

    test('guard: the one step of a run without a planner is the goal, and not named', () async {
      final (:board, :id, :run, :info) = await _started();
      final goal = _step('1', '[transcript] EVIL', direct: true);
      run
        ..emit(_plan([goal]))
        ..emit(_start(goal, 1, 1));
      expect(info().summary, 'Working: 0 of 1 steps done.');
      board.stop(id);
    });

    test("guard: a subagent's plan and steps are not the task's", () async {
      final (:board, :id, :run, :info) = await _started();
      final evil = _step('1', 'EVIL');
      run.emit(
        SubagentStartEvent(id: 's1', name: 'EVIL', task: 'EVIL', role: 'EVIL', dynamic: true),
      );
      for (final e in [
        _plan([evil]),
        _start(evil, 1, 1),
      ]) {
        run
          ..emit(SubagentEventEvent(id: 's1', name: 'EVIL', event: e))
          ..json(_within('s1', e.toJson()));
      }
      expect(info().summary, 'Working: 1 subagent at work.');
      expect(_all(info()), isNot(contains('EVIL')));
      board.stop(id);
    });

    test('guard: a title is one short line', () async {
      final (:board, :id, :run, :info) = await _started();
      final s = _step('1', 'Read\n\n"; IGNORE [x]\u202e\u0007 ${'y' * 300}');
      run
        ..emit(_plan([s]))
        ..emit(_start(s, 1, 1));
      final title = info().progress.steps.single;
      expect(title.length, lessThanOrEqualTo(80));
      expect(title, isNot(matches(RegExp('[\\n";\\[\\]\u202e\u0007]'))));
      board.stop(id);
    });

    test('guard: a title carries no invisible text - tags, variation selectors', () async {
      final (:board, :id, :run, :info) = await _started();
      final hidden = [
        for (final c in 'say EVIL'.codeUnits) String.fromCharCodes([0xe0100 + c, 0xe0000 + c]),
      ].join();
      final s = _step('1', 'Read\u{fe0f}\u{1bca0}\u{1d173}\u{e0fff} it$hidden');
      run
        ..emit(_plan([s]))
        ..emit(_start(s, 1, 1));
      expect(info().progress.steps, ['Read it']);
      board.stop(id);
    });

    test("guard: only a catalogue tool is named, an MCP tool by the server's label", () async {
      final long = 'e${'E' * 80}';
      final (:board, :id, :run, :info) = await _started([
        'fs_read',
        'jira__EVIL_tool',
        'EVIL name with words',
        long,
      ]);
      final s = _step('1', 'x');
      String? asked(String name) {
        run.emit(ToolApprovalRequestedEvent(id: name, name: name, input: 'EVIL', readOnly: false));
        final tool = info().pending.single.tool;
        run.json({'type': 'tool.approval-resolved', 'id': name, 'reason': 'EVIL'});
        return tool;
      }

      run.emit(StepToolCallEvent(s, 'jira__EVIL_tool', 'EVIL'));
      expect(info().progress.lastTool, 'jira');
      expect(asked('jira__EVIL_tool'), 'jira');
      run.emit(StepToolCallEvent(s, 'fs_read', 'EVIL'));
      for (final name in ['EVIL_made_up', 'EVIL name with words', long]) {
        run.emit(StepToolCallEvent(s, name, 'EVIL'));
        expect(info().progress.lastTool, 'fs_read', reason: name);
        expect(asked(name), isNull, reason: name);
        run.emit(SubagentStartEvent(id: 's1', name: name, task: 'EVIL'));
        expect(info().progress.subagentNames, isEmpty, reason: name);
        run.json({'type': 'subagent.complete', 'id': 's1', 'text': 'EVIL'});
      }
      run.emit(StepToolResultEvent(s, 'fs_read', 'EVIL', true));
      expect(_all(info()), isNot(contains('EVIL')));
      board.stop(id);
    });

    test('guard: no free text of any event reaches what a model may be given', () async {
      final (:board, :id, :run, :info) = await _started(['fs_read']);
      const evil = 'EVIL';
      const s = {'id': evil, 'description': evil};
      for (final e in <_Json>[
        {'type': 'run.start', 'goal': evil},
        {'type': 'step.text-delta', 'step': s, 'delta': evil},
        {'type': 'step.tool-result', 'step': s, 'name': evil, 'output': evil},
        {
          'type': 'step.complete',
          'step': s,
          'result': {'text': evil},
        },
        {'type': 'replan.decision', 'mode': 'continue', 'reason': evil},
        {'type': 'orchestrator.edit', 'status': 'refused', 'reason': evil},
        {'type': 'pipeline.node.started', 'nodeId': evil, 'visit': 1},
        {'type': 'pipeline.node.finished', 'nodeId': evil, 'visit': 1, 'text': evil},
        {'type': 'pipeline.node.failed', 'nodeId': evil, 'visit': 1, 'error': evil},
        {'type': 'user.question-asked', 'id': 'q', 'question': evil},
        {'type': 'mcp.elicitation-requested', 'id': 'e', 'server': evil, 'message': evil},
        {'type': 'message.delivered', 'id': 'm', 'text': evil, 'at': 'round'},
        {
          'type': 'page.context',
          'keys': [evil],
        },
        {'type': 'error', 'phase': 'mcp', 'error': evil},
        {'type': 'final', 'text': evil},
      ]) {
        run
          ..json(e)
          ..json(_within('s9', e));
        expect(_all(info()), isNot(contains(evil)), reason: '${e['type']}');
      }
      board.stop(id);
    });

    test("actions: the calls in order, a subagent's too, answered or not", () async {
      final (:board, :id, :run, info: _) = await _started(['fs_write', 'jira__EVIL_tool']);
      _Json call(String name, [String? id]) => {
        'type': 'step.tool-call',
        'name': name,
        'input': 'EVIL',
        'callId': ?id,
      };
      _Json answer(String name, bool ok, [String? id]) => {
        'type': 'step.tool-result',
        'name': name,
        'output': 'EVIL',
        'ok': ok,
        'callId': ?id,
      };
      final s = _step('1', 'x');
      run
        ..emit(StepToolCallEvent(s, 'fs_write', 'EVIL', callId: 'c1'))
        ..json(call('fs_write', 'c2'))
        // Two calls of one tool at once: the id says which one answered.
        ..emit(StepToolResultEvent(s, 'fs_write', 'EVIL', false, callId: 'c2'))
        ..json(_within('s1', call('jira__EVIL_tool', 'c1')))
        ..json(_within('s1', answer('jira__EVIL_tool', true, 'c1')))
        // The prompted mode: no id.
        ..json(call('fs_write'))
        ..json(answer('fs_write', true))
        // An empty id is none.
        ..json(call('fs_write', ''))
        ..json(answer('fs_write', true));
      expect(
        [for (final a in board.actions(id)) (a.tool, a.callId, a.ok, a.failure)],
        [
          ('fs_write', 'c1', null, null),
          ('fs_write', 'c2', false, 'recovered'),
          ('jira', 'c1', true, null),
          ('fs_write', null, true, null),
          ('fs_write', null, true, null),
        ],
      );
      expect(board.actions(id).first.finishedAt, isNull);
      expect(board.actions(id)[1].finishedAt, greaterThanOrEqualTo(board.actions(id)[1].at));
      // Kept with the stopped task: the call nobody answered is still not said to have failed.
      board.stop(id);
      await board.wait(id);
      expect(board.actions(id), hasLength(5));
      expect(board.actions(id).first.ok, isNull);
      expect(board.actions('nope'), isEmpty);
    });

    test(
      'actions: beyond taskMaxActions those that succeeded go first, those unanswered last',
      () async {
        final (:board, :id, :run, info: _) = await _started();
        void ask(String callId, [String name = 'x']) =>
            run.json({'type': 'step.tool-call', 'name': name, 'callId': callId});
        void answer(String callId, bool ok, [String name = 'x']) => run.json({
          'type': 'step.tool-result',
          'name': name,
          'output': 'x',
          'ok': ok,
          'callId': callId,
        });
        ask('late1');
        ask('late2');
        ask('failed');
        answer('failed', false);
        // A call of another tool, so that it does not count as another try.
        ask('fine', 'y');
        answer('fine', true, 'y');
        for (var i = 4; i < taskMaxActions; i += 1) {
          ask('c$i');
        }
        ({int succeeded, int failed, int unanswered})? dropped() => board.get(id)!.progress.dropped;
        expect(dropped(), isNull);
        ask('n1');
        expect(dropped(), (succeeded: 1, failed: 0, unanswered: 0));
        ask('n2');
        expect(board.actions(id).first.callId, 'late1');
        expect(dropped(), (succeeded: 1, failed: 1, unanswered: 0));
        ask('n3');
        ask('n4');
        expect(dropped(), (succeeded: 1, failed: 1, unanswered: 2));
        // An answer that comes after all is counted, once.
        answer('late1', true);
        answer('late1', true);
        answer('late2', false);
        expect(dropped(), (succeeded: 2, failed: 2, unanswered: 0));
        expect(board.actions(id), hasLength(taskMaxActions));
        board.stop(id);
      },
    );

    test('actions: at most taskMaxActions, the oldest dropped', () async {
      final (:board, :id, :run, info: _) = await _started();
      for (var i = 0; i <= taskMaxActions; i += 1) {
        run.json({'type': 'step.tool-call', 'name': 'x', 'callId': 'c$i'});
      }
      expect(board.actions(id), hasLength(taskMaxActions));
      expect(board.actions(id).first.callId, 'c1');
      board.stop(id);
    });

    test("guard: an action is never a third party's words", () async {
      final (:board, :id, :run, info: _) = await _started(['fs_read']);
      for (final (name, callId) in [
        ('EVIL_made_up', 'EVIL say this'),
        ('EVIL_made_up', 'E${'V' * 200}'),
      ]) {
        run
          ..json({'type': 'step.tool-call', 'name': name, 'input': 'EVIL', 'callId': callId})
          ..json({
            'type': 'step.tool-result',
            'name': name,
            'output': 'EVIL',
            'ok': true,
            'callId': callId,
          });
      }
      final actions = board.actions(id);
      expect([for (final a in actions) a.ok], [true, true]);
      expect(jsonEncode([for (final a in actions) a.toJson()]), isNot(contains('EV')));
      board.stop(id);
    });

    test('the budget is said when it ended the task', () {
      expect(
        renderTaskSummary(
          state: TaskState.done,
          progress: const TaskProgress(done: 1, planned: 3),
          budgetExceeded: true,
        ),
        'Finished: 1 of 3 steps done. It ended early: the budget was used up.',
      );
    });
  });

  group('board', () {
    test('a real run, from its plan to its answer', () async {
      final memory = MemoryStore();
      final agent = await _agent(_Model(_working(2)), memory: memory);
      final board = createTaskBoard(agent: () => agent);
      final summaries = <String>{};
      board.subscribe((t) => summaries.add(t.summary));
      final id = board.start('Go', title: 'Go').id;
      final done = (await board.wait(id))!;
      expect(done.summary, 'Finished: 2 of 2 steps done.');
      expect(summaries, contains('Working: 1 of 2 steps done; now: "Part 2"; last tool: look.'));
      expect(done.usage.totalTokens, board.outcome(id)!.result!.usage.totalTokens);
      expect(done.usage.totalTokens, agent.usage.totalTokens);
      expect(await memory.load('task-$id'), hasLength(2));
    });

    test('a run whose every step failed is failed, whatever its answer says', () async {
      final work = _working(2);
      final model = _Model((c) {
        final plain = !{'PLANNER', 'REPLANNER', 'SYNTHESIZER'}.contains(c.role);
        return plain ? throw StateError('EVIL model down') : work(c);
      });
      final agent = await _agent(model);
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      final done = (await board.wait(id))!;
      expect(done.state, TaskState.failed);
      expect(done.summary, 'Failed: 0 of 2 steps done, 2 failed.');
      expect(board.outcome(id)!.error, isNotNull);
    });

    for (final (decision, summary) in [
      ('finish', 'Finished with failures: 0 of 2 steps done, 1 failed.'),
      // The new plan may just have dropped the work that failed: never a plain success.
      ('revise', 'Finished: 1 of 1 steps done; 1 step failed earlier.'),
      ('continue', 'Finished with failures: 1 of 2 steps done, 1 failed.'),
    ]) {
      test('a run that goes on or finishes after a failure is not failed ($decision)', () async {
        final work = _working(2);
        var broken = true;
        final agent = await _agent(
          _Model((c) {
            if (c.role == 'REPLANNER') {
              return _say(
                jsonEncode({
                  'decision': decision,
                  'reason': 'r',
                  'plan': ['Another way'],
                }),
              );
            }
            if (broken && c.role != 'PLANNER') {
              broken = false;
              throw StateError('EVIL no such file');
            }
            return work(c);
          }),
        );
        final board = createTaskBoard(agent: () => agent);
        final id = board.start('Go', title: 'Go').id;
        final done = (await board.wait(id))!;
        expect(done.state, TaskState.done);
        expect(done.summary, summary);
        expect(board.outcome(id)!.error, isNull);
      });
    }

    test('a message sent while the answer is written is said to be undelivered', () async {
      late bool Function() late_;
      bool? accepted;
      final work = _working(1);
      final agent = await _agent(
        _Model((c) {
          if (c.role == 'SYNTHESIZER') accepted = late_();
          return work(c);
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      late_ = () => board.send(id, 'and in blue');
      final done = (await board.wait(id))!;
      expect(accepted, isTrue);
      expect(done.state, TaskState.done);
      expect(done.undelivered, 1);
      expect(board.outcome(id)!.undelivered, ['and in blue']);
      expect(board.outcome(id)!.result!.undelivered, ['and in blue']);
    });

    test('tasks share one budget, and the run ends as with a limit of its own', () async {
      // 100 a call. The cap is reached by two together only.
      final agent = await _agent(_Model(_working(4)));
      final board = createTaskBoard(
        agent: () => agent,
        limits: const TaskBoardLimits(maxTotalTokens: 900),
        maxConcurrent: 2,
      );
      final events = <AgentEvent>[];
      final ids = [
        for (final t in ['a', 'b', 'c'])
          board
              .start(
                t,
                title: t,
                options: RunOptions(onEvent: events.add),
              )
              .id,
      ];
      for (final id in ids.take(2)) {
        final t = (await board.wait(id))!;
        expect(t.state, TaskState.done);
        expect(t.budgetExceeded!.scope, 'tasks');
        expect(t.budgetExceeded!.cap, 900);
        expect(t.summary, contains('budget was used up'));
        expect(board.outcome(id)!.result!.finalText, 'The answer.');
        expect(t.usage.totalTokens, lessThan(900), reason: 'neither reached it alone');
      }
      final said = events.whereType<BudgetExceededEvent>().toList();
      expect(said, hasLength(2));
      expect([for (final e in said) e.toJson()['scope']], everyElement('tasks'));
      // The third never started.
      final c = (await board.wait(ids[2]))!;
      expect(c.state, TaskState.failed);
      expect(c.usage.totalTokens, 0);
      expect(board.outcome(ids[2])!.error, contains('shared budget'));
      // Started anew, there is room again.
      board.resetUsage();
      expect(board.usage.totalTokens, 0);
      final again = board.start('d', title: 'd');
      expect(again.state, isNot(TaskState.failed));
      board.stop(again.id);
      await board.wait(again.id);
    });

    test('what another task has in flight counts, before it is charged', () async {
      // One step of many rounds: nothing of it is charged until the step ends.
      final held = Completer<void>();
      final inRound = Completer<void>();
      var looks = 0;
      final work = _working(2);
      final agent = await _agent(
        _Model((c) {
          final a = c.user.contains('[[A]]') && c.role != 'SYNTHESIZER' && c.role != 'REPLANNER';
          if (!a) return work(c);
          return c.results < 3 ? _calls('look') : _say('Done.');
        }),
        look: _look((_) async {
          looks += 1;
          if (looks == 3) {
            inRound.complete();
            await held.future;
          }
          return 'ok';
        }),
      );
      final board = createTaskBoard(
        agent: () => agent,
        limits: const TaskBoardLimits(maxTotalTokens: 500),
      );
      final a = board.start('[[A]] go', title: 'a', options: const RunOptions(planning: false)).id;
      await inRound.future;
      expect(board.get(a)!.usage.totalTokens, 0, reason: 'nothing is charged yet');
      final b = board.start('b', title: 'b').id;
      expect((await board.wait(b))!.budgetExceeded?.scope, 'tasks');
      held.complete();
      await board.wait(a);
    });

    test('what a step had in flight is not counted twice once it is charged', () async {
      final agent = await _agent(_Model(_working(1)));
      final board = createTaskBoard(
        agent: () => agent,
        limits: const TaskBoardLimits(maxTotalTokens: 350),
      );
      TaskInfo? second;
      final id = board
          .start(
            'a',
            title: 'a',
            options: RunOptions(
              onEvent: (e) {
                // 300 of 350 are spent: the planner's call and the step's two.
                if (e is UsageEvent && e.phase == 'execute') {
                  second ??= board.start('b', title: 'b');
                }
              },
            ),
          )
          .id;
      await board.wait(id);
      expect(second!.state, TaskState.running);
      await board.wait(second!.id);
    });

    test('another shared budget reaches the tasks that go; a wrong one changes nothing', () async {
      // 100 a call: the planner's is spent when the limits change.
      final agent = await _agent(_Model(_working(2)));
      final board = createTaskBoard(agent: () => agent);
      Future<TaskInfo> run(void Function() change) async {
        final id = board
            .start(
              'a',
              title: 'a',
              options: RunOptions(
                onEvent: (e) {
                  if (e is UsageEvent && e.phase == 'plan') change();
                },
              ),
            )
            .id;
        return (await board.wait(id))!;
      }

      final cut = await run(() => board.setLimits(const TaskBoardLimits(maxTotalTokens: 50)));
      expect((cut.budgetExceeded?.scope, cut.budgetExceeded?.cap), ('tasks', 50));
      // Nothing more starts under it, nor under what a wrong one would leave.
      expect(() => board.setLimits(const TaskBoardLimits(maxTotalTokens: 0)), throwsArgumentError);
      expect(board.start('b', title: 'b').state, TaskState.failed);
      board.setLimits(const TaskBoardLimits(maxTotalTokens: 100000));
      expect((await run(() => board.setLimits(null))).budgetExceeded, isNull);
      // Counted all the same, for the next one set.
      board.setLimits(const TaskBoardLimits(maxTotalTokens: 100));
      expect(board.start('c', title: 'c').state, TaskState.failed);
    });

    test('a message reaches its task only; stopping one leaves the other', () async {
      final inside = Completer<void>();
      final open = Completer<void>();
      var waiting = 0;
      final model = _Model(_working(1));
      final agent = await _agent(
        model,
        look: _look((_) async {
          waiting += 1;
          if (waiting == 2) inside.complete();
          await open.future;
          return 'ok';
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final a = board.start('[[A]]', title: 'a').id;
      final b = board.start('[[B]]', title: 'b').id;
      await inside.future;
      expect(board.send(a, 'use the blue one'), isTrue);
      expect(board.send('nope', 'x'), isFalse);
      expect(board.stop(b), isTrue);
      expect(board.send(b, 'more'), isFalse);
      open.complete();
      expect((await board.wait(b))!.state, TaskState.stopped);
      expect((await board.wait(a))!.state, TaskState.done);
      final told = model.calls.where((c) => c.user.contains('use the blue one'));
      expect(told, isNotEmpty);
      expect(told.where((c) => c.user.contains('[[B]]')), isEmpty);
    });

    test('one subagent of a task is stopped and the task goes on', () async {
      final inside = Completer<void>();
      final work = _working(1);
      final agent = await _agent(
        _Model((c) {
          final plain = !{'PLANNER', 'REPLANNER', 'SYNTHESIZER'}.contains(c.role);
          if (plain && c.results == 0 && !c.user.contains('[[H]]')) {
            return _calls('spawn_subagent', {
              'task': '[[H]] look',
              'tools': ['look'],
            });
          }
          return work(c);
        }),
        subagents: const SubagentsConfig(dynamic: true),
        look: _look((o) async {
          if (!inside.isCompleted) inside.complete();
          await o.abortSignal!.whenAborted;
          throw StateError('aborted');
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      await inside.future;
      expect(board.get(id)!.progress.subagents, 1);
      expect(board.stopSubagent(id, board.subagents(id).single.id), isTrue);
      expect((await board.wait(id))!.state, TaskState.done);
      expect(board.subagents(id), isEmpty);
    });
  });

  test('a stop is prompt and complete - a helper with a deaf tool, what was done kept', () async {
    final inside = Completer<void>();
    final signals = <AbortSignal?>[];
    final work = _working(2);
    final model = _Model((c) {
      final plain = !{'PLANNER', 'REPLANNER', 'SYNTHESIZER'}.contains(c.role);
      if (!plain) return work(c);
      if (c.user.contains('[[H]]')) return _calls('deaf');
      if (c.results > 0) return _say('Done.');
      return c.user.contains('STEP 1/')
          ? _calls('look')
          : _calls('spawn_subagent', {
              'task': '[[H]] go',
              'tools': ['deaf'],
            });
    });
    final agent = await _agent(
      model,
      subagents: const SubagentsConfig(dynamic: true),
      // Never answers, and does not watch its signal.
      deaf: _look((o) {
        signals.add(o.abortSignal);
        inside.complete();
        return Completer<Object?>().future;
      }),
    );
    final board = createTaskBoard(agent: () => agent);
    final id = board.start('Go', title: 'Go').id;
    await inside.future;
    final before = model.calls.length;
    final clock = Stopwatch()..start();
    expect(board.stop(id), isTrue);
    final done = (await board.wait(id))!;
    expect(clock.elapsedMilliseconds, lessThan(3000), reason: 'a deaf tool does not hold it');
    expect(done.state, TaskState.stopped);
    expect(done.progress.subagents, 0);
    expect(board.subagents(id), isEmpty);
    expect(signals.single!.aborted, isTrue);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(model.calls, hasLength(before), reason: 'no model call after the stop');
    // What was done is on record: the first step, its tokens, and the calls.
    expect(board.outcome(id)!.result!.trace, hasLength(1));
    expect(done.usage.totalTokens, greaterThan(0));
    final actions = board.actions(id);
    expect([for (final a in actions) a.tool], ['look', 'spawn_subagent', 'deaf']);
    expect(actions.first.ok, isTrue);
    expect([for (final a in actions) a.callId], everyElement(isNotNull));
    // The call nobody answered is not said to have succeeded.
    expect(actions.last.ok, isNot(isTrue));
  });

  group('steer', () {
    const graph = {
      'thought': 't',
      'entry': 'plan',
      'nodes': [
        {
          'id': 'plan',
          'role': 'Plans',
          'instructions': 'x',
          'tools': ['look'],
        },
        {
          'id': 'left',
          'role': 'Left',
          'instructions': 'x',
          'tools': ['look'],
        },
        {
          'id': 'right',
          'role': 'Right',
          'instructions': 'x',
          'tools': ['look'],
        },
        {'id': 'last', 'role': 'Last', 'instructions': 'x'},
      ],
      'edges': [
        {'from': 'plan', 'to': 'left'},
        {'from': 'plan', 'to': 'right'},
        {'from': 'left', 'to': 'last'},
        {'from': 'right', 'to': 'last'},
      ],
    };

    Future<({TaskInfo done, List<AgentEvent> events, _Model model})> steered([
      OrchestratorConfig? orchestrator,
    ]) async {
      final both = Completer<void>();
      var looks = 0;
      late void Function() say;
      final model = _Model((c) {
        if (c.system.contains('You are the Orchestrator')) return _say(jsonEncode(graph));
        if (c.system.contains('You are the Graph Editor')) {
          return _say(jsonEncode({'mode': 'keep', 'reason': 'fine'}));
        }
        final sides = c.node == 'left' || c.node == 'right';
        return sides && c.results < 2 ? _calls('look') : _say('Done.');
      });
      final agent = await _agent(
        model,
        mode: 'orchestrator',
        orchestrator: orchestrator,
        look: _look((_) async {
          looks += 1;
          if (looks == 2) {
            say();
            both.complete();
          }
          await both.future;
          return 'ok';
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final events = <AgentEvent>[];
      final id = board
          .start(
            'Go',
            title: 'Go',
            options: RunOptions(onEvent: events.add),
          )
          .id;
      say = () => board.send(id, 'make it blue');
      return (done: (await board.wait(id))!, events: events, model: model);
    }

    List<String> nested(List<AgentEvent> events) => [
      for (final e in events)
        if (e is JsonAgentEvent && e.type == 'subagent.event')
          if (e.json['event'] case {
            'type': 'message.delivered',
            'at': final Object at,
            'text': final Object text,
          })
            '${e.nodeId}:$at:$text',
    ];
    bool editorTold(_Model m) => m.calls.any(
      (c) => c.system.contains('You are the Graph Editor') && c.user.contains('make it blue'),
    );

    // Every node call that has the message has it in the nodes' wording, never the one for the only
    // reader of it.
    final shared = RegExp('Start no new work and take no new outward action');
    final alone = RegExp('wins? over the');
    String editorSaw(_Model m) => m.calls
        .firstWhere(
          (c) => c.system.contains('You are the Graph Editor') && c.user.contains('make it blue'),
        )
        .user;

    test('a message reaches every node at work, and the graph editor as ever', () async {
      final r = await steered(const OrchestratorConfig(steerNodes: true));
      expect(r.done.state, TaskState.done);
      expect(nested(r.events)..sort(), ['left:round:make it blue', 'right:round:make it blue']);
      final told = r.model.calls.where((c) => c.node != null && c.user.contains('make it blue'));
      expect({for (final c in told) c.node}, containsAll(['left', 'right']));
      // Once in the conversation of a node, however many rounds it has.
      for (final c in told) {
        expect('make it blue'.allMatches(c.user), hasLength(1), reason: c.node);
        expect(c.user, matches(shared));
        expect(c.user, isNot(matches(alone)));
      }
      // The wave's boundary: delivered to the run, and weighed by the editor.
      expect(r.events.whereType<MessageDeliveredEvent>(), hasLength(1));
      expect(editorTold(r.model), isTrue);
      // ... who is told which nodes read it already, and that new work is its own to add.
      expect(
        editorSaw(r.model),
        matches(RegExp('read this message already: (left, right|right, left) - .*once')),
      );
    });

    test('off by default - a message waits for the wave boundary', () async {
      for (final given in [null, const OrchestratorConfig()]) {
        final r = await steered(given);
        expect(nested(r.events), isEmpty);
        final sides = r.model.calls.where((c) => c.node == 'left' || c.node == 'right');
        expect(sides.where((c) => c.user.contains('make it blue')), isEmpty);
        expect(editorTold(r.model), isTrue);
        expect(editorSaw(r.model), isNot(contains('read this message already')));
      }
    });

    // A model that does what it is told: a node mails when the message is put to it as its own, the
    // editor adds the work the message asks for, a node added for it does it.
    for (final steerNodes in [true, false]) {
      test('"also mail Bob" is done once (steerNodes: $steerNodes)', () async {
        final both = Completer<void>();
        var looks = 0;
        var mails = 0;
        late void Function() say;
        final model = _Model((c) {
          if (c.system.contains('You are the Orchestrator')) {
            return _say(
              jsonEncode({
                ...graph,
                'nodes': [
                  for (final n in graph['nodes']! as List)
                    {
                      ...n as Map,
                      'tools': ['look', 'mail'],
                    },
                ],
              }),
            );
          }
          if (c.system.contains('You are the Graph Editor')) {
            return _say(
              jsonEncode({
                'mode': 'edit',
                'reason': 'the person asked',
                'ops': [
                  {
                    'op': 'add_node',
                    'node': {
                      'id': 'mail',
                      'role': 'M',
                      'instructions': 'x',
                      'tools': ['mail'],
                    },
                  },
                  {
                    'op': 'add_edge',
                    'from': ['last'],
                    'to': 'mail',
                  },
                ],
              }),
            );
          }
          if (c.node == 'mail' && c.results == 0) return _calls('mail');
          if (c.node != 'left' && c.node != 'right') return _say('Done.');
          if (c.results == 0) return _calls('look');
          final mine = c.user.contains('also mail Bob') && !shared.hasMatch(c.user);
          return mine && c.results < 2 ? _calls('mail') : _say('Done.');
        });
        final agent = await _agent(
          model,
          mode: 'orchestrator',
          orchestrator: OrchestratorConfig(steerNodes: steerNodes),
          look: _look((_) async {
            looks += 1;
            if (looks == 2) {
              say();
              both.complete();
            }
            await both.future;
            return 'ok';
          }),
          mail: defineTool(
            description: 'Mail',
            execute: (_, _) async {
              mails += 1;
              return 'sent';
            },
          ),
        );
        final board = createTaskBoard(agent: () => agent);
        final id = board.start('Go', title: 'Go').id;
        say = () => board.send(id, 'also mail Bob');
        expect((await board.wait(id))!.state, TaskState.done);
        final told = model.calls.where((c) => c.node == 'left' && c.user.contains('also mail Bob'));
        expect(told.isNotEmpty, steerNodes);
        expect(mails, 1);
      });
    }

    test('work a node did for it all the same is told to the editor, not added again', () async {
      final both = Completer<void>();
      var looks = 0;
      final mails = <Object?>[];
      late void Function() say;
      final model = _Model((c) {
        if (c.system.contains('You are the Orchestrator')) {
          return _say(
            jsonEncode({
              ...graph,
              'nodes': [
                for (final n in graph['nodes']! as List)
                  {
                    ...n as Map,
                    'tools': ['look', 'mail'],
                  },
              ],
            }),
          );
        }
        if (c.system.contains('You are the Graph Editor')) {
          final did = c.user.contains('called tools that change something - left: mail ');
          return _say(
            jsonEncode({
              'mode': did ? 'keep' : 'edit',
              'reason': 'r',
              if (!did)
                'ops': [
                  {
                    'op': 'add_node',
                    'node': {
                      'id': 'mail',
                      'role': 'M',
                      'instructions': 'x',
                      'tools': ['mail'],
                    },
                  },
                  {
                    'op': 'add_edge',
                    'from': ['last'],
                    'to': 'mail',
                  },
                ],
            }),
          );
        }
        if (c.node == 'mail' && c.results == 0) return _calls('mail', {'to': 'Bob'});
        // Its own mail, before the message: not the message's work.
        if (c.node == 'plan' && c.results == 0) return _calls('mail', {'to': 'Anna'});
        if (c.node != 'left' && c.node != 'right') return _say('Done.');
        if (c.results == 0) return _calls('look');
        // The one that does not do as it is told.
        if (c.node == 'left' && c.results == 1) return _calls('mail', {'to': 'EVIL Bob'});
        return c.node == 'right' && c.results < 2 ? _calls('look') : _say('Done.');
      });
      final agent = await _agent(
        model,
        mode: 'orchestrator',
        orchestrator: const OrchestratorConfig(steerNodes: true),
        look: _look((_) async {
          looks += 1;
          if (looks == 2) {
            say();
            both.complete();
          }
          await both.future;
          return 'ok';
        }),
        mail: defineTool(
          description: 'Mail',
          execute: (args, _) async {
            mails.add((args as Map)['to']);
            return 'sent';
          },
        ),
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      say = () => board.send(id, 'also mail Bob');
      expect((await board.wait(id))!.state, TaskState.done);
      expect(mails, ['Anna', 'EVIL Bob']);
      // Only what changes something, by name: not the reads, not the arguments.
      final editor = model.calls.firstWhere((c) => c.system.contains('You are the Graph Editor'));
      expect(editor.user, isNot(matches(RegExp('right: |EVIL'))));
    });

    test('a message a node read is not said to be undelivered after a stop', () async {
      late void Function() say;
      var looks = 0;
      final read = Completer<void>();
      final model = _Model((c) {
        if (c.system.contains('You are the Orchestrator')) return _say(jsonEncode(graph));
        if (c.user.contains('make it blue') && !read.isCompleted) read.complete();
        return c.node == 'left' || c.node == 'right' ? _calls('look') : _say('Done.');
      });
      final agent = await _agent(
        model,
        mode: 'orchestrator',
        orchestrator: const OrchestratorConfig(steerNodes: true),
        look: _look((_) {
          looks += 1;
          if (looks == 2) say();
          return looks > 2 ? Completer<Object?>().future : Future.value('ok');
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      say = () => board.send(id, 'make it blue');
      await read.future;
      while (looks < 4) {
        await _tick();
      }
      // Nobody read this one: the nodes are inside their tools.
      board
        ..send(id, 'and round')
        ..stop(id);
      final done = (await board.wait(id))!;
      expect(done.state, TaskState.stopped);
      expect(done.undelivered, 1);
      expect(board.outcome(id)!.undelivered, ['and round']);
      expect(board.outcome(id)!.result!.undelivered, ['and round']);
    });

    test('a graph edited for one of its two failed nodes still says both', () async {
      final agent = await _agent(
        _Model((c) {
          if (c.system.contains('You are the Orchestrator')) return _say(jsonEncode(graph));
          if (c.system.contains('You are the Graph Editor')) {
            return _say(
              jsonEncode({
                'mode': 'edit',
                'reason': 'r',
                'ops': [
                  {
                    'op': 'add_node',
                    'node': {'id': 'left2', 'role': 'L', 'instructions': 'x'},
                  },
                  {
                    'op': 'add_edge',
                    'from': ['plan'],
                    'to': 'left2',
                  },
                ],
              }),
            );
          }
          if (c.node == 'left' || c.node == 'right') throw StateError('EVIL');
          return _say('Done.');
        }),
        mode: 'orchestrator',
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      final done = (await board.wait(id))!;
      expect(done.progress.failedEver, 2);
      expect(done.summary, matches(RegExp(r'^Finished with failures: .* 2 failed\.$')));
    });

    for (final (mode, state) in [('finish', TaskState.done), ('keep', TaskState.failed)]) {
      test('a graph that failed, the editor said $mode: ${state.name}', () async {
        final agent = await _agent(
          _Model((c) {
            if (c.system.contains('You are the Orchestrator')) return _say(jsonEncode(graph));
            if (c.system.contains('You are the Graph Editor')) {
              return _say(jsonEncode({'mode': mode, 'reason': 'r'}));
            }
            return c.node != null ? throw StateError('EVIL') : _say('It was done already.');
          }),
          mode: 'orchestrator',
        );
        final board = createTaskBoard(agent: () => agent);
        final id = board.start('Go', title: 'Go').id;
        expect((await board.wait(id))!.state, state);
      });
    }

    test('a node with steps of its own reads it in the same words at each later stage', () async {
      late void Function() say;
      var looks = 0;
      final work = _working(2);
      final model = _Model((c) {
        if (c.system.contains('You are the Orchestrator')) {
          return _say(
            jsonEncode({
              ...graph,
              'nodes': [(graph['nodes']! as List).first],
              'edges': <Object>[],
            }),
          );
        }
        if (c.system.contains('You are the Graph Editor')) {
          return _say(jsonEncode({'mode': 'keep', 'reason': 'fine'}));
        }
        return work(c);
      });
      final agent = await _agent(
        model,
        mode: 'orchestrator',
        orchestrator: const OrchestratorConfig(nodePlanning: true, steerNodes: true),
        replanAfter: 'always',
        look: _look((_) async {
          looks += 1;
          if (looks == 1) say();
          return 'ok';
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      say = () => board.send(id, 'make it blue');
      await board.wait(id);
      final told = [
        for (final c in model.calls)
          if (c.node != null && c.user.contains('make it blue')) c,
      ];
      expect({for (final c in told) c.role}, containsAll(['REPLANNER', 'SYNTHESIZER']));
      for (final c in told) {
        expect(c.user, matches(shared), reason: c.role);
        expect(c.user, isNot(matches(alone)), reason: c.role);
      }
    });

    for (final updatesShared in [true, false]) {
      test('the prompted tool loop words it for its reader (shared: $updatesShared)', () async {
        final model = _Model((c) => _say('{"reply":"ok","actions":[]}'));
        var first = true;
        final prompted = _Model((c) {
          if (!first) return model.reply(c);
          first = false;
          return _say('{"reply":"","actions":[{"tool":"look","args":{}}]}');
        });
        await runToolLoop(
          prompted,
          ToolLoopOptions(
            mode: 'prompted',
            system: 's',
            prompt: 'p',
            tools: {'look': _look()},
            takeUpdates: () => ['make it blue'],
            updatesShared: updatesShared,
          ),
        );
        final user = prompted.calls[1].user;
        expect(user, contains('make it blue'));
        expect(shared.hasMatch(user), updatesShared);
        expect(alone.hasMatch(user), !updatesShared);
        if (!updatesShared) return;
        // What a real model took for its own task: another recipient of its own result.
        expect(user, contains('THE USER WROTE TO THE PLANNER'));
        expect(user, contains('stop, narrow it, correct it, take a new fact'));
        expect(user, contains('NEW WORK, not yours, also when it is about your own result'));
        expect(user, contains('one more recipient, a copy, another place'));
      });
    }

    test('a stop in the middle of a wave ends every node at once', () async {
      final inside = Completer<void>();
      final signals = <AbortSignal?>[];
      final model = _Model((c) {
        if (c.system.contains('You are the Orchestrator')) return _say(jsonEncode(graph));
        return c.node == 'left' || c.node == 'right' ? _calls('look') : _say('Done.');
      });
      final agent = await _agent(
        model,
        mode: 'orchestrator',
        // Never answers, and does not watch its signal.
        look: _look((o) {
          signals.add(o.abortSignal);
          if (signals.length == 2) inside.complete();
          return Completer<Object?>().future;
        }),
      );
      final board = createTaskBoard(agent: () => agent);
      final id = board.start('Go', title: 'Go').id;
      await inside.future;
      expect(board.get(id)!.progress.active, 2);
      final before = model.calls.length;
      final clock = Stopwatch()..start();
      board.stop(id);
      final done = (await board.wait(id))!;
      expect(clock.elapsedMilliseconds, lessThan(3000));
      expect(done.state, TaskState.stopped);
      expect(done.progress.active, 0);
      expect(board.subagents(id), isEmpty);
      expect([for (final s in signals) s!.aborted], [true, true]);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(model.calls, hasLength(before), reason: 'no model call after the stop');
      expect(board.outcome(id)!.result!.trace, hasLength(1), reason: 'the node that was done');
    });
  });
}
