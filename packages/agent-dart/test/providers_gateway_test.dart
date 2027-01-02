// The person's own Cloudflare AI Gateway: the address, the headers, the listing, the chat request
// and the three native media calls, against a scripted server on this computer. No real gateway,
// token or key anywhere: every value here is made up.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

const token = 'gw-token-FAKE-0001';
const accessId = 'access-id-FAKE-0002';
const accessSecret = 'access-secret-FAKE-0003';

Object? fixture(String name) => jsonDecode(File('test/fixtures/models/$name').readAsStringSync());

Matcher code(String c) => isA<ProviderError>().having((e) => e.code, 'code', c);

/// One request as the scripted gateway saw it.
typedef Seen = ({String method, String path, Map<String, String> headers, String body});

/// What it answers.
typedef Answer = ({int status, List<int> body, String type, Map<String, String> headers});

Answer reply(
  Object? body, {
  int status = 200,
  String type = 'application/json',
  Map<String, String> headers = const {},
}) => (
  status: status,
  body: body is List<int> ? body : utf8.encode(body is String ? body : jsonEncode(body)),
  type: type,
  headers: headers,
);

/// A gateway on this computer: records every request, answers by the script.
class Gateway {
  Gateway._(this._server, this.answer) {
    _server.listen((r) async {
      final body = await utf8.decodeStream(r);
      final headers = <String, String>{};
      r.headers.forEach((name, values) => headers[name] = values.join(', '));
      final seen = (method: r.method, path: r.uri.toString(), headers: headers, body: body);
      requests.add(seen);
      final a = answer(seen);
      r.response.statusCode = a.status;
      r.response.headers.set('content-type', a.type);
      a.headers.forEach(r.response.headers.set);
      r.response.add(a.body);
      await r.response.close();
    });
  }

  static Future<Gateway> start(Answer Function(Seen r) answer) async =>
      Gateway._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0), answer);

  final HttpServer _server;
  Answer Function(Seen r) answer;
  final requests = <Seen>[];
  String get root => 'http://127.0.0.1:${_server.port}';
  Future<void> close() => _server.close(force: true);
}

final store = MapCredentialStore({
  'gw': token,
  'gw-access': accessTokenJson(accessId, accessSecret),
});

GatewaySpec spec(String root, {String? imageModel}) =>
    GatewaySpec(baseUrl: root, tokenRef: 'gw', accessRef: 'gw-access', imageModel: imageModel);

ListingConfig listing(Gateway g, {GatewaySpec? gateway, Set<String>? enabled}) => ListingConfig(
  enabled: enabled ?? const {gatewayProvider},
  credentials: store,
  gateway: gateway ?? spec(g.root),
);

