// The three built-in providers on their wires: the request each sends (messages, tools, tool
// results, structured output, caps, thinking, keys in headers) and how each stream is read
// (text, reasoning, tool calls split across chunks, finish reasons, usage), plus the retry rule
// and the registry's key rules.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

String sse(List<Object> events, {bool named = false}) => events.map((e) {
  final m = e as Map<String, Object?>;
  return '${named ? 'event: ${m['type']}\n' : ''}data: ${jsonEncode(m)}\n\n';
}).join();

({http.Client client, List<http.Request> requests}) mock(String body, {int status = 200}) {
  final requests = <http.Request>[];
  final client = MockClient((req) async {
    requests.add(req);
    return http.Response(body, status, headers: {'content-type': 'text/event-stream'});
  });
  return (client: client, requests: requests);
}

Future<List<StreamPart>> collect(LanguageModel m, ModelCallOptions o) => m.doStream(o).toList();

final callWithTool = ModelCallOptions(
  system: 'sys',
  messages: [
    ModelMessage.user('hi'),
    const ModelMessage('assistant', [
      TextPart('calling'),
      ToolCallPart(toolCallId: 'c1', toolName: 'lookup', input: {'q': 'x'}),
    ]),
    const ModelMessage('tool', [
      ToolResultPart(
        toolCallId: 'c1',
        toolName: 'lookup',
        output: ToolResultOutput('json', {'r': 1}),
      ),
    ]),
  ],
  tools: const [
    ToolSpec(
      name: 'lookup',
      description: 'Look up',
      inputSchema: {
        'type': 'object',
        'properties': {
          'q': {'type': 'string'},
        },
        'additionalProperties': false,
      },
    ),
  ],
  toolChoice: 'auto',
  maxOutputTokens: 100,
);

