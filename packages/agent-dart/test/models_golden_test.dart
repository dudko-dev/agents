// The Dart port of the model choice against the app's own functions: `golden.json` is what
// `apps/app/src`'s parsers, classifiers, fitness, tiers, Auto across providers and menu give on
// the app's recorded listings (written by `tool/gen_model_data.mjs`; `dart:gen-check` fails when
// it is stale). The same listings must give the same models, the same picks and the same menu.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

final _dir = 'test/fixtures/models';
Object? _read(String name) => jsonDecode(File('$_dir/$name').readAsStringSync());
final golden = _read('golden.json')! as Map<String, Object?>;

List<ModelInfo> _models(String provider) => [
  for (final m in (golden['listings']! as Map)[provider] as List) ModelInfo.fromJson(m)!,
];

final providers = [for (final k in (golden['listings']! as Map).keys) k as String];

/// The app names a model on this device's families `webllm:*`; the port `device:*`.
Object? _app(Object? json) => jsonDecode(jsonEncode(json).replaceAll('"webllm:', '"device:'));

Map<String, Object?> _pick(TierPick p, {String? provider}) => {
  'provider': ?provider,
  'id': p.model.id,
  'reason': p.reason.toJson(),
};

Map<String, Object?>? _rolePicks(RolePicks? p) => p == null
    ? null
    : {for (final t in tiers) t: _pick(p[t], provider: p[t].provider), 'distinct': p.distinct};

void main() {
  group('the listings parse as the app parses them', () {
    final sources = golden['sources']! as Map;
    final local = _read('local-models.json')! as Map;
    List<ModelInfo> parse(String provider) {
      switch (provider) {
        case 'google':
          return parseGoogleModels(_read('google-models.json'));
        case 'anthropic':
          return [
            for (final p in (_read('anthropic-models.json')! as Map)['pages'] as List)
              ...parseAnthropicModels(p),
          ];
        case 'openai':
          return parseOpenAIModels(_read('openai-models.json'));
        case 'openrouter':
          return parseOpenRouterModels(_read('openrouter-models.json'));
        case 'deepseek':
          return parseDeepSeekModels(_read('deepseek-models.json'));
        case 'qwen':
          return parseQwenModels(_read('qwen-models.json'));
        case 'kimi':
          return parseKimiModels(_read('kimi-models.json'));
        case 'cloudflare-gateway':
          final typed = (sources[provider] as Map)['credential'] as Map;
          return parseGatewayModels(
            _read('gateway-models.json'),
            GatewaySpec(
              baseUrl: 'https://gateway.example',
              imageModel: typed['imageModel'] as String,
            ),
          );
      }
      final source = sources[provider] as Map;
      final server = ServerSpec.fromCredential(
        serverIdOf(provider),
        (source['credential'] as Map).cast<String, String>(),
        name: provider,
      );
      final body = source['fixture'] == 'gateway'
          ? {
              'object': 'list',
              'data': [
                for (final id in source['ids'] as List)
                  {'id': id, 'object': 'model', 'owned_by': (id as String).split('/').first},
              ],
            }
          : local[source['fixture']];
      return parseLocalModels(body, server);
    }

    for (final provider in providers) {
      if (provider == 'device') continue;
      test(provider, () {
        expect([
          for (final m in parse(provider)) m.toJson(),
        ], equals((golden['listings']! as Map)[provider]));
      });
    }
    test('openrouter embeddings', () {
      expect([
        for (final m in parseOpenRouterEmbeddingModels(_read('openrouter-embeddings.json')))
          m.toJson(),
      ], equals(golden['embeddings']));
    });
  });

  group('every model classified and judged as the app does', () {
    for (final provider in providers) {
      test(provider, () {
        final want = (golden['perModel']! as Map)[provider] as List;
        final got = [
          for (final m in _models(provider))
            () {
              final c = classify(provider, m);
              return {
                'id': m.id,
                'found': c.kind == null && c.key.startsWith('?:') ? null : c.toJson(),
                'unfit': unfitReason(provider, m),
                'choosable': choosable(provider, m),
              };
            }(),
        ];
        expect(got, equals(_app(want)));
      });
    }
  });

  group("each provider's own three picks", () {
    for (final provider in providers) {
      test(provider, () {
        final picks = pickTiers(provider, _models(provider));
        final want = (golden['tiers']! as Map)[provider];
        expect(
          picks == null
              ? null
              : {
                  for (final t in tiers) t: _pick(picks[t]),
                  'distinct': picks.distinct,
                  'window': runWindow(picks),
                },
          equals(want),
        );
      });
    }
  });

  group("each provider's menu rows", () {
    for (final provider in providers) {
      test(provider, () {
        final models = _models(provider);
        final eligible = eligibleModels(provider, models);
        final q = quickModels(provider, providerPicks(provider, models), eligible, null);
        final all = quickModels(provider, null, eligible, null, eligible.length);
        expect({
          'rows': [
            for (final r in q.models) [r.model.id, r.tiers.join(',')],
          ],
          'more': q.more,
          'all': [for (final r in all.models) r.model.id],
        }, equals((golden['quick']! as Map)[provider]));
      });
    }
  });

  test('Auto across providers: every set of one to three providers, and all of them', () {
    final sets = golden['across']! as List;
    expect(sets.length, greaterThan(100));
    for (final s in sets) {
      final ids = [for (final p in (s as Map)['providers'] as List) p as String];
      final picks = acrossPicks([for (final p in ids) (provider: p, models: _models(p))]);
      expect(_rolePicks(picks), equals(s['picks']), reason: ids.join(' + '));
    }
  });

  test('the composer menu', () {
    for (final s in golden['menus']! as List) {
      final ids = [for (final p in (s as Map)['providers'] as List) p as String];
      final listings = [for (final p in ids) (provider: p, models: _models(p))];
      final picks = ids.length > 1
          ? acrossPicks(listings)
          : providerPicks(listings.first.provider, listings.first.models);
      final rows = menuRows(
        providers: [
          for (final l in listings)
            (provider: l.provider, eligible: eligibleModels(l.provider, l.models)),
        ],
        picks: picks,
      );
      expect(
        [
          for (final r in rows)
            {
              'id': r.id,
              'kind': r.kind,
              if (r.provider != null) 'provider': r.provider,
              if (r.tiers != null) 'tiers': r.tiers,
            },
        ],
        equals(s['rows']),
        reason: ids.join(' + '),
      );
    }
  });

  test('ids through the classifiers, the size readers and the classes', () {
    const classifyAs = [
      'google',
      'anthropic',
      'openai',
      'openrouter',
      'deepseek',
      'qwen',
      'kimi',
      'cloudflare-gateway',
    ];
    for (final MapEntry(key: id as String, value: want as Map) in (golden['ids']! as Map).entries) {
      final q = qwenFacts(id);
      final got = {
        'size': parameterSizeOf(id),
        'local': localClass(id).toJson(),
        'device': onDeviceClass(id).toJson(),
        'qwenFacts': {
          'tools': q.tools,
          if (q.contextWindow != null) 'contextWindow': q.contextWindow,
          if (q.vision) 'vision': true,
        },
        'anthropicWindow': anthropicWindow(id),
        'openaiWindow': openaiWindow(id),
        'classes': {
          for (final p in classifyAs)
            p: () {
              final m = ModelInfo(id: id, label: id, tools: true);
              final c = classify(p, m);
              final k = classesOf(p, m);
              return c.key.startsWith('?:') ? [k.quality, k.cost] : [k.quality, k.cost, c.toJson()];
            }(),
        },
      };
      expect(got, equals(_app(want)), reason: id);
    }
  });
}
