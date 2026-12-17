// The Orchestrator mode end to end (the port of agent-web's tests/orchestrator.test.ts): the graph
// planner ("You are the Orchestrator"), each node's agent (an executor call that names its node),
// the route calls ("You are the Router"), the graph editor ("You are the Graph Editor") and the
// answering stage, over the scripted endpoint. The log of requests says which calls ran.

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
    logLevel: 'silent',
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