void main() {
  group('openai-compatible', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    test('streams text, reasoning and tool calls; the wire carries tools and results', () async {
      server = await startLocalOpenAI(
        (req) => const ScriptedReply(
          reasoning: 'thinking hard',
          toolCalls: [
            (name: 'lookup', args: {'q': 'weather'}),
          ],
          usage: (prompt: 7, completion: 3, reasoning: 2),
        ),
      );
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL, apiKey: 'k');
      final parts = await collect(m, callWithTool);
      expect(parts.whereType<ReasoningDeltaPart>().map((p) => p.text).join(), 'thinking hard');
      final call = parts.whereType<ToolCallStreamPart>().single;
      expect((call.toolCallId, call.toolName), ('call_0', 'lookup'));
      expect(jsonDecode(call.inputText), {'q': 'weather'});
      final finish = parts.last as FinishPart;
      expect(finish.finishReason, 'tool-calls');
      expect(finish.usage.toJson(), containsPair('reasoningTokens', 2));
      final req = server.requests.single;
      expect(req['stream'], true);
      expect(req['stream_options'], {'include_usage': true});
      expect(req['max_tokens'], 100);
      final messages = (req['messages'] as List).cast<Map<String, Object?>>();
      expect(messages.map((m) => m['role']), ['system', 'user', 'assistant', 'tool']);
      expect(messages[2]['tool_calls'], [
        {
          'id': 'c1',
          'type': 'function',
          'function': {'name': 'lookup', 'arguments': '{"q":"x"}'},
        },
      ]);
      expect(messages[3], {'role': 'tool', 'tool_call_id': 'c1', 'content': '{"r":1}'});
      expect(toolNames(req), ['lookup']);
      expect(m.provider, 'openai-compatible.chat');
    });

    test('structured output is a json_schema response format, not streamed', () async {
      server = await startLocalOpenAI(
        (req) => const ScriptedReply(text: '{"thought":"t","steps":[]}'),
      );
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL);
      final r = await generateStructured(m, const {
        'type': 'object',
        'properties': {
          'thought': {'type': 'string'},
          'steps': {'type': 'array'},
        },
        'required': ['thought', 'steps'],
      }, const GenerateOptions(prompt: 'p'));
      expect(r.object, {'thought': 't', 'steps': <Object?>[]});
      final req = server.requests.single;
      expect(req['stream'], isNull);
      expect((req['response_format'] as Map)['type'], 'json_schema');
      expect(((req['response_format'] as Map)['json_schema'] as Map)['name'], 'response');
    });

    test('an answer that is not the object is NoObjectGeneratedError, with its usage', () async {
      server = await startLocalOpenAI((req) => const ScriptedReply(text: 'not json'));
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL);
      await expectLater(
        generateStructured(m, const {'type': 'object'}, const GenerateOptions(prompt: 'p')),
        throwsA(
          isA<NoObjectGeneratedError>()
              .having((e) => e.usage.totalTokens, 'usage', 15)
              .having((e) => e.message, 'message', contains('could not parse')),
        ),
      );
    });

    test('a 5xx is retried (retry-after-ms honoured); a 401 is not', () async {
      var n = 0;
      server = await startLocalOpenAI((req) {
        n += 1;
        return n == 1 ? const ScriptedReply(status: 503) : const ScriptedReply(text: 'ok');
      });
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL);
      final r = await generate(m, const GenerateOptions(prompt: 'p'));
      expect((r.text, n), ('ok', 2));
      await server.close();
      n = 0;
      server = await startLocalOpenAI((req) {
        n += 1;
        return const ScriptedReply(status: 401, text: 'bad key');
      });
      final m2 = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL);
      await expectLater(
        generate(m2, const GenerateOptions(prompt: 'p')),
        throwsA(
          isA<ApiCallError>().having((e) => (e.statusCode, e.message), 's', (401, 'bad key')),
        ),
      );
      expect(n, 1);
    });

    test('a stop aborts the request in flight', () async {
      final hold = Completer<void>();
      server = await startLocalOpenAI((req) => ScriptedReply(text: 'late', after: hold.future));
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL);
      final stop = AbortController();
      Timer(const Duration(milliseconds: 50), stop.abort);
      await expectLater(
        generate(m, GenerateOptions(prompt: 'p', abortSignal: stop.signal)),
        throwsA(isA<AbortError>()),
      );
      hold.complete();
    });

    test('a cut answer finishes with length', () async {
      server = await startLocalOpenAI((req) => const ScriptedReply(text: 'abc', cutOff: true));
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: server.baseURL);
      final parts = await collect(m, ModelCallOptions(messages: [ModelMessage.user('x')]));
      expect((parts.last as FinishPart).finishReason, 'length');
      expect(parts.whereType<TextDeltaPart>().map((p) => p.text).join(), 'abc');
    });

    test("thinking: a level is the request's reasoning_effort as it is, 'max' included", () {
      final m = OpenAICompatibleModel(modelId: 'm', baseURL: 'http://127.0.0.1:1');
      Map<String, Object?> body(String? level) => m.requestBody(
        ModelCallOptions(messages: [ModelMessage.user('x')], reasoning: level),
        stream: false,
      );
      for (final level in ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
        expect(body(level)['reasoning_effort'], level);
      }
      expect(body('none').containsKey('reasoning_effort'), isFalse);
      expect(body('provider-default').containsKey('reasoning_effort'), isFalse);
      expect(body(null).containsKey('reasoning_effort'), isFalse);
    });
  });

  group('anthropic', () {
    test('the Messages wire: system blocks, tool_use / tool_result, the key header', () async {
      final body = sse([
        {
          'type': 'message_start',
          'message': {
            'usage': {'input_tokens': 10, 'cache_read_input_tokens': 4, 'output_tokens': 1},
          },
        },
        {
          'type': 'content_block_start',
          'index': 0,
          'content_block': {'type': 'thinking', 'thinking': ''},
        },
        {
          'type': 'content_block_delta',
          'index': 0,
          'delta': {'type': 'thinking_delta', 'thinking': 'hmm'},
        },
        {
          'type': 'content_block_delta',
          'index': 0,
          'delta': {'type': 'signature_delta', 'signature': 'sig'},
        },
        {
          'type': 'content_block_start',
          'index': 1,
          'content_block': {'type': 'text', 'text': ''},
        },
        {
          'type': 'content_block_delta',
          'index': 1,
          'delta': {'type': 'text_delta', 'text': 'Let me look.'},
        },
        {
          'type': 'content_block_start',
          'index': 2,
          'content_block': {'type': 'tool_use', 'id': 'tu1', 'name': 'lookup'},
        },
        {
          'type': 'content_block_delta',
          'index': 2,
          'delta': {'type': 'input_json_delta', 'partial_json': '{"q":'},
        },
        {
          'type': 'content_block_delta',
          'index': 2,
          'delta': {'type': 'input_json_delta', 'partial_json': '"y"}'},
        },
        {'type': 'content_block_stop', 'index': 2},
        {
          'type': 'message_delta',
          'delta': {'stop_reason': 'tool_use'},
          'usage': {'output_tokens': 20},
        },
        {'type': 'message_stop'},
      ], named: true);
      final m0 = mock(body);
      final m = AnthropicModel(modelId: 'claude-x', apiKey: 'sk', client: m0.client);
      final parts = await collect(
        m,
        ModelCallOptions(
          system: 'sys',
          cacheSystem: true,
          messages: callWithTool.messages,
          tools: callWithTool.tools,
          toolChoice: 'auto',
          maxOutputTokens: 100,
        ),
      );
      expect(parts.whereType<TextDeltaPart>().single.text, 'Let me look.');
      expect(parts.whereType<ReasoningSignaturePart>().single.signature, 'sig');
      final call = parts.whereType<ToolCallStreamPart>().single;
      expect((call.toolCallId, call.inputText), ('tu1', '{"q":"y"}'));
      final finish = parts.last as FinishPart;
      expect(finish.finishReason, 'tool-calls');
      expect(finish.usage.inputTokens, 14);
      expect(finish.usage.cachedInputTokens, 4);
      expect(finish.usage.outputTokens, 20);
      final req = m0.requests.single;
      expect(req.url.toString(), 'https://api.anthropic.com/v1/messages');
      expect(req.headers['x-api-key'], 'sk');
      expect(req.headers['anthropic-version'], '2023-06-01');
      final sent = jsonDecode(req.body) as Map<String, Object?>;
      expect(sent['system'], [
        {
          'type': 'text',
          'text': 'sys',
          'cache_control': {'type': 'ephemeral'},
        },
      ]);
      final messages = (sent['messages'] as List).cast<Map<String, Object?>>();
      expect(messages.map((m) => m['role']), ['user', 'assistant', 'user']);
      expect((messages[1]['content'] as List).last, {
        'type': 'tool_use',
        'id': 'c1',
        'name': 'lookup',
        'input': {'q': 'x'},
      });
      expect((messages[2]['content'] as List).single, {
        'type': 'tool_result',
        'tool_use_id': 'c1',
        'content': '{"r":1}',
      });
      expect(
        (sent['tools'] as List).single,
        containsPair('input_schema', isA<Map<String, Object?>>()),
      );
      expect(sent['max_tokens'], 100);
    });

    test('structured output is a forced json tool whose input is the answer', () async {
      final m0 = mock(
        sse([
          {
            'type': 'message_start',
            'message': {
              'usage': {'input_tokens': 1},
            },
          },
          {
            'type': 'content_block_start',
            'index': 0,
            'content_block': {'type': 'tool_use', 'id': 't', 'name': 'json'},
          },
          {
            'type': 'content_block_delta',
            'index': 0,
            'delta': {'type': 'input_json_delta', 'partial_json': '{"a":1}'},
          },
          {'type': 'content_block_stop', 'index': 0},
          {
            'type': 'message_delta',
            'delta': {'stop_reason': 'tool_use'},
          },
        ]),
      );
      final m = AnthropicModel(modelId: 'c', client: m0.client);
      final r = await collectStream(
        m.doStream(
          ModelCallOptions(
            messages: [ModelMessage.user('x')],
            responseFormat: const JsonResponseFormat(schema: {'type': 'object'}),
          ),
        ),
      );
      expect((r.text, r.finishReason), ('{"a":1}', 'stop'));
      expect(r.toolCalls, isEmpty);
      final sent = jsonDecode(m0.requests.single.body) as Map<String, Object?>;
      expect(sent['tool_choice'], {'type': 'tool', 'name': 'json'});
    });

    test('thinking: a budget becomes thinking.budget_tokens, temperature dropped', () {
      final m = AnthropicModel(modelId: 'c');
      final body = m.requestBody(
        ModelCallOptions(
          messages: [ModelMessage.user('x')],
          maxOutputTokens: 1000,
          temperature: 0.5,
          providerOptions: resolveThinking(
            const ThinkingConfig(budgetTokens: 2000),
          ).providerOptions,
        ),
        stream: true,
      );
      expect(body['thinking'], {'type': 'enabled', 'budget_tokens': 2000});
      expect(body['max_tokens'], 3000);
      expect(body.containsKey('temperature'), isFalse);
    });

    test("thinking: every level has a budget, 'xhigh' and 'max' the largest", () {
      final m = AnthropicModel(modelId: 'c');
      int? budget(String level) =>
          ((m.requestBody(
                        ModelCallOptions(messages: [ModelMessage.user('x')], reasoning: level),
                        stream: false,
                      )['thinking']
                      as Map?)?['budget_tokens']
                  as num?)
              ?.toInt();
      final budgets = [
        for (final l in ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']) budget(l),
      ];
      expect(budgets, everyElement(isNotNull));
      expect(budgets, [...budgets]..sort());
      expect(budgets.toSet().length, 6);
      expect(budget('none'), isNull);
      expect(budget('provider-default'), isNull);
    });
  });

  group('google', () {
    test('the Gemini wire: contents, functionCall / functionResponse, the stream', () async {
      final body = sse([
        {
          'candidates': [
            {
              'content': {
                'role': 'model',
                'parts': [
                  {'text': 'thinking', 'thought': true},
                  {'text': 'Hello'},
                ],
              },
            },
          ],
        },
        {
          'candidates': [
            {
              'content': {
                'role': 'model',
                'parts': [
                  {
                    'functionCall': {
                      'name': 'lookup',
                      'args': {'q': 'z'},
                    },
                    'thoughtSignature': 'ts',
                  },
                ],
              },
              'finishReason': 'STOP',
            },
          ],
          'usageMetadata': {
            'promptTokenCount': 5,
            'candidatesTokenCount': 3,
            'thoughtsTokenCount': 2,
            'totalTokenCount': 10,
          },
        },
      ]);
      final m0 = mock(body);
      final m = GoogleModel(modelId: 'gemini-x', apiKey: 'gk', client: m0.client);
      final parts = await collect(m, callWithTool);
      expect(parts.whereType<ReasoningDeltaPart>().single.text, 'thinking');
      expect(parts.whereType<TextDeltaPart>().single.text, 'Hello');
      final call = parts.whereType<ToolCallStreamPart>().single;
      expect((call.toolName, call.inputText, call.signature), ('lookup', '{"q":"z"}', 'ts'));
      final finish = parts.last as FinishPart;
      expect(finish.finishReason, 'tool-calls');
      expect((finish.usage.outputTokens, finish.usage.reasoningTokens), (5, 2));
      final req = m0.requests.single;
      expect(
        req.url.toString(),
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse',
      );
      expect(req.headers['x-goog-api-key'], 'gk');
      final sent = jsonDecode(req.body) as Map<String, Object?>;
      expect(sent['systemInstruction'], {
        'parts': [
          {'text': 'sys'},
        ],
      });
      final contents = (sent['contents'] as List).cast<Map<String, Object?>>();
      expect(contents.map((c) => c['role']), ['user', 'model', 'user']);
      expect((contents[2]['parts'] as List).single, {
        'functionResponse': {
          'name': 'lookup',
          'response': {
            'name': 'lookup',
            'content': {'r': 1},
          },
        },
      });
      final decl = ((sent['tools'] as List).single as Map)['functionDeclarations'] as List;
      expect((decl.single as Map)['parameters'], {
        'type': 'object',
        'properties': {
          'q': {'type': 'string'},
        },
      });
      expect((sent['generationConfig'] as Map)['maxOutputTokens'], 100);
    });

    test('structured output: responseMimeType + a Gemini schema', () {
      final body = GoogleModel(modelId: 'g').requestBody(
        ModelCallOptions(
          messages: [ModelMessage.user('x')],
          responseFormat: const JsonResponseFormat(
            schema: {
              'type': 'object',
              'additionalProperties': false,
              'properties': {
                'a': {
                  'type': ['string', 'null'],
                },
              },
            },
          ),
        ),
      );
      final gen = body['generationConfig'] as Map;
      expect(gen['responseMimeType'], 'application/json');
      expect(gen['responseSchema'], {
        'type': 'object',
        'properties': {
          'a': {'type': 'string', 'nullable': true},
        },
      });
    });
  });

  group('registry', () {
    test('a partial stage override inherits the base provider and key reference', () {
      const base = ProviderModelSpec(providerType: 'anthropic', model: 'big', credentialRef: 'k');
      final r = resolveStage(base, const StageOverride(model: 'small'), 'planner') as SpecStage;
      expect(
        (r.spec.providerType, r.spec.model, r.spec.credentialRef),
        ('anthropic', 'small', 'k'),
      );
    });

    test('another provider must bring its own key', () {
      const base = ProviderModelSpec(providerType: 'anthropic', model: 'a', credentialRef: 'k');
      expect(
        () => resolveStage(
          base,
          const ProviderModelSpec(providerType: 'google', model: 'g'),
          'planner',
        ),
        throwsArgumentError,
      );
    });

    test('openai-compatible needs a baseURL; the key comes from the store', () async {
      expect(
        () => resolveStage(
          const ProviderModelSpec(providerType: 'openai-compatible', model: 'm'),
          null,
          'model',
        ),
        throwsArgumentError,
      );
      final model = await buildModelFromStage(
        SpecStage(
          const ProviderModelSpec(providerType: 'openai', model: 'gpt', credentialRef: 'ref'),
        ),
        credentials: MapCredentialStore({'ref': 'secret'}),
      );
      expect((model as OpenAICompatibleModel).apiKey, 'secret');
      expect(model.baseURL, 'https://api.openai.com/v1');
      await expectLater(
        buildModelFromStage(
          SpecStage(
            const ProviderModelSpec(providerType: 'openai', model: 'gpt', credentialRef: 'missing'),
          ),
          credentials: MapCredentialStore({}),
        ),
        throwsStateError,
      );
    });

    test('registerProvider adds a provider type a host builds', () async {
      registerProvider(
        'mine',
        (spec, key, {required clientName, client}) =>
            OpenAICompatibleModel(modelId: spec.model, baseURL: 'http://x', providerName: 'mine'),
      );
      final m = await buildModelFromStage(
        SpecStage(const ProviderModelSpec(providerType: 'mine', model: 'z')),
      );
      expect(m.provider, 'mine.chat');
      expect(selectToolMode(m), 'native');
    });
  });
}
