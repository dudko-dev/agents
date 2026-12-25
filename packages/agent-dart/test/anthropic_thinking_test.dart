// Anthropic's thinking request per model family and level (`providers/anthropic_thinking.dart`, a
// port of `@ai-sdk/anthropic` 4.0.115): the request body `AnthropicModel` sends - no provider is
// called.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

Map<String, Object?> body(
  String modelId, {
  String? reasoning,
  int? maxOutputTokens = 1000,
  double? temperature,
  ProviderOptionsMap? providerOptions,
}) => AnthropicModel(modelId: modelId).requestBody(
  ModelCallOptions(
    messages: [ModelMessage.user('x')],
    reasoning: reasoning,
    maxOutputTokens: maxOutputTokens,
    temperature: temperature,
    providerOptions: providerOptions,
  ),
  stream: false,
);

Object? effortOf(Map<String, Object?> b) => (b['output_config'] as Map?)?['effort'];

ProviderOptionsMap anthropic(Map<String, Object?> options) => {'anthropic': options};

void main() {
  group('adaptive-only models (Claude 5.x): adaptive thinking + output_config.effort', () {
    const adaptive = {'type': 'adaptive', 'display': 'summarized'};
    for (final id in [
      'claude-opus-5-5',
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
      'claude-fable-5-2',
    ]) {
      test('$id: every level, no budget, nothing added to max_tokens', () {
        final expected = {
          'minimal': 'low',
          'low': 'low',
          'medium': 'medium',
          'high': 'high',
          'xhigh': 'xhigh',
          'max': 'max',
        };
        for (final e in expected.entries) {
          final b = body(id, reasoning: e.key, temperature: 0.5);
          expect(b['thinking'], adaptive, reason: e.key);
          expect(effortOf(b), e.value, reason: e.key);
          expect(b['max_tokens'], 1000, reason: e.key);
          expect(b.containsKey('temperature'), isFalse, reason: e.key);
          expect(b.containsKey('effort'), isFalse, reason: 'effort is in output_config only');
        }
      });
    }

    test('a Bedrock / Vertex id goes by the family it names', () {
      final b = body('us.anthropic.claude-haiku-5-5-v1:0', reasoning: 'high');
      expect(b['thinking'], adaptive);
      expect(effortOf(b), 'high');
    });

    test('no cap asked for: the model\'s own output limit, since it thinks', () {
      expect(
        body('claude-haiku-5-5', reasoning: 'low', maxOutputTokens: null)['max_tokens'],
        128000,
      );
      // Claude 5 thinks adaptively when `thinking` is left out too.
      final none = body('claude-opus-5-5', maxOutputTokens: null);
      expect(none.containsKey('thinking'), isFalse);
      expect(none.containsKey('output_config'), isFalse);
      expect(none['max_tokens'], 128000);
      expect(body('claude-opus-5-5', maxOutputTokens: 300000)['max_tokens'], 128000);
    });

    test("'provider-default' sends nothing about thinking", () {
      final b = body('claude-opus-5-5', reasoning: 'provider-default');
      expect(b.containsKey('thinking'), isFalse);
      expect(b.containsKey('output_config'), isFalse);
    });
  });

  group("'none'", () {
    test('a model that cannot turn thinking off: the lowest effort, no thinking sent', () {
      for (final id in [
        'claude-opus-5-5',
        'claude-opus-5-6',
        'claude-sonnet-5-6',
        'claude-fable-5-1',
      ]) {
        final b = body(id, reasoning: 'none');
        expect(b.containsKey('thinking'), isFalse, reason: id);
        expect(effortOf(b), 'low', reason: id);
      }
    });

    test("Sonnet 5.5: 'between_tools', its lowest setting", () {
      final b = body('claude-sonnet-5-5', reasoning: 'none');
      expect(b['thinking'], {'type': 'between_tools'});
      expect(b.containsKey('output_config'), isFalse);
    });

    test('a model that can: thinking disabled, no effort', () {
      for (final id in [
        'claude-haiku-5-5',
        'claude-opus-5',
        'claude-sonnet-5',
        'claude-haiku-4-5',
      ]) {
        final b = body(id, reasoning: 'none', maxOutputTokens: null);
        expect(b['thinking'], {'type': 'disabled'}, reason: id);
        expect(b.containsKey('output_config'), isFalse, reason: id);
        expect(b['max_tokens'], 4096, reason: '$id: no thinking, the default cap');
      }
    });
  });

  group('a budget given explicitly', () {
    ProviderOptionsMap budget(int n) =>
        resolveThinking(ThinkingConfig(level: 'high', budgetTokens: n)).providerOptions!;

    test('on an adaptive-only model: adaptive thinking, the level as the effort', () {
      for (final id in ['claude-haiku-5-5', 'claude-opus-5-5', 'claude-opus-4-7']) {
        final b = body(id, reasoning: 'high', providerOptions: budget(2000));
        expect(b['thinking'], {'type': 'adaptive'}, reason: id);
        expect(effortOf(b), 'high', reason: id);
        expect(b['max_tokens'], 1000, reason: id);
      }
    });

    test('on a 4.x budget model: the budget, on top of the cap', () {
      final b = body('claude-haiku-4-5', reasoning: 'high', providerOptions: budget(2000));
      expect(b['thinking'], {'type': 'enabled', 'budget_tokens': 2000});
      expect(b['max_tokens'], 3000);
      expect(b.containsKey('output_config'), isFalse);
    });

    test('a budget without a number: 1024', () {
      final b = body(
        'claude-haiku-4-5',
        providerOptions: anthropic({
          'thinking': {'type': 'enabled'},
        }),
      );
      expect(b['thinking'], {'type': 'enabled', 'budget_tokens': 1024});
    });
  });

  group('Claude 4.x', () {
    test('a budget model keeps the port\'s budget table, temperature dropped while it thinks', () {
      for (final e in anthropicLevelBudgets.entries) {
        final b = body('claude-haiku-4-5', reasoning: e.key, temperature: 0.5);
        expect(b['thinking'], {'type': 'enabled', 'budget_tokens': e.value}, reason: e.key);
        expect(b['max_tokens'], 1000 + e.value, reason: e.key);
        expect(b.containsKey('temperature'), isFalse, reason: e.key);
        expect(b.containsKey('output_config'), isFalse, reason: e.key);
      }
      final plain = body('claude-haiku-4-5', temperature: 0.5, maxOutputTokens: null);
      expect(plain.containsKey('thinking'), isFalse);
      expect(plain['temperature'], 0.5);
      expect(plain['max_tokens'], 4096);
    });

    test('max_tokens stays within the model\'s limit', () {
      expect(
        body('claude-haiku-4-5', reasoning: 'high', maxOutputTokens: 60000)['max_tokens'],
        64000,
      );
    });

    test('4.6 takes adaptive thinking for a level; its efforts stop at max without xhigh', () {
      final b = body('claude-sonnet-4-6', reasoning: 'xhigh', temperature: 0.5);
      expect(b['thinking'], {'type': 'adaptive', 'display': 'summarized'});
      expect(effortOf(b), 'high');
      expect(b.containsKey('temperature'), isFalse);
      expect(effortOf(body('claude-opus-4-6', reasoning: 'max')), 'max');
    });

    test('4.7 / 4.8 take no sampling and no budget', () {
      expect(body('claude-opus-4-8', temperature: 0.5).containsKey('temperature'), isFalse);
      expect(body('claude-opus-4-7', reasoning: 'medium')['thinking'], {
        'type': 'adaptive',
        'display': 'summarized',
      });
    });
  });

  group("the host's own provider options", () {
    test('an effort wins over the level and goes into output_config', () {
      final b = body(
        'claude-haiku-5-5',
        reasoning: 'max',
        providerOptions: anthropic({'effort': 'low'}),
      );
      expect(effortOf(b), 'low');
      expect(b.containsKey('thinking'), isFalse, reason: 'the level is not read');
      expect(b.containsKey('effort'), isFalse);
    });

    test('thinking disabled where it cannot be: removed, or between_tools on Sonnet 5.5', () {
      final off = anthropic({
        'thinking': {'type': 'disabled'},
      });
      expect(body('claude-opus-5-5', providerOptions: off).containsKey('thinking'), isFalse);
      expect(body('claude-sonnet-5-5', providerOptions: off)['thinking'], {
        'type': 'between_tools',
      });
    });

    test('thinking disabled above high effort: the effort lowered to high', () {
      final b = body(
        'claude-haiku-5-5',
        providerOptions: anthropic({
          'thinking': {'type': 'disabled'},
          'effort': 'max',
        }),
      );
      expect(b['thinking'], {'type': 'disabled'});
      expect(effortOf(b), 'high');
      // A model that can turn it off at any effort keeps it.
      final sonnet5 = body(
        'claude-sonnet-5',
        providerOptions: anthropic({
          'thinking': {'type': 'disabled'},
          'effort': 'max',
        }),
      );
      expect(effortOf(sonnet5), 'max');
    });

    test('thinking disabled by the host: a level sets no effort beside it', () {
      final b = body(
        'claude-haiku-5-5',
        reasoning: 'max',
        providerOptions: anthropic({
          'thinking': {'type': 'disabled'},
        }),
      );
      expect(b['thinking'], {'type': 'disabled'});
      expect(b.containsKey('output_config'), isFalse);
    });

    test('between_tools above high effort: the effort lowered to high', () {
      final b = body(
        'claude-sonnet-5-5',
        providerOptions: anthropic({
          'thinking': {'type': 'between_tools'},
          'effort': 'xhigh',
        }),
      );
      expect(b['thinking'], {'type': 'between_tools'});
      expect(effortOf(b), 'high');
    });

    test('the host thinking wins over the level; the level still sets the effort', () {
      final b = body(
        'claude-haiku-5-5',
        reasoning: 'high',
        providerOptions: anthropic({
          'thinking': {'type': 'adaptive', 'display': 'omitted'},
        }),
      );
      expect(b['thinking'], {'type': 'adaptive', 'display': 'omitted'});
      expect(effortOf(b), 'high');
    });
  });

  group('ids of no listed family', () {
    test('an unknown Claude: adaptive', () {
      final b = body('claude-x', reasoning: 'medium');
      expect(b['thinking'], {'type': 'adaptive', 'display': 'summarized'});
      expect(effortOf(b), 'medium');
    });

    test('not a Claude id (an Anthropic-compatible server): a budget, sampling kept', () {
      final b = body('c', reasoning: 'medium');
      expect(b['thinking'], {'type': 'enabled', 'budget_tokens': 8192});
      expect(body('c', temperature: 0.3)['temperature'], 0.3);
      // No known limit: max_tokens is not clamped.
      expect(body('c', reasoning: 'max', maxOutputTokens: 10000)['max_tokens'], 10000 + 49152);
    });
  });

  test('thinkingModeFor: what the tool loop reads', () {
    String? mode(String id, [String? reasoning, ProviderOptionsMap? options]) =>
        AnthropicModel(modelId: id).thinkingModeFor(reasoning: reasoning, providerOptions: options);
    expect(mode('claude-opus-5-5'), 'adaptive');
    expect(mode('claude-opus-5-5', 'none'), 'adaptive');
    expect(mode('claude-sonnet-5-5', 'none'), 'adaptive');
    expect(mode('claude-haiku-5-5', 'none'), isNull);
    expect(mode('claude-haiku-5-5', 'high'), 'adaptive');
    expect(mode('claude-haiku-4-5'), isNull);
    expect(mode('claude-haiku-4-5', 'medium'), 'enabled');
    expect(mode('claude-opus-4-7', 'medium'), 'adaptive');
    expect(mode('claude-opus-4-7'), isNull);
    expect(
      mode(
        'claude-haiku-4-5',
        null,
        anthropic({
          'thinking': {'type': 'adaptive'},
        }),
      ),
      'adaptive',
    );
  });
}
