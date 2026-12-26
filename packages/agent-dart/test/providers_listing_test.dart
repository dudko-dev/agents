// The model listings (`listModels`): a request per provider on a scripted client, and the guards
// of reading an untrusted listing with a key - the key in a header only, read at each call, never
// in a URL or an error; no redirect followed; the body capped (declared and streamed); JSON only;
// the schema (a page that does not fit refused, an item that does not fit dropped); a region and
// a provider the host did not enable refused before anything is sent.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';

const key = 'sk-SECRET-123';
Object? fixture(String name) => jsonDecode(File('test/fixtures/models/$name').readAsStringSync());

/// A scripted provider: answers by path, records every request.
class Script {
  Script(this.answer);
  final FutureOr<http.Response> Function(http.Request r) answer;
  final requests = <http.Request>[];
  late final client = MockClient((r) async {
    requests.add(r);
    return answer(r);
  });
}

http.Response json(Object? body, {int status = 200, Map<String, String> headers = const {}}) =>
    http.Response(
      jsonEncode(body),
      status,
      headers: {'content-type': 'application/json', ...headers},
    );

ListingConfig config(
  Script s, {
  Set<String> enabled = const {
    'google',
    'anthropic',
    'openai',
    'openrouter',
    'deepseek',
    'qwen',
    'kimi',
    'local',
  },
  CredentialStore? store,
  Map<String, String> regions = const {},
  List<ServerSpec> servers = const [],
}) => ListingConfig(
  enabled: enabled,
  credentials:
      store ??
      MapCredentialStore({
        for (final p in ['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'qwen', 'kimi'])
          p: key,
      }),
  regions: regions,
  servers: servers,
  client: s.client,
  embeddingsTimeout: const Duration(seconds: 2),
);

Matcher code(String c) => isA<ProviderError>().having((e) => e.code, 'code', c);

void main() {
  group('each provider: its endpoint, its header, the same models as its parser', () {
    test('Google: x-goog-api-key, paginated by pageToken', () async {
      final page = fixture('google-models.json')! as Map;
      final s = Script((r) {
        final token = r.url.queryParameters['pageToken'];
        if (token == null) return json({...page, 'nextPageToken': 'p2'});
        return json({'models': <Object>[]});
      });
      final l = await listModels('google', config(s), now: 5);
      expect(s.requests.map((r) => r.url.host).toSet(), {'generativelanguage.googleapis.com'});
      expect(s.requests.map((r) => r.url.queryParameters['pageToken']), [null, 'p2']);
      expect(s.requests.first.headers['x-goog-api-key'], key);
      expect(l.models.map((m) => m.id), parseGoogleModels(page).map((m) => m.id));
      expect(l.fetchedAt, 5);
    });
    test('guard: Google stops on a repeated page token, and after 20 pages', () async {
      final repeat = Script((r) => json({'models': <Object>[], 'nextPageToken': 'same'}));
      await listModels('google', config(repeat));
      expect(repeat.requests, hasLength(2));
      var n = 0;
      final endless = Script((r) => json({'models': <Object>[], 'nextPageToken': 't${n++}'}));
      await listModels('google', config(endless));
      expect(endless.requests, hasLength(20));
    });
    test('Anthropic: x-api-key and the version, paginated by after_id', () async {
      final pages = (fixture('anthropic-models.json')! as Map)['pages'] as List;
      final s = Script((r) {
        final after = r.url.queryParameters['after_id'];
        return json(after == null ? pages[0] : pages[1]);
      });
      final l = await listModels('anthropic', config(s));
      expect(s.requests.first.url.toString(), 'https://api.anthropic.com/v1/models?limit=1000');
      expect(s.requests.first.headers['x-api-key'], key);
      expect(s.requests.first.headers['anthropic-version'], '2023-06-01');
      // Anthropic answers a browser's call (Flutter web) only with this opt-in.
      expect(s.requests.first.headers['anthropic-dangerous-direct-browser-access'], 'true');
      expect(l.models.length, [for (final p in pages) ...parseAnthropicModels(p)].length);
    });
    test('OpenAI, DeepSeek, Qwen and Kimi: Bearer, their own hosts; the regions', () async {
      final s = Script(
        (r) => json({
          'data': [
            {'id': 'kimi-k3', 'created': 1},
          ],
        }),
      );
      for (final p in ['openai', 'deepseek', 'qwen', 'kimi']) {
        await listModels(p, config(s));
      }
      await listModels('qwen', config(s, regions: {'qwen': 'cn'}));
      await listModels('kimi', config(s, regions: {'kimi': 'cn'}));
      expect(
        [for (final r in s.requests) '${r.url}'],
        [
          'https://api.openai.com/v1/models',
          'https://api.deepseek.com/models',
          'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models',
          'https://api.moonshot.ai/v1/models',
          'https://dashscope.aliyuncs.com/compatible-mode/v1/models',
          'https://api.moonshot.cn/v1/models',
        ],
      );
      for (final r in s.requests) {
        expect(r.headers['authorization'], 'Bearer $key');
      }
    });
    test(
      'OpenRouter: the key checked first; the embedding models beside the chat models',
      () async {
        final s = Script((r) {
          if (r.url.path.endsWith('/key')) return json({'data': {}});
          if (r.url.queryParameters['output_modalities'] == 'embeddings') {
            return json(fixture('openrouter-embeddings.json'));
          }
          return json(fixture('openrouter-models.json'));
        });
        final l = await listModels('openrouter', config(s));
        expect(s.requests.first.url.toString(), 'https://openrouter.ai/api/v1/key');
        expect(l.embeddingsUnread, isFalse);
        expect(l.models.where((m) => m.embedding), isNotEmpty);
        expect(
          l.models.where((m) => !m.embedding).length,
          parseOpenRouterModels(fixture('openrouter-models.json')).length,
        );
      },
    );
    test('OpenRouter: embedding models that cannot be read never fail the listing', () async {
      final s = Script((r) {
        if (r.url.queryParameters['output_modalities'] == 'embeddings') {
          return json({'error': 'x'}, status: 500);
        }
        return json(r.url.path.endsWith('/key') ? {} : fixture('openrouter-models.json'));
      });
      final l = await listModels('openrouter', config(s));
      expect(l.embeddingsUnread, isTrue);
      expect(l.models, isNotEmpty);
    });
    test('OpenRouter: a refused key fails before the models are read', () async {
      final s = Script((r) => json({'error': 'no'}, status: 401));
      await expectLater(listModels('openrouter', config(s)), throwsA(code('unauthorized')));
      expect(s.requests, hasLength(1));
    });
  });

  group('your servers', () {
    final ollama = (fixture('local-models.json')! as Map)['ollama'];
    test('its base and headers; no key, no Authorization; the models as parsed', () async {
      final s = Script((r) => json(ollama));
      final server = ServerSpec(id: 'main', baseUrl: 'localhost:11434', headers: {'X-Team': 't'});
      final l = await listModels('local:main', config(s, servers: [server]));
      expect(s.requests.single.url.toString(), 'http://localhost:11434/v1/models');
      expect(s.requests.single.headers['X-Team'], 't');
      expect(s.requests.single.headers.containsKey('authorization'), isFalse);
      expect(l.provider, 'local:main');
      expect(
        l.models.map((m) => m.toJson()),
        parseLocalModels(ollama, server).map((m) => m.toJson()),
      );
    });
    test('a key by its ref: Bearer, to the base only', () async {
      final s = Script((r) => json(ollama));
      final server = ServerSpec(id: 'gw', baseUrl: 'https://gw.example/v1', keyRef: 'gw');
      await listModels(
        'local:gw',
        config(s, servers: [server], store: MapCredentialStore({'gw': key})),
      );
      expect(s.requests.single.headers['authorization'], 'Bearer $key');
    });
    test('guard: a base URL that breaks a rule: refused before any request', () async {
      final s = Script((r) => json(ollama));
      final bad = ServerSpec(id: 'lan', baseUrl: 'http://192.168.1.5:11434');
      await expectLater(
        listModels('local:lan', config(s, servers: [bad])),
        throwsA(code('local-url-insecure')),
      );
      expect(s.requests, isEmpty);
    });
    test('guard: plain http to another computer only where the host says it may', () async {
      const lan = 'http://192.168.1.5:11434';
      expect(checkLocalUrl(lan).problem, 'insecure-host');
      expect(checkLocalUrl(lan, plainHttp: true).url, '$lan/v1');
      // The other rules stay.
      for (final (bad, problem) in [
        ('ftp://192.168.1.5', 'scheme'),
        ('http://user:pw@192.168.1.5', 'userinfo'),
        ('http://192.168.1.5/v1?key=x', 'query'),
      ]) {
        expect(checkLocalUrl(bad, plainHttp: true).problem, problem, reason: bad);
      }
      final s = Script((r) => json(ollama));
      final server = ServerSpec(id: 'lan', baseUrl: lan, keyRef: 'lan', plainHttp: true);
      await listModels(
        'local:lan',
        config(s, servers: [server], store: MapCredentialStore({'lan': key})),
      );
      expect(s.requests.single.url.toString(), '$lan/v1/models');
      expect(s.requests.single.headers['authorization'], 'Bearer $key');
    });
    test('a server that answers with no chat, image or speech model: local-no-models', () async {
      final s = Script(
        (r) => json({
          'data': [
            {'id': 'nomic-embed-text'},
          ],
        }),
      );
      await expectLater(
        listModels(
          'local:a',
          config(
            s,
            servers: [ServerSpec(id: 'a', baseUrl: 'https://h.example')],
          ),
        ),
        throwsA(code('local-no-models')),
      );
    });
    test('guard: at most 5,000 models from one server', () {
      final body = {
        'data': [
          for (var i = 0; i < 6000; i++) {'id': 'm$i'},
        ],
      };
      expect(
        parseLocalModels(body, ServerSpec(id: 'a', baseUrl: 'https://h.example')).length,
        5000,
      );
    });
  });

  group('guards', () {
    test('guard: the key only in a header - never in a URL', () async {
      final s = Script((r) {
        if (r.url.path.endsWith('/key')) return json({});
        return json({'data': <Object>[], 'models': <Object>[]});
      });
      for (final p in ['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'qwen', 'kimi']) {
        await listModels(p, config(s));
      }
      expect(s.requests, hasLength(greaterThan(7)));
      for (final r in s.requests) {
        expect('${r.url}', isNot(contains(key)));
        expect(r.body, isNot(contains(key)));
        expect(
          r.headers.values.where((v) => v.contains(key)),
          hasLength(1),
          reason: 'exactly one header carries it: ${r.url}',
        );
      }
    });
    test('guard: the key never in an error - a status, a network failure, a bad body', () async {
      final answers = <FutureOr<http.Response> Function(http.Request)>[
        (r) => http.Response('{"error":"bad key $key"}', 401),
        (r) => throw http.ClientException('failed to connect ${r.url} with $key', r.url),
        (r) => throw SocketException('no route to ${r.url} $key'),
        (r) => http.Response('not json $key', 200),
        (r) => http.Response('<html>$key</html>', 200, headers: {'content-type': 'text/html'}),
      ];
      for (final answer in answers) {
        final s = Script(answer);
        try {
          await listModels('openai', config(s));
          fail('no error');
        } on ProviderError catch (e) {
          expect('$e', isNot(contains(key)));
          expect('$e', isNot(contains('http')));
          expect(e.detail, isNull);
        }
      }
    });
    test('guard: the key read from the store at each call, never kept', () async {
      final store = MemoryCredentialStore();
      await store.setApiKey('openai', 'one');
      final s = Script((r) => json({'data': <Object>[]}));
      final c = config(s, store: store);
      await listModels('openai', c);
      await store.setApiKey('openai', 'two');
      await listModels('openai', c);
      await store.deleteApiKey('openai');
      await expectLater(listModels('openai', c), throwsA(code('invalid-credential')));
      expect(
        [for (final r in s.requests) r.headers['authorization']],
        ['Bearer one', 'Bearer two'],
      );
    });
    test('guard: a redirect is never followed', () async {
      final s = Script(
        (r) => http.Response('', 302, headers: {'location': 'https://evil.example/'}),
      );
      await expectLater(listModels('openai', config(s)), throwsA(code('network')));
      expect(s.requests.single.followRedirects, isFalse);
      expect(s.requests, hasLength(1));
    });
    test('guard: a body over the cap - declared', () async {
      final client = MockClient.streaming((r, _) async {
        return http.StreamedResponse(
          Stream.value(utf8.encode('{"data":[]}')),
          200,
          contentLength: 17 * 1024 * 1024,
          headers: {'content-type': 'application/json'},
        );
      });
      await expectLater(
        requestListingJson(client, Uri.parse('https://api.openai.com/v1/models'), {}),
        throwsA(code('bad-response')),
      );
    });
    test('guard: a body over the cap - as it streams, with no length declared', () async {
      var sent = 0;
      final client = MockClient.streaming((r, _) async {
        Stream<List<int>> chunks() async* {
          for (var i = 0; i < 100; i++) {
            sent++;
            yield List.filled(1024, 0x20);
          }
        }

        return http.StreamedResponse(chunks(), 200, headers: {'content-type': 'application/json'});
      });
      await expectLater(
        requestListingJson(client, Uri.parse('https://h.example/'), {}, maxBytes: 10 * 1024),
        throwsA(code('bad-response')),
      );
      expect(sent, lessThan(100), reason: 'the read stops at the cap');
    });
    test('guard: an HTML page is no listing', () async {
      final s = Script(
        (r) => http.Response(
          '{"data":[]}',
          200,
          headers: {'content-type': 'text/html; charset=utf-8'},
        ),
      );
      await expectLater(listModels('openai', config(s)), throwsA(code('bad-response')));
    });
    test('guard: not JSON', () async {
      final s = Script((r) => http.Response('<?xml?>', 200));
      await expectLater(listModels('openai', config(s)), throwsA(code('bad-response')));
    });
    test('the statuses in words', () async {
      for (final (status, c) in [
        (401, 'unauthorized'),
        (403, 'forbidden'),
        (404, 'not-found'),
        (429, 'rate-limited'),
        (500, 'server'),
      ]) {
        final s = Script((r) => json({}, status: status));
        await expectLater(listModels('openai', config(s)), throwsA(code(c)));
      }
    });
    test('guard: a page that does not fit is refused', () {
      for (final body in [
        null,
        'x',
        [1],
        {'data': 'x'},
        {'data': null},
        {'data': {}},
      ]) {
        expect(() => parseOpenAIModels(body), throwsA(code('bad-response')), reason: '$body');
      }
      expect(
        () => parseGoogleModels({'models': [], 'nextPageToken': 5}),
        throwsA(code('bad-response')),
      );
      expect(
        () => parseLocalModels({'x': []}, ServerSpec(id: 'a', baseUrl: 'https://h.example')),
        throwsA(code('bad-response')),
      );
    });
    test('guard: an item that does not fit is dropped, the rest kept', () {
      final models = parseKimiModels({
        'data': [
          {'id': 'kimi-k3', 'context_length': 262144},
          {'id': ''},
          {'id': 'x' * 201},
          {'id': 5},
          {'id': null},
          {'id': 'neg', 'created': -1},
          {'id': 'big', 'context_length': 100000001},
          {'id': 'frac', 'context_length': 1.5},
          {'id': 'nullwin', 'context_length': null},
          {'id': 'badbool', 'supports_image_in': 'yes'},
          'string',
          [1],
          null,
        ],
      });
      expect(models.map((m) => m.id), ['kimi-k3']);
      final or = parseOpenRouterModels({
        'data': [
          {
            'id': 'a/b',
            'supported_parameters': ['tools'],
            'context_length': null,
          },
          {
            'id': 'a/c',
            'supported_parameters': ['tools'],
            'pricing': {'prompt': 'x' * 33},
          },
          {'id': 'a/d', 'supported_parameters': 'tools'},
          {
            'id': 'a/e:batch',
            'supported_parameters': ['tools'],
          },
          {
            'id': 'a/f',
            'supported_parameters': ['tools'],
            'pricing': {'prompt': '-1', 'completion': '1e-6'},
          },
        ],
      });
      expect(or.map((m) => m.id), ['a/b', 'a/f']);
      expect(or.last.price, isNull, reason: 'a negative price is no price');
    });
    test(
      'guard: a field of a server listing that does not fit is as if absent, a window drops the item',
      () {
        final server = ServerSpec(id: 'a', baseUrl: 'https://h.example');
        final models = parseLocalModels({
          'data': [
            {'id': 'a', 'supported_parameters': List.filled(201, 'x'), 'type': 'x' * 33},
            {'id': 'b', 'max_model_len': -5},
            {'model': 'c'},
            {'name': 'd'},
            {'id': 'a'},
          ],
        }, server);
        expect(models.map((m) => m.id), ['a', 'c', 'd']);
        expect(models.first.listedNoTools, isFalse);
      },
    );
    test(
      'guard: a region that is not one of the provider\'s: nothing read, nothing sent',
      () async {
        var reads = 0;
        final store = _CountingStore(() => reads++);
        final s = Script((r) => json({'data': <Object>[]}));
        await expectLater(
          listModels('qwen', config(s, store: store, regions: {'qwen': 'attacker.example'})),
          throwsA(code('invalid-credential')),
        );
        expect((reads, s.requests.length), (0, 0));
      },
    );
    test('guard: a provider the host did not enable: nothing read, nothing sent', () async {
      var reads = 0;
      final store = _CountingStore(() => reads++);
      final s = Script((r) => json({'data': <Object>[]}));
      await expectLater(
        listModels('openai', config(s, store: store, enabled: {'google'})),
        throwsA(code('disabled')),
      );
      await expectLater(
        listModels(
          'local:a',
          config(
            s,
            store: store,
            enabled: {'google'},
            servers: [ServerSpec(id: 'a', baseUrl: 'https://h.example')],
          ),
        ),
        throwsA(code('disabled')),
      );
      expect((reads, s.requests.length), (0, 0));
      expect(
        const ListingConfig(credentials: _NoStore()).isEnabled('google'),
        isFalse,
        reason: 'off by default',
      );
    });
  });
}

class _CountingStore implements CredentialStore {
  _CountingStore(this.onRead);
  final void Function() onRead;
  @override
  Future<String?> getApiKey(String credentialRef) async {
    onRead();
    return key;
  }
}

class _NoStore implements CredentialStore {
  const _NoStore();
  @override
  Future<String?> getApiKey(String credentialRef) async => null;
}
