// OpenRouter, Qwen and Kimi as provider types, an assistant turn's reasoning sent back as each
// provider's AI SDK package sends it, and the person's own servers (`ServerSpec`): the base URL,
// the headers, the client that sends nothing outside the base.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';

Future<OpenAICompatibleModel> build(ProviderModelSpec spec) async =>
    await buildModelFromStage(
          resolveStage(spec, null, 'planner'),
          credentials: MapCredentialStore({'k': 'sk-test'}),
        )
        as OpenAICompatibleModel;

/// A tool loop's history: user, assistant (reasoning + a call), tool result, user, assistant.
List<ModelMessage> history({bool reasoningOnLast = true}) => [
  ModelMessage.user('first'),
  const ModelMessage('assistant', [
    ReasoningPart('thought one'),
    TextPart('a'),
    ToolCallPart(toolCallId: 'c1', toolName: 't', input: {}),
  ]),
  const ModelMessage('tool', [
    ToolResultPart(toolCallId: 'c1', toolName: 't', output: ToolResultOutput('text', 'ok')),
  ]),
  ModelMessage.user('second'),
  ModelMessage('assistant', [
    if (reasoningOnLast) const ReasoningPart('thought two'),
    const TextPart('b'),
    const ToolCallPart(toolCallId: 'c2', toolName: 't', input: {}),
  ]),
  const ModelMessage('tool', [
    ToolResultPart(toolCallId: 'c2', toolName: 't', output: ToolResultOutput('text', 'ok')),
  ]),
];

List<Object?> sentReasoning(OpenAICompatibleModel m, List<ModelMessage> messages) {
  final body = m.requestBody(ModelCallOptions(messages: messages, temperature: 0.3), stream: false);
  return [
    for (final msg in body['messages']! as List)
      if ((msg as Map)['role'] == 'assistant')
        msg.containsKey('reasoning_content') ? msg['reasoning_content'] : '<absent>',
  ];
}

