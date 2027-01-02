// "Search by meaning" (`search/vectors.dart`, `embed.dart`, `semantic.dart`, the index's half):
// the maths held to the app's (the text hash to the character, the cut, the fusion), the
// providers' picks, who embeds and when it turns itself off, the ONE call that makes vectors -
// its key, its host, its consent, no redirect, a failure as a kind - and the work: vectors made
// in the background within the bounds, kept between launches by their text, found by meaning,
// deleted when off, never sent for again.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/search/embed.dart';
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/rank.dart';
import 'package:dudko_agent_app/search/semantic.dart';
import 'package:dudko_agent_app/search/vectors.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/vectors.dart';

const _fixtures = '../../packages/agent-dart/test/fixtures/models';
Object? _json(String name) => jsonDecode(File('$_fixtures/$name').readAsStringSync());

ModelInfo m(String id, {bool embedding = true, num? price, int? window}) => ModelInfo(
  id: id,
  label: id,
  tools: false,
  embedding: embedding,
  price: price == null ? null : (input: price, output: 0),
  contextWindow: window,
);

// Shaped like keys, made here: no real credential is in this file.
final googleKey = 'AIza${'Pq7n' * 9}';
final openaiKey = 'sk-${'Hd2c' * 10}';

/// A toy embedding of concepts: what a text is about, as numbers (and a little of nothing).
const _concepts = [
  ['invoice', 'payment', 'plumber', 'pipe', 'repair', 'bill'],
  ['tomato', 'basil', 'garden', 'plant'],
  ['rocket', 'launch', 'orbit'],
];
List<num> conceptVector(String text) {
  final lower = text.toLowerCase();
  return [for (final words in _concepts) words.where(lower.contains).length, 0.05];
}

class FakeEmbedder implements Embedder {
  FakeEmbedder({this.key = 'test|concepts|4', this.maxPerCall = 32, this.failWith});
  @override
  final String key;
  @override
  final int maxPerCall;
  String? failWith;
  final calls = <({List<String> texts, String purpose})>[];
  int get documents => calls.where((c) => c.purpose == 'document').length;
  int get queries => calls.where((c) => c.purpose == 'query').length;

  @override
  Future<({List<List<num>> vectors, int? tokens})> embed(
    List<String> texts,
    String purpose,
    AbortSignal signal,
  ) async {
    calls.add((texts: texts, purpose: purpose));
    await Future<void>.delayed(Duration.zero);
    if (failWith case final kind?) throw EmbedError(kind);
    return (vectors: [for (final t in texts) conceptVector(t)], tokens: 7 * texts.length);
  }
}

/// Files and chats in memory.
class Sources {
  final files = <String, String>{};
  final times = <String, int>{};
  var time = 1000;
  void put(String path, String text) {
    files[path] = text;
    times[path] = ++time;
  }

  late final sources = SearchSources(
    listFiles: () async => [
      for (final e in files.entries)
        (
          path: e.key,
          size: e.value.length,
          updatedAt: times[e.key]!,
          sig: '${e.value.length}:${times[e.key]}',
        ),
    ],
    readFile: (path) async {
      final text = files[path];
      return text == null
          ? null
          : (size: text.length, updatedAt: times[path]!, content: text, encoding: 'utf8');
    },
    listChats: () async => const [],
    chat: (_) async => null,
  );
}

Future<void> until(LocalSearchIndex index, bool Function(SemanticProgress p) done) async {
  for (var i = 0; i < 400; i++) {
    if (done(index.progress.value)) return;
    await Future<void>.delayed(const Duration(milliseconds: 1));
  }
  fail('never reached: ${index.progress.value.state}');
}

