// Prompt caching's options (`promptCaching`: ttl, key, the rolling message breakpoint) and the
// signed-thinking guard of the tool loop - request bodies and the loop on a scripted model
// object; no provider is called.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

/// A model answering from a function, one reply per call; records what it was sent.
class ListModel extends LanguageModel {
  ListModel(this.replies);
  final List<StreamPart> Function(int call, ModelCallOptions o) replies;
  @override
  String get provider => 'test';
  @override
  String get modelId => 'list';
  final sent = <ModelCallOptions>[];
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final n = sent.length;
    sent.add(options);
    for (final p in replies(n, options)) {
      yield p;
    }
  }
}

const done = FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1));
const more = FinishPart(finishReason: 'tool-calls', usage: Usage(inputTokens: 1, outputTokens: 1));
StreamPart call(String name, Object args, String id) =>
    ToolCallStreamPart(toolCallId: id, toolName: name, inputText: jsonEncode(args));

AgentTool big(String label) => defineTool(
  description: 'Returns a lot of text.',
  readOnly: true,
  execute: (_, _) => '$label ${'x' * 4000}',
);

void main() {
  group('promptCaching', () {
    test('the setting: a bool, or ttl / key; anything else is refused', () {
      expect(resolveCaching(null).enabled, isTrue);
      expect(resolveCaching(true).enabled, isTrue);
      expect(resolveCaching(false).enabled, isFalse);
      final r = resolveCaching(const PromptCaching(ttl: '1h', key: 'tenant-7'));
      expect([r.enabled, r.ttl, r.key], [true, '1h', 'tenant-7']);
      expect(() => resolveCaching(const PromptCaching(ttl: '2h')), throwsArgumentError);
      expect(() => resolveCaching('on'), throwsArgumentError);
      expect(cachingProviderOptions(ResolvedCaching.off, 'app', 'planner'), isNull);
      expect(cachingProviderOptions(const ResolvedCaching(enabled: true), 'app', 'planner'), {
        'openai': {'promptCacheKey': 'app:planner'},
      });
      expect(cachingProviderOptions(r, 'app', 'planner'), {
        'openai': {'promptCacheKey': 'tenant-7'},
        'anthropic': {
          'cacheControl': {'type': 'ephemeral', 'ttl': '1h'},
        },
      });
    });

    test('anthropic: the system breakpoint, the ttl on it, and the rolling breakpoint on the '
        'newest message only', () {
      final m = AnthropicModel(modelId: 'claude-haiku-4-5', apiKey: 'k');
      final messages = [
        ModelMessage.user('first'),
        const ModelMessage('assistant', [
          TextPart('calling'),
          ToolCallPart(toolCallId: 't1', toolName: 'echo', input: {'v': 'a'}),
        ]),
        const ModelMessage('tool', [
          ToolResultPart(toolCallId: 't1', toolName: 'echo', output: ToolResultOutput('text', 'r')),
        ]),
      ];
      Map<String, Object?> body(ModelCallOptions o) => m.requestBody(o, stream: false);
      List<Object?> marks(Map<String, Object?> b) => [
        for (final msg in b['messages'] as List)
          for (final block in (msg as Map)['content'] as List) (block as Map)['cache_control'],
      ];
      final off = body(ModelCallOptions(system: 's', messages: messages));
      expect(((off['system'] as List).single as Map).containsKey('cache_control'), isFalse);
      expect(marks(off), [null, null, null, null]);
      final on = body(
        ModelCallOptions(
          system: 's',
          cacheSystem: true,
          cacheLastMessage: true,
          messages: messages,
        ),
      );
      expect(((on['system'] as List).single as Map)['cache_control'], {'type': 'ephemeral'});
      // System + newest: two breakpoints, whatever the number of rounds (the API refuses > 4).
      expect(marks(on), [
        null,
        null,
        null,
        {'type': 'ephemeral'},
      ]);
      final hour = body(
        ModelCallOptions(
          system: 's',
          cacheSystem: true,
          cacheLastMessage: true,
          messages: messages,
          providerOptions: const {
            'anthropic': {
              'cacheControl': {'type': 'ephemeral', 'ttl': '1h'},
            },
          },
        ),
      );
      const mark = {'type': 'ephemeral', 'ttl': '1h'};
      expect(((hour['system'] as List).single as Map)['cache_control'], mark);
      expect(marks(hour).last, mark);
      // The option is the agent's way to carry the ttl: it is not a field of the API.
      expect(hour.containsKey('cacheControl'), isFalse);
      // Without the system breakpoint the rolling one still stands alone.
      final only = body(ModelCallOptions(cacheLastMessage: true, messages: messages));
      expect(marks(only), [
        null,
        null,
        null,
        {'type': 'ephemeral'},
      ]);
    });

    test('openai: the routing key goes to OpenAI itself and to no other endpoint', () {
      final call = ModelCallOptions(
        messages: [ModelMessage.user('q')],
        providerOptions: const {
          'openai': {'promptCacheKey': 'app:executor'},
        },
      );
      final openai = OpenAICompatibleModel(
        modelId: 'gpt-4o-mini',
        baseURL: 'https://api.openai.com/v1',
        providerName: 'openai',
      ).requestBody(call, stream: false);
      expect(openai['prompt_cache_key'], 'app:executor');
      expect(openai.containsKey('promptCacheKey'), isFalse);
      final other = OpenAICompatibleModel(
        modelId: 'local',
        baseURL: 'http://localhost:1234/v1',
      ).requestBody(call, stream: false);
      expect(other.containsKey('prompt_cache_key'), isFalse);
      expect(other.containsKey('promptCacheKey'), isFalse);
    });

    test('the agent: every stage carries its key, the executor moves the breakpoint each round; '
        'off sends neither', () async {
      Future<ListModel> run(Object? setting) async {
        final model = ListModel(
          (n, o) => o.tools != null && o.messages.length == 1
              ? [call('note', const <String, Object?>{}, 'c1'), more]
              : [const TextDeltaPart('{"thought":"t","steps":[{"description":"do it"}]}'), done],
        );
        final agent = await createAgent(
          AgentConfig(
            model: model,
            promptCaching: setting,
            clientName: 'app',
            tools: {
              'note': defineTool(description: 'Note.', readOnly: true, execute: (_, _) => 'ok'),
            },
            planning: false,
            synthesize: false,
            logLevel: 'silent',
          ),
        );
        await agent.run('go');
        return model;
      }

      final on = await run(const PromptCaching(ttl: '1h'));
      expect(on.sent, isNotEmpty);
      for (final o in on.sent) {
        expect(o.cacheSystem, isTrue);
        expect(o.cacheLastMessage, isTrue, reason: 'every round of the tool loop');
        expect(o.providerOptions!['openai'], {'promptCacheKey': 'app:executor'});
        expect(o.providerOptions!['anthropic']!['cacheControl'], {
          'type': 'ephemeral',
          'ttl': '1h',
        });
      }
      final keyed = await run(const PromptCaching(key: 'tenant-7'));
      expect(keyed.sent.first.providerOptions!['openai'], {'promptCacheKey': 'tenant-7'});
      final off = await run(false);
      for (final o in off.sent) {
        expect([o.cacheSystem, o.cacheLastMessage], [false, false]);
        expect(o.providerOptions?['openai'], isNull);
      }
      await expectLater(run('yes'), throwsArgumentError);
    });
  });

  group('signed thinking in a tool loop', () {
    // Three rounds of big results, then the answer. `signed` = the model's thinking carries a
    // signature (Anthropic), which binds it to everything sent before it.
    Future<ListModel> loop({required bool signed}) async {
      var active = ['one'];
      final model = ListModel((n, o) {
        if (n >= 3) return [const TextDeltaPart('done'), done];
        // A tool found mid-step (find_tools): the active set grows after the first round.
        active = ['one', 'two'];
        return [
          const ReasoningDeltaPart('thinking'),
          if (signed) ReasoningSignaturePart('sig-$n'),
          call('one', const <String, Object?>{}, 'c$n'),
          more,
        ];
      });
      await runToolLoop(
        model,
        ToolLoopOptions(
          mode: 'native',
          prompt: 'go',
          tools: {'one': big('one'), 'two': big('two')},
          activeTools: () => active,
          maxSteps: 6,
          clearToolResults: const ToolResultClearing(triggerTokens: 500, keep: 1),
        ),
      );
      return model;
    }

    String firstResult(ModelCallOptions o) =>
        '${(o.messages.firstWhere((m) => m.role == 'tool').content.single as ToolResultPart).output.value}';

    test('guard: with signed thinking the history is append-only - no stubs, the tools as they '
        'were', () async {
      final m = await loop(signed: true);
      expect(m.sent.length, 4);
      for (final o in m.sent.skip(1)) {
        expect(
          firstResult(o),
          startsWith('one xxxx'),
          reason: 'an earlier result is never stubbed',
        );
        expect(o.tools!.map((t) => t.name), ['one'], reason: 'the tools the thinking was bound to');
      }
      // Every round re-sends the rounds before it exactly as they were sent.
      final last = m.sent.last.messages;
      final before = m.sent[2].messages;
      for (var i = 0; i < before.length; i += 1) {
        expect(identical(last[i], before[i]), isTrue, reason: 'message $i');
      }
      expect(hasSignedReasoning(last), isTrue);
    });

    test('without a signature the loop edits as ever: stale results become stubs, new tools are '
        'offered', () async {
      final m = await loop(signed: false);
      expect(hasSignedReasoning(m.sent.last.messages), isFalse);
      expect(firstResult(m.sent.last), isNot(startsWith('one xxxx')));
      expect(m.sent.last.tools!.map((t) => t.name), ['one', 'two']);
    });
  });
}
