// Web search (`app/search.dart`, `app/search_ui.dart`): the choice of provider and model as the
// app makes it, each provider's request and answer, what a failure means, and the guards - the
// key only to its own provider's host, in a header, read at the call; POST only, no redirect;
// Google's key answered by name only for Google; a result's link http(s) only.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/search.dart';
import 'package:dudko_agent_app/app/search_ui.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:flutter_test/flutter_test.dart';

ModelInfo m(String id, {String? label, double? price, int? created}) => ModelInfo(
  id: id,
  label: label ?? id,
  tools: true,
  price: price == null ? null : (input: price, output: price),
  created: created,
);

// Shaped like a key, made here: no real credential is in this file.
final key = 'sk-${'Tq4w' * 10}';

class _NoModel extends LanguageModel {
  @override
  String get provider => 'google.generative-ai';
  @override
  String get modelId => 'none';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) => Stream.error(StateError('no'));
}

class Sent {
  Sent(this.request);
  final EgressRequest request;
}

EgressResponse answer(int status, Object? body, {Map<String, String> headers = const {}}) =>
    EgressResponse(
      status: status,
      headers: {'content-type': 'application/json', ...headers},
      url: '',
      body: Stream.value(utf8.encode(body is String ? body : jsonEncode(body))),
    );

final openaiAnswer = {
  'output': [
    {
      'type': 'web_search_call',
      'action': {
        'sources': [
          {'url': 'https://example.org/b', 'title': 'B'},
        ],
      },
    },
    {
      'type': 'message',
      'content': [
        {
          'type': 'output_text',
          'text': 'It is 42.',
          'annotations': [
            {
              'type': 'url_citation',
              'url': 'https://example.org/a',
              'title': 'A',
              'start_index': 0,
            },
          ],
        },
      ],
    },
  ],
  'usage': {'input_tokens': 10, 'output_tokens': 5},
};

class FakeStore implements CredentialStore {
  FakeStore(this.keys);
  final Map<String, String> keys;
  final asked = <String>[];
  @override
  Future<String?> getApiKey(String credentialRef) async {
    asked.add(credentialRef);
    return keys[credentialRef];
  }
}

({SearchEngine engine, List<Sent> sent, List<SearchFailure> failures, List<int> keyReads}) engine(
  String provider,
  String model, {
  EgressResponse Function(EgressRequest r)? reply,
  String? apiKey,
  String? baseUrl,
}) {
  final sent = <Sent>[];
  final failures = <SearchFailure>[];
  final keyReads = <int>[];
  final config = searchConfigOf(
    SearchChoice(provider: provider, label: provider, modelId: model),
    SearchDeps(
      key: () async {
        keyReads.add(1);
        return apiKey ?? key;
      },
      baseUrl: baseUrl,
      transport: (r) async {
        sent.add(Sent(r));
        final a = (reply ?? (_) => answer(200, openaiAnswer))(r);
        // Where the answer came from: the address asked (no hop).
        return EgressResponse(
          status: a.status,
          headers: a.headers,
          url: r.url.toString(),
          body: a.body,
        );
      },
      report: failures.add,
    ),
  )!;
  return (engine: config.engine!, sent: sent, failures: failures, keyReads: keyReads);
}

const opts = SearchOptions(maxResults: 5);