void main() {
  group('the maths (knowledge/vectors.ts)', () {
    test('textHash is the app\'s, character for character', () {
      // Recorded from the app's `textHash` in Node.
      expect(textHash(''), 'ztntfp.9zloz.0');
      expect(textHash('a'), '1r9wi7g.116ly15.1');
      expect(textHash('hello world'), '1n91413.qufvc.b');
      expect(textHash('Привет, мир — ünïcode 日本語 😀'), '18vp2z.n2fts8.s');
      expect(textHash('x' * 2000), '9gihvp.1atf8yu.1jk');
    });

    test('a unit vector, or none', () {
      final v = unitVector([3, 4])!;
      expect(v[0], closeTo(0.6, 1e-6));
      expect(v[1], closeTo(0.8, 1e-6));
      expect(unitVector([]), isNull);
      expect(unitVector([0, 0]), isNull);
      expect(unitVector([1, double.nan]), isNull);
      expect(unitVector([1, double.infinity]), isNull);
      expect(unitVector(List.filled(maxDimensions + 1, 1)), isNull);
      expect(unitVector(List.filled(maxDimensions, 1)), isNotNull);
      expect(cosine(unitVector([1, 0])!, unitVector([1, 1])!), closeTo(0.7071, 1e-4));
      // Another size is not compared.
      expect(cosine(unitVector([1, 0])!, unitVector([1, 0, 0])!), 0);
    });

    test('the cut: the floor, within 0.8 of the best, at most 60', () {
      Scored s(String id, double score) => (id: id, doc: 'd', score: score);
      // Nothing over the floor: nothing at all - the best of unrelated chunks is not "found".
      expect(semanticCut([s('a', 0.6), s('b', 0.5)], 0.65), isEmpty);
      expect(semanticCut([s('a', 0.9), s('b', 0.75), s('c', 0.7)], 0.65).map((x) => x.id), [
        'a',
        'b',
      ]);
      // The floor over 0.8 of the best.
      expect(semanticCut([s('a', 0.4), s('b', 0.34)], 0.35).map((x) => x.id), ['a']);
      expect(semanticCut([for (var i = 0; i < 100; i++) s('c$i', 0.9)], 0.5), hasLength(60));
      expect(semanticCut([s('a', 0.0)], 0), isEmpty);
    });

    test('each model\'s floor', () {
      expect(semanticFloor('google|gemini-embedding-001|768'), 0.65);
      expect(semanticFloor('openai|text-embedding-3-small|768'), 0.35);
      expect(semanticFloor('openai|text-embedding-ada-002|native'), 0.8);
      expect(semanticFloor('qwen|text-embedding-v4|768'), 0.5);
      expect(semanticFloor('openrouter|baai/bge-m3|native'), 0.55);
      expect(semanticFloor('openrouter|intfloat/multilingual-e5-large|native'), 0.8);
      expect(semanticFloor('openrouter|qwen/qwen3-embedding-8b|native'), 0.5);
      expect(semanticFloor('openrouter|openai/text-embedding-3-large|native'), 0.35);
      expect(semanticFloor('someone|else|native'), defaultSemanticFloor);
      expect(semanticFloor(null), defaultSemanticFloor);
    });

    test('reciprocal rank fusion; one list comes back as it is', () {
      final words = <Scored>[(id: 'a', doc: 'x', score: 9), (id: 'b', doc: 'x', score: 3)];
      final meaning = <Scored>[(id: 'c', doc: 'y', score: 0.9), (id: 'b', doc: 'x', score: 0.8)];
      expect(fuseRankings([words, const []]), words);
      expect(fuseRankings([const [], meaning]), meaning);
      final fused = fuseRankings([words, meaning]);
      // b is in both: 1/62 + 1/62; a and c first in one each: 1/61.
      expect(fused.map((s) => s.id), ['b', 'a', 'c']);
      expect(fused.first.score, closeTo(2 / 62, 1e-12));
    });
  });

  group('who embeds (models/embeddings.ts)', () {
    test('the picks on the recorded listings', () {
      final google = parseGoogleModels(_json('google-models.json'));
      expect(embeddingModels('google', google).map((x) => x.id), [
        'gemini-embedding-001',
        'gemini-embedding-2-preview',
        'gemini-embedding-2',
      ]);
      // A released model before a preview; the cheaper 001 before the newer.
      expect(pickEmbeddingModel('google', google)!.model.id, 'gemini-embedding-001');
      expect(
        pickEmbeddingModel('openai', parseOpenAIModels(_json('openai-models.json')))!.model.id,
        'text-embedding-3-large',
      );
      expect(
        pickEmbeddingModel('qwen', parseQwenModels(_json('qwen-models.json')))!.model.id,
        'text-embedding-v4',
      );
      final router = parseOpenRouterEmbeddingModels(_json('openrouter-embeddings.json'));
      // Only a paid multilingual model with room for a long part is a default, the cheapest
      // first (bge-m3 and qwen3-embedding-8b both 0.01 a million: by id), never a free one or
      // multilingual-e5-large's 512-token window.
      expect(pickEmbeddingModel('openrouter', router)!.model.id, 'baai/bge-m3');
      expect(
        pickEmbeddingModel(
          'openrouter',
          router.where((x) => x.id != 'baai/bge-m3').toList(),
        )!.model.id,
        'qwen/qwen3-embedding-8b',
      );
    });

    test('the person\'s model while listed; the order of each provider', () {
      final openai = [
        m('text-embedding-ada-002'),
        m('text-embedding-3-large'),
        m('text-embedding-3-small'),
      ];
      expect(pickEmbeddingModel('openai', openai)!.model.id, 'text-embedding-3-small');
      final chosen = pickEmbeddingModel('openai', openai, 'text-embedding-ada-002')!;
      expect((chosen.model.id, chosen.chosen), ('text-embedding-ada-002', true));
      expect(pickEmbeddingModel('openai', openai, 'gone')!.chosen, isFalse);
      expect(pickEmbeddingModel('openai', [m('gpt-5', embedding: false)]), isNull);
      expect(pickEmbeddingModel('anthropic', [m('x')]), isNull);
      expect(
        pickEmbeddingModel('google', [
          m('gemini-embedding-2-preview'),
          m('gemini-embedding-2'),
        ])!.model.id,
        'gemini-embedding-2',
      );
      expect(
        pickEmbeddingModel('qwen', [m('text-embedding-v3'), m('text-embedding-v4')])!.model.id,
        'text-embedding-v4',
      );
    });

    test('OpenRouter\'s default: multilingual, paid, a long window - never free', () {
      expect(openrouterDefaultable(m('baai/bge-m3', price: 0.01)), isTrue);
      expect(openrouterDefaultable(m('baai/bge-m3:free', price: 0.01)), isFalse);
      expect(openrouterDefaultable(m('baai/bge-m3', price: 0)), isFalse);
      expect(openrouterDefaultable(m('baai/bge-m3', price: 0.01, window: 512)), isFalse);
      expect(openrouterDefaultable(m('baai/bge-m3', price: 0.01, window: 8192)), isTrue);
      expect(openrouterDefaultable(m('thenlper/gte-base', price: 0.001)), isFalse);
      // None defaultable: none is picked; the person may still choose one.
      final only = [m('thenlper/gte-base', price: 0.001)];
      expect(pickEmbeddingModel('openrouter', only), isNull);
      expect(pickEmbeddingModel('openrouter', only, 'thenlper/gte-base')!.chosen, isTrue);
      expect(
        pickEmbeddingModel('openrouter', [
          m('qwen/qwen3-embedding-8b', price: 0.02),
          m('baai/bge-m3', price: 0.01),
          m('intfloat/multilingual-e5-large'),
        ])!.model.id,
        'baai/bge-m3',
      );
    });

    test('the suggestion while off: the pick, the chat\'s, the first that can', () {
      const connected = ['anthropic', 'openai', 'google'];
      expect(
        resolveEmbeddingProvider(chosen: 'google', operator: 'openai', connected: connected),
        'google',
      );
      expect(
        resolveEmbeddingProvider(chosen: null, operator: 'google', connected: connected),
        'google',
      );
      expect(
        resolveEmbeddingProvider(chosen: 'anthropic', operator: 'anthropic', connected: connected),
        'openai',
      );
      expect(
        resolveEmbeddingProvider(chosen: null, operator: null, connected: ['anthropic', 'kimi']),
        isNull,
      );
    });

    test('the key of the vectors, and the estimate, priced only by the listing', () {
      expect(embeddingKey('google', 'gemini-embedding-001'), 'google|gemini-embedding-001|768');
      expect(embeddingKey('openai', 'text-embedding-3-small'), 'openai|text-embedding-3-small|768');
      expect(
        embeddingKey('openai', 'text-embedding-ada-002'),
        'openai|text-embedding-ada-002|native',
      );
      expect(embeddingKey('openrouter', 'baai/bge-m3'), 'openrouter|baai/bge-m3|native');
      expect(embeddingKey('qwen', 'text-embedding-v4'), 'qwen|text-embedding-v4|768');
      // A listing with no price (OpenAI's): the volume alone - the app compiles no price in.
      final e = embeddingEstimate(1000000, m('text-embedding-3-small'));
      expect(e.tokens, 1000000);
      expect(e.usd, isNull);
      expect(embeddingEstimate(10).usd, isNull);
      expect(embeddingEstimate(1000000, m('x', price: 0.01)).usd, closeTo(0.01, 1e-9));
      expect(embeddingEstimate(-3).tokens, 0);
    });

    group('on, off, not known, gone (resolveSemantic)', () {
      final listing = (
        models: [m('text-embedding-3-small'), m('text-embedding-3-large')],
        fetchedAt: 1,
        embeddingsUnread: false,
      );
      SemanticResolution r({
        bool on = true,
        String? provider = 'openai',
        String? model = 'text-embedding-3-small',
        bool known = true,
        List<String> connected = const ['openai', 'google'],
        ({List<ModelInfo> models, int fetchedAt, bool embeddingsUnread})? listed,
        bool useListing = true,
        bool refreshing = false,
      }) => resolveSemantic(
        on: on,
        provider: provider,
        model: model,
        connectionsKnown: known,
        connected: connected,
        listing: useListing ? (listed ?? listing) : null,
        refreshing: refreshing,
      );

      test('off; on with the model saved', () {
        expect(r(on: false), isA<SemanticOffNow>());
        final on = r() as SemanticOn;
        expect((on.provider, on.modelId), ('openai', 'text-embedding-3-small'));
      });

      test('not known: nothing sent and nothing cleared', () {
        expect(r(known: false), isA<SemanticUnknown>());
        expect(r(useListing: false), isA<SemanticUnknown>());
        expect(r(refreshing: true), isA<SemanticUnknown>());
        expect(
          r(listed: (models: listing.models, fetchedAt: 0, embeddingsUnread: false)),
          isA<SemanticUnknown>(),
        );
        expect(
          r(listed: (models: listing.models, fetchedAt: 1, embeddingsUnread: true)),
          isA<SemanticUnknown>(),
        );
      });

      test('gone: never another provider or model', () {
        final provider = r(connected: ['google']) as SemanticGone;
        expect(
          provider.off,
          const SemanticOff('provider', provider: 'openai', model: 'text-embedding-3-small'),
        );
        final model = r(model: 'text-embedding-ada-002') as SemanticGone;
        expect(
          model.off,
          const SemanticOff('model', provider: 'openai', model: 'text-embedding-ada-002'),
        );
        expect((r(provider: null) as SemanticGone).off, const SemanticOff('unsaved'));
        expect((r(provider: '') as SemanticGone).off.reason, 'unsaved');
        // Nothing listed to save: gone, not another.
        final none = r(
          model: '',
          listed: (models: [m('gpt-5', embedding: false)], fetchedAt: 1, embeddingsUnread: false),
        );
        expect((none as SemanticGone).off, const SemanticOff('model', provider: 'openai'));
      });

      test('no model saved yet: the one shown is saved first', () {
        final save = r(model: '') as SemanticSave;
        expect((save.provider, save.modelId), ('openai', 'text-embedding-3-small'));
      });

      test('why it turned off, as kept', () {
        for (final off in const [
          SemanticOff('unsaved'),
          SemanticOff('provider', provider: 'google', model: 'gemini-embedding-001'),
          SemanticOff('model', provider: 'openrouter', model: 'baai/bge-m3'),
          SemanticOff('model', provider: 'qwen'),
        ]) {
          expect(SemanticOff.decode(off.encode()), off);
        }
        expect(SemanticOff.decode(''), isNull);
        expect(SemanticOff.decode('provider|anthropic|x'), isNull);
        expect(SemanticOff.decode('other|google|x'), isNull);
      });
    });
  });

  group('the call (agent/embed.ts)', () {
    Embedder embedder(
      String provider,
      String model,
      http.Client client, {
      String? key,
      bool allowed = true,
      String? baseURL,
    }) => httpEmbedder(
      provider: provider,
      modelId: model,
      keyOf: () async => key,
      allowed: () => allowed,
      baseURL: baseURL,
      client: client,
    )!;

    test('Google: batchEmbedContents, the key in its header, 768 numbers, the task type', () async {
      final seen = <http.Request>[];
      final client = MockClient((request) async {
        seen.add(request);
        final asked = (jsonDecode(request.body) as Map)['requests'] as List;
        return http.Response(
          jsonEncode({
            'embeddings': [
              for (var i = 0; i < asked.length; i++) {'values': List.filled(768, 0.1 * (i + 1))},
            ],
          }),
          200,
        );
      });
      Map<String, Object?> firstOf(http.Request r) =>
          ((jsonDecode(r.body) as Map)['requests'] as List).first as Map<String, Object?>;
      final e = embedder('google', 'gemini-embedding-001', client, key: googleKey);
      final r = await e.embed(['a', 'b'], 'document', AbortSignal.never());
      expect(r.vectors, hasLength(2));
      expect(r.vectors[1].first, closeTo(0.2, 1e-9));
      expect(r.tokens, isNull);
      final request = seen.single;
      expect(
        request.url.toString(),
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents',
      );
      expect(request.headers['x-goog-api-key'], googleKey);
      expect(request.url.toString(), isNot(contains(googleKey)));
      expect(request.followRedirects, isFalse);
      expect(firstOf(request)['outputDimensionality'], 768);
      expect(firstOf(request)['taskType'], 'RETRIEVAL_DOCUMENT');
      expect(firstOf(request)['model'], 'models/gemini-embedding-001');
      expect(e.maxPerCall, EmbeddingLimits.perRequest);
      await e.embed(['q'], 'query', AbortSignal.never());
      expect(firstOf(seen.last)['taskType'], 'RETRIEVAL_QUERY');
      // gemini-embedding-2 takes no task type.
      await embedder(
        'google',
        'gemini-embedding-2',
        client,
        key: googleKey,
      ).embed(['a'], 'document', AbortSignal.never());
      expect(firstOf(seen.last).containsKey('taskType'), isFalse);
      expect(firstOf(seen.last)['outputDimensionality'], 768);
    });

    test('OpenAI-compatible: /embeddings with a bearer key, its usage, in order', () async {
      final seen = <http.Request>[];
      final client = MockClient((request) async {
        seen.add(request);
        return http.Response(
          jsonEncode({
            'data': [
              {'index': 1, 'embedding': List.filled(768, 0.2)},
              {'index': 0, 'embedding': List.filled(768, 0.1)},
            ],
            'usage': {'prompt_tokens': 12, 'total_tokens': 12},
          }),
          200,
        );
      });
      final e = embedder('openai', 'text-embedding-3-small', client, key: openaiKey);
      final r = await e.embed(['a', 'b'], 'document', AbortSignal.never());
      expect(r.tokens, 12);
      expect(r.vectors.first.first, 0.1);
      final request = seen.single;
      expect(request.url.toString(), 'https://api.openai.com/v1/embeddings');
      expect(request.headers['authorization'], 'Bearer $openaiKey');
      expect(request.followRedirects, isFalse);
      final body = jsonDecode(request.body) as Map;
      expect((body['model'], body['dimensions']), ('text-embedding-3-small', 768));
      expect(body['input'], ['a', 'b']);
      expect(body['encoding_format'], 'float');
      expect(e.key, 'openai|text-embedding-3-small|768');
      expect(e.maxPerCall, EmbeddingLimits.perRequest);
      // The key's own endpoint (Qwen's region); Qwen takes 10 texts.
      final qwen = embedder(
        'qwen',
        'text-embedding-v4',
        client,
        key: openaiKey,
        baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1/',
      );
      await qwen.embed(['a', 'b'], 'document', AbortSignal.never());
      expect(
        seen.last.url.toString(),
        'https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings',
      );
      expect(qwen.maxPerCall, 10);
      // OpenRouter asks no size.
      await embedder(
        'openrouter',
        'baai/bge-m3',
        MockClient((request) async {
          seen.add(request);
          return http.Response(
            jsonEncode({
              'data': [
                {
                  'embedding': [1, 2],
                },
                {
                  'embedding': [3, 4],
                },
              ],
            }),
            200,
          );
        }),
        key: openaiKey,
      ).embed(['a', 'b'], 'document', AbortSignal.never());
      expect(seen.last.url.toString(), 'https://openrouter.ai/api/v1/embeddings');
      expect((jsonDecode(seen.last.body) as Map).containsKey('dimensions'), isFalse);
    });

    test('guard: nothing is sent to a provider the person has not allowed', () async {
      var sent = 0;
      var keyRead = 0;
      final e = httpEmbedder(
        provider: 'openai',
        modelId: 'text-embedding-3-small',
        keyOf: () async {
          keyRead++;
          return openaiKey;
        },
        allowed: () => false,
        client: MockClient((_) async {
          sent++;
          return http.Response('{}', 200);
        }),
      )!;
      await expectLater(
        e.embed(['secret note'], 'document', AbortSignal.never()),
        throwsA(isA<EmbedError>().having((x) => x.kind, 'kind', 'consent')),
      );
      expect((sent, keyRead), (0, 0));
    });

    test('guard: no key, no request', () async {
      var sent = 0;
      final client = MockClient((_) async {
        sent++;
        return http.Response('{}', 200);
      });
      await expectLater(
        embedder(
          'openai',
          'text-embedding-3-small',
          client,
        ).embed(['a'], 'document', AbortSignal.never()),
        throwsA(isA<EmbedError>().having((x) => x.kind, 'kind', 'refused')),
      );
      expect(sent, 0);
    });

    test('a failure is a kind, never the provider\'s words', () async {
      Future<String> kindOf(int status, String body, {String provider = 'openai'}) async {
        final e = embedder(
          provider,
          provider == 'google' ? 'gemini-embedding-001' : 'text-embedding-3-small',
          MockClient((_) async => http.Response(body, status)),
          key: openaiKey,
        );
        try {
          await e.embed(['a'], 'document', AbortSignal.never());
          return 'none';
        } on EmbedError catch (err) {
          expect(err.toString(), isNot(contains(openaiKey)));
          return err.kind;
        }
      }

      expect(await kindOf(401, 'bad key $openaiKey'), 'refused');
      expect(await kindOf(403, ''), 'refused');
      expect(
        await kindOf(
          400,
          '{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}',
          provider: 'google',
        ),
        'refused',
      );
      expect(await kindOf(429, '{"error":{"code":"rate_limit_exceeded"}}'), 'quota');
      expect(await kindOf(429, '{"error":{"code":"insufficient_quota"}}'), 'no-balance');
      expect(await kindOf(402, ''), 'no-balance');
      expect(await kindOf(400, '{"code":"Arrearage"}', provider: 'qwen'), 'no-balance');
      expect(await kindOf(404, ''), 'not-offered');
      expect(await kindOf(500, ''), 'failed');
      expect(await kindOf(200, 'not json'), 'failed');
      expect(await kindOf(200, '{"data":[]}'), 'failed');
      // A size was asked for: another one is not of this key.
      expect(
        await kindOf(
          200,
          jsonEncode({
            'data': [
              {
                'embedding': [1, 2, 3],
              },
            ],
          }),
        ),
        'unusable',
      );
      expect(
        await embedder(
              'openai',
              'text-embedding-3-small',
              MockClient((_) async => throw const SocketException('down')),
              key: openaiKey,
            )
            .embed(['a'], 'document', AbortSignal.never())
            .then((_) => 'none', onError: (Object e) => (e as EmbedError).kind),
        'network',
      );
    });

    test('a stop ends the call', () async {
      final hold = Completer<http.Response>();
      final e = embedder(
        'openai',
        'text-embedding-3-small',
        MockClient((_) => hold.future),
        key: openaiKey,
      );
      final c = AbortController();
      final call = e.embed(['a'], 'document', c.signal);
      c.abort();
      await expectLater(call, throwsA(anything));
      hold.complete(http.Response('{}', 200));
    });
  });

  group('the work (knowledge/service.ts)', () {
    late Sources src;
    setUp(() {
      src = Sources()
        ..put('/notes/repair.md', 'Payment for the pipe repair: 120 EUR, paid on Monday.')
        ..put('/notes/garden.md', 'Tomatoes and basil grow in the garden by the fence.');
    });

    test(
      'found by meaning: a hit with none of the words, marked; nothing for no meaning',
      () async {
        final index = LocalSearchIndex(src.sources);
        final e = FakeEmbedder();
        await index.setSemantic(e);
        await until(index, (p) => p.state == 'done');
        expect(index.progress.value.embedded, 2);
        expect(e.documents, 1);
        var charged = 0;
        final hits = await index.searchFiles('plumber invoice', onUsage: (t) => charged += t);
        expect(hits.map((h) => (h.path, h.match)), [('/notes/repair.md', 'meaning')]);
        expect(charged, 7);
        // A query that means nothing in the index finds nothing by meaning (the floor).
        expect(await index.searchFiles('rocket launch'), isEmpty);
        // A hit with the words is not "meaning" alone.
        final words = await index.searchFiles('basil');
        expect(words.map((h) => (h.path, h.match)), [('/notes/garden.md', null)]);
        // Without search by meaning: words alone.
        final plain = LocalSearchIndex(src.sources);
        expect(await plain.searchFiles('plumber invoice'), isEmpty);
      },
    );

    test('kept between launches by their text: never sent again', () async {
      final store = MemoryVectorStore();
      final first = LocalSearchIndex(src.sources, vectorStore: store);
      await first.setSemantic(FakeEmbedder());
      await until(first, (p) => p.state == 'done');
      expect(store.length, 2);
      final again = FakeEmbedder();
      final second = LocalSearchIndex(src.sources, vectorStore: store);
      await second.setSemantic(again);
      await until(second, (p) => p.state == 'done');
      expect(again.documents, 0);
      expect((await second.searchFiles('plumber invoice')).single.match, 'meaning');
      // A changed text is sent; what is gone leaves the store once all is made.
      src.put('/notes/garden.md', 'Basil, and a rocket in orbit.');
      src.files.remove('/notes/repair.md');
      second.kick();
      await until(second, (p) => p.state == 'done' && again.documents == 1);
      await Future<void>.delayed(const Duration(milliseconds: 5));
      expect(store.length, 1);
    });

    test('off deletes the vectors, here and where they are kept', () async {
      final store = MemoryVectorStore();
      final index = LocalSearchIndex(src.sources, vectorStore: store);
      await index.setSemantic(FakeEmbedder());
      await until(index, (p) => p.state == 'done');
      await index.setSemantic(null);
      expect((store.length, index.vectorCount), (0, 0));
      expect(await store.model(), isNull);
      expect(index.progress.value.state, 'off');
      expect(await index.searchFiles('plumber invoice'), isEmpty);
    });

    test(
      'another model clears them and starts again; a newer key of the same carries on',
      () async {
        final store = MemoryVectorStore();
        final index = LocalSearchIndex(src.sources, vectorStore: store);
        await index.setSemantic(FakeEmbedder());
        await until(index, (p) => p.state == 'done');
        final same = FakeEmbedder();
        await index.setSemantic(same);
        await until(index, (p) => p.state == 'done');
        expect(same.documents, 0);
        final other = FakeEmbedder(key: 'test|other|4');
        await index.setSemantic(other);
        expect(await store.model(), isNot('test|concepts|4'));
        await until(index, (p) => p.state == 'done' && other.documents > 0);
        expect(await store.model(), 'test|other|4');
        expect(index.vectorCount, 2);
      },
    );

    test('not known for a moment: nothing sent, nothing cleared', () async {
      final store = MemoryVectorStore();
      final index = LocalSearchIndex(src.sources, vectorStore: store);
      final e = FakeEmbedder();
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'done');
      await index.setSemantic(null, known: false);
      src.put('/notes/new.md', 'The plumber sent the bill.');
      final before = e.calls.length;
      expect(await index.searchFiles('payment'), isNotEmpty);
      index.kick();
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(e.calls.length, before);
      expect((store.length, index.vectorCount), (2, 2));
      // Known again with the same model: it carries on.
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'done' && p.embedded == 3);
    });

    test('Stop: nothing sent, no query either, until Resume', () async {
      final index = LocalSearchIndex(src.sources);
      final e = FakeEmbedder();
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'done');
      index.pause();
      expect(index.progress.value.state, 'paused');
      final before = e.calls.length;
      src.put('/notes/new.md', 'The plumber sent the bill.');
      expect((await index.searchFiles('plumber invoice')).every((h) => h.match == null), isTrue);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(e.calls.length, before);
      index.resume();
      await until(index, (p) => p.state == 'done' && p.embedded == 3);
    });

    test('a quota answer waits a minute, three times at most, then stops', () async {
      final waits = <Duration>[];
      final index = LocalSearchIndex(src.sources, sleep: (d) async => waits.add(d));
      final e = FakeEmbedder(failWith: 'quota');
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'failed');
      expect(index.progress.value.failure, 'quota');
      expect(e.documents, 4);
      expect(waits, List.filled(3, const Duration(minutes: 1)));
      // No query while it has failed.
      await index.searchFiles('invoice');
      expect(e.queries, 0);
      // Try again.
      e.failWith = null;
      index.retry();
      await until(index, (p) => p.state == 'done');
    });

    test('a failure stops it, said by its kind', () async {
      final index = LocalSearchIndex(src.sources);
      final e = FakeEmbedder(failWith: 'refused');
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'failed');
      expect((index.progress.value.failure, e.documents), ('refused', 1));
    });

    test('the bounds: 20 requests a minute, the batch within the provider\'s', () async {
      for (var i = 0; i < 30; i++) {
        src.put('/many/$i.md', 'Note $i about the garden.');
      }
      var now = DateTime(2026);
      final waits = <Duration>[];
      final index = LocalSearchIndex(
        src.sources,
        now: () => now,
        sleep: (d) async {
          waits.add(d);
          now = now.add(d);
        },
      );
      final e = FakeEmbedder(maxPerCall: 1);
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'done');
      expect(e.calls.every((c) => c.texts.length == 1), isTrue);
      expect(e.documents, 32);
      expect(waits, isNotEmpty);
      // Never more than 20 in a minute.
      expect(waits.length, 1);
    });

    test('a long chunk is cut at 2,000 characters', () async {
      src.put('/long.md', 'garden ${'x' * 5000}');
      final index = LocalSearchIndex(src.sources);
      final e = FakeEmbedder();
      await index.setSemantic(e);
      await until(index, (p) => p.state == 'done');
      expect(
        e.calls.expand((c) => c.texts).every((t) => t.length <= EmbeddingLimits.maxChunkChars),
        isTrue,
      );
    });

    test('kept in the database: only for the model kept, deleted with off', () async {
      final db = await databaseFactoryMemory.openDatabase(
        'vectors-${DateTime.now().microsecondsSinceEpoch}',
      );
      final store = SembastVectorStore(db);
      final v = unitVector([1, 2, 3])!;
      await store.put('a|m|3', {'h1': v});
      // Another model's write while one is kept: nothing.
      await store.put('b|m|3', {'h2': v});
      expect((await readVectors(store, 'a|m|3')).keys, ['h1']);
      expect(await readVectors(store, 'b|m|3'), isEmpty);
      expect((await readVectors(store, 'a|m|3'))['h1']![2], closeTo(v[2], 1e-6));
      await store.put('a|m|3', {'h3': v});
      await store.retain('a|m|3', {'h3'});
      expect((await readVectors(store, 'a|m|3')).keys, ['h3']);
      await store.clear();
      expect(await store.model(), isNull);
      expect(await readVectors(store, 'a|m|3'), isEmpty);
      // Bytes that are not a vector are not taken.
      await SembastVectorStore.store.record('model').put(db, 'a|m|3');
      await SembastVectorStore.store.record('v:bad').put(db, base64.encode(Uint8List(3)));
      expect(await readVectors(store, 'a|m|3'), isEmpty);
    });

    test('the database\'s store is read a page at a time too', () async {
      final db = await databaseFactoryMemory.openDatabase('vector-pages');
      addTearDown(db.close);
      final store = SembastVectorStore(db);
      final v = unitVector([1, 2, 3])!;
      await store.put('a|m|3', {for (var i = 0; i < 1100; i++) 'h$i': v});
      final pages = <int>[];
      await store.read('a|m|3', (page) async => pages.add(page.length));
      expect(pages, [500, 500, 100]);
      expect(await readVectors(store, 'a|m|3'), hasLength(1100));
      await store.read('b|m|3', (page) async => fail('another model\'s are never read'));
    });
  });
}