void main() {
  group('the new provider types', () {
    test('OpenRouter, Qwen (both regions) and Kimi (both regions): base URLs, names', () async {
      final or = await build(
        const ProviderModelSpec(providerType: 'openrouter', model: 'x/y', credentialRef: 'k'),
      );
      expect(or.baseURL, 'https://openrouter.ai/api/v1');
      expect(or.provider, 'openrouter.chat');
      final qwen = await build(
        const ProviderModelSpec(providerType: 'qwen', model: 'qwen4-max', credentialRef: 'k'),
      );
      expect(qwen.baseURL, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
      final qwenCn = await build(
        ProviderModelSpec(
          providerType: 'qwen',
          model: 'qwen4-max',
          credentialRef: 'k',
          baseURL: regionBaseUrl('qwen', 'cn'),
        ),
      );
      expect(qwenCn.baseURL, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
      final kimi = await build(
        const ProviderModelSpec(providerType: 'kimi', model: 'kimi-k3', credentialRef: 'k'),
      );
      expect(kimi.baseURL, 'https://api.moonshot.ai/v1');
      expect(kimi.provider, 'moonshotai.chat');
      expect(regionBaseUrl('kimi', 'cn'), 'https://api.moonshot.cn/v1');
      expect(regionBaseUrl('kimi', null), 'https://api.moonshot.ai/v1');
      expect(providerTypes, containsAll(['openrouter', 'qwen', 'kimi']));
    });
    test('guard: a region that is not one of the provider\'s is refused', () {
      expect(
        () => regionBaseUrl('qwen', 'evil.example'),
        throwsA(isA<ProviderError>().having((e) => e.code, 'code', 'invalid-credential')),
      );
    });
  });

  group("an assistant turn's reasoning goes back as the provider's SDK sends it", () {
    test(
      'DeepSeek V4 (and an unknown id): on every assistant turn, empty when it had none',
      () async {
        for (final id in ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-v5-new']) {
          final m = await build(
            ProviderModelSpec(providerType: 'deepseek', model: id, credentialRef: 'k'),
          );
          expect(sentReasoning(m, history()), ['thought one', 'thought two'], reason: id);
          expect(sentReasoning(m, history(reasoningOnLast: false)), [
            'thought one',
            '',
          ], reason: id);
        }
      },
    );
    test('DeepSeek before V4: never before the last user message', () async {
      for (final id in ['deepseek-reasoner', 'deepseek-chat', 'deepseek-v3.2']) {
        final m = await build(
          ProviderModelSpec(providerType: 'deepseek', model: id, credentialRef: 'k'),
        );
        expect(sentReasoning(m, history()), ['<absent>', 'thought two'], reason: id);
        expect(sentReasoning(m, history(reasoningOnLast: false)), ['<absent>', '<absent>']);
      }
    });
    test('Kimi, Qwen and your server: when the turn has reasoning', () async {
      for (final type in ['kimi', 'qwen', 'openai-compatible']) {
        final m = await build(
          ProviderModelSpec(
            providerType: type,
            model: 'm',
            credentialRef: 'k',
            baseURL: type == 'openai-compatible' ? 'http://localhost:1/v1' : null,
          ),
        );
        expect(sentReasoning(m, history()), ['thought one', 'thought two'], reason: type);
        expect(sentReasoning(m, history(reasoningOnLast: false)), ['thought one', '<absent>']);
      }
    });
    test('OpenAI, xAI, OpenRouter: never', () async {
      for (final type in ['openai', 'xai', 'openrouter']) {
        final m = await build(
          ProviderModelSpec(providerType: type, model: 'm', credentialRef: 'k'),
        );
        expect(sentReasoning(m, history()), ['<absent>', '<absent>'], reason: type);
      }
    });
    test("Kimi's fixed-sampling models take no temperature; the others keep it", () async {
      Future<Object?> temperature(String id) async {
        final m = await build(
          ProviderModelSpec(providerType: 'kimi', model: id, credentialRef: 'k'),
        );
        return m.requestBody(
          ModelCallOptions(messages: [ModelMessage.user('x')], temperature: 0.3),
          stream: false,
        )['temperature'];
      }

      expect(await temperature('kimi-k3'), isNull);
      expect(await temperature('kimi-k3.1-pro'), isNull);
      expect(await temperature('moonshot-v1-8k'), 0.3);
      expect(await temperature('kimi-k9-unknown'), 0.3);
    });
  });

  // The expected fields are what the AI SDK's packages of the web app send (`@ai-sdk/deepseek`
  // 3.0.105, `@ai-sdk/moonshotai` 3.0.111, `@ai-sdk/openai-compatible` 3.0.112).
  group("a thinking level in the request, as the provider's AI SDK package says it", () {
    const levels = <String?>[
      null,
      'provider-default',
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ];
    const nothing = <String, Object?>{};
    const on = <String, Object?>{
      'thinking': {'type': 'enabled'},
    };
    const off = <String, Object?>{
      'thinking': {'type': 'disabled'},
    };
    Map<String, Object?> effort(String level) => {'reasoning_effort': level};

    /// The thinking fields of the request at each of [levels].
    Future<List<Map<String, Object?>>> sent(
      String type,
      String model, {
      Map<String, Object?>? options,
    }) async {
      final m = await build(
        ProviderModelSpec(
          providerType: type,
          model: model,
          credentialRef: 'k',
          baseURL: type == 'openai-compatible' || type == 'cloudflare-gateway'
              ? 'http://localhost:1/v1'
              : null,
        ),
      );
      return [
        for (final level in levels)
          {
            for (final e
                in m
                    .requestBody(
                      ModelCallOptions(
                        messages: [ModelMessage.user('x')],
                        reasoning: level,
                        providerOptions: options == null ? null : {m.providerName: options},
                      ),
                      stream: false,
                    )
                    .entries)
              if (e.key == 'reasoning_effort' || e.key == 'thinking') e.key: e.value,
          },
      ];
    }

    test('DeepSeek: thinking on or off, and an effort of low, high or max', () async {
      for (final id in ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-reasoner']) {
        expect(await sent('deepseek', id), [
          nothing,
          nothing,
          off,
          {...on, ...effort('low')},
          {...on, ...effort('low')},
          {...on, ...effort('low')},
          {...on, ...effort('high')},
          {...on, ...effort('high')},
          {...on, ...effort('max')},
        ], reason: id);
      }
    });

    test("DeepSeek: the call's own options win over the level", () async {
      Future<Map<String, Object?>> at(Map<String, Object?> options) async =>
          (await sent('deepseek', 'deepseek-v4-pro', options: options))[levels.indexOf('low')];
      expect(await at({'reasoningEffort': 'medium'}), {...on, ...effort('high')});
      expect(await at({'reasoningEffort': 'xhigh'}), {...on, ...effort('max')});
      expect(
        await at({
          'thinking': {'type': 'adaptive'},
        }),
        {...on, ...effort('low')},
      );
      // The level 'none' names no effort, even with thinking forced on.
      final forced = await sent(
        'deepseek',
        'deepseek-v4-pro',
        options: {
          'thinking': {'type': 'enabled'},
        },
      );
      expect(forced[levels.indexOf('none')], on);
      // Thinking off: no effort goes with it.
      expect(
        await at({
          'thinking': {'type': 'disabled'},
          'reasoningEffort': 'high',
        }),
        off,
      );
    });

    test('Kimi K3 always reasons: an effort of low, high or max, no thinking field', () async {
      for (final id in ['kimi-k3', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed']) {
        expect(await sent('kimi', id), [
          nothing,
          nothing,
          effort('low'),
          effort('low'),
          effort('low'),
          effort('low'),
          effort('high'),
          effort('high'),
          effort('max'),
        ], reason: id);
      }
      final own = await sent('kimi', 'kimi-k3', options: {'reasoningEffort': 'max'});
      expect(own, List.filled(levels.length, effort('max')));
    });

    test('Kimi K2.5 and K2.6: thinking on or off, never an effort', () async {
      for (final id in ['kimi-k2.5', 'kimi-k2.6']) {
        expect(await sent('kimi', id), [nothing, nothing, off, on, on, on, on, on, on], reason: id);
        expect(await sent('kimi', id, options: {'reasoningEffort': 'high'}), [
          nothing,
          nothing,
          off,
          on,
          on,
          on,
          on,
          on,
          on,
        ], reason: id);
      }
    });

    test('Kimi K2.7 Code thinks on its own: nothing is sent for a level', () async {
      for (final id in ['kimi-k2.7-code', 'kimi-k2.7-code-highspeed']) {
        expect(await sent('kimi', id), List.filled(levels.length, nothing), reason: id);
        expect(
          await sent(
            'kimi',
            id,
            options: {
              'thinking': {'type': 'enabled'},
            },
          ),
          List.filled(levels.length, on),
          reason: id,
        );
        expect(
          await sent(
            'kimi',
            id,
            options: {
              'thinking': {'type': 'disabled'},
            },
          ),
          List.filled(levels.length, nothing),
          reason: id,
        );
      }
    });

    test('Moonshot v1 does not reason; a Kimi model not listed is left to the API', () async {
      expect(await sent('kimi', 'moonshot-v1-8k'), List.filled(levels.length, nothing));
      expect(await sent('kimi', 'kimi-k9'), [
        nothing,
        nothing,
        off,
        effort('low'),
        effort('low'),
        effort('low'),
        effort('high'),
        effort('high'),
        effort('max'),
      ]);
    });

    test("Qwen, the Cloudflare gateway and your server: the level as it is, 'none' too", () async {
      for (final type in ['qwen', 'cloudflare-gateway', 'openai-compatible']) {
        expect(await sent(type, 'some-model'), [
          for (final level in levels)
            level == null || level == 'provider-default' ? nothing : effort(level),
        ], reason: type);
        expect(
          await sent(type, 'some-model', options: {'reasoningEffort': 'own'}),
          List.filled(levels.length, effort('own')),
          reason: type,
        );
      }
    });

    test(
      "OpenRouter, xAI and the Vercel gateway: the level as it is, nothing for 'none'",
      () async {
        for (final type in ['openrouter', 'xai', 'gateway']) {
          expect(await sent(type, 'some-model'), [
            for (final level in levels)
              level == null || level == 'provider-default' || level == 'none'
                  ? nothing
                  : effort(level),
          ], reason: type);
        }
      },
    );
  });

  group('your server: the base URL', () {
    const ok = {
      'http://localhost:11434': 'http://localhost:11434/v1',
      'localhost:1234': 'http://localhost:1234/v1',
      'http://127.0.0.1:8080/v1/': 'http://127.0.0.1:8080/v1',
      'https://llm.example.com/v1/chat/completions': 'https://llm.example.com/v1',
      'https://llm.example.com/models': 'https://llm.example.com',
      'https://gw.example.com/openai/v1/models/': 'https://gw.example.com/openai/v1',
      'HTTP://LOCALHOST:11434': 'http://localhost:11434/v1',
    };
    for (final MapEntry(:key, :value) in ok.entries) {
      test('$key → $value', () => expect(checkLocalUrl(key).url, value));
    }
    const refused = {
      '': 'invalid',
      'https:host': 'invalid',
      'http://nonsense here': 'invalid',
      'javascript:alert(1)': 'scheme',
      'data:text/plain,x': 'scheme',
      'file:///etc/passwd': 'scheme',
      'ftp://host': 'scheme',
      'ws://localhost:1': 'scheme',
      'mailto:x': 'scheme',
      'javascript:1': 'scheme',
      'data:1': 'scheme',
      'http://192.168.1.2:11434': 'insecure-host',
      'http://[::1]:11434': 'insecure-host',
      'http://0.0.0.0:1': 'insecure-host',
      'http://llm.example.com': 'insecure-host',
      'https://user:pass@llm.example.com': 'userinfo',
      'http://u@localhost:1': 'userinfo',
      'https://llm.example.com/v1?key=x': 'query',
      'https://llm.example.com/v1#x': 'query',
      'https://llm.example.com/v1?': 'query',
    };
    for (final MapEntry(:key, :value) in refused.entries) {
      test('guard: "$key" refused ($value)', () => expect(checkLocalUrl(key).problem, value));
    }
    test('guard: a base URL over 500 characters is refused', () {
      expect(checkLocalUrl('https://h.example/${'a' * 500}').problem, 'invalid');
    });
    test('guard: what is under the base, and what is not', () {
      const base = 'https://gw.example.com/openai/v1';
      expect(isUnderBase('$base/models', base), isTrue);
      expect(isUnderBase(base, base), isTrue);
      for (final url in [
        'https://gw.example.com/openai/v10/models',
        'https://gw.example.com/other',
        'https://evil.example.com/openai/v1/models',
        'http://gw.example.com/openai/v1/models',
        'https://gw.example.com:444/openai/v1/models',
        'https://u:p@gw.example.com/openai/v1/models',
      ]) {
        expect(isUnderBase(url, base), isFalse, reason: url);
      }
      expect(isUnderBase('https://h.example/anything', 'https://h.example'), isTrue);
    });
  });

  group('your server: the spec', () {
    test('from the app\'s credential fields; anything but native / yes is the safe value', () {
      final s = ServerSpec.fromCredential('main', {
        'baseUrl': 'localhost:11434',
        'tools': 'native',
        'images': 'yes',
        'window': "32'768",
        'imageModel': ' x/z-image ',
        'imageEdits': 'yes',
        'speechModel': 'tts-1',
      }, name: 'My box');
      expect(s.provider, 'local:main');
      expect(s.checkedBaseUrl, 'http://localhost:11434/v1');
      expect(s.tools, ServerToolMode.native);
      expect(
        (s.vision, s.window, s.imageModel, s.imageEdits, s.speechModel),
        (true, 32768, 'x/z-image', true, 'tts-1'),
      );
      final plain = ServerSpec.fromCredential('b', {
        'baseUrl': 'https://h.example',
        'tools': 'yes',
      });
      expect((plain.tools, plain.vision, plain.window), (ServerToolMode.prompted, false, null));
      expect(plain.name, 'b');
    });
    test('guard: a window that is not a number in range is refused', () {
      for (final w in ['1000', '10000001', '12k', '-4096']) {
        expect(
          () => ServerSpec.fromCredential('a', {'baseUrl': 'https://h.example', 'window': w}),
          throwsA(isA<ProviderError>().having((e) => e.code, 'code', 'local-window')),
          reason: w,
        );
      }
    });
    test('guard: a server id is 1-24 lowercase letters and digits', () {
      for (final id in ['', 'A', 'a-b', 'a' * 25, '../x']) {
        expect(() => ServerSpec(id: id, baseUrl: 'https://h.example'), throwsArgumentError);
      }
    });
    test('its model spec: openai-compatible, the checked base, the key by its ref', () {
      final s = ServerSpec(
        id: 'gw',
        baseUrl: 'https://gw.example.com/v1/models',
        keyRef: 'gw-key',
        headers: {'cf-aig-authorization': 'Bearer x'},
      );
      final spec = s.modelSpec('llama');
      expect(
        (spec.providerType, spec.baseURL, spec.credentialRef, spec.apiKey),
        ('openai-compatible', 'https://gw.example.com/v1', 'gw-key', null),
      );
      expect(spec.headers, {'cf-aig-authorization': 'Bearer x'});
      expect(
        () => ServerSpec(id: 'x', baseUrl: 'http://10.0.0.2:1').modelSpec('m'),
        throwsA(isA<ProviderError>().having((e) => e.code, 'code', 'local-url-insecure')),
      );
    });
    test('guard: no key, no Authorization header; the key read at each call', () async {
      final store = MemoryCredentialStore();
      final s = ServerSpec(id: 'a', baseUrl: 'https://h.example', keyRef: 'a-key');
      expect((await s.requestHeaders(store)).containsKey('authorization'), isFalse);
      await store.setApiKey('a-key', 'one');
      expect((await s.requestHeaders(store))['authorization'], 'Bearer one');
      await store.setApiKey('a-key', 'two');
      expect((await s.requestHeaders(store))['authorization'], 'Bearer two');
    });
    test(
      'guard: header names - forbidden, hop-by-hop, Proxy-*, Sec-*, not a token, duplicates',
      () {
        for (final name in [
          'Authorization',
          'cookie',
          'Host',
          'Content-Type',
          'Transfer-Encoding',
          'Proxy-Authorization',
          'Sec-Fetch-Mode',
          'bad name',
          'x:y',
          '',
          'a' * 65,
        ]) {
          expect(
            () => checkServerHeaders({name: 'v'}),
            throwsA(isA<ProviderError>().having((e) => e.code, 'code', 'local-header')),
            reason: name,
          );
        }
        expect(
          () => checkServerHeaders({'X-Key': 'a', 'x-key': 'b'}),
          throwsA(isA<ProviderError>()),
        );
        expect(checkServerHeaders({'cf-aig-authorization': 'Bearer t'}), {
          'cf-aig-authorization': 'Bearer t',
        });
      },
    );
    test(
      'guard: header values - one line, no control character, no surrounding space, bounded; the error names the header, never the value',
      () {
        for (final value in ['a\r\nX-Evil: 1', 'a\nb', 'a\u0000', ' a', 'a ', '', 'x' * 4097]) {
          try {
            checkServerHeaders({'X-Key': value});
            fail('accepted ${value.length}');
          } on ProviderError catch (e) {
            expect(e.code, 'local-header');
            expect(e.detail, {'name': 'X-Key'});
            expect('$e', isNot(contains(value.isEmpty ? '\u0001' : value)));
          }
        }
      },
    );
    test('guard: at most 8 headers', () {
      expect(
        () => checkServerHeaders({for (var i = 0; i < 9; i++) 'x-h$i': 'v'}),
        throwsA(isA<ProviderError>()),
      );
    });
    test('headers kept as JSON in the store: checked the same', () async {
      final store = MapCredentialStore({
        'h': '{"X-Team":"t1"}',
        'bad': '{"Cookie":"x"}',
        'nj': '[1]',
      });
      final s = ServerSpec(id: 'a', baseUrl: 'https://h.example', headersRef: 'h');
      expect(await s.requestHeaders(store), {'X-Team': 't1'});
      for (final ref in ['bad', 'nj']) {
        await expectLater(
          ServerSpec(id: 'a', baseUrl: 'https://h.example', headersRef: ref).requestHeaders(store),
          throwsA(isA<ProviderError>()),
        );
      }
    });
    test('the stored list of servers: checked when read', () {
      expect(
        parseServers([
          {'id': 'a', 'name': '  Box\none '},
          {'id': 'a', 'name': 'again'},
          {'id': 'Bad', 'name': 'x'},
          'junk',
          {'id': 'b'},
          for (var i = 0; i < 20; i++) {'id': 'n$i', 'name': 'n'},
        ]).length,
        12,
      );
      expect(
        parseServers([
          {'id': 'a', 'name': '  Box\none '},
        ]).single,
        (id: 'a', name: 'Box one'),
      );
      expect(parseServers('x'), isEmpty);
      expect(cleanServerName('x' * 50).length, 40);
    });
  });

  group('your server: the client', () {
    test('guard: a request outside the base is refused before it leaves', () async {
      final sent = <http.BaseRequest>[];
      final inner = MockClient((r) async {
        sent.add(r);
        return http.Response('{}', 200);
      });
      final c = ServerClient('https://gw.example.com/v1', inner: inner, extra: {'X-Team': 't'});
      await c.get(Uri.parse('https://gw.example.com/v1/models'));
      expect(sent.single.headers['X-Team'], 't');
      expect(sent.single.followRedirects, isFalse);
      for (final url in [
        'https://gw.example.com/v2/models',
        'https://evil.example.com/v1/models',
        'http://gw.example.com/v1/models',
      ]) {
        await expectLater(
          c.get(Uri.parse(url)),
          throwsA(isA<ProviderError>().having((e) => e.code, 'code', 'local-url-outside')),
        );
      }
      expect(sent, hasLength(1), reason: 'nothing outside the base was sent');
    });
  });
}
