// The Orchestrator mode end to end (the port of agent-web's tests/orchestrator.test.ts): the graph
// planner ("You are the Orchestrator"), each node's agent (an executor call that names its node),
// the route calls ("You are the Router"), the graph editor ("You are the Graph Editor") and the
// answering stage, over the scripted endpoint. The log of requests says which calls ran.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

String _users(Map<String, Object?> req) => [
  for (final m in (req['messages'] as List).cast<Map<String, Object?>>())
    if (m['role'] == 'user') m['content'] is String ? m['content'] as String : jsonEncode(m),
].join('\n');

String? nodeOf(Map<String, Object?> req) =>
    RegExp(r'You are the node "([^"]+)"').firstMatch(_users(req))?.group(1);

String callOf(Map<String, Object?> req) {
  final system = systemOf(req);
  if (system.contains('You are the Orchestrator')) return 'orchestrator';
  if (system.contains('You are the Graph Editor')) return 'editor';
  if (system.contains('You are the Triage')) return 'triage';
  if (system.contains('You are the Router')) return 'route';
  final stage = stageOf(req);
  final node = nodeOf(req);
  return stage == 'executor' && node != null ? 'node:$node' : stage;
}

const graphJson = {
  'thought': 'Research, write, review, publish.',
  'entry': 'research',
  'nodes': [
    {
      'id': 'research',
      'role': 'Finds the facts',
      'instructions': 'Look it up.',
      'tools': ['lookup'],
    },
    {'id': 'write', 'role': 'Writes', 'instructions': 'Write it.'},
    {
      'id': 'review',
      'role': 'Reviews',
      'instructions': 'Approve or send back.',
      'kind': 'review',
      'routes': [
        {'label': 'approve'},
        {'label': 'revise'},
      ],
    },
    {'id': 'publish', 'role': 'Publishes', 'instructions': 'Give the final text.'},
  ],
  'edges': [
    {'from': 'research', 'to': 'write'},
    {'from': 'write', 'to': 'review'},
    {'from': 'review', 'to': 'write', 'when': 'route', 'label': 'revise'},
    {'from': 'review', 'to': 'publish', 'when': 'route', 'label': 'approve'},
  ],
};

Script script(Object graph, [String? Function(Map<String, Object?> req)? own]) {
  var routes = 0;
  return (req) {
    final text = own?.call(req);
    if (text != null) return ScriptedReply(text: text);
    final call = callOf(req);
    if (call == 'orchestrator') return ScriptedReply(text: jsonEncode(graph));
    if (call == 'editor') {
      return ScriptedReply(text: jsonEncode({'mode': 'keep', 'reason': 'fine'}));
    }
    if (call == 'route') {
      routes += 1;
      return ScriptedReply(text: jsonEncode({'route': routes == 1 ? 'revise' : 'approve'}));
    }
    if (call == 'node:research') {
      return toolResults(req).isEmpty
          ? const ScriptedReply(toolCalls: [(name: 'lookup', args: <String, Object?>{})])
          : const ScriptedReply(text: 'The fact is 42.');
    }
    if (call.startsWith('node:')) return ScriptedReply(text: '${call.substring(5)} done.');
    if (call == 'planner') {
      return ScriptedReply(
        text: jsonEncode({
          'thought': 'plan',
          'steps': [
            {'description': 'Do it'},
          ],
        }),
      );
    }
    if (call == 'replanner') {
      return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'ok'}));
    }
    if (call == 'synthesizer') return const ScriptedReply(text: 'The synthesized answer.');
    return const ScriptedReply(text: 'Step done.');
  };
}

ToolSet tools() => {
  'lookup': defineTool(
    description: 'Look it up',
    readOnly: true,
    execute: (input, options) async => {'fact': 42},
  ),
  'write_file': defineTool(description: 'Write a file', execute: (input, options) async => 'ok'),
};

class Run {
  Run(this.calls, this.requests, this.events, this.result, this.snapshots);
  final List<String> calls;
  final List<Map<String, Object?>> requests;
  final List<Map<String, Object?>> events;
  final RunResult result;
  final List<RunSnapshot> snapshots;
  List<Map<String, Object?>> ofType(String type) => [
    for (final e in events)
      if (e['type'] == type) e,
  ];
}

class _SlowMemory extends MemoryStore {
  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    await Future<void>.delayed(const Duration(milliseconds: 5));
    await super.append(sessionId, message);
  }
}

