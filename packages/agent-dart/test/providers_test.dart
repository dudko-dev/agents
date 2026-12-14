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
      // Not OpenAI itself: no table, whatever the model is called.
      for (final name in ['xai', 'deepseek', 'my-server']) {
        final other = OpenAICompatibleModel(
          modelId: 'gpt-5',
          baseURL: 'http://127.0.0.1:1',
          providerName: name,
        );
        Map<String, Object?> sent(String level) => other.requestBody(
          ModelCallOptions(messages: [ModelMessage.user('x')], reasoning: level),
          stream: false,
        );
        expect(sent('max')['reasoning_effort'], 'max', reason: name);
        expect(sent('none').containsKey('reasoning_effort'), isFalse, reason: name);
      }
    });

    // What OpenAI's own model is sent for each level: the AI SDK's table and rule (the level, else
    // the nearest lower one the model has, else the nearest higher).
    Object? effort(String modelId, String? level, {Map<String, Object?>? options}) {
      final body =
          OpenAICompatibleModel(
            modelId: modelId,
            baseURL: 'http://127.0.0.1:1',
            providerName: 'openai',
          ).requestBody(
            ModelCallOptions(
              messages: [ModelMessage.user('x')],
              reasoning: level,
              providerOptions: options == null ? null : {'openai': options},
            ),
            stream: false,
          );
      return body.containsKey('reasoning_effort') ? body['reasoning_effort'] : '(not sent)';
    }

    const all = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    Map<String, Object?> efforts(String modelId) => {for (final l in all) l: effort(modelId, l)};

    test('openai thinking: the exact request body, the level the model has', () {
      final body =
          OpenAICompatibleModel(
            modelId: 'gpt-5',
            baseURL: 'http://127.0.0.1:1',
            providerName: 'openai',
          ).requestBody(
            ModelCallOptions(
              messages: [ModelMessage.user('x')],
              reasoning: 'max',
              providerOptions: const {
                'openai': {'reasoningSummary': 'auto'},
              },
            ),
            stream: false,
          );
      expect(body, {
        'model': 'gpt-5',
        'reasoning_effort': 'high',
        'messages': [
          {'role': 'user', 'content': 'x'},
        ],
      });
    });

    test(
      'openai thinking: a level the model lacks is the nearest lower, then the nearest higher',
      () {
        // minimal .. high: 'xhigh' and 'max' come down, 'none' is the lowest it has.
        expect(efforts('gpt-5'), {
          'none': 'minimal',
          'minimal': 'minimal',
          'low': 'low',
          'medium': 'medium',
          'high': 'high',
          'xhigh': 'high',
          'max': 'high',
        });
        // none, low .. xhigh: 'minimal' has nothing lower, so the next higher; 'none' is sent.
        expect(efforts('gpt-5.4'), {
          'none': 'none',
          'minimal': 'low',
          'low': 'low',
          'medium': 'medium',
          'high': 'high',
          'xhigh': 'xhigh',
          'max': 'xhigh',
        });
        // low .. high, reasoning cannot be turned off.
        expect(efforts('o3'), {
          'none': 'low',
          'minimal': 'low',
          'low': 'low',
          'medium': 'medium',
          'high': 'high',
          'xhigh': 'high',
          'max': 'high',
        });
        // One effort only.
        expect(efforts('gpt-5.3-chat-latest').values.toSet(), {'medium'});
        // medium .. xhigh: the lower levels go UP to the lowest it has.
        expect(efforts('gpt-5.4-pro'), {
          'none': 'medium',
          'minimal': 'medium',
          'low': 'medium',
          'medium': 'medium',
          'high': 'high',
          'xhigh': 'xhigh',
          'max': 'xhigh',
        });
      },
    );

    test("openai thinking: 'max' is the Responses API's - Chat Completions gets 'xhigh'", () {
      expect(openaiReasoningEfforts('gpt-6-sol'), ['none', 'low', 'medium', 'high', 'xhigh']);
      expect(effort('gpt-6-sol', 'max'), 'xhigh');
      expect(effort('gpt-6.3-astra', 'max'), 'xhigh');
      expect(effort('gpt-6.3-astra', 'none'), 'low');
    });

    test('openai thinking: a dated snapshot, a model not listed yet, a model that does not '
        'reason', () {
      // A dated snapshot of a listed model has that model's efforts.
      expect(openaiReasoningEfforts('o3-mini-2099-01-31'), ['low', 'medium', 'high']);
      expect(effort('o3-mini-2099-01-31', 'max'), 'high');
      expect(effort('gpt-5.4-2026-03-05', 'max'), 'xhigh');
      // A reasoning model that is not listed: the newest ones' efforts (without 'max' here).
      for (final id in ['gpt-7', 'gpt-7.5-mini', 'o9', 'o9-mini', 'gpt-5.9']) {
        expect(openaiReasoningEfforts(id), ['low', 'medium', 'high', 'xhigh'], reason: id);
        expect(effort(id, 'max'), 'xhigh', reason: id);
        expect(effort(id, 'minimal'), 'low', reason: id);
        expect(effort(id, 'none'), 'low', reason: id);
      }
      // No declared efforts: the level as it is, nothing for 'none'.
      for (final id in ['gpt-4o', 'gpt-4.1-mini', 'gpt-5-chat-latest', 'gpt-5-chat-2099', 'omni']) {
        expect(openaiReasoningEfforts(id), isNull, reason: id);
        expect(effort(id, 'max'), 'max', reason: id);
        expect(effort(id, 'minimal'), 'minimal', reason: id);
        expect(effort(id, 'none'), '(not sent)', reason: id);
      }
      // A chat model of a version with a minor is a reasoning model (the SDK's rule).
      expect(openaiReasoningEfforts('gpt-5.9-chat-latest'), ['low', 'medium', 'high', 'xhigh']);
      // Nothing asked: nothing sent.
      expect(effort('gpt-5', null), '(not sent)');
      expect(effort('gpt-5', 'provider-default'), '(not sent)');
    });

    test("openai thinking: the options' reasoningEffort wins unchanged; reasoningSummary never "
        'reaches Chat Completions', () {
      expect(effort('gpt-5', 'low', options: {'reasoningEffort': 'xhigh'}), 'xhigh');
      expect(effort('gpt-5', null, options: {'reasoningEffort': 'minimal'}), 'minimal');
      final body = OpenAICompatibleModel(modelId: 'gpt-5', baseURL: 'http://127.0.0.1:1')
          .requestBody(
            ModelCallOptions(
              messages: [ModelMessage.user('x')],
              reasoning: 'high',
              providerOptions: const {
                'openai': {'reasoningSummary': 'auto', 'reasoningEffort': 'low', 'user': 'u'},
              },
            ),
            stream: false,
          );
      expect(body.containsKey('reasoningSummary'), isFalse);
      expect(body.containsKey('reasoningEffort'), isFalse);
      expect(body['reasoning_effort'], 'low');
      expect(body['user'], 'u');
    });

    test('the level rule: the level, else the nearest lower, else the nearest higher', () {
      expect(mapReasoningToProviderEffort('medium', ['low', 'high']), 'low');
      expect(mapReasoningToProviderEffort('medium', ['minimal', 'low', 'high']), 'low');
      expect(mapReasoningToProviderEffort('medium', ['high', 'max']), 'high');
      expect(mapReasoningToProviderEffort('minimal', ['max', 'xhigh']), 'xhigh');
      expect(mapReasoningToProviderEffort('max', ['minimal', 'low']), 'low');
      expect(mapReasoningToProviderEffort('none', ['high', 'low']), 'low');
      expect(mapReasoningToProviderEffort('none', ['none', 'low']), 'none');
      // 'none' is never a fallback of a level.
      expect(mapReasoningToProviderEffort('minimal', ['none', 'high']), 'high');
      expect(mapReasoningToProviderEffort('high', const []), isNull);
      expect(mapReasoningToProviderEffort(null, ['low']), isNull);
      expect(mapReasoningToProviderEffort('provider-default', ['low']), isNull);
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

    // What Gemini is sent for a level: `generationConfig.thinkingConfig`, or '(not sent)'.
    Object thinkingOf(String modelId, String? level, {Map<String, Object?>? config}) {
      final body = GoogleModel(modelId: modelId).requestBody(
        ModelCallOptions(
          messages: [ModelMessage.user('x')],
          reasoning: level,
          providerOptions: config == null
              ? null
              : {
                  'google': {'thinkingConfig': config},
                },
        ),
      );
      final gen = body['generationConfig'];
      return gen is Map && gen.containsKey('thinkingConfig')
          ? gen['thinkingConfig'] as Object
          : '(not sent)';
    }

    const all = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    Map<String, Object?> levels(String modelId) => {
      for (final l in all) l: (thinkingOf(modelId, l) as Map)['thinkingLevel'],
    };
    Map<String, Object?> budgets(String modelId) => {
      for (final l in all) l: (thinkingOf(modelId, l) as Map)['thinkingBudget'],
    };

    test('thinking: the exact request body - a level for Gemini 3, a budget for Gemini 2.5', () {
      Map<String, Object?> body(String modelId) => GoogleModel(modelId: modelId).requestBody(
        ModelCallOptions(
          messages: [ModelMessage.user('x')],
          reasoning: 'high',
          maxOutputTokens: 100,
          // What the core's `thinking: 'high'` adds.
          providerOptions: const {
            'google': {
              'thinkingConfig': {'includeThoughts': true},
            },
          },
        ),
      );
      const contents = [
        {
          'role': 'user',
          'parts': [
            {'text': 'x'},
          ],
        },
      ];
      expect(body('gemini-3-flash-preview'), {
        'contents': contents,
        'generationConfig': {
          'maxOutputTokens': 100,
          'thinkingConfig': {'thinkingLevel': 'high', 'includeThoughts': true},
        },
      });
      expect(body('gemini-2.5-flash'), {
        'contents': contents,
        'generationConfig': {
          'maxOutputTokens': 100,
          'thinkingConfig': {'thinkingBudget': 24576, 'includeThoughts': true},
        },
      });
    });

    test('thinking: Gemini 3+ takes thinkingLevel - the level, else the nearest lower the model '
        'has, else the nearest higher', () {
      // minimal .. high: 'none' is the lowest (thinking cannot be turned off there).
      expect(levels('gemini-3-flash-preview'), {
        'none': 'minimal',
        'minimal': 'minimal',
        'low': 'low',
        'medium': 'medium',
        'high': 'high',
        'xhigh': 'high',
        'max': 'high',
      });
      // low .. high: 'minimal' has nothing lower, so the next higher.
      expect(levels('gemini-3.1-pro-preview'), {
        'none': 'low',
        'minimal': 'low',
        'low': 'low',
        'medium': 'medium',
        'high': 'high',
        'xhigh': 'high',
        'max': 'high',
      });
      // low .. xhigh.
      expect(levels('gemini-4-neon'), {
        'none': 'low',
        'minimal': 'low',
        'low': 'low',
        'medium': 'medium',
        'high': 'high',
        'xhigh': 'xhigh',
        'max': 'xhigh',
      });
      // minimal, medium, high: 'low' goes DOWN to 'minimal'.
      expect(levels('gemini-nano-banana-3'), {
        'none': 'minimal',
        'minimal': 'minimal',
        'low': 'minimal',
        'medium': 'medium',
        'high': 'high',
        'xhigh': 'high',
        'max': 'high',
      });
      // minimal, high.
      expect(levels('gemini-3.1-flash-image-preview'), {
        'none': 'minimal',
        'minimal': 'minimal',
        'low': 'minimal',
        'medium': 'minimal',
        'high': 'high',
        'xhigh': 'high',
        'max': 'high',
      });
      // A level is the whole of it: no budget beside it.
      expect(thinkingOf('gemini-3-flash-preview', 'low'), {'thinkingLevel': 'low'});
    });

    test('thinking: Gemini 2.5 and earlier take thinkingBudget - a share of 65536, inside the '
        "model's bounds", () {
      // 0 .. 24576: 'none' turns thinking off.
      expect(budgets('gemini-2.5-flash'), {
        'none': 0,
        'minimal': 1311,
        'low': 6554,
        'medium': 19661,
        'high': 24576,
        'xhigh': 24576,
        'max': 24576,
      });
      // 128 .. 32768: thinking cannot be turned off, 'none' is the minimum.
      expect(budgets('gemini-2.5-pro'), {
        'none': 128,
        'minimal': 1311,
        'low': 6554,
        'medium': 19661,
        'high': 32768,
        'xhigh': 32768,
        'max': 32768,
      });
      // A budget is the whole of it: no level beside it.
      expect(thinkingOf('gemini-2.5-flash', 'low'), {'thinkingBudget': 6554});
      expect(thinkingOf('gemini-2.0-flash', 'medium'), {'thinkingBudget': 19661});
      // Gemini 3 Pro Image is the one Gemini 3 that takes a budget.
      expect(thinkingOf('gemini-3-pro-image-preview', 'max'), {'thinkingBudget': 32768});
      expect(thinkingOf('gemini-3-pro-image-preview', 'none'), {'thinkingBudget': 0});
      // The share with its bounds: below the minimum, above the maximum.
      expect(
        mapReasoningToProviderBudget(
          reasoning: 'minimal',
          maxOutputTokens: 1000,
          maxReasoningBudget: 5000,
        ),
        1024,
      );
      expect(
        mapReasoningToProviderBudget(
          reasoning: 'minimal',
          maxOutputTokens: 1000,
          maxReasoningBudget: 5000,
          minReasoningBudget: 0,
        ),
        20,
      );
      expect(
        mapReasoningToProviderBudget(
          reasoning: 'max',
          maxOutputTokens: 10000,
          maxReasoningBudget: 5000,
        ),
        5000,
      );
      expect(
        mapReasoningToProviderBudget(
          reasoning: 'none',
          maxOutputTokens: 10000,
          maxReasoningBudget: 5000,
        ),
        1024,
      );
    });

    test('thinking: a model that is not listed - by its family and version', () {
      List<String>? of(String id) => googleThinkingModel(id).levels;
      // A Gemini that is not a known 1.x / 2.x takes levels.
      expect(of('gemini-3.2-flash'), ['minimal', 'low', 'medium', 'high']);
      expect(of('gemini-3.9-flash'), ['low', 'medium', 'high']);
      expect(of('gemini-3.7-flash-preview'), ['low', 'medium', 'high']);
      expect(of('gemini-3.6-flash-preview'), ['minimal', 'low', 'medium', 'high']);
      expect(of('gemini-4.0-flash'), ['low', 'medium', 'high']);
      expect(of('gemini-3.9-flash-lite'), ['minimal', 'low', 'medium', 'high']);
      expect(of('gemini-5-pro'), ['low', 'medium', 'high']);
      expect(of('gemini-3.3-pro-preview'), ['low', 'medium', 'high']);
      expect(of('gemini-9-ultra'), ['minimal', 'low', 'medium', 'high']);
      expect(of('gemini-4-hydrogen-preview'), ['low', 'medium', 'high', 'xhigh']);
      expect(of('gemini-4-neon-2'), ['low', 'medium', 'high', 'xhigh']);
      // A prefixed id is not a listed one: the same rules by its name.
      expect(of('models/gemini-3-flash-preview'), ['minimal', 'low', 'medium', 'high']);
      expect(of('models/gemini-flash-latest'), ['low', 'medium', 'high']);
      expect(of('publishers/google/models/gemini-3-pro-preview'), ['low', 'medium', 'high']);
      expect(thinkingOf('models/gemini-3-flash-preview', 'max'), {'thinkingLevel': 'high'});
      // Known older generations, and everything that is not a Gemini: a budget.
      for (final id in [
        'gemini-1.5-flash',
        'gemini-1.5-pro-002',
        'gemini-pro',
        'gemini-pro-vision',
        'gemini-2.0-flash-exp',
        'gemini-2.5-flash-preview-05-20',
        'models/gemini-2.5-flash',
        'gemini-robotics-er-1.5-x',
        'gemma-4-27b-it',
        'tunedModels/mine',
      ]) {
        final m = googleThinkingModel(id);
        expect(m.takesLevel, isFalse, reason: id);
        expect((m.minBudget, m.maxBudget), (0, 24576), reason: id);
      }
      for (final id in ['gemini-2.5-pro-preview-06-05', 'models/gemini-2.5-pro']) {
        final m = googleThinkingModel(id);
        expect((m.takesLevel, m.minBudget, m.maxBudget), (false, 128, 32768), reason: id);
        expect(thinkingOf(id, 'none'), {'thinkingBudget': 128}, reason: id);
      }
      final image = googleThinkingModel('models/gemini-3-pro-image-preview');
      expect((image.takesLevel, image.minBudget, image.maxBudget), (false, 0, 32768));
      // The image exception is case-sensitive, as the SDK's.
      expect(googleThinkingModel('Gemini-3-Pro-Image').takesLevel, isTrue);
    });

    test("thinking: nothing asked - nothing sent; the options' own budget or level wins and "
        'nothing is derived beside it', () {
      expect(thinkingOf('gemini-3-flash-preview', null), '(not sent)');
      expect(thinkingOf('gemini-3-flash-preview', 'provider-default'), '(not sent)');
      expect(thinkingOf('gemini-2.5-flash', null), '(not sent)');
      expect(thinkingOf('gemini-2.5-flash', 'provider-default'), '(not sent)');
      // `ThinkingConfig(budgetTokens: ...)`: the budget, no level beside it (on a Gemini 3 too).
      expect(
        thinkingOf(
          'gemini-3-flash-preview',
          'high',
          config: {'thinkingBudget': 2000, 'includeThoughts': true},
        ),
        {'thinkingBudget': 2000, 'includeThoughts': true},
      );
      expect(thinkingOf('gemini-2.5-flash', 'high', config: {'thinkingLevel': 'low'}), {
        'thinkingLevel': 'low',
      });
      // Only `includeThoughts`: the level is still derived.
      expect(thinkingOf('gemini-2.5-pro', 'low', config: {'includeThoughts': false}), {
        'thinkingBudget': 6554,
        'includeThoughts': false,
      });
      expect(thinkingOf('gemini-3-flash-preview', null, config: {'includeThoughts': true}), {
        'includeThoughts': true,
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
