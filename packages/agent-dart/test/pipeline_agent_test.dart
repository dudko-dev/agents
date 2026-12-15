// createPipeline with agents: a node run by createAgent over the scripted endpoint, the route
// call (the decision model first, then the planner model's structured answer), the host's check
// after a node answered, the pause before a visit with its note, and nodeResolver's registries.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

void main() {
  late LocalOpenAI server;
  tearDown(() => server.close());

  AgentConfig base() => AgentConfig(
    model: ProviderModelSpec(
      providerType: 'openai-compatible',
      baseURL: server.baseURL,
      model: 'scripted',
      apiKey: 'not-a-real-key',
    ),
    planning: false,
    synthesize: false,
    logLevel: 'silent',
  );

  final review = {
    'version': 1,
    'entry': 'writer',
    'nodes': [
      {'id': 'writer', 'name': 'Writer', 'instructions': 'You write the text.'},
      {
        'id': 'critic',
        'name': 'Critic',
        'instructions': 'You review the text.',
        'routes': [
          {'label': 'approved', 'description': 'The text is right'},
          {'label': 'changes', 'description': 'It needs work'},
        ],
      },
      {'id': 'publish'},
    ],
    'edges': [
      {'from': 'writer', 'to': 'critic'},
      {
        'from': 'critic',
        'to': 'writer',
        'when': {'kind': 'route', 'label': 'changes'},
      },
      {
        'from': 'critic',
        'to': 'publish',
        'when': {'kind': 'route', 'label': 'approved'},
      },
    ],
  };

  test('a review loop: the route call decides, the loop goes back, then on', () async {
    var reviews = 0;
    server = await startLocalOpenAI((req) {
      final system = systemOf(req);
      if (system.contains('You are the Router')) {
        reviews += 1;
        return ScriptedReply(
          text: jsonEncode({
            'route': reviews == 1 ? 'changes' : 'approved',
            'reason': reviews == 1 ? 'too short' : 'good now',
          }),
        );
      }
      if (system.contains('You write the text.')) return const ScriptedReply(text: 'A draft.');
      if (system.contains('You review the text.')) return const ScriptedReply(text: 'Verdict.');
      return const ScriptedReply(text: 'Published.');
    });
    final pipeline = createPipeline(review, resolveNode: (_) => base());
    final events = <Map<String, Object?>>[];
    final r = await pipeline.run(input: 'Write a poem', onEvent: events.add);
    expect(r.text, 'Published.');
    expect(
      [
        for (final t in r.trace)
          if (t['type'] == 'node')
            '${t['nodeId']}#${t['visit']}${t['route'] != null ? ':${t['route']}' : ''}',
      ],
      ['writer#1', 'critic#1:changes', 'writer#2', 'critic#2:approved', 'publish#1'],
    );
    expect(r.outputs['critic']!.first['reason'], 'too short');
    // The node agents' own events come through with nodeId and visit.
    final nested = events.where((e) => e['type'] == 'final' && e['nodeId'] == 'critic').toList();
    expect([for (final e in nested) e['visit']], [1, 2]);
    // The second writer visit read the critic's answer and knows it is visit 2.
    final writer2 = server.requests
        .where((q) => systemOf(q).contains('You write the text.'))
        .elementAt(1);
    expect(userOf(writer2), contains('Output of "Critic":\nVerdict.'));
    expect(userOf(writer2), contains('(This is visit 2 of this step, of at most 3.)'));
    expect(r.usage['totalTokens'], greaterThan(0));
  });

  test("the node's thinking reaches its route call (the replanner stage)", () async {
    server = await startLocalOpenAI((req) {
      if (systemOf(req).contains('You are the Router')) {
        return ScriptedReply(text: jsonEncode({'route': 'approved'}));
      }
      return const ScriptedReply(text: 'ok');
    });
    Future<Object?> effortOf(AgentConfig config) async {
      server.requests.clear();
      await createPipeline(review, resolveNode: (_) => config).run(input: 'x');
      final route = server.requests.firstWhere((q) => systemOf(q).contains('You are the Router'));
      return route.containsKey('reasoning_effort') ? route['reasoning_effort'] : 'absent';
    }

    expect(await effortOf(base().copyWith(thinking: 'low')), 'low');
    expect(await effortOf(base()), 'absent');
    // A stage entry for the replanner wins over the top level, as for every stage.
    expect(
      await effortOf(base().copyWith(thinking: 'high', stageThinking: {'replanner': 'minimal'})),
      'minimal',
    );
  });

  test("the node's decision model decides the route when it is confident", () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(text: 'ok'));
    final asked = <DecisionQuestion>[];
    final pipeline = createPipeline(
      review,
      resolveNode: (_) => base().copyWith(
        decisionModel: FunctionDecisionModel((q, _) {
          asked.add(q);
          return const DecisionAnswer(choice: 'approved', confidence: 0.95);
        }),
      ),
    );
    final events = <Map<String, Object?>>[];
    final r = await pipeline.run(input: 'x', onEvent: events.add);
    expect(r.outputs['critic']!.single['route'], 'approved');
    expect(asked.single.id, 'route');
    expect(server.requests.where((q) => systemOf(q).contains('You are the Router')), isEmpty);
    final decision = events.firstWhere((e) => e['type'] == 'decision');
    expect(decision['point'], 'route');
    expect(decision['nodeId'], 'critic');
  });

  test('checkNode: the agent asked again with the problems, then the note under it', () async {
    var writes = 0;
    server = await startLocalOpenAI((req) {
      writes += 1;
      return ScriptedReply(text: 'answer $writes');
    });
    final checked = <int>[];
    final pipeline = createPipeline(
      {
        'version': 1,
        'entry': 'a',
        'nodes': [
          {'id': 'a'},
        ],
        'edges': <Object?>[],
      },
      resolveNode: (_) => base(),
      checkRetries: 1,
      checkNode: (node, answer, _) {
        checked.add(answer.attempt);
        return ['index.html is not in the workspace'];
      },
    );
    final events = <Map<String, Object?>>[];
    final r = await pipeline.run(input: 'Make a site', onEvent: events.add);
    expect(checked, [1, 2]);
    expect(
      userOf(server.requests[1]),
      contains('Your previous answer to this step was CHECKED, and the work is not done'),
    );
    expect(r.text, contains('[Checked after this step - NOT done, whatever is said above:'));
    final checks = events.where((e) => e['type'] == 'pipeline.node.checked').toList();
    expect([for (final c in checks) c['retrying']], [true, false]);
  });

  test('beforeNode: each visit waits for it, its note goes under the request', () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(text: 'done'));
    final seen = <String>[];
    final pipeline = createPipeline({
      'version': 1,
      'entry': 'a',
      'nodes': [
        {'id': 'a'},
        {'id': 'b'},
      ],
      'edges': [
        {'from': 'a', 'to': 'b'},
      ],
    }, resolveNode: (_) => base());
    await pipeline.run(
      input: 'Go',
      beforeNode: (visit, _) {
        seen.add('${visit.nodeId}#${visit.visit}');
        return visit.nodeId == 'b' ? 'use British spelling' : null;
      },
    );
    expect(seen, ['a#1', 'b#1']);
    expect(
      userOf(server.requests.last),
      contains('A note from the person running the pipeline, for this step:\nuse British spelling'),
    );
  });

  test('nodeResolver: registered names only; a node keeps its own session', () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(text: 'x'));
    final resolve = nodeResolver(
      base: base().copyWith(memory: MemoryStore(), sessionId: 's'),
      tools: {
        'search': {'lookup': defineTool(description: 'Look up.', execute: (_, _) => 'y')},
      },
    );
    final config = await resolve({
      'id': 'n1',
      'tools': ['search'],
    });
    expect(config.tools!.keys, ['lookup']);
    expect(config.sessionId, 's:n1');
    expect(
      () => resolve({
        'id': 'n2',
        'tools': ['shell'],
      }),
      throwsA(predicate((e) => '$e'.contains('unknown tool group "shell"'))),
    );
    expect(
      () => resolve({'id': 'n3', 'model': 'gpt-x'}),
      throwsA(predicate((e) => '$e'.contains('unknown model "gpt-x"'))),
    );
  });

  test(
    'nodeResolver: a node\'s skills come from the registry, replacing a base skill by name',
    () async {
      Skill skill(String name, String content) =>
          Skill(name: name, description: 'About $name.', content: content);
      server = await startLocalOpenAI((req) => const ScriptedReply(text: 'x'));
      final resolve = nodeResolver(
        base: base().copyWith(skills: [skill('style', 'old'), skill('tone', 'kept')]),
        skills: {'style': skill('style', 'new'), 'legal': skill('legal', 'l')},
      );
      final config = await resolve({
        'id': 'n1',
        'skills': ['style', 'legal'],
      });
      expect(
        [for (final s in config.skills!) '${s.name}=${s.content}'],
        ['tone=kept', 'style=new', 'legal=l'],
      );
      // A node that names none keeps the base's list as it is.
      expect((await resolve({'id': 'n2'})).skills!.map((s) => s.content), ['old', 'kept']);
      expect(
        () => resolve({
          'id': 'n3',
          'skills': ['secret'],
        }),
        throwsA(
          predicate((e) => '$e'.contains('unknown skill "secret" (registered: style, legal)')),
        ),
      );
    },
  );

  test('a node that fails fails the run with a PipelineNodeError', () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(text: 'x'));
    final pipeline = createPipeline({
      'version': 1,
      'entry': 'a',
      'nodes': [
        {'id': 'a'},
      ],
      'edges': <Object?>[],
    }, resolveNode: (_) => throw StateError('no key for this node'));
    await expectLater(
      pipeline.run(input: 'x'),
      throwsA(
        isA<PipelineNodeError>()
            .having((e) => e.nodeId, 'nodeId', 'a')
            .having((e) => e.message, 'message', contains('no key for this node')),
      ),
    );
    expect(() => createPipeline({'version': 1}, resolveNode: (_) => base()), throwsA(anything));
  });
}