void main() {
  final servers = <LocalOpenAI>[];
  tearDown(() async {
    for (final s in servers) {
      await s.close();
    }
    servers.clear();
  });

  AgentConfig config(
    LocalOpenAI server, {
    String? mode = 'orchestrator',
    Object? synthesize,
    ToolSet? toolSet,
    ToolApprovalConfig? toolApproval,
    RunPersistence? persistence,
    OrchestratorConfig? orchestrator,
    Object? thinking,
    ContextStore? memory,
    AgentLoggerSink? logger,
    PageContextConfig? pageContext,
  }) => AgentConfig(
    model: ProviderModelSpec(
      providerType: 'openai-compatible',
      baseURL: server.baseURL,
      model: 'scripted',
      apiKey: 'not-a-real-key',
    ),
    toolMode: 'native',
    tools: toolSet ?? tools(),
    mode: mode,
    synthesize: synthesize,
    toolApproval: toolApproval,
    persistence: persistence,
    orchestrator: orchestrator,
    thinking: thinking,
    memory: memory,
    pageContext: pageContext,
    logger: logger,
    logLevel: logger == null ? 'silent' : 'warn',
  );

  Future<Run> run(
    Script s, {
    String? mode = 'orchestrator',
    Object? synthesize,
    ToolSet? toolSet,
    ToolApprovalConfig? toolApproval,
    OrchestratorConfig? orchestrator,
    String goal = 'Write a note about the fact.',
    Object? thinking,
    Object? runThinking,
  }) async {
    final server = await startLocalOpenAI(s);
    servers.add(server);
    final snapshots = <RunSnapshot>[];
    RunSnapshot copy(RunSnapshot x) => RunSnapshot.fromJson(jsonDecode(jsonEncode(x.toJson())));
    final agent = await createAgent(
      config(
        server,
        mode: mode,
        synthesize: synthesize,
        toolSet: toolSet,
        toolApproval: toolApproval,
        orchestrator: orchestrator,
        thinking: thinking,
        persistence: RunPersistence(
          onStepComplete: (x) => snapshots.add(copy(x)),
          onRunComplete: (x) => snapshots.add(copy(x)),
        ),
      ),
    );
    final events = <Map<String, Object?>>[];
    final result = await agent.run(
      goal,
      RunOptions(onEvent: (e) => events.add(e.toJson()), thinking: runThinking),
    );
    return Run(
      [for (final r in server.requests) callOf(r)],
      server.requests,
      events,
      result,
      snapshots,
    );
  }

  test('the graph runs on the engine - nodes, a review loop, the answering stage', () async {
    final r = await run(script(graphJson));
    expect(r.calls, [
      'orchestrator',
      'node:research',
      'node:research',
      'node:write',
      'node:review',
      'route',
      'editor',
      'node:write',
      'node:review',
      'route',
      'node:publish',
      'synthesizer',
    ]);
    expect(r.result.finalText, 'The synthesized answer.');
    final graph = r.ofType('orchestrator.graph');
    expect(graph.length, 1);
    expect((graph.first['definition']! as Map)['limits'], {
      'maxNodeVisits': 3,
      'maxRuns': 48,
      'onLimit': 'stop',
    });
    expect(graph.first['maxEdits'], 8);
    expect(
      [
        for (final s in (r.ofType('plan.created').first['plan']! as Map)['steps'] as List)
          (s as Map)['id'],
      ],
      ['research', 'write', 'review', 'publish'],
    );
    expect(
      [for (final e in r.ofType('pipeline.node.finished')) '${e['nodeId']}#${e['visit']}'],
      ['research#1', 'write#1', 'review#1', 'write#2', 'review#2', 'publish#1'],
    );
    // A node only gets what it names: research its lookup; write named none - the read-only ones.
    final starts = r.ofType('subagent.start');
    expect(starts[0]['tools'], ['lookup']);
    expect(starts[0]['nodeId'], 'research');
    expect(starts[1]['tools'], ['lookup']);
    for (final req in r.requests.where((q) => callOf(q).startsWith('node:'))) {
      expect(toolNames(req), isNot(contains('write_file')), reason: callOf(req));
    }
    // The checkpoint keeps the graph and the visits.
    final last = r.snapshots.last;
    expect(last.status, 'complete');
    expect((last.orchestrator!['visits']! as List).length, 6);
    expect(r.result.trace.length, 6);
    expect(r.result.trace.first.step.id, 'research#1');
    expect(r.result.trace.first.toolCalls.first.name, 'lookup');
    // The node's tokens are charged to the run.
    expect(r.ofType('usage').where((u) => u['phase'] == 'subagent'), isNotEmpty);
  });

  test(
    "thinking: the graph's nodes think as the run does (RunOptions.thinking), else the config's",
    () async {
      List<Object?> effort(Run r, bool node) => [
        for (final q in r.requests)
          if (callOf(q).startsWith('node:') == node) q['reasoning_effort'],
      ];
      final over = await run(script(graphJson), thinking: 'low', runThinking: 'high');
      expect(effort(over, true), isNotEmpty);
      expect(effort(over, true), everyElement('high'));
      // The run's own calls (the graph, the routes, the answer) follow it too.
      expect(effort(over, false), everyElement('high'));
      final plain = await run(script(graphJson), thinking: 'low');
      expect(effort(plain, true), isNotEmpty);
      expect(effort(plain, true), everyElement('low'));
    },
  );

  test("one terminal visit and synthesize 'auto' - its words are the answer", () async {
    final r = await run(
      script({
        'thought': 't',
        'entry': 'a',
        'nodes': [
          {'id': 'a', 'role': 'A', 'instructions': 'x'},
        ],
        'edges': <Object?>[],
      }),
      synthesize: 'auto',
    );
    expect(r.calls, ['orchestrator', 'node:a']);
    expect(r.result.finalText, 'a done.');
  });

  test('a graph still invalid after one repair falls back to the plan mode', () async {
    final r = await run(
      script({
        'thought': 't',
        'entry': 'a',
        'nodes': [
          {'id': 'a', 'role': 'A', 'instructions': 'x'},
          {'id': 'b', 'role': 'B', 'instructions': 'y'},
        ],
        'edges': [
          {'from': 'a', 'to': 'b'},
          {'from': 'b', 'to': 'a'},
        ],
      }),
    );
    expect(r.calls.sublist(0, 3), ['orchestrator', 'orchestrator', 'planner']);
    expect(userOf(r.requests[1]), contains('could not run'));
    final fallback = r.ofType('orchestrator.fallback');
    expect(fallback.length, 1);
    expect(fallback.first['reason'], contains('even after a repair'));
    expect(r.ofType('orchestrator.graph'), isEmpty);
    expect(r.result.finalText, 'The synthesized answer.');
  });

  test("mode 'auto': the triage may choose a graph", () async {
    String? Function(Map<String, Object?>) triage(String route) =>
        (req) => callOf(req) == 'triage' ? jsonEncode({'route': route, 'reason': 'because'}) : null;
    final graph = await run(script(graphJson, triage('graph')), mode: 'auto');
    expect(graph.calls.sublist(0, 2), ['triage', 'orchestrator']);
    expect(graph.ofType('triage.decided').first['mode'], 'orchestrator');
    final plan = await run(script(graphJson, triage('plan')), mode: 'auto');
    expect(plan.calls.sublist(0, 2), ['triage', 'planner']);
    // The default mode never asks for a graph.
    final none = await run(script(graphJson), mode: null);
    expect(none.calls.contains('orchestrator'), isFalse);
  });

  test('a bad mode or setting is refused when the agent is created', () async {
    final server = await startLocalOpenAI((_) => const ScriptedReply(text: ''));
    servers.add(server);
    await expectLater(
      createAgent(config(server, mode: 'graph')),
      throwsA(predicate((e) => '$e'.contains("mode must be 'plan' | 'orchestrator' | 'auto'"))),
    );
    await expectLater(
      createAgent(config(server, orchestrator: const OrchestratorConfig(maxNodeVisits: 11))),
      throwsA(predicate((e) => '$e'.contains('orchestrator.maxNodeVisits'))),
    );
  });

  test('a resume answers the finished visits from the checkpoint', () async {
    final first = await run(script(graphJson));
    final at = first.snapshots.firstWhere(
      (s) => s.status == 'executing' && ((s.orchestrator?['visits'] as List?)?.length ?? 0) == 2,
    );
    final server = await startLocalOpenAI(script(graphJson));
    servers.add(server);
    final agent = await createAgent(
      config(
        server,
        mode: null,
        persistence: RunPersistence(
          loadRun: (_) => RunSnapshot.fromJson(jsonDecode(jsonEncode(at.toJson()))),
        ),
      ),
    );
    final events = <Map<String, Object?>>[];
    final result = await agent.run(
      '',
      RunOptions(resumeFromRunId: at.runId, onEvent: (e) => events.add(e.toJson())),
    );
    expect(
      [for (final r in server.requests) callOf(r)],
      [
        'node:review',
        'route',
        'editor',
        'node:write',
        'node:review',
        'route',
        'node:publish',
        'synthesizer',
      ],
    );
    expect(events.where((e) => e['type'] == 'orchestrator.graph').length, 1);
    expect(result.trace.length, 6);
  });

  group('edits while the graph runs', () {
    const build = {
      'thought': 'Build, then ship.',
      'entry': 'build',
      'nodes': [
        {'id': 'build', 'role': 'Builds', 'instructions': 'Build it.'},
        {'id': 'ship', 'role': 'Ships', 'instructions': 'Ship it.'},
      ],
      'edges': [
        {'from': 'build', 'to': 'ship'},
      ],
    };
    Map<String, Object?> fixer([List<String>? tools]) => {
      'mode': 'edit',
      'reason': 'build failed: a fixer, then ship',
      'ops': [
        {
          'op': 'add_node',
          'node': {'id': 'fixer', 'role': 'Fixes', 'instructions': 'Fix it.', 'tools': ?tools},
        },
        {
          'op': 'add_edge',
          'from': ['fixer'],
          'to': 'ship',
        },
        {
          'op': 'enqueue',
          'id': 'fixer',
          'from': ['build'],
        },
      ],
    };
    Script editScript(Object edit) {
      var failed = false;
      return (req) {
        final call = callOf(req);
        if (call == 'editor') return ScriptedReply(text: jsonEncode(edit));
        if (call == 'orchestrator') return ScriptedReply(text: jsonEncode(build));
        if (call == 'node:build' && !failed) {
          failed = true;
          return const ScriptedReply(text: '[BLOCKER] the builder is down');
        }
        if (call == 'replanner') {
          return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'blocked'}));
        }
        if (call.startsWith('node:')) return ScriptedReply(text: '${call.substring(5)} done.');
        return const ScriptedReply(text: 'The synthesized answer.');
      };
    }

    test('a failed visit asks the editor; its edit is applied by the engine', () async {
      final r = await run(editScript(fixer()));
      expect(r.calls.where((c) => c == 'editor').length, 1);
      expect(
        [
          for (final e in r.ofType('orchestrator.edit')) [e['status'], e['trigger'], e['version']],
        ],
        [
          ['applied', 'failure', 2],
        ],
      );
      expect(r.ofType('pipeline.revised').length, 1);
      expect(
        [
          for (final e in r.ofType('pipeline.node.finished'))
            '${e['nodeId']}${e['failed'] != null ? '!' : ''}',
        ],
        ['build!', 'fixer', 'ship'],
      );
      expect((r.snapshots.last.orchestrator!['versions']! as List).length, 1);
      expect(r.result.trace.first.blocked, isTrue);
    });

    test(
      'a widening edit asks under ask-writes; no means refused - autopilot never asks',
      () async {
        final save = defineTool(description: 'Save', execute: (input, options) async => 'ok');
        final asked = <String>[];
        final no = await run(
          editScript(fixer(['save'])),
          toolSet: {...tools(), 'save': save},
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (req, ctx) {
              asked.add(req.toolName);
              return const ToolApprovalDecision.deny();
            },
          ),
        );
        expect(asked, ['orchestrator.edit']);
        expect(
          [for (final e in no.ofType('orchestrator.edit')) e['status']],
          ['pending-approval', 'refused'],
        );
        expect(no.ofType('pipeline.revised'), isEmpty);
        final auto = await run(
          editScript(fixer(['save'])),
          toolSet: {...tools(), 'save': save},
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.autopilot,
            onRequest: (req, ctx) {
              asked.add(req.toolName);
              return const ToolApprovalDecision.deny();
            },
          ),
        );
        expect(asked.length, 1, reason: 'autopilot asked nothing');
        expect(auto.ofType('pipeline.revised').length, 1);
      },
    );

    test('an edit that breaks a rule is refused; a secret in its reason too', () async {
      final r = await run(
        editScript({
          'mode': 'edit',
          'reason': 'drop the builder',
          'ops': [
            {'op': 'remove_node', 'id': 'build'},
          ],
        }),
      );
      final edits = r.ofType('orchestrator.edit');
      expect([for (final e in edits) e['status']], ['refused']);
      expect((edits.first['issues']! as List).join(), contains('cannot be removed'));
      final s = await run(
        editScript({...fixer(), 'reason': 'use sk-A1b2C3d4E5f6G7h8I9j0 to fix it'}),
      );
      expect([for (final e in s.ofType('orchestrator.edit')) e['status']], ['refused']);
      expect(s.ofType('pipeline.revised'), isEmpty);
    });

    test('reviseOn [] - the editor is never asked, a failure fails the graph', () async {
      final r = await run(
        editScript(fixer()),
        orchestrator: const OrchestratorConfig(reviseOn: []),
      );
      expect(r.calls.contains('editor'), isFalse);
      expect(r.ofType('pipeline.node.failed').length, 1);
      expect(r.result.finalText, 'The synthesized answer.');
    });

    test('maxEdits 0: no edit is applied', () async {
      final r = await run(editScript(fixer()), orchestrator: const OrchestratorConfig(maxEdits: 0));
      expect(r.calls.contains('editor'), isFalse);
      expect(r.ofType('pipeline.revised'), isEmpty);
    });

    test('a resume replays the applied edits at their waves, never asking the editor', () async {
      final first = await run(editScript(fixer()));
      final at = first.snapshots.firstWhere(
        (s) =>
            s.status == 'executing' &&
            ((s.orchestrator?['versions'] as List?)?.length ?? 0) == 1 &&
            (s.orchestrator!['visits']! as List).length == 1,
      );
      final server = await startLocalOpenAI(editScript({'mode': 'keep', 'reason': 'not asked'}));
      servers.add(server);
      final agent = await createAgent(
        config(
          server,
          mode: null,
          persistence: RunPersistence(
            loadRun: (_) => RunSnapshot.fromJson(jsonDecode(jsonEncode(at.toJson()))),
          ),
        ),
      );
      final events = <Map<String, Object?>>[];
      await agent.run(
        '',
        RunOptions(resumeFromRunId: at.runId, onEvent: (e) => events.add(e.toJson())),
      );
      final calls = [for (final r in server.requests) callOf(r)];
      expect(calls.contains('editor'), isFalse);
      expect(
        [
          for (final c in calls)
            if (c.startsWith('node:')) c,
        ],
        ['node:fixer', 'node:ship'],
      );
      expect(
        [
          for (final e in events)
            if (e['type'] == 'orchestrator.edit') [e['status'], e['version']],
        ],
        [
          ['applied', 2],
        ],
      );
    });

    // The person's messages and the editor (the port of agent-web's `messages:` tests): decide,
    // then deliver.
    group('messages', () {
      const said = 'make it blue';
      const keep = {'mode': 'keep', 'reason': 'fine'};
      int editorsTold(Run r, [String text = said]) => [
        for (final q in r.requests)
          if (callOf(q) == 'editor' && _users(q).contains('the person wrote: $text')) q,
      ].length;
      List<String> delivered(Run r) => [
        for (final e in r.ofType('message.delivered')) '${e['at']}:${e['text']}',
      ];
      bool decided(RunSnapshot s) => s.userUpdates?.first.reconciled ?? false;
      List<Object?> texts(Run r, String type) => [for (final e in r.ofType(type)) e['text']];
      int visitsOf(RunSnapshot s) => (s.orchestrator!['visits']! as List).length;

      /// The build graph with a message sent as [during] works. [editor] answers the editor's calls
      /// (1, 2, ...; a `status` fails the call); a run that resumes is given what the stopped one
      /// left undelivered, as a host does.
      Future<Run> talk({
        String? during,
        ScriptedReply? Function(int call, RunControl control, void Function() stop)? editor,
        RunSnapshot? from,
        List<String> say = const [],
        Future<void> Function(
          RunSnapshot s,
          List<Map<String, Object?>> events,
          void Function() stop,
          Future<void> ended,
        )?
        onWrite,
        Object graph = build,
        ScriptedReply Function(String id)? node,
        Map<String, Object?>? context,
        PageContextConfig? pageContext,
        bool alone = false,
        ContextStore? memory,
        AgentLoggerSink? logger,
        bool persist = true,
        void Function(Map<String, Object?> e, void Function() stop)? onEvent,
        ToolSet? toolSet,
        ToolApprovalConfig? toolApproval,
        OrchestratorConfig? orchestrator,
        Object? synthesize,
      }) async {
        final control = createRunControl();
        final abort = AbortController();
        void stop() => abort.abort();
        say.forEach(control.send);
        var asked = 0;
        var sent = false;
        final ended = Completer<void>();
        final server = await startLocalOpenAI((req) {
          final call = callOf(req);
          if (call == 'orchestrator') return ScriptedReply(text: jsonEncode(graph));
          if (call == 'editor') {
            asked += 1;
            return editor?.call(asked, control, stop) ?? ScriptedReply(text: jsonEncode(keep));
          }
          if (during != null && call == 'node:$during' && !sent) {
            sent = true;
            control.send(said, context: context);
          }
          if (call.startsWith('node:')) {
            final id = call.substring(5);
            return node?.call(id) ?? ScriptedReply(text: '$id done.');
          }
          return const ScriptedReply(text: 'The synthesized answer.');
        });
        servers.add(server);
        final events = <Map<String, Object?>>[];
        final snapshots = <RunSnapshot>[];
        RunSnapshot copy(RunSnapshot x) => RunSnapshot.fromJson(jsonDecode(jsonEncode(x.toJson())));
        final agent = await createAgent(
          config(
            server,
            synthesize: synthesize,
            toolSet: toolSet,
            toolApproval: toolApproval,
            orchestrator: orchestrator,
            pageContext: pageContext,
            memory: memory,
            logger: logger,
            persistence: !persist
                ? null
                : RunPersistence(
                    onStepComplete: (x) async {
                      snapshots.add(copy(x));
                      await onWrite?.call(x, events, stop, ended.future);
                    },
                    onRunComplete: (x) => snapshots.add(copy(x)),
                    loadRun: (_) => from == null ? null : copy(from),
                  ),
          ),
        );
        final running = agent.run(
          from != null ? '' : 'Build it.',
          RunOptions(
            control: alone ? null : control,
            signal: abort.signal,
            resumeFromRunId: from?.runId,
            onEvent: (e) {
              final json = e.toJson();
              events.add(json);
              onEvent?.call(json, stop);
            },
          ),
        );
        final result = await running.timeout(const Duration(seconds: 3));
        ended.complete();
        // What a stopped run left behind (a model that does not hear the signal) has had its time.
        await Future<void>.delayed(const Duration(milliseconds: 20));
        return Run(
          [for (final r in server.requests) callOf(r)],
          server.requests,
          events,
          result,
          snapshots,
        );
      }

      test('a stop during the editor call leaves the message undelivered; the resume asks the '
          'editor', () async {
        final first = await talk(
          during: 'build',
          editor: (_, _, stop) {
            stop();
            return null;
          },
        );
        expect(first.result.stopped, isTrue);
        expect(editorsTold(first), 1);
        expect(delivered(first), isEmpty);
        expect(first.result.undelivered, [said]);
        final at = first.snapshots.last;
        expect(at.status, 'cancelled');
        expect(at.userUpdates, isNull);
        expect(at.orchestrator!['wave'], isNull, reason: 'the boundary was not passed');
        final again = await talk(from: at, say: first.result.undelivered!);
        expect(editorsTold(again), 1);
        expect(again.calls, ['editor', 'node:ship', 'synthesizer']);
        expect(delivered(again), ['step:$said']);
        expect(again.result.undelivered, isEmpty);
        // The call that failed with the stop decides nothing either (the run goes on from a write,
        // whose record a slow memory keeps: the closing snapshot is made after the call failed).
        var wrote = false;
        final start = await talk(
          during: 'build',
          graph: {
            ...build,
            'nodes': [
              {
                ...(build['nodes']! as List).first as Map,
                'tools': ['write_file'],
              },
              (build['nodes']! as List).last,
            ],
          },
          node: (_) {
            if (wrote) return const ScriptedReply(text: 'Built.');
            wrote = true;
            return const ScriptedReply(
              toolCalls: [(name: 'write_file', args: <String, Object?>{})],
            );
          },
        );
        final cut = await talk(
          from: start.snapshots.firstWhere((s) => s.orchestrator!['queued'] != null),
          memory: _SlowMemory(),
          editor: (_, _, stop) {
            stop();
            return null;
          },
        );
        expect(cut.result.actionRecord, isNotNull);
        expect(cut.result.undelivered, [said]);
        expect(cut.snapshots.last.orchestrator!['wave'], isNull);
        // Stopped as the editor's answer is charged: it is in hand, and not acted on.
        final late = await talk(
          during: 'build',
          onEvent: (e, stop) {
            if (e['type'] == 'usage' && e['phase'] == 'replan') stop();
          },
        );
        expect(late.result.stopped, isTrue);
        expect(delivered(late), isEmpty);
        expect(late.result.undelivered, [said]);
      });

      test('an edit that needs the consent - stopped there: undelivered; a no: decided', () async {
        Future<Run> ask(bool approved, [String? stopAt]) => talk(
          during: 'build',
          editor: (n, _, _) =>
              n == 1 ? ScriptedReply(text: jsonEncode(fixer(['write_file']))) : null,
          onEvent: (e, stop) {
            if (e['type'] == stopAt) stop();
          },
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (req, ctx) async =>
                approved ? const ToolApprovalDecision.allow() : const ToolApprovalDecision.deny(),
          ),
        );
        final no = await ask(false);
        expect(editorsTold(no), 1);
        expect(delivered(no), ['step:$said']);
        for (final stopAt in ['tool.approval-requested', 'tool.approval-resolved']) {
          final r = await ask(true, stopAt);
          expect(r.result.stopped, isTrue);
          expect(r.result.undelivered, [said], reason: stopAt);
          expect(delivered(r), isEmpty, reason: stopAt);
          expect(r.ofType('orchestrator.edit').length, 1, reason: 'nothing applied after the stop');
        }
      });

      test('a message sent while a node waits for the person reaches the editor after the '
          'answer', () async {
        final control = createRunControl();
        final server = await startLocalOpenAI((req) {
          final call = callOf(req);
          if (call == 'orchestrator') {
            return ScriptedReply(
              text: jsonEncode({
                ...build,
                'nodes': [
                  for (final n in build['nodes']! as List)
                    {
                      ...n as Map,
                      'tools': ['write_file'],
                    },
                ],
              }),
            );
          }
          if (call == 'editor') return ScriptedReply(text: jsonEncode(keep));
          return call == 'node:build' && toolResults(req).isEmpty
              ? const ScriptedReply(toolCalls: [(name: 'write_file', args: <String, Object?>{})])
              : const ScriptedReply(text: 'Done.');
        });
        servers.add(server);
        final agent = await createAgent(
          config(
            server,
            toolApproval: ToolApprovalConfig(
              mode: ToolApprovalMode.askWrites,
              onRequest: (req, ctx) async {
                control.send(said);
                await Future<void>.delayed(const Duration(milliseconds: 5));
                return const ToolApprovalDecision.allow();
              },
            ),
          ),
        );
        final result = await agent.run('Build it.', RunOptions(control: control));
        expect(editorsTold(Run([], server.requests, [], result, [])), 1);
        expect(result.undelivered, isEmpty);
      });

      const down = ScriptedReply(status: 400);

      test('an editor that fails decided nothing - the next boundary asks again', () async {
        final r = await talk(during: 'build', editor: (n, _, _) => n == 1 ? down : null);
        expect(r.ofType('error').where((e) => e['phase'] == 'replan').length, 1);
        expect(editorsTold(r), 2);
        expect(r.calls.sublist(r.calls.length - 4), [
          'editor',
          'node:ship',
          'editor',
          'synthesizer',
        ]);
        expect(delivered(r), ['step:$said']);
        // The graph went on past the first boundary: a resume replays it and asks at the second.
        final at = r.snapshots.firstWhere((s) => visitsOf(s) == 2);
        expect(at.userUpdates, [(text: said, reconciled: false)]);
        final again = await talk(from: at);
        expect(again.calls, ['editor', 'synthesizer']);
        expect(editorsTold(again), 1);
        expect(_users(again.requests.first), contains('ship done.'));
      });

      test('an editor that fails at the last wave - the answer knows the message, or it is '
          'undelivered', () async {
        final told = await talk(during: 'ship', editor: (_, _, _) => down);
        expect(delivered(told), ['final:$said']);
        expect(_users(told.requests.firstWhere((q) => callOf(q) == 'synthesizer')), contains(said));
        final alone = await talk(during: 'ship', editor: (_, _, _) => down, synthesize: false);
        expect(delivered(alone), isEmpty);
        expect(alone.result.undelivered, [said]);
      });

      test('nobody to ask (reviseOn, maxEdits) - kept for the answer, else undelivered', () async {
        for (final o in const [
          OrchestratorConfig(reviseOn: ['failure']),
          OrchestratorConfig(maxEdits: 0),
        ]) {
          final told = await talk(during: 'build', orchestrator: o);
          expect(told.calls, isNot(contains('editor')));
          expect(delivered(told), ['final:$said']);
          final alone = await talk(during: 'build', orchestrator: o, synthesize: false);
          expect(delivered(alone), isEmpty);
          expect(alone.result.undelivered, [said]);
          expect(alone.snapshots.last.orchestrator!['wave'], 2);
        }
        // Asked for another reason, without the message: it is not weighed.
        final other = await talk(
          during: 'build',
          orchestrator: const OrchestratorConfig(reviseOn: ['wave']),
        );
        expect(editorsTold(other), 0);
        expect(other.calls.where((c) => c == 'editor').length, 2);
        expect(delivered(other), ['final:$said']);
      });

      test('delivered only once the decision is on record and the snapshot is written', () async {
        for (final (answer, revisions) in [
          (keep, 0),
          ({'mode': 'finish', 'reason': 'enough'}, 1),
          ({'mode': 'edit', 'reason': 'nothing in it', 'ops': <Object?>[]}, 0),
          (fixer(), 1),
        ]) {
          final order = <String>[];
          final r = await talk(
            during: 'build',
            editor: (_, _, _) => ScriptedReply(text: jsonEncode(answer)),
            onWrite: (s, events, _, _) async {
              if (!decided(s)) return;
              await Future<void>.delayed(const Duration(milliseconds: 5));
              final told = events.where((e) => e['type'] == 'message.delivered').length;
              final graph = s.orchestrator!;
              order.add(
                'write ${visitsOf(s)} wave ${graph['wave']}, '
                '${(graph['revisions']! as List).length} revisions, '
                '${s.userUpdates!.single}: $told',
              );
            },
          );
          expect(
            order.first,
            'write 1 wave 1, $revisions revisions, (reconciled: true, text: $said): 0',
          );
          expect(delivered(r), ['step:$said'], reason: '${answer['reason']}');
          expect(r.result.undelivered, isEmpty);
        }
      });

      test('a stop during that write - the decision stands, the message is delivered before the '
          'end', () async {
        final r = await talk(
          during: 'build',
          onWrite: (s, _, stop, _) async {
            if (!decided(s)) return;
            stop();
            await Future<void>.delayed(const Duration(milliseconds: 20));
          },
        );
        expect(r.result.stopped, isTrue);
        expect(r.result.undelivered, isEmpty);
        final types = [for (final e in r.events) e['type']];
        expect(types, contains('message.delivered'));
        expect(types.indexOf('message.delivered'), lessThan(types.indexOf('stopped')));
        expect(r.snapshots.last.orchestrator!['wave'], 1);
      });

      test('a decided wave is not asked again on resume', () async {
        final first = await talk(during: 'build');
        expect(editorsTold(first), 1);
        final at = first.snapshots.firstWhere(decided);
        expect(visitsOf(at), 1);
        final again = await talk(from: at);
        expect(again.calls, ['node:ship', 'synthesizer']);
        expect(delivered(again), isEmpty);
        expect(_users(again.requests.last), contains(said), reason: 'the answer still knows it');
      });

      test('one sent while the editor thinks waits for the next boundary', () async {
        final r = await talk(
          during: 'build',
          editor: (n, control, _) {
            if (n == 1) control.send('and round');
            return null;
          },
        );
        expect(editorsTold(r), 1);
        expect(editorsTold(r, 'and round'), 1);
        expect(delivered(r), ['step:$said', 'step:and round']);
      });

      test('a stop does not wait for a write of the snapshot that hangs', () async {
        for (final steerNodes in [false, true]) {
          final r = await talk(
            during: 'build',
            editor: (_, _, _) => ScriptedReply(text: jsonEncode(fixer())),
            orchestrator: OrchestratorConfig(steerNodes: steerNodes),
            onWrite: (s, _, stop, _) async {
              if ((s.orchestrator!['revisions'] as List? ?? const []).isEmpty) return;
              Timer(const Duration(milliseconds: 5), stop);
              await Completer<void>().future;
            },
          );
          expect(r.result.stopped, isTrue);
          expect(delivered(r), ['step:$said']);
          expect(r.result.undelivered, isEmpty);
          final last = r.snapshots.last;
          expect(last.status, 'cancelled');
          expect(last.orchestrator!['wave'], 1);
          expect(last.userUpdates!.length, 1);
          expect((last.orchestrator!['versions']! as List).length, 1);
        }
      });

      test('a hook that stops the run and waits for its end does not hang it', () async {
        final r = await talk(
          during: 'build',
          onWrite: (s, _, stop, ended) async {
            if (!decided(s)) return;
            stop();
            await ended;
          },
        );
        expect(r.result.stopped, isTrue);
        expect(delivered(r), ['step:$said']);
      });

      test(
        'a stop as the edit is applied - delivered, then the graph ends, then the run',
        () async {
          final r = await talk(
            during: 'build',
            editor: (_, _, _) => ScriptedReply(text: jsonEncode(fixer())),
            onEvent: (e, stop) {
              if (e['type'] == 'orchestrator.edit' && e['status'] == 'applied') stop();
            },
          );
          const last = ['orchestrator.edit', 'message.delivered', 'pipeline.finished', 'stopped'];
          expect([
            for (final e in r.events)
              if (last.contains(e['type'])) e['type'],
          ], last);
        },
      );

      test('steerNodes takes the message before the editor is asked', () async {
        var told = 0;
        final seen = <int>[];
        final r = await talk(
          during: 'build',
          orchestrator: const OrchestratorConfig(steerNodes: true),
          onEvent: (e, _) {
            if (e['type'] == 'message.delivered') told += 1;
          },
          editor: (_, _, stop) {
            seen.add(told);
            stop();
            return null;
          },
        );
        expect(seen, [1]);
        expect(r.result.stopped, isTrue);
        expect(r.result.undelivered, isEmpty);
        expect(r.snapshots.last.orchestrator!['wave'], 1, reason: 'passed as it came');
        expect(r.snapshots.last.userUpdates, [(text: said, reconciled: false)]);
        for (final s in r.snapshots) {
          expect(s.orchestrator!['queued'], isNull);
        }
      });

      const ids = ['a', 'b', 'c', 'd', 'e'];
      final five = {
        'thought': 'One after the other.',
        'entry': 'a',
        'nodes': [
          for (final id in ids) {'id': id, 'role': id, 'instructions': 'Do $id.'},
        ],
        'edges': [
          for (var i = 1; i < ids.length; i += 1) {'from': ids[i - 1], 'to': ids[i]},
        ],
      };

      test('one not decided survives a crash - a checkpoint keeps it queued', () async {
        for (final (o, fails) in const [
          (OrchestratorConfig(maxEdits: 0), false),
          (OrchestratorConfig(reviseOn: ['failure']), false),
          (OrchestratorConfig(), true),
        ]) {
          Future<Run> go({RunSnapshot? from, Object? synthesize}) => talk(
            graph: five,
            during: from == null ? 'a' : null,
            from: from,
            alone: from != null,
            orchestrator: o,
            synthesize: synthesize,
            editor: (_, _, _) => fails ? down : null,
          );
          final first = await go();
          final at = first.snapshots.firstWhere((s) => visitsOf(s) == 4);
          expect(at.userUpdates, [(text: said, reconciled: false)]);
          expect(at.orchestrator!['queued'], [<String, Object?>{}]);
          // Not in the closing one: the run gave it to the answer.
          expect(first.snapshots.last.orchestrator!['queued'], isNull);
          final again = await go(from: at);
          expect(texts(again, 'message.queued'), [said]);
          expect(delivered(again), ['final:$said']);
          expect(_users(again.requests.last).split(said).length, 2, reason: 'known, once');
          expect([for (final u in again.snapshots.last.userUpdates!) u.text], [said]);
          final mute = await go(from: at, synthesize: false);
          expect(mute.result.undelivered, [said]);
        }
      });

      test(
        'one restored from a checkpoint is asked about once, before what is sent since',
        () async {
          const context = {'path': '/orders/42'};
          final first = await talk(during: 'build', context: context);
          final at = first.snapshots.firstWhere((s) => s.orchestrator!['queued'] != null);
          expect(visitsOf(at), 1);
          expect(at.orchestrator!['queued'], [
            {'context': context},
          ]);
          final again = await talk(from: at, say: ['and round']);
          expect(again.calls, ['editor', 'node:ship', 'synthesizer']);
          expect(
            _users(again.requests.first),
            matches(RegExp('make it blue.*and round', dotAll: true)),
          );
          expect(delivered(again), ['step:$said', 'step:and round']);
          expect(
            [for (final e in again.ofType('page.context')) e['keys']],
            [
              ['path'],
            ],
          );
          final then = again.snapshots.firstWhere(decided);
          expect(then.orchestrator!['queued'], isNull);
          expect(then.userUpdates, [
            (text: said, reconciled: true),
            (text: 'and round', reconciled: true),
          ]);
          // From the checkpoint of the decision on, it is never asked about again.
          final third = await talk(from: then);
          expect(third.calls, ['node:ship', 'synthesizer']);
          expect(delivered(third), isEmpty);
        },
      );

      test(
        'a checkpoint with a decided one and a queued one - only the queued one is asked about',
        () async {
          final first = await talk(
            graph: five,
            during: 'a',
            editor: (n, control, _) {
              if (n == 1) control.send('and round');
              return null;
            },
          );
          final at = first.snapshots.firstWhere(decided);
          expect(at.userUpdates, [
            (text: said, reconciled: true),
            (text: 'and round', reconciled: false),
          ]);
          expect(at.orchestrator!['queued'], [<String, Object?>{}]);
          final again = await talk(from: at, alone: true);
          expect(texts(again, 'message.queued'), ['and round']);
          expect(editorsTold(again), 0);
          expect(editorsTold(again, 'and round'), 1);
          expect(delivered(again), ['step:and round']);
          expect(again.snapshots.last.userUpdates, [
            (text: said, reconciled: true),
            (text: 'and round', reconciled: true),
          ]);
        },
      );

      test('the page context of a queued one is cleaned before it is saved', () async {
        final r = await talk(
          during: 'build',
          context: {'path': '/orders/42', 'card': '4242'},
          pageContext: const PageContextConfig(exclude: ['card']),
        );
        final at = r.snapshots.firstWhere((s) => s.orchestrator!['queued'] != null);
        expect(at.orchestrator!['queued'], [
          {
            'context': {'path': '/orders/42'},
          },
        ]);
        expect(jsonEncode([for (final s in r.snapshots) s.toJson()]), isNot(contains('4242')));
      });

      test('one from another tab is still from there after a resume', () async {
        final first = await talk(graph: five, during: 'a');
        final at = first.snapshots.firstWhere((s) => s.orchestrator!['queued'] != null);
        const queued = [
          {'origin': 'another-tab'},
        ];
        final json = at.toJson();
        final from = RunSnapshot.fromJson({
          ...json,
          'orchestrator': {...json['orchestrator']! as Map<String, Object?>, 'queued': queued},
        });
        // No edits: it stays queued, so the resumed run's own checkpoints keep it too.
        final again = await talk(from: from, orchestrator: const OrchestratorConfig(maxEdits: 0));
        expect(again.ofType('message.queued').first['origin'], 'another-tab');
        expect(again.ofType('message.delivered').first['origin'], 'another-tab');
        final last = again.snapshots.lastWhere((s) => s.status == 'executing');
        expect(visitsOf(last), 5);
        expect(last.orchestrator!['queued'], queued);
      });

      test('with steerNodes a failing editor is asked at every wave with a message', () async {
        final r = await talk(
          graph: five,
          during: 'a',
          orchestrator: const OrchestratorConfig(steerNodes: true),
          editor: (n, control, _) {
            if (n < 4) control.send('more $n');
            return down;
          },
        );
        expect(r.calls.where((c) => c == 'editor').length, 4);
      });

      test(
        'an editor that is down is asked twice, not at every wave; a success counts anew',
        () async {
          final r = await talk(graph: five, during: 'a', editor: (_, _, _) => down);
          expect(editorsTold(r), 2);
          expect(r.ofType('error').where((e) => e['phase'] == 'replan').length, 2);
          expect(delivered(r), ['final:$said']);
          final up = await talk(
            graph: five,
            during: 'a',
            editor: (n, control, _) {
              if (n == 2) control.send('and round');
              return n.isOdd ? down : null;
            },
          );
          expect(delivered(up), ['step:$said', 'step:and round']);
          expect(up.calls.where((c) => c == 'editor').length, 4);
          // A call made for another reason takes the message with it.
          final wave = await talk(
            graph: five,
            during: 'a',
            orchestrator: const OrchestratorConfig(reviseOn: ['message', 'wave']),
            editor: (n, _, _) => n < 3 ? down : null,
          );
          final asked = wave.requests.where((q) => callOf(q) == 'editor').take(3);
          expect(asked.map(_users), everyElement(contains('the person wrote: $said')));
          expect(delivered(wave), ['step:$said']);
        },
      );

      test('"no edits left" is said once a run', () async {
        final said = <String>[];
        await talk(
          graph: five,
          during: 'a',
          orchestrator: const OrchestratorConfig(maxEdits: 0),
          logger: (_, message) => said.add(message),
        );
        expect(said.where((w) => w.contains('no edits left')).length, 1);
      });

      test('several at once are all weighed, all delivered', () async {
        final r = await talk(during: 'build', say: ['and round']);
        expect(r.calls.where((c) => c == 'editor').length, 1);
        expect(editorsTold(r), 1);
        expect(editorsTold(r, 'and round'), 1);
        expect(delivered(r), ['step:and round', 'step:$said']);
      });

      test('a message beside a failed node is weighed with it', () async {
        final r = await talk(
          during: 'build',
          node: (id) =>
              ScriptedReply(text: id == 'build' ? '[BLOCKER] the builder is down' : 'Done.'),
          editor: (_, _, _) => ScriptedReply(text: jsonEncode(fixer())),
        );
        expect([for (final e in r.ofType('orchestrator.edit')) e['trigger']], ['failure']);
        expect(editorsTold(r), 1);
        expect(delivered(r), ['step:$said']);
        // Kept, or an edit that was refused: no revision is recorded, the message is decided all the
        // same.
        for (final answer in [
          keep,
          {'mode': 'edit', 'reason': 'nothing', 'ops': <Object?>[]},
        ]) {
          final kept = await talk(
            during: 'build',
            node: (id) =>
                ScriptedReply(text: id == 'build' ? '[BLOCKER] the builder is down' : 'Done.'),
            editor: (_, _, _) => ScriptedReply(text: jsonEncode(answer)),
          );
          expect(editorsTold(kept), 1);
          expect(delivered(kept), ['step:$said']);
        }
      });

      test('a decided one brings its page context and is kept in the memory', () async {
        final memory = MemoryStore();
        final r = await talk(during: 'build', context: {'path': '/orders/42'}, memory: memory);
        expect(r.snapshots.firstWhere(decided).pageContext!.entries, [('path', '/orders/42')]);
        expect(_users(r.requests.last), contains('orders/42'));
        final kept = [
          for (final m in await memory.load('default'))
            if (m.role == 'user') m.content,
        ];
        expect(kept.length, 2);
        expect(kept.last, contains(said));
      });

      test('without a persistence the message is delivered all the same', () async {
        expect(delivered(await talk(during: 'build', persist: false)), ['step:$said']);
      });

      test('a task stopped before the editor decides shows the message as undelivered', () async {
        late void Function() stop;
        late bool Function() say;
        final server = await startLocalOpenAI((req) {
          final call = callOf(req);
          if (call == 'orchestrator') return ScriptedReply(text: jsonEncode(build));
          if (call == 'node:build') expect(say(), isTrue);
          if (call == 'editor') stop();
          return ScriptedReply(text: jsonEncode(keep));
        });
        servers.add(server);
        final agent = await createAgent(config(server));
        final board = createTaskBoard(agent: () => agent);
        final id = board.start('Build it.', title: 'Build').id;
        say = () => board.send(id, said);
        stop = () => board.stop(id);
        final done = await board.wait(id);
        expect(done!.state, TaskState.stopped);
        expect(done.undelivered, 1);
        expect(board.outcome(id)!.undelivered, [said]);
        expect(board.send(id, 'too late'), isFalse);
      });
    });
  });

  group('a critic loop', () {
    const criticGraph = {
      'thought': 'Collect, pick, score, criticise, assemble.',
      'entry': 'collect',
      'nodes': [
        {'id': 'collect', 'role': 'Collects', 'instructions': 'Collect the top languages.'},
        {'id': 'pick', 'role': 'Picks the top 3', 'instructions': 'Pick three.'},
        {'id': 'criteria', 'role': 'Chooses criteria', 'instructions': 'Choose the criteria.'},
        {'id': 'score', 'role': 'Scores the languages', 'instructions': 'Score them.'},
        {
          'id': 'critic',
          'role': 'Reviews the scores',
          'instructions': 'Approve or revise.',
          'kind': 'review',
          'routes': [
            {'label': 'approve'},
            {'label': 'revise'},
          ],
        },
        {'id': 'assemble', 'role': 'Builds the HTML table', 'instructions': 'Build the table.'},
      ],
      'edges': [
        {'from': 'collect', 'to': 'pick'},
        {'from': 'collect', 'to': 'criteria'},
        {'from': 'pick', 'to': 'score'},
        {'from': 'criteria', 'to': 'score'},
        {'from': 'score', 'to': 'critic'},
        {'from': 'critic', 'to': 'score', 'when': 'route', 'label': 'revise'},
        {'from': 'critic', 'to': 'assemble', 'when': 'route', 'label': 'approve'},
      ],
    };
    final table = [
      for (var i = 0; i < 12; i += 1) '| criterion ${i + 1} | Go 9 | Java 8 | Python 7 |',
    ].join('\n');
    Script criticLoop(String scoreLast) {
      var scores = 0;
      return (req) {
        final call = callOf(req);
        if (call == 'orchestrator') return ScriptedReply(text: jsonEncode(criticGraph));
        if (call == 'editor') {
          return ScriptedReply(text: jsonEncode({'mode': 'keep', 'reason': 'fine'}));
        }
        if (call == 'route') {
          return ScriptedReply(text: jsonEncode({'route': 'revise', 'reason': 'not yet'}));
        }
        if (call == 'node:score') {
          scores += 1;
          return ScriptedReply(text: scores < 3 ? '**Scores $scores**\n$table' : scoreLast);
        }
        if (call == 'node:critic') {
          return const ScriptedReply(text: 'Verdict: revise - cite the sources.');
        }
        if (call == 'node:assemble') {
          return const ScriptedReply(text: '<table>the approved scores</table>');
        }
        if (call == 'replanner') {
          return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'blocked'}));
        }
        if (call.startsWith('node:')) return ScriptedReply(text: '${call.substring(5)} done.');
        if (call == 'synthesizer') return const ScriptedReply(text: 'The synthesized answer.');
        return const ScriptedReply(text: 'ok');
      };
    }

    test('it ends in the builder - the last pass is held to "approve"', () async {
      final r = await run(criticLoop('**Итоговая оценка**\n$table\n[BLOCKER] no sources to cite'));
      final finished = r.ofType('pipeline.node.finished');
      expect(
        [
          for (final e in finished)
            '${e['nodeId']}#${e['visit']}${e['route'] != null ? '→${e['route']}' : ''}',
        ],
        [
          'collect#1',
          'pick#1',
          'criteria#1',
          'score#1',
          'critic#1→revise',
          'score#2',
          'critic#2→revise',
          'score#3',
          'critic#3→approve',
          'assemble#1',
        ],
      );
      // Score's third visit said [BLOCKER] after a whole table: a partial answer, not a failure.
      expect(finished.any((e) => e['failed'] != null), isFalse);
      final score3 = finished.firstWhere((e) => e['nodeId'] == 'score' && e['visit'] == 3);
      expect(score3['text'], contains('could not do all of its job'));
      expect(score3['text'], contains('Итоговая оценка'));
      final critic3 = finished.firstWhere((e) => e['nodeId'] == 'critic' && e['visit'] == 3);
      expect(critic3['reason'], contains("cannot be taken - this was the reviewer's last visit"));
      expect(_users(r.requests[r.calls.indexOf('node:critic')]), contains('Open (not fixed in'));
      expect(r.ofType('pipeline.node.failed'), isEmpty);
      expect(r.ofType('pipeline.finished').first['stoppedBy'], isNull);
    });

    test('a graph that fails says which node, why, and what never ran', () async {
      final r = await run(criticLoop('[BLOCKER] the data is gone'));
      final failed = r.ofType('pipeline.node.failed');
      expect([for (final e in failed) '${e['nodeId']}#${e['visit']}'], ['score#3']);
      expect(failed.first['error'], contains('the node could not do its job: the data is gone'));
      final synth = _users(r.requests[r.calls.lastIndexOf('synthesizer')]);
      expect(synth, contains('THE GRAPH DID NOT FINISH'));
      expect(synth, contains('Node "Scores the languages" (score) failed on its visit 3'));
      expect(
        synth,
        contains('Never run, so nothing they make was made: "Builds the HTML table" (assemble)'),
      );
    });
  });

  test("a node's skills: the catalogue names the run's skills, a node loads the ones it names - "
      'the host\'s and a lesson the run holds', () async {
    final graph = {
      'thought': 'Write it in the house style.',
      'entry': 'write',
      'nodes': [
        {
          'id': 'write',
          'role': 'Writes',
          'instructions': 'Write it.',
          'skills': ['house-style', 'deploy-notes', 'no-such-skill'],
        },
      ],
      'edges': <Object?>[],
    };
    final base = script(graph);
    final server = await startLocalOpenAI((req) {
      if (callOf(req) == 'node:write' && toolResults(req).isEmpty) {
        // The node's first call loads both skills.
        return const ScriptedReply(
          toolCalls: [
            (name: 'load_skill', args: {'name': 'house-style'}),
            (name: 'load_skill', args: {'name': 'deploy-notes'}),
          ],
        );
      }
      return base(req);
    });
    servers.add(server);
    final lessons = MemorySkillStore()
      ..save(Skill(name: 'deploy-notes', description: 'How we deploy', content: 'LESSON-BODY'));
    final agent = await createAgent(
      AgentConfig(
        model: ProviderModelSpec(
          providerType: 'openai-compatible',
          baseURL: server.baseURL,
          model: 'scripted',
          apiKey: 'not-a-real-key',
        ),
        toolMode: 'native',
        tools: tools(),
        mode: 'orchestrator',
        skills: [Skill(name: 'house-style', description: 'The house style', content: 'HOST-BODY')],
        learning: LearningConfig(store: lessons),
        logLevel: 'silent',
      ),
    );
    final events = <Map<String, Object?>>[];
    await agent.run('Write a note.', RunOptions(onEvent: (e) => events.add(e.toJson())));
    final calls = [for (final r in server.requests) callOf(r)];
    // The graph's planner is told the run's skills, the lesson among them.
    final planner = systemOf(server.requests[calls.indexOf('orchestrator')]);
    expect(planner, contains('- house-style: The house style'));
    expect(planner, contains('- deploy-notes: How we deploy'));
    // Known names kept, an unknown one dropped.
    final drawn = events.firstWhere((e) => e['type'] == 'orchestrator.graph')['graph']! as Map;
    expect(((drawn['nodes']! as List).single as Map)['skills'], ['house-style', 'deploy-notes']);
    // The node is told to load them, has load_skill, and loading gives it their text.
    final node = [
      for (final r in server.requests)
        if (callOf(r) == 'node:write') r,
    ];
    expect(
      _users(node.first),
      contains('Load these skills before you start (load_skill): house-style, deploy-notes.'),
    );
    expect(toolNames(node.first), contains('load_skill'));
    final results = toolResults(node.last).join('\n');
    expect(results, contains('HOST-BODY'));
    expect(results, contains('LESSON-BODY'));
    // The node never writes lessons of its own.
    expect(toolNames(node.first), isNot(contains('save_skill')));
  });

  test('a stored snapshot with an unreadable orchestrator part is refused', () {
    final good = {
      'runId': 'r1',
      'startedAt': 1,
      'status': 'executing',
      'goal': 'g',
      'sessionId': 's',
      'plan': {'thought': '', 'steps': <Object?>[]},
      'remaining': <Object?>[],
      'trace': <Object?>[],
    };
    expect(
      () => RunSnapshot.fromJson({
        ...good,
        'orchestrator': {'graph': 'x'},
      }),
      throwsFormatException,
    );
    expect(
      () => RunSnapshot.fromJson({
        ...good,
        'orchestrator': {
          'graph': <String, Object?>{},
          'definition': <String, Object?>{},
          'visits': [
            {'nodeId': 1},
          ],
        },
      }),
      throwsFormatException,
    );
    final ok = RunSnapshot.fromJson({
      ...good,
      'orchestrator': {
        'graph': <String, Object?>{},
        'definition': <String, Object?>{},
        'visits': <Object?>[],
      },
    });
    expect(ok.orchestrator, isNotNull);
  });
}