void main() {
  group('the choice', () {
    test('only providers with a search of their own can search (DeepSeek cannot)', () {
      expect(canSearch('google'), isTrue);
      expect(canSearch('openrouter'), isTrue);
      expect(canSearch('deepseek'), isFalse);
      expect(searchProviderIds.where(canSearch), searchProviderIds);
    });

    test('the provider: off is none; the person\'s, else the chat\'s own, else the first', () {
      const connected = ['deepseek', 'anthropic', 'openai'];
      expect(
        resolveSearchProvider(
          enabled: false,
          chosen: 'openai',
          operator: 'openai',
          connected: connected,
        ),
        isNull,
      );
      expect(
        resolveSearchProvider(
          enabled: true,
          chosen: 'openai',
          operator: null,
          connected: connected,
        ),
        'openai',
      );
      expect(
        resolveSearchProvider(
          enabled: true,
          chosen: 'google',
          operator: 'openai',
          connected: connected,
        ),
        'openai',
        reason: 'a provider not connected is never the one',
      );
      expect(
        resolveSearchProvider(
          enabled: true,
          chosen: null,
          operator: 'deepseek',
          connected: connected,
        ),
        'anthropic',
      );
    });

    test('the model: the person\'s while it can search, else the app\'s pick', () {
      final listed = [m('gpt-4o'), m('gpt-4o-mini'), m('text-embedding-3-small')];
      final auto = pickSearchModel('openai', listed)!;
      expect(auto.chosen, isFalse);
      expect(
        searchModels('openai', listed).map((x) => x.id),
        isNot(contains('text-embedding-3-small')),
      );
      final chosen = pickSearchModel('openai', listed, 'gpt-4o')!;
      expect((chosen.model.id, chosen.chosen), ('gpt-4o', true));
      expect(pickSearchModel('openai', listed, 'text-embedding-3-small')!.chosen, isFalse);
      expect(pickSearchModel('openai', [m('text-embedding-3-small')]), isNull);
    });
  });

  group('requests and answers', () {
    test('OpenAI: the Responses API with its web_search tool, the sources read', () async {
      final e = engine('openai', 'gpt-4o-mini');
      final a = await e.engine('weather in Oslo', opts) as SearchEngineAnswer;
      final r = e.sent.single.request;
      expect(r.url.toString(), 'https://api.openai.com/v1/responses');
      final body = jsonDecode(r.body!) as Map;
      expect(body['model'], 'gpt-4o-mini');
      expect((body['tools'] as List).single, {'type': 'web_search'});
      expect(a.results, hasLength(2));
      expect(a.summary, 'It is 42.');
      expect(a.note, contains('OpenAI'));
    });

    test('Kimi and Qwen: their region\'s endpoint', () async {
      final e = engine('qwen', 'qwen-plus', baseUrl: 'https://dashscope-intl.aliyuncs.com/v1');
      await e.engine('q', opts);
      expect(e.sent.single.request.url.host, 'dashscope-intl.aliyuncs.com');
    });

    test('Anthropic: the Messages API with web_search, one use', () async {
      final e = engine(
        'anthropic',
        'claude-haiku-4-5',
        reply: (_) => answer(200, {
          'content': [
            {
              'type': 'web_search_tool_result',
              'content': [
                {'type': 'web_search_result', 'url': 'https://example.org/x', 'title': 'X'},
              ],
            },
            {'type': 'text', 'text': 'Done.'},
          ],
          'usage': {'input_tokens': 3, 'output_tokens': 2},
        }),
      );
      final a = await e.engine('q', opts) as SearchEngineAnswer;
      final r = e.sent.single.request;
      expect(r.url.toString(), 'https://api.anthropic.com/v1/messages');
      final tool = ((jsonDecode(r.body!) as Map)['tools'] as List).single as Map;
      expect(tool['max_uses'], 1);
      expect(a.results, hasLength(1));
    });

    test('Google: the core\'s own provider, its key read by name', () {
      final c = searchConfigOf(
        const SearchChoice(provider: 'google', label: 'Google', modelId: 'gemini-2.5-flash-lite'),
        SearchDeps(key: () async => key, report: (_) {}),
      )!;
      expect(
        (c.provider, c.credentialRef, c.model),
        ('google', googleKeyRef, 'gemini-2.5-flash-lite'),
      );
      expect(c.engine, isNull);
    });

    test('DeepSeek has no search: no config', () {
      expect(
        searchConfigOf(
          const SearchChoice(provider: 'deepseek', label: 'DeepSeek', modelId: 'deepseek-chat'),
          SearchDeps(key: () async => key, report: (_) {}),
        ),
        isNull,
      );
    });
  });

  group('failures', () {
    test('a status says why, in the app\'s words; reported, and the run goes on', () async {
      for (final (status, kind) in [
        (429, SearchFailureKind.quota),
        (401, SearchFailureKind.refused),
        (402, SearchFailureKind.noBalance),
        (404, SearchFailureKind.notOffered),
        (500, SearchFailureKind.failed),
      ]) {
        final e = engine('openai', 'gpt-4o', reply: (_) => answer(status, {'error': {}}));
        await expectLater(e.engine('q', opts), throwsA(isA<StateError>()));
        expect(e.failures.single.kind, kind, reason: '$status');
        expect(searchReasonText(e.failures.single), isNotEmpty);
      }
    });

    test('Kimi without balance; Qwen in arrears', () {
      expect(
        searchFailureOf('kimi', (
          status: 429,
          body: {
            'error': {'type': 'exceeded_current_quota_error'},
          },
        )),
        SearchFailureKind.noBalance,
      );
      expect(
        searchFailureOf('qwen', (
          status: 400,
          body: {
            'error': {'code': 'Arrearage'},
          },
        )),
        SearchFailureKind.noBalance,
      );
    });
  });

  group('beside web_fetch', () {
    final search = SearchConfig(
      engine: (query, options) async => [
        for (final url in [
          'https://en.wikipedia.org/wiki/A',
          'https://news.example.com/b',
          'https://denied.example.org/c',
          'https://router.local/d',
        ])
          {'title': url, 'url': url},
      ],
    );
    Future<List<Object?>> found(AgentTool tool) async {
      final out = await tool.execute!({'query': 'q'}, ToolCallOptions(toolCallId: 'c'));
      return [for (final r in (out as Map)['results'] as List) (r as Map)['url']];
    }

    test('a search is not cut to the hosts to read; denied and internal ones stay out', () async {
      final config = withWebSearch(
        AgentConfig(
          model: _NoModel(),
          egress: const EgressPolicy(allow: ['en.wikipedia.org'], deny: ['denied.example.org']),
        ),
        search,
        null,
      );
      expect(config.search, isNull, reason: 'the core would filter by `egress`');
      expect(await found(config.tools![webSearchTool]!), [
        'https://en.wikipedia.org/wiki/A',
        'https://news.example.com/b',
      ]);
    });

    test('without it the search is the core\'s own', () {
      final config = withWebSearch(AgentConfig(model: _NoModel()), search, null);
      expect(config.search, same(search));
      expect(config.tools, isNull);
    });
  });

  group('guards', () {
    test('guard: the key goes in a header only - never in the address or the body', () async {
      final e = engine('openai', 'gpt-4o');
      await e.engine('q', opts);
      final r = e.sent.single.request;
      expect(r.headers['authorization'], 'Bearer $key');
      expect(r.url.toString(), isNot(contains(key)));
      expect(r.body, isNot(contains(key)));
    });

    test('guard: the key is read from the vault at the call, not kept', () async {
      final e = engine('openai', 'gpt-4o');
      await e.engine('a', opts);
      await e.engine('b', opts);
      expect(e.keyReads, hasLength(2));
    });

    test('guard: no key, no request', () async {
      final e = engine('openai', 'gpt-4o', apiKey: '');
      await expectLater(e.engine('q', opts), throwsA(isA<StateError>()));
      expect(e.sent, isEmpty);
      expect(e.failures.single.kind, SearchFailureKind.refused);
    });

    test('guard: POST, never a redirect followed', () async {
      final e = engine(
        'openai',
        'gpt-4o',
        reply: (_) => answer(302, '', headers: {'location': 'https://elsewhere.example/'}),
      );
      await expectLater(e.engine('q', opts), throwsA(isA<StateError>()));
      expect(e.sent, hasLength(1));
      expect(e.sent.single.request.method, 'POST');
      expect(e.sent.single.request.followRedirects, isFalse);
    });

    test('guard: an endpoint that is not https is refused before a byte is sent', () async {
      final e = engine('kimi', 'kimi-k2', baseUrl: 'http://api.moonshot.ai/v1');
      await expectLater(e.engine('q', opts), throwsA(isA<StateError>()));
      expect(e.sent, isEmpty);
      expect(e.failures.single.kind, SearchFailureKind.network);
    });

    test('guard: Google\'s key by name only for Google, the stages\' store asked first', () async {
      final inner = FakeStore({'openai': 'stage-key'});
      final googleReads = <int>[];
      final store = SearchKeyStore(inner, () async {
        googleReads.add(1);
        return 'google-key';
      });
      expect(await store.getApiKey('openai'), 'stage-key');
      expect(await store.getApiKey('anthropic'), isNull);
      expect(googleReads, isEmpty, reason: 'another ref never reaches Google\'s key');
      expect(await store.getApiKey(googleKeyRef), 'google-key');
      expect(googleReads, hasLength(1));
      final withGoogle = SearchKeyStore(FakeStore({'google': 'stage-google'}), () async => 'x');
      expect(await withGoogle.getApiKey(googleKeyRef), 'stage-google');
    });

    test('guard: a result links http(s) only; texts bounded', () {
      final v = webSearchOf({
        'query': 'q',
        'results': [
          {'url': 'javascript:alert(1)', 'title': 'bad'},
          {'url': 'data:text/html,x', 'title': 'bad'},
          {'url': 'ftp://files.example/x', 'title': 'bad'},
          {'url': 'file://host.example/etc/passwd', 'title': 'bad'},
          {'url': 'https://ok.example/p', 'title': 'T' * 500, 'snippet': 's' * 900},
          {'url': 'http://plain.example/', 'title': ''},
        ],
        'filtered': 2,
        'truncated': true,
      })!;
      expect(v.results.map((r) => r.host), ['ok.example', 'plain.example']);
      expect(v.results.first.title.length, 200);
      expect(v.results.first.snippet.length, 400);
      expect(v.results.last.title, 'plain.example');
      expect((v.filtered, v.truncated), (2, true));
      expect(webSearchOf('{"query":"q","results":[]}')!.results, isEmpty);
      expect(webSearchOf('not json'), isNull);
      expect(webSearchOf({'results': []}), isNull);
    });

    test('guard: the settings hold a known provider and never a key as a model', () {
      expect(DemoSettings().webSearch, isFalse, reason: 'off until the person turns it on');
      expect(DemoSettings({'searchProvider': 'evil'}).searchProvider, '');
      expect(DemoSettings({'searchProvider': 'deepseek'}).searchProvider, '');
      expect(DemoSettings({'searchProvider': 'openai'}).searchProvider, 'openai');
      expect(DemoSettings({'searchModel': key}).searchModel, '');
      expect(DemoSettings({'searchModel': 'gpt-4o'}).searchModel, 'gpt-4o');
    });
  });
}
