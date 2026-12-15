// The settings as the agent's config: every control's field reaches the `AgentConfig` the agent
// is built with (`configOf`), what is in effect (`effectOf`) follows the keys in the vault, and
// what changes rebuilds the agent only when it must (`rebuildKeyOf`).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/settings/agent_config.dart';
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:dudko_agent_demo/settings/models.dart';
import 'package:flutter_test/flutter_test.dart';

ModelOption _model(String id) => modelOptions(device: true).firstWhere((m) => m.id == id);

AgentConfig _config(
  Map<String, Object?> set, {
  String model = 'google-flash',
  Set<String> keys = const {'google'},
  bool onDevice = false,
}) {
  final s = DemoSettings(set);
  final m = _model(model);
  return configOf(
    base: AgentConfig(
      model:
          modelSpecOf(m, const ModelChoice()) ??
          const ProviderModelSpec(providerType: 'openai', model: 'placeholder'),
    ),
    settings: s,
    effect: effectOf(s, m, keys),
    onDevice: onDevice,
  );
}

void main() {
  test('the defaults: the web demo\'s, with consent asked before a change', () {
    final c = _config(const {});
    expect(c.toolApproval?.mode, ToolApprovalMode.askWrites);
    expect(c.maxIterations, 6);
    expect(c.maxStepsPerTask, 4);
    expect(c.limits, isNull, reason: 'no token budget');
    expect(c.maxToolCalls, isNull);
    expect(c.compaction?.auto, isTrue);
    expect(
      c.compaction?.contextWindowTokens,
      _model('google-flash').contextWindow ?? defaultWindow,
    );
    expect(c.planning, isNull, reason: 'planning as the core decides');
    expect(c.replan, isNull);
    expect(c.synthesize, isNull);
    expect(c.subagents?.dynamic, isTrue);
    expect(c.askUser, isTrue);
    expect(c.learning, isNotNull);
    expect(c.skills?.map((s) => s.name), ['precise-answers']);
    expect((c.decisionModel! as DecisionModelSpec).model, decisionModelId);
    expect(c.executorTiers?.keys, containsAll([ModelTier.light, ModelTier.strong]));
  });

  test('tool consent', () {
    for (final (mode, parsed) in [
      ('autopilot', ToolApprovalMode.autopilot),
      ('ask-all', ToolApprovalMode.askAll),
      ('read-only', ToolApprovalMode.readOnly),
    ]) {
      expect(_config({'approvalMode': mode}).toolApproval?.mode, parsed);
    }
  });

  test('what the agent can do: each switch takes its capability out', () {
    expect(_config({'learning': false}).learning, isNull);
    expect(_config({'helpers': false}).subagents, isNull);
    expect(_config({'askUser': false}).askUser, isNull);
    expect(_config({'decision': false}).decisionModel, isNull);
    expect(_config({'egress': false}).egress, isNull);
  });

  test('web_fetch: on by default, limited to the hosts typed', () {
    expect((_config(const {}).egress! as EgressPolicy).allow, [
      'en.wikipedia.org',
      'api.github.com',
    ]);
    final typed = _config({'egressAllow': ' a.example,*.b.example;c.example  d.example '});
    expect((typed.egress! as EgressPolicy).allow, [
      'a.example',
      '*.b.example',
      'c.example',
      'd.example',
    ]);
    // No list: any public https host - still the core's policy, never "no policy".
    expect((_config({'egressAllow': ''}).egress! as EgressPolicy).allow, isEmpty);
    // Something that is not a host list (a credential in the wrong box) leaves the default.
    final wrong = DemoSettings({'egressAllow': 'sk-${'t3st' * 8}'});
    expect(wrong.egressAllow, defaultSettings['egressAllow']);
  });

  test('the decision model needs a Google key and a Google model in use', () {
    expect(_config(const {}, keys: const {}).decisionModel, isNull, reason: 'no key');
    final s = DemoSettings();
    final other = effectOf(s, _model('anthropic-sonnet'), {'anthropic', 'google'});
    expect(other.decision, isFalse);
    expect(other.decisionNeedsGoogleModel, isTrue);
    // A Google tier makes Google a stage of the agent.
    final withTier = effectOf(
      DemoSettings({'tierLight': 'google-flash-lite'}),
      _model('anthropic-sonnet'),
      {'anthropic', 'google'},
    );
    expect(withTier.decision, isTrue);
  });

  test('model tiers: auto follows the chosen model, a tier without a key stays off', () {
    final auto = effectOf(DemoSettings(), _model('google-flash'), {'google'});
    expect(auto.light?.id, 'google-flash-lite');
    expect(auto.strong?.id, 'google-pro');
    final c = _config({'tierLight': '', 'tierStrong': 'anthropic-opus'}, keys: {'google'});
    expect(c.executorTiers, isNull, reason: 'no light tier, and the strong one has no key');
    final e = effectOf(
      DemoSettings({'tierLight': '', 'tierStrong': 'anthropic-opus'}),
      _model('google-flash'),
      {'google'},
    );
    expect(e.strongMissingKey?.id, 'anthropic-opus');
    final keyed = _config(
      {'tierLight': '', 'tierStrong': 'anthropic-opus'},
      keys: {'google', 'anthropic'},
    );
    final strong = keyed.executorTiers![ModelTier.strong]! as ProviderModelSpec;
    expect(strong.providerType, 'anthropic');
    expect(strong.credentialRef, 'anthropic');
    expect(keyed.executorTiers!.containsKey(ModelTier.light), isFalse);
  });

  test('the loop', () {
    final c = _config({
      'maxTotalTokens': 100000,
      'maxToolCalls': 20,
      'maxIterations': 9,
      'maxStepsPerTask': 2,
      'contextWindowTokens': 32000,
      'autoCompact': false,
      'fastAnswers': true,
    });
    expect(c.limits?.maxTotalTokens, 100000);
    expect(c.maxToolCalls, 20);
    expect(c.maxIterations, 9);
    expect(c.maxStepsPerTask, 2);
    expect(c.compaction?.contextWindowTokens, 32000);
    expect(c.compaction?.auto, isFalse);
    expect(c.replan, isFalse);
    expect(c.synthesize, isFalse);
    expect(c.decisionModel, isNull, reason: 'no replanner, nothing to decide');
  });

  test('skills: the enabled ones, the person\'s own among them', () {
    final own = parseHostSkill('---\nname: tone\ndescription: Be brief.\n---\nShort answers.');
    final c = _config({
      'customSkills': [
        {'name': own.name, 'description': own.description, 'content': own.content},
      ],
      'enabledSkills': ['tone'],
    });
    expect(c.skills?.map((s) => s.name), ['tone']);
    expect(_config({'enabledSkills': <String>[]}).skills, isNull);
  });

  test('a model on the device: one direct step, no helpers, no tiers, no decision model', () {
    final c = _config(const {}, model: deviceModelOptionId, onDevice: true);
    expect(c.planning, isFalse);
    expect(c.replan, isFalse);
    expect(c.synthesize, isFalse);
    expect(c.subagents, isNull);
    expect(c.executorTiers, isNull);
    expect(c.decisionModel, isNull);
  });

  test('a typed model id and your own server\'s address reach the model\'s spec', () {
    const choice = ModelChoice(
      customModelIds: {'openrouter-custom': 'vendor/some-model'},
      ownServerUrl: 'http://localhost:11434/v1',
    );
    expect(modelSpecOf(_model('openrouter-custom'), choice)?.model, 'vendor/some-model');
    expect(modelSpecOf(_model('own-server'), choice)?.baseURL, 'http://localhost:11434/v1');
    expect(modelSpecOf(_model('own-server'), const ModelChoice()), isNull, reason: 'no address');
  });

  test('the agent is rebuilt for what is baked in, not for consent or thinking', () {
    final m = _model('google-flash');
    String key(Map<String, Object?> set) {
      final s = DemoSettings(set);
      return rebuildKeyOf(s, effectOf(s, m, {'google'}), m, const ModelChoice());
    }

    final base = key(const {});
    expect(key({'approvalMode': 'autopilot'}), base);
    expect(key({'thinking': 'high'}), base);
    expect(key({'showUsage': false, 'lang': 'de', 'skin': 'glass'}), base);
    for (final patch in <Map<String, Object?>>[
      {'maxIterations': 7},
      {'helpers': false},
      {'egress': false},
      {'egressAllow': 'example.com'},
      {'learning': false},
      {'askUser': false},
      {'decision': false},
      {'fastAnswers': true},
      {'autoCompact': false},
      {'contextWindowTokens': 8000},
      {'tierLight': ''},
      {'enabledSkills': <String>[]},
    ]) {
      expect(key(patch), isNot(base), reason: '$patch');
    }
  });

  test('a stored value that no control can produce follows the default', () {
    final s = DemoSettings({
      'approvalMode': 'yolo',
      'maxIterations': 999,
      'lang': 'xx',
      'theme': 7,
      'tierLight': 'no-such-model',
      'showUsage': 'yes',
    });
    expect(s.overrides, isEmpty);
    expect(s.approvalMode, 'ask-writes');
    expect(s.maxIterations, 6);
  });

  test('the thinking level as the controller names it', () {
    expect(controllerThinkingOf('off'), 'auto');
    expect(controllerThinkingOf('none'), 'off');
    expect(controllerThinkingOf('high'), 'high');
  });
}
