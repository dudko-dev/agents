// A thinking model on a server whose own limit is small (some answer 256 tokens when asked for no
// limit) and that returns its reasoning as text, with no count of reasoning tokens: the stage's
// cap under `limits.whenThinking`, the call made again, and the step that was cut off before it
// wrote a word (the web core's `budgets.test.ts` / `direct-answer.test.ts`). Over real sockets.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

ProviderModelSpec spec(LocalOpenAI s) => ProviderModelSpec(
  providerType: 'openai-compatible',
  baseURL: s.baseURL,
  model: 'scripted',
  apiKey: 'not-a-real-key',
);

String plan(List<String> steps) => jsonEncode({
  'thought': 'ok',
  'steps': [
    for (final s in steps) {'description': s},
  ],
});

AgentTool lookupTool() => defineTool(
  description: 'Look something up.',
  readOnly: true,
  inputSchema: const {'type': 'object', 'properties': <String, Object?>{}},
  execute: (input, _) => 'sunny',
);

/// The cap a request carries (null: none was sent).
Object? capOf(Map<String, Object?> req) => req['max_tokens'];

const _model = ProviderModelSpec(providerType: 'openai-compatible', model: 'm');

const cutOffSilent = ScriptedReply(text: '', cutOff: true);

void main() {
  group('limits.whenThinking', () {
    test("'ceiling': a stage that thinks gets the stage's largest default cap", () {
      final base = AgentConfig(model: _model, thinking: 'high');
      // The default: nothing is sent, the provider's own limit applies.
      expect(stageOutputCap(base, 'planner', 4096).tokens, isNull);
      final own = base.copyWith(limits: const TokenLimits(whenThinking: 'ceiling'));
      expect(stageOutputCap(own, 'planner', 128000).tokens, 2000);
      expect(stageOutputCap(own, 'executor', 128000).tokens, 8192);
      expect(stageOutputCap(own, 'replanner', 128000).tokens, 1500);
      expect(stageOutputCap(own, 'synthesizer', 128000).tokens, 8192);
      // Never more than half the window: a server refuses a request that cannot fit.
      expect(stageOutputCap(own, 'planner', 8192).tokens, 2000);
      expect(stageOutputCap(own, 'executor', 8192).tokens, 4096);
      expect(stageOutputCap(own, 'replanner', 2048).tokens, 1024);
      expect(stageOutputCap(own, 'synthesizer', 8192).tokens, 4096);
      expect(
        outputCapNotice(own, 'planner', 4096, 'length'),
        "[planner] the model's output was cut off at 2000 tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.planner to raise it",
      );
      // What the host set still wins.
      final set = base.copyWith(
        limits: const TokenLimits(whenThinking: 'ceiling', perCall: PerCallLimits(planner: 700)),
      );
      expect(stageOutputCap(set, 'planner', 4096).tokens, 700);
    });

    test('a call whose reasoning was text only counts as reasoning', () {
      final c = AgentConfig(model: _model);
      expect(observeReasoning(c, 'planner', 128000, 'length', null), isFalse);
      expect(observeReasoning(c, 'planner', 128000, 'length', null, true), isTrue);
      expect(stageReasons(c, 'planner'), isTrue);
    });

    test('runErrorOf reads the new notices', () {
      final thinking = runErrorOf(
        "[synthesizer] the model's output was cut off at 8192 tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.synthesizer to raise it",
      );
      expect(thinking?.toJson(), {'kind': 'no-answer', 'cut': true, 'capTokens': 8192});
      final step = runErrorOf("[executor] the model's output was cut off");
      expect(step?.toJson(), {'kind': 'no-answer', 'cut': true});
    });
  });

  group('on the wire', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    for (final ceiling in [false, true]) {
      test(
        'a stage that thinks sends ${ceiling ? "the stage's ceiling" : 'no max_tokens'}',
        () async {
          server = await startLocalOpenAI(
            (req) => stageOf(req) == 'planner'
                ? ScriptedReply(text: plan(['Do it']))
                : const ScriptedReply(text: 'ok'),
          );
          final agent = await createAgent(
            AgentConfig(
              model: spec(server),
              thinking: 'high',
              limits: ceiling ? const TokenLimits(whenThinking: 'ceiling') : null,
              logLevel: 'silent',
            ),
          );
          await agent.run('do it now please');
          final caps = {for (final r in server.requests) stageOf(r): capOf(r)};
          expect(
            caps,
            ceiling
                ? {'planner': 2000, 'executor': 8192, 'synthesizer': 8192}
                : {'planner': null, 'executor': null, 'synthesizer': null},
          );
          if (!ceiling) expect(server.requests.any((r) => r.containsKey('max_tokens')), isFalse);
        },
      );
    }

    test('a small window: the ceiling sent is half of it', () async {
      server = await startLocalOpenAI(
        (req) => stageOf(req) == 'planner'
            ? ScriptedReply(text: plan(['Do it']))
            : const ScriptedReply(text: 'ok'),
      );
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          thinking: 'high',
          limits: const TokenLimits(whenThinking: 'ceiling'),
          compaction: const CompactionConfig(contextWindowTokens: 8192),
          logLevel: 'silent',
        ),
      );
      await agent.run('do it now please');
      expect(
        {for (final r in server.requests) stageOf(r): capOf(r)},
        {'planner': 2000, 'executor': 4096, 'synthesizer': 4096},
      );
    });

    test(
      'a plan cut off on a server that reports no reasoning tokens is made again with the ceiling',
      () async {
        server = await startLocalOpenAI((req) {
          if (stageOf(req) == 'planner') {
            return capOf(req) == 256 ? cutOffSilent : ScriptedReply(text: plan([]));
          }
          return const ScriptedReply(text: 'Done.');
        });
        final agent = await createAgent(
          AgentConfig(
            model: spec(server),
            compaction: const CompactionConfig(contextWindowTokens: 4096),
            limits: const TokenLimits(whenThinking: 'ceiling'),
            logLevel: 'silent',
          ),
        );
        final result = await agent.run('hello');
        expect(result.finalText, 'Done.');
        expect(
          [
            for (final r in server.requests)
              if (stageOf(r) == 'planner') capOf(r),
          ],
          [256, 2000],
        );
      },
    );

    test('a plan cut off with its reasoning returned as text is made again', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'planner') {
          return capOf(req) != null
              ? const ScriptedReply(
                  text: '{"thought": "I w',
                  reasoning: 'Let me think.',
                  cutOff: true,
                )
              : ScriptedReply(text: plan([]));
        }
        return const ScriptedReply(text: 'Done.');
      });
      final agent = await createAgent(AgentConfig(model: spec(server), logLevel: 'silent'));
      final events = <AgentEvent>[];
      final result = await agent.run('hello', RunOptions(onEvent: events.add));
      expect(result.finalText, 'Done.');
      expect(
        [
          for (final r in server.requests)
            if (stageOf(r) == 'planner') capOf(r),
        ],
        [800, null],
      );
      expect(events.whereType<RetryEvent>(), hasLength(1));
    });

    test('an answer that never began is asked for again without the cap', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'planner') return ScriptedReply(text: plan([]));
        return capOf(req) != null ? cutOffSilent : const ScriptedReply(text: 'Hello.');
      });
      final agent = await createAgent(AgentConfig(model: spec(server), logLevel: 'silent'));
      final result = await agent.run('hello');
      expect(result.finalText, 'Hello.');
      expect(
        [
          for (final r in server.requests)
            if (stageOf(r) == 'synthesizer') capOf(r),
        ],
        [3000, null],
      );
    });

    // --- a step the default cap cut off before it wrote a word -------------------------------

    for (final mode in ['native', 'prompted']) {
      test(
        'a step cut off before it wrote anything is made again without the default cap ($mode)',
        () async {
          server = await startLocalOpenAI(
            (req) => capOf(req) != null
                ? cutOffSilent
                : const ScriptedReply(text: 'I can search and write.'),
          );
          final agent = await createAgent(
            AgentConfig(
              model: spec(server),
              tools: {'lookup': lookupTool()},
              toolMode: mode,
              planning: false,
              synthesize: 'auto',
              logLevel: 'silent',
            ),
          );
          final events = <AgentEvent>[];
          final result = await agent.run('What can you do?', RunOptions(onEvent: events.add));
          expect(result.finalText, 'I can search and write.');
          expect(server.requests.map(stageOf), ['executor', 'executor']);
          expect(
            capOf(server.requests[0]),
            isNotNull,
            reason: 'the first call had the default cap',
          );
          expect(capOf(server.requests[1]), isNull, reason: 'the repeat has none');
          final retry = events.whereType<RetryEvent>().single;
          expect(retry.toJson()['phase'], 'execute');
          expect(
            retry.toJson()['error'],
            contains('before it wrote anything: repeating the step without the default cap'),
          );
          // Both calls are counted.
          expect(result.usage.totalTokens, 30);
          // The stage stays uncapped for this agent: the next run is one call.
          expect((await agent.run('And?')).finalText, 'I can search and write.');
          expect(server.requests, hasLength(3));
        },
      );
    }

    for (final (name, limits, calls) in [
      ('a default cap: made again once', null, 2),
      (
        'a cap the host set: not repeated',
        const TokenLimits(perCall: PerCallLimits(executor: 64)),
        1,
      ),
    ]) {
      test(
        "a step that is cut off again is the run's error, never the core's note as an answer ($name)",
        () async {
          server = await startLocalOpenAI((_) => cutOffSilent);
          final agent = await createAgent(
            AgentConfig(
              model: spec(server),
              planning: false,
              synthesize: 'auto',
              limits: limits,
              logLevel: 'silent',
            ),
          );
          final events = <AgentEvent>[];
          final result = await agent.run('What can you do?', RunOptions(onEvent: events.add));
          expect(result.finalText, startsWith("[executor] the model's output was cut off"));
          expect(result.finalText, isNot(contains('Step produced no output')));
          expect(result.finalText, isNot(contains('check what is really there')));
          expect(events.whereType<FinalEvent>(), isEmpty);
          expect(
            events.whereType<ErrorEvent>().where((e) => e.toJson()['phase'] == 'run'),
            hasLength(1),
          );
          expect(server.requests.where((r) => stageOf(r) == 'executor'), hasLength(calls));
          expect(runErrorOf(result.finalText)?.kind, 'no-answer');
        },
      );
    }

    test('a step cut off after a tool call still answers, with what happened', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'replanner') {
          return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'done'}));
        }
        if (stageOf(req) != 'executor') {
          return const ScriptedReply(text: 'The lookup ran; the rest was cut off.');
        }
        return toolResults(req).isEmpty
            ? const ScriptedReply(toolCalls: [(name: 'lookup', args: <String, Object?>{})])
            : cutOffSilent;
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          tools: {'lookup': lookupTool()},
          planning: false,
          synthesize: 'auto',
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Look it up', RunOptions(onEvent: events.add));
      expect(events.whereType<FinalEvent>(), hasLength(1));
      expect(result.finalText, isNot(contains('check what is really there')));
      // The tool ran once: a step that did something is not made again.
      expect(result.trace.single.toolCalls, hasLength(1));
      expect(events.whereType<RetryEvent>(), isEmpty);
    });

    // --- helpers run with the run's setting ---------------------------------------------------

    test('a helper the model starts keeps limits.whenThinking', () async {
      server = await startLocalOpenAI((req) {
        if (userOf(req).contains('SUBTASK')) return const ScriptedReply(text: 'found 42');
        return toolResults(req).isEmpty
            ? const ScriptedReply(
                toolCalls: [
                  (name: 'spawn_subagent', args: {'task': 'SUBTASK: find it'}),
                ],
              )
            : const ScriptedReply(text: 'It is 42.');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          thinking: 'high',
          limits: const TokenLimits(whenThinking: 'ceiling'),
          planning: false,
          synthesize: false,
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      await agent.run('Find the number');
      final helper = server.requests.singleWhere((r) => userOf(r).contains('SUBTASK'));
      expect(capOf(helper), 8192);
    });

    test("an orchestrator node's agent keeps limits.whenThinking", () async {
      server = await startLocalOpenAI(
        (req) => systemOf(req).contains('You are the Orchestrator')
            ? ScriptedReply(
                text: jsonEncode({
                  'thought': 't',
                  'entry': 'a',
                  'nodes': [
                    {'id': 'a', 'role': 'A', 'instructions': 'x'},
                  ],
                  'edges': <Object?>[],
                }),
              )
            : const ScriptedReply(text: 'a done.'),
      );
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          thinking: 'high',
          limits: const TokenLimits(whenThinking: 'ceiling'),
          mode: 'orchestrator',
          synthesize: 'auto',
          logLevel: 'silent',
        ),
      );
      final result = await agent.run('Do it');
      expect(result.finalText, 'a done.');
      final node = server.requests.singleWhere((r) => stageOf(r) == 'executor');
      expect(capOf(node), 8192);
    });
  });

  test('a subagent worker is sent limits.whenThinking', () {
    const worker = SubagentWorkerConfig(
      model: _model,
      limits: TokenLimits(whenThinking: 'ceiling'),
    );
    final config = workerAgentConfig(worker.toJson(), model: _model);
    expect(config.limits?.whenThinking, 'ceiling');
  });
}
