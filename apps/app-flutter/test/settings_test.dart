// The settings as the agent's config: every control's field reaches the `AgentConfig` the agent
// is built with (`configOf`), what is in effect (`effectOf`) follows the keys in the vault, and
// what changes rebuilds the agent only when it must (`rebuildKeyOf`).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/servers/server_calls.dart' show serverMarkOf;
import 'package:dudko_agent_app/settings/agent_config.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/models.dart';
import 'package:flutter_test/flutter_test.dart';

ModelOption _model(String id) => modelOptions(device: true).firstWhere((m) => m.id == id);

AgentConfig _config(
  Map<String, Object?> set, {
  String model = 'google',
  Set<String> keys = const {'google'},
  bool onDevice = false,
  List<Skill> userSkills = const [],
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
    userSkills: userSkills,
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
    expect(c.compaction?.contextWindowTokens, _model('google').contextWindow ?? demoWindow);
    expect(c.planning, isNull, reason: 'planning as the core decides');
    expect(c.replan, isNull);
    expect(c.synthesize, isNull);
    expect(c.subagents?.dynamic, isTrue);
    expect(c.askUser, isTrue);
    expect(c.learning, isNotNull);
    expect(c.skills?.map((s) => s.name), ['precise-answers']);
    expect((c.decisionModel! as DecisionModelSpec).model, decisionModelId);
    expect(c.executorTiers, isNull, reason: 'the roles come from the listings (the app)');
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

  test('a list of sites that names none is the default one, never "any"; only empty is', () {
    for (final text in ['...', '[]', ', ;', ' . ,\n[.] ']) {
      expect(DemoSettings({'egressAllow': text}).egressAllow, defaultEgressAllow, reason: text);
    }
    for (final text in ['', '   ']) {
      expect(DemoSettings({'egressAllow': text}).egressAllow, text);
    }
  });

  test('the decision model needs a Google key and a Google model in use', () {
    expect(_config(const {}, keys: const {}).decisionModel, isNull, reason: 'no key');
    final s = DemoSettings();
    final other = effectOf(s, _model('anthropic'), {'anthropic', 'google'});
    expect(other.decision, isFalse);
    expect(other.decisionNeedsGoogleModel, isTrue);
    expect(effectOf(s, _model('google'), {'google'}).decision, isTrue);
  });

  test('the cloud entries are the app\'s providers, in its order, models from their listings', () {
    expect(
      [for (final m in cloudModels) m.id],
      [
        'google',
        'anthropic',
        'openai',
        'openrouter',
        'deepseek',
        'qwen',
        'kimi',
        'cloudflare-gateway',
      ],
    );
    for (final m in cloudModels.where((m) => m.listed)) {
      expect(m.model, isEmpty, reason: '${m.id}: no model of its own');
      expect(m.credentialRef, m.id);
      expect(m.keyUrl, startsWith('https://'));
    }
    // OpenRouter's key stays bound where it always was: its OpenAI-compatible endpoint.
    final router = _model('openrouter');
    expect(router.providerType, 'openai-compatible');
    expect(router.baseURL, 'https://openrouter.ai/api/v1');
    expect(defaultModelId, 'google');
  });

  test('an id an earlier version stored is its provider\'s entry now', () {
    expect(currentModelId('google-flash'), 'google');
    expect(currentModelId('openrouter-custom'), 'openrouter');
    expect(currentModelId('kimi-k2_6'), 'kimi');
    expect(currentModelId('anthropic'), 'anthropic');
    // An earlier version's one server stays as it was until it is moved (`servers/migrate.dart`).
    expect(currentModelId('own-server'), 'own-server');
    expect(currentModelId('local:main'), 'local:main');
    expect(currentModelId(deviceModelOptionId), deviceModelOptionId);
    expect(currentModelId(serverModelOptionId), serverModelOptionId);
    expect(ModelChoice.fromStored({'id': 'qwen-plus'}).id, 'qwen');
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
    final own = Skill(name: 'tone', description: 'Be brief.', content: 'Short answers.');
    final c = _config(
      {
        'enabledSkills': ['tone'],
      },
      userSkills: [own],
    );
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

  test('one of your servers reaches the model\'s spec by its address and mark, never a key', () {
    const server = OwnServer(id: 'main', name: 'Home', url: 'http://localhost:11434/v1');
    final option = serverOptionOf(server);
    expect((option.id, option.label, option.listed), ('local:main', 'Home', true));
    final spec = modelSpecOf(option, const ModelChoice(servers: [server]))!;
    expect((spec.providerType, spec.baseURL), ('openai-compatible', 'http://localhost:11434/v1'));
    expect(spec.credentialRef, isNull);
    expect(spec.headers, serverMarkOf(server));
  });

  test('the agent is rebuilt for what is baked in, not for consent or thinking', () {
    final m = _model('google');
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
      {'localSearch': false},
      {'askUser': false},
      {'decision': false},
      {'fastAnswers': true},
      {'autoCompact': false},
      {'contextWindowTokens': 8000},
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