final png = Uint8List.fromList([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
final mp3 = Uint8List.fromList([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);

void main() {
  group('the address', () {
    const base = 'https://gateway.example';
    for (final (typed, root) in [
      ('https://gateway.example/', base),
      ('gateway.example', base),
      ('https://gateway.example/compat', base),
      ('https://gateway.example/compat/', base),
      ('https://gateway.example/compat/chat/completions', base),
      ('https://gateway.example/compat/models', base),
      ('https://gateway.example/workers-ai/@cf/black-forest-labs/flux-1-schnell', base),
      ('https://gateway.example/workers-ai', base),
      ('https://gateway.example//', base),
      (
        'https://gateway.ai.cloudflare.com/v1/acct/gw/compat',
        'https://gateway.ai.cloudflare.com/v1/acct/gw',
      ),
      ('https://gateway.example/ai/v1', 'https://gateway.example/ai/v1'),
      ('https://gateway.example/compatible', 'https://gateway.example/compatible'),
      ('localhost:8787', 'http://localhost:8787'),
      ('http://127.0.0.1:8787/compat', 'http://127.0.0.1:8787'),
    ]) {
      test('$typed -> $root', () {
        expect(checkGatewayUrl(typed), (ok: true, url: root, problem: null));
        expect(gatewayRootUrl(typed), root);
      });
    }

    test('guard: an address that breaks a rule is refused, each with its reason', () {
      for (final (typed, reason) in [
        ('', 'cf-url-invalid'),
        ('http://gateway.example', 'local-url-insecure'),
        ('https://user:pass@gateway.example', 'local-url-userinfo'),
        ('https://gateway.example?k=1', 'local-url-query'),
        ('ftp://gateway.example', 'local-url-scheme'),
      ]) {
        expect(() => gatewayRootUrl(typed), throwsA(code(reason)), reason: typed);
      }
    });

    test('Cloudflare\'s own host is told apart (a page cannot call it)', () {
      expect(isCloudflareGatewayHost('https://gateway.ai.cloudflare.com/v1/a/b'), isTrue);
      expect(isCloudflareGatewayHost('https://ai.example.com'), isFalse);
    });
  });

  group('the headers', () {
    test('the token and the Access service token, each only when given; no Authorization', () {
      expect(gatewayHeaders(), isEmpty);
      expect(gatewayHeaders(token: ' Bearer $token '), {'cf-aig-authorization': 'Bearer $token'});
      expect(gatewayHeaders(accessId: accessId, accessSecret: accessSecret), {
        'CF-Access-Client-Id': accessId,
        'CF-Access-Client-Secret': accessSecret,
      });
      expect(
        gatewayHeaders(token: token, accessId: accessId, accessSecret: accessSecret).keys,
        isNot(contains('authorization')),
      );
    });

    test('guard: half a service token is refused, either half', () {
      expect(() => gatewayHeaders(accessId: accessId), throwsA(code('cf-access-pair')));
      expect(
        () => gatewayHeaders(accessSecret: accessSecret, accessId: '  '),
        throwsA(code('cf-access-pair')),
      );
    });

    test('guard: a value that may not be a header is refused by name, never shown', () {
      try {
        gatewayHeaders(token: 'a\r\nb-secret');
        fail('accepted');
      } on ProviderError catch (e) {
        expect(e.code, 'local-header');
        expect(e.detail, {'name': 'cf-aig-authorization'});
        expect('$e', isNot(contains('secret')));
      }
    });

    test('what is secret is taken out of a text, in its JSON spelling too', () {
      final headers = gatewayHeaders(
        token: 'a"quoted-token',
        accessId: accessId,
        accessSecret: 's',
      );
      final text = jsonEncode({'said': 'a"quoted-token and $accessId'});
      final hidden = hideSecrets(text, gatewaySecrets(headers));
      expect(hidden, isNot(contains('quoted-token')));
      expect(hidden, isNot(contains(accessId)));
    });
  });

  group('Workers AI ids and URLs', () {
    test('the id as the route takes it; the URL keeps the @ and the slashes', () {
      expect(workersModelOf('@cf/black-forest-labs/flux-1-schnell'), isNotNull);
      expect(workersModelOf('workers-ai/@cf/deepgram/aura-1'), '@cf/deepgram/aura-1');
      expect(
        gatewayModelUrl('https://g.example/v1/a/b', 'workers-ai/@cf/deepgram/aura-1'),
        'https://g.example/v1/a/b/workers-ai/@cf/deepgram/aura-1',
      );
    });

    test('guard: nothing else becomes a path of the route', () {
      for (final id in [
        'workers-ai/llama-3-8b-instruct',
        'openai/gpt-6',
        '@cf/../admin/x',
        '@cf/a/.hidden',
        '@cf/a/b/c',
        '@cf/a/b?x=1',
        '',
      ]) {
        expect(workersModelOf(id), isNull, reason: id);
        expect(() => gatewayModelUrl('https://g.example', id), throwsA(code('cf-model')));
      }
    });
  });

  group('the listing', () {
    final ids = [
      for (final m in (fixture('gateway-models.json')! as Map)['data'] as List) (m as Map)['id'],
    ];

    test('GET /compat/models with the gateway headers only; what it can do by the ids', () async {
      final g = await Gateway.start((r) => reply(fixture('gateway-models.json')));
      addTearDown(g.close);
      final l = await listModels(gatewayProvider, listing(g), now: 7);
      expect((l.provider, l.fetchedAt), (gatewayProvider, 7));
      final r = g.requests.single;
      expect((r.method, r.path), ('GET', '/compat/models'));
      expect(r.headers['cf-aig-authorization'], 'Bearer $token');
      expect(r.headers['cf-access-client-id'], accessId);
      expect(r.headers['cf-access-client-secret'], accessSecret);
      expect(r.headers, isNot(contains('authorization')));
      final by = {for (final m in l.models) m.id: m};
      ModelInfo of(String id) => by[id]!;
      expect(of('workers-ai/@cf/deepgram/aura-2-en').speech, isTrue);
      expect(of('workers-ai/@cf/deepgram/aura-2-en').named, isTrue);
      expect(of('workers-ai/@cf/openai/whisper-large-v3-turbo').audio, isTrue);
      expect(of('workers-ai/@cf/openai/whisper-large-v3-turbo').named, isTrue);
      expect(of('workers-ai/@cf/openai/whisper').audio, isFalse);
      expect(of('workers-ai/@cf/baai/bge-m3').embedding, isTrue);
      expect(of('openai/text-embedding-3-small').embedding, isTrue);
      expect(of('workers-ai/@cf/baai/bge-reranker-base').listedNonChat, isTrue);
      expect(isChat(gatewayProvider, of('workers-ai/@cf/baai/bge-reranker-base')), isFalse);
      expect(isChat(gatewayProvider, of('anthropic/claude-opus-5.5')), isTrue);
      expect(of('anthropic/claude-opus-5.5').contextWindow, isNull);
    });

    test('guard: a workers-ai id without the @ is left out, and not counted', () {
      final models = parseGatewayModels(fixture('gateway-models.json'));
      final dropped = [
        for (final id in ids)
          if (RegExp(r'^workers-ai/(?!@)').hasMatch('$id')) id,
      ];
      expect(dropped, contains('workers-ai/llama-3-8b-instruct'));
      expect(models.map((m) => m.id), isNot(contains('workers-ai/llama-3-8b-instruct')));
      // The listed ones that stay, plus the built-in picture models the list does not name.
      final pictures = [for (final m in gatewayPictureModels) 'workers-ai/$m'];
      expect(
        models.length,
        ids.length - dropped.length + pictures.where((p) => !ids.contains(p)).length,
      );
    });

    test('the picture models are added, the typed one first choice', () {
      final models = parseGatewayModels(
        fixture('gateway-models.json'),
        const GatewaySpec(baseUrl: 'https://g.example', imageModel: 'workers-ai/@cf/x/y'),
      );
      final pictures = models.where((m) => m.image).toList();
      expect(pictures.map((m) => m.id), [
        'workers-ai/@cf/x/y',
        for (final m in gatewayPictureModels) 'workers-ai/$m',
      ]);
      expect(pictures.map((m) => m.preferred), [true, false, false, false]);
      expect(pictures.every((m) => m.named && !m.tools), isTrue);
    });

    test('a list with no model of its own adds none: the gateway lists no models', () async {
      expect(
        parseGatewayModels({
          'data': [
            {'id': 'workers-ai/llama'},
          ],
        }),
        isEmpty,
      );
      final g = await Gateway.start((r) => reply({'data': <Object>[]}));
      addTearDown(g.close);
      await expectLater(listModels(gatewayProvider, listing(g)), throwsA(code('no-models')));
    });

    test('guard: a picture model that is no Workers AI id is refused before any request', () async {
      final g = await Gateway.start((r) => reply(fixture('gateway-models.json')));
      addTearDown(g.close);
      await expectLater(
        listModels(gatewayProvider, listing(g, gateway: spec(g.root, imageModel: 'dall-e-3'))),
        throwsA(code('cf-model')),
      );
      expect(g.requests, isEmpty);
    });

    test(
      'guard: a refusal of the token or of Access says so; a plain 403 stays an error',
      () async {
        for (final status in [401, 403]) {
          final g = await Gateway.start((r) => reply({'error': 'no'}, status: status));
          addTearDown(g.close);
          await expectLater(
            listModels(gatewayProvider, listing(g)),
            throwsA(
              isA<ProviderError>()
                  .having((e) => e.code, 'code', 'cf-refused')
                  .having((e) => e.status, 'status', status),
            ),
          );
        }
        expect(gatewayModelGated(403, {'error': 'Forbidden'}), isFalse);
        expect(gatewayModelGone(403, {'error': 'Forbidden'}), isFalse);
      },
    );

    test('guard: a redirect is never followed', () async {
      final other = await Gateway.start((r) => reply({'data': <Object>[]}));
      addTearDown(other.close);
      final g = await Gateway.start(
        (r) => reply('', status: 302, headers: {'location': '${other.root}/compat/models'}),
      );
      addTearDown(g.close);
      await expectLater(listModels(gatewayProvider, listing(g)), throwsA(code('network')));
      expect(other.requests, isEmpty);
    });

    test('guard: not enabled, or no gateway: nothing read, nothing sent', () async {
      final g = await Gateway.start((r) => reply({'data': <Object>[]}));
      addTearDown(g.close);
      await expectLater(
        listModels(gatewayProvider, listing(g, enabled: const {})),
        throwsA(code('disabled')),
      );
      await expectLater(
        listModels(
          gatewayProvider,
          ListingConfig(enabled: const {gatewayProvider}, credentials: store),
        ),
        throwsA(code('invalid-credential')),
      );
      expect(g.requests, isEmpty);
    });
  });

  group('a chat request', () {
    test('parts of text only become one string; on Workers AI a null content is empty', () {
      final body = {
        'model': 'workers-ai/@cf/meta/llama',
        'messages': [
          {
            'role': 'user',
            'content': [
              {'type': 'text', 'text': 'a'},
              {'type': 'text', 'text': 'b'},
            ],
          },
          {'role': 'assistant', 'content': null, 'tool_calls': <Object>[]},
          {
            'role': 'user',
            'content': [
              {'type': 'text', 'text': 'see'},
              {
                'type': 'image_url',
                'image_url': {'url': 'data:image/png;base64,AA=='},
              },
            ],
          },
        ],
      };
      final messages = gatewayRequestBody(body)['messages']! as List;
      expect((messages[0] as Map)['content'], 'a\n\nb');
      expect((messages[1] as Map)['content'], '');
      expect((messages[2] as Map)['content'], hasLength(2));
      final other = gatewayRequestBody({...body, 'model': 'openai/gpt'})['messages']! as List;
      expect((other[1] as Map)['content'], isNull);
      expect((other[0] as Map)['content'], 'a\n\nb');
    });

    test('a model of the gateway posts to /compat/chat/completions, shaped', () async {
      final g = await Gateway.start(
        (r) => reply({
          'choices': [
            {
              'message': {'content': 'hi'},
              'finish_reason': 'stop',
            },
          ],
        }),
      );
      addTearDown(g.close);
      final model = await buildModelFromStage(
        SpecStage(
          ProviderModelSpec(
            providerType: gatewayProvider,
            model: 'workers-ai/@cf/meta/llama',
            baseURL: '${g.root}/compat',
            headers: const {'x-mark': '1'},
          ),
        ),
      );
      expect(model.provider, 'cloudflare-gateway.chat');
      await model.doGenerate(
        ModelCallOptions(
          messages: [
            const ModelMessage('user', [TextPart('one'), TextPart('two')]),
          ],
        ),
      );
      final r = g.requests.single;
      expect(r.path, '/compat/chat/completions');
      final sent = jsonDecode(r.body) as Map;
      expect(((sent['messages'] as List).single as Map)['content'], 'one\n\ntwo');
      expect(r.headers, isNot(contains('authorization')));
    });
  });

  group('a model that is gone or behind a licence', () {
    final errors = fixture('model-errors.json')! as Map;
    List<Map<Object?, Object?>> gatewayCases(String list) => [
      for (final c in errors[list] as List)
        if ((c as Map)['provider'] == gatewayProvider) c,
    ];

    test('410, 5028 and 5007 are gone, in every shape; the others are not', () {
      for (final c in gatewayCases('unavailable')) {
        final status = c['statusCode'] as int;
        final words = '${c['case']}';
        expect(gatewayModelGone(status, c['body']), words.startsWith('Workers AI'), reason: words);
        // The same from the body as a string (an error's responseBody).
        expect(gatewayModelGone(status, jsonEncode(c['body'])), words.startsWith('Workers AI'));
      }
      for (final c in gatewayCases('other')) {
        expect(
          gatewayModelGone(c['statusCode'] as int, c['body']),
          isFalse,
          reason: '${c['case']}',
        );
        expect(gatewayModelGated(c['statusCode'] as int, c['body']), isFalse);
      }
    });

    test('guard: a licence not accepted is 5016, or its words on a 403 - never a bare 403', () {
      const words = 'AiError: Model Agreement: Prior to using this model, you must submit';
      expect(gatewayModelGated(403, {'name': 'AiError', 'internalCode': 5016}), isTrue);
      expect(
        gatewayModelGated(403, {
          'errors': [
            {'code': 5016},
          ],
        }),
        isTrue,
      );
      expect(
        gatewayModelGated(403, {
          'errors': [
            {'message': words},
          ],
        }),
        isTrue,
      );
      expect(gatewayModelGated(400, {'message': words}), isFalse);
      expect(gatewayModelGated(403, 'Forbidden by Cloudflare Access'), isFalse);
      expect(gatewayModelGated(403, null), isFalse);
      expect(gatewayModelGone(403, {'name': 'AiError', 'internalCode': 5016}), isFalse);
    });

    test('Auto picks past a model a run found gone, while another can drive the agent', () {
      ModelInfo m(String id, {bool gone = false}) =>
          ModelInfo(id: id, label: id, tools: true, gone: gone);
      final listed = [m('openai/gpt-6.1-sol'), m('anthropic/claude-opus-5.5', gone: true)];
      final picks = pickTiers(gatewayProvider, listed)!;
      expect(
        {picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id},
        {'openai/gpt-6.1-sol'},
      );
      final only = pickTiers(gatewayProvider, [m('a/b', gone: true)])!;
      expect(only.smart.model.id, 'a/b');
    });
  });

  group('the native calls', () {
    GatewayHeadersReader reader() =>
        () => spec('https://unused.example').requestHeaders(store);

    test('a picture: the model\'s own URL, {prompt, steps}, the base64 of result.image', () async {
      final g = await Gateway.start(
        (r) => reply({
          'success': true,
          'result': {'image': base64Encode(png)},
        }),
      );
      addTearDown(g.close);
      final model = GatewayImageModel(
        modelId: 'workers-ai/@cf/black-forest-labs/flux-1-schnell',
        root: g.root,
        readHeaders: reader(),
      );
      final out = await model.generate(
        const ImageRequest(prompt: 'a fox'),
        AbortController().signal,
      );
      expect(out, png);
      final r = g.requests.single;
      expect((r.method, r.path), ('POST', '/workers-ai/@cf/black-forest-labs/flux-1-schnell'));
      expect(jsonDecode(r.body), {'prompt': 'a fox', 'steps': 4});
      expect(r.headers['cf-aig-authorization'], 'Bearer $token');
      expect(r.headers['cf-access-client-secret'], accessSecret);
      expect(r.headers, isNot(contains('authorization')));
    });

    test('a picture sent as bytes; no picture is an error', () async {
      final g = await Gateway.start((r) => reply(png, type: 'image/png'));
      addTearDown(g.close);
      final model = GatewayImageModel(
        modelId: '@cf/leonardo/lucid-origin',
        root: g.root,
        readHeaders: reader(),
      );
      expect(await model.generate(const ImageRequest(prompt: 'x'), AbortController().signal), png);
      expect(jsonDecode(g.requests.single.body), {'prompt': 'x'});
      g.answer = (r) => reply({
        'result': {'image': base64Encode(utf8.encode('not a picture'))},
      });
      await expectLater(
        model.generate(const ImageRequest(prompt: 'x'), AbortController().signal),
        throwsA(isA<StateError>()),
      );
    });

    test('speech: {text}, the voice only when named; MP3 bytes; JSON is no audio', () async {
      final g = await Gateway.start((r) => reply(mp3, type: 'audio/mpeg'));
      addTearDown(g.close);
      final model = GatewaySpeechModel(
        modelId: 'workers-ai/@cf/deepgram/aura-2-en',
        root: g.root,
        readHeaders: reader(),
      );
      final signal = AbortController().signal;
      expect(await model.generate(const SpeechRequest(text: 'hi'), signal), mp3);
      await model.generate(const SpeechRequest(text: 'hi', voice: 'luna'), signal);
      await model.generate(const SpeechRequest(text: 'hi', outputFormat: 'wav'), signal);
      // A format nobody plays from samples is left to the model.
      await model.generate(const SpeechRequest(text: 'hi', outputFormat: 'mp3'), signal);
      expect(g.requests.map((r) => r.path).toSet(), {'/workers-ai/@cf/deepgram/aura-2-en'});
      expect(g.requests.map((r) => jsonDecode(r.body)), [
        {'text': 'hi'},
        {'text': 'hi', 'speaker': 'luna'},
        {'text': 'hi', 'encoding': 'linear16', 'container': 'wav'},
        {'text': 'hi'},
      ]);
      g.answer = (r) => reply({
        'success': false,
        'errors': [
          {'code': 3043, 'message': 'AiError: Internal server error'},
        ],
      });
      await expectLater(
        model.generate(const SpeechRequest(text: 'hi'), signal),
        throwsA(
          isA<GatewayMediaError>().having(
            (e) => e.message,
            'message',
            'Cloudflare AI Gateway answered 200: AiError: Internal server error',
          ),
        ),
      );
    });

    test('transcription: the recording as base64 in JSON; the text, language and length', () async {
      final g = await Gateway.start(
        (r) => reply({
          'result': {
            'text': ' hello there ',
            'transcription_info': {'language': 'en', 'duration': 1.5},
          },
        }),
      );
      addTearDown(g.close);
      final model = GatewayTranscriptionModel(
        modelId: 'workers-ai/@cf/openai/whisper-large-v3-turbo',
        root: g.root,
        readHeaders: reader(),
      );
      final signal = AbortController().signal;
      final heard = await model.transcribe(Uint8List.fromList([1, 2, 3]), signal);
      expect((heard.text, heard.language, heard.durationInSeconds), ('hello there', 'en', 1.5));
      final r = g.requests.single;
      expect(r.path, '/workers-ai/@cf/openai/whisper-large-v3-turbo');
      expect(jsonDecode(r.body), {
        'audio': base64Encode([1, 2, 3]),
      });
      // Told the language: beside the audio; no context goes.
      await model.transcribeHinted(
        Uint8List.fromList([1, 2, 3]),
        signal,
        language: 'ru-RU',
        prompt: 'x',
      );
      expect(jsonDecode(g.requests.last.body), {
        'audio': base64Encode([1, 2, 3]),
        'language': 'ru',
      });
      g.answer = (r) => reply({'result': <String, Object>{}});
      await expectLater(model.transcribe(Uint8List(1), signal), throwsA(isA<GatewayMediaError>()));
    });

    test('guard: a refusal keeps the status and the body, without the secrets', () async {
      final g = await Gateway.start(
        (r) => reply({
          'errors': [
            {'code': 5028, 'message': 'gone: ${r.headers['cf-aig-authorization']} $accessSecret'},
          ],
        }, status: 410),
      );
      addTearDown(g.close);
      final model = GatewayImageModel(
        modelId: '@cf/leonardo/lucid-origin',
        root: g.root,
        readHeaders: reader(),
      );
      try {
        await model.generate(const ImageRequest(prompt: 'x'), AbortController().signal);
        fail('accepted');
      } on GatewayMediaError catch (e) {
        expect(e.statusCode, 410);
        expect(gatewayModelGone(e.statusCode, e.responseBody), isTrue);
        for (final secret in [token, accessSecret]) {
          expect(e.responseBody, isNot(contains(secret)));
          expect('$e', isNot(contains(secret)));
        }
        expect('$e', startsWith('Cloudflare AI Gateway answered 410: gone: Bearer ***'));
      }
    });

    test('guard: a redirect is not followed with the headers', () async {
      final other = await Gateway.start((r) => reply(png, type: 'image/png'));
      addTearDown(other.close);
      final g = await Gateway.start(
        (r) => reply('', status: 307, headers: {'location': '${other.root}/x'}),
      );
      addTearDown(g.close);
      final model = GatewayImageModel(
        modelId: '@cf/leonardo/lucid-origin',
        root: g.root,
        readHeaders: reader(),
      );
      await expectLater(
        model.generate(const ImageRequest(prompt: 'x'), AbortController().signal),
        throwsA(isA<GatewayMediaError>().having((e) => e.statusCode, 'status', 307)),
      );
      expect(other.requests, isEmpty);
    });
  });
}
