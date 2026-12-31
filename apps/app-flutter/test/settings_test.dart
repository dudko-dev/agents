// The settings as the agent's config: every control's field reaches the `AgentConfig` the agent
// is built with (`configOf`), what is in effect (`effectOf`) follows the keys in the vault, and
// what changes rebuilds the agent only when it must (`rebuildKeyOf`).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/servers/server_calls.dart' show serverMarkOf;
import 'package:dudko_agent_app/app/summariser.dart';
import 'package:dudko_agent_app/settings/agent_config.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/models.dart';
import 'package:dudko_agent_app/settings/sites.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

class _Summarises extends LanguageModel {
  @override
  String get provider => 'test.chat';
  @override
  String get modelId => 'test';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) => const Stream.empty();
  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async =>
      ModelResponse(text: 'short', finishReason: 'stop', usage: const Usage());
}

ModelOption _model(String id) => modelOptions(device: true).firstWhere((m) => m.id == id);

final _decisions = FunctionDecisionModel(
  (question, options) async => throw StateError('not asked here'),
  name: 'google:gemini-decision-1',
);

AgentConfig _config(
  Map<String, Object?> set, {
  String model = 'google',
  Set<String> keys = const {'google'},
  bool onDevice = false,
  List<Skill> userSkills = const [],
  void Function(String host)? onAllowHost,
}) {
  // The provider's decision model, as the app would give it.
  final providerDecisions = set['decision'] == true ? _decisions : null;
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
    providerDecisions: providerDecisions,
    onDevice: onDevice,
    userSkills: userSkills,
    onAllowHost: onAllowHost,
  );
}

void main() {
  test('the defaults: the web demo\'s, with consent asked before a change', () {
    final c = _config(const {});
    expect(c.toolApproval?.mode, ToolApprovalMode.askWrites);
    // The web app's "Auto" limits.
    expect(c.maxIterations, 8);
    expect(c.maxStepsPerTask, 4);
    expect((c.maxPlanSteps, c.maxRevisions, c.chatTimeoutMs), (8, 2, 120000));
    expect(c.compaction?.thresholdRatio, isNull, reason: 'the core\'s own share');
    expect(c.compaction?.model, isNull, reason: 'the model that answers summarises');
    expect(c.limits, isNull, reason: 'no token budget');
    expect(c.maxToolCalls, isNull);
    expect(c.compaction?.auto, isTrue);
    expect(c.compaction?.contextWindowTokens, _model('google').contextWindow ?? demoWindow);
    expect(c.planning, isNull, reason: 'planning as the core decides');
    expect(c.replan, isNull);
    expect(c.synthesize, isNull);
    // Helpers with the web app's bounds, not the core's 8 and 3.
    expect(c.subagents?.dynamic, same(dynamicHelperLimits));
    expect(c.askUser, isTrue);
    expect(c.learning, isNotNull);
    expect(c.skills?.map((s) => s.name), ['precise-answers']);
    expect(c.decisionModel, isNull, reason: 'off until turned on');
    // The connected provider's decision model, and the triage it answers, as in the web app.
    final decides = _config({'decision': true});
    expect(decides.decisionModel, same(_decisions));
    expect(decides.planning, 'auto');
    expect(c.executorTiers, isNull, reason: 'the roles come from the listings (the app)');
  });

  test(
    'guard: the decision model is off until turned on; a record saved before keeps it',
    () async {
      final records = SembastRecords.main(await databaseFactoryMemory.openDatabase('decision'));
      final store = SettingsStore(records);
      Future<bool> read() async => (await store.load()).decision;
      Future<void> before(Map<String, Object?> set) =>
          records.put('settings', {'v': settingsVersion, 'set': set});

      expect(await read(), isFalse, reason: 'nothing saved yet');
      // Saved while the model was on by default: what was in force stays, also once saved again.
      await before({'maxIterations': 4});
      expect(await read(), isTrue);
      await store.save((await store.load()).update({'showUsage': false}));
      expect(await read(), isTrue);
      await before({'decision': false});
      expect(await read(), isFalse, reason: 'turned off there');
      // Saved from now on: on only where it was turned on.
      await store.save(DemoSettings({'maxIterations': 4}));
      expect(await read(), isFalse);
      await store.save(DemoSettings({'decision': true}));
      expect(await read(), isTrue);
    },
  );

  test('tool consent', () {
    for (final (mode, parsed) in [
      ('autopilot', ToolApprovalMode.autopilot),
      ('ask-all', ToolApprovalMode.askAll),
      ('read-only', ToolApprovalMode.readOnly),
    ]) {
      expect(_config({'approvalMode': mode}).toolApproval?.mode, parsed);
    }
  });

  test('a window of 16k or less: no helpers, no lessons, no web_fetch', () {
    AgentConfig at(int window) => forWindow(_config({'contextWindowTokens': window}));
    expect((dynamicHelperLimits.maxChildren, dynamicHelperLimits.maxConcurrent), (4, 2));
    for (final window in [4096, compactWindow]) {
      final c = at(window);
      expect((c.subagents, c.learning, c.egress), (null, null, null), reason: '$window');
      expect(c.askUser, isTrue, reason: 'the rest stays');
    }
    for (final window in [compactWindow + 1, 128000]) {
      final c = at(window);
      expect(c.subagents, isNotNull);
      expect(c.learning, isNotNull);
      expect(c.egress, isNotNull);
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

  test('web_fetch: another site is asked about, and "Always" reaches the app', () {
    final kept = <String>[];
    final policy = _config(const {}, onAllowHost: kept.add).egress! as EgressPolicy;
    expect(policy.ask, isTrue);
    // Under the empty list ("Any") the core ignores `ask`.
    expect(resolveEgressPolicy(policy).ask, isTrue);
    final any = _config(const {'egressAllow': ''}).egress! as EgressPolicy;
    expect(resolveEgressPolicy(any).ask, isFalse);
    policy.onAllowHost!('example.com');
    expect(kept, ['example.com']);
  });

  group('"Always" on a site the chat asked about', () {
    const list = defaultEgressAllow;

    test('the exact host goes on the list, marked as from a chat', () {
      final added = allowSite(list, const [], 'example.com');
      expect(added.refused, isNull);
      expect(added.patch, {
        'egressAllow': '$list, example.com',
        'egressFromChat': ['example.com'],
      });
      // The marks of sites still listed stay; one of a site taken off meanwhile goes.
      expect(
        allowSite('a.example', const [
          'a.example',
          'gone.example',
        ], 'b.example').patch['egressFromChat'],
        ['a.example', 'b.example'],
      );
    });

    test('never a wildcard, a range or an address: the exact host or nothing', () {
      for (final host in [
        '*.example.com',
        '10.0.0.0/8',
        'https://example.com/a',
        'a_b.example',
        '::1',
      ]) {
        final added = allowSite(list, const [], host);
        expect(added.patch, isEmpty, reason: host);
        expect(added.refused, SiteRefusal.bad, reason: host);
      }
    });

    test('a site already there changes nothing; a full list and a key are refused', () {
      final there = allowSite(list, const [], 'API.github.com');
      expect(there.patch, isEmpty);
      expect(there.refused, isNull);
      final full = '${'a' * (egressAllowMax - 20)}.example';
      expect(isEgressAllow(full), isTrue);
      expect(allowSite(full, const [], 'one-more.example').refused, SiteRefusal.full);
      final key = 'sk-ant-api03-${'Tq4w' * 10}.example';
      expect(allowSite(list, const [], key).refused, SiteRefusal.secret);
    });

    test('"Any" stays "Any": one site there would be the only one read', () {
      final added = allowSite('', const [], 'example.com');
      expect(added.patch, isEmpty);
      expect(added.refused, isNull);
    });

    test('the person\'s own change drops the marks of what they took or typed', () {
      const marks = ['example.com'];
      expect(keptChatSites(marks, 'a.example, example.com', 'a.example'), isEmpty);
      expect(keptChatSites(marks, 'a.example', 'a.example, example.com'), isEmpty);
      expect(keptChatSites(marks, 'a.example, example.com', 'example.com'), marks);
      expect(keptChatSites(marks, 'a.example, example.com', ''), marks);
      expect(keptChatSites(marks, '', 'a.example, example.com'), marks);
    });

    test('the marks as stored: exact hosts only', () {
      expect(DemoSettings(const {}).egressFromChat, isEmpty);
      for (final value in [
        ['*.b.example'],
        ['https://c.example'],
        ['D.example'],
        'a.example',
        [3],
      ]) {
        expect(DemoSettings({'egressFromChat': value}).egressFromChat, isEmpty, reason: '$value');
        expect(storableSettings({'egressFromChat': value}), isEmpty, reason: '$value');
      }
      expect(
        storableSettings(const {
          'egressFromChat': ['a.example'],
        }),
        {
          'egressFromChat': ['a.example'],
        },
      );
    });
  });

  test('a list of sites that names none is the default one, never "any"; only empty is', () {
    for (final text in ['...', '[]', ', ;', ' . ,\n[.] ']) {
      expect(DemoSettings({'egressAllow': text}).egressAllow, defaultEgressAllow, reason: text);
    }
    for (final text in ['', '   ']) {
      expect(DemoSettings({'egressAllow': text}).egressAllow, text);
    }
  });

  test('a decision model of any connected provider, whatever model the chat is on', () {
    expect(_config({'decision': true}, keys: const {}).decisionModel, isNull, reason: 'no key');
    final s = DemoSettings({'decision': true});
    expect(effectOf(s, _model('anthropic'), {'anthropic', 'google'}).decision, isTrue);
    final openai = DemoSettings({'decision': true, 'decisionBy': 'openai'});
    expect(effectOf(openai, _model('anthropic'), {'anthropic', 'google'}).decision, isFalse);
    expect(effectOf(openai, _model('anthropic'), {'anthropic', 'openai'}).decision, isTrue);
    // A server's model is chosen from its listing: the app says whether it is here.
    final server = DemoSettings({'decision': true, 'decisionBy': 'local:srv00001'});
    expect(effectOf(server, _model('google'), {}).decision, isFalse);
    expect(effectOf(server, _model('google'), {}, decisionConnected: true).decision, isTrue);
    // Skipping the replanner leaves the triage to ask.
    final fast = DemoSettings({'decision': true, 'fastAnswers': true});
    expect(effectOf(fast, _model('google'), {'google'}).decision, isTrue);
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
      'maxPlanSteps': 5,
      'maxRevisions': 0,
      'stepTimeoutSec': 300,
      'compactionThreshold': 70,
      'contextWindowTokens': 32000,
      'autoCompact': false,
      'fastAnswers': true,
    });
    expect(c.limits?.maxTotalTokens, 100000);
    expect(c.maxToolCalls, 20);
    expect(c.maxIterations, 9);
    expect(c.maxStepsPerTask, 2);
    expect((c.maxPlanSteps, c.maxRevisions, c.chatTimeoutMs), (5, 0, 300000));
    expect(c.compaction?.thresholdRatio, 0.7);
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
      {'decision': true},
      {'fastAnswers': true},
      {'autoCompact': false},
      {'compactionThreshold': 60},
      {
        'summariser': {'provider': 'google', 'id': 'gemini-2.5-flash'},
      },
      {'maxPlanSteps': 3},
      {'maxRevisions': 0},
      {'helpersPerRun': 0},
      {'stepTimeoutSec': 600},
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
    expect(s.maxIterations, 8);
    // Each limit within the web app's bounds; what a person chose before stays.
    final out = DemoSettings({
      'maxIterations': 51,
      'compactionThreshold': 49,
      'maxPlanSteps': 0,
      'maxRevisions': 11,
      'helpersPerRun': -1,
      'stepTimeoutSec': 29,
      'summariser': 'gemini',
    });
    expect((out.maxIterations, out.compactionThreshold, out.maxPlanSteps), (8, 85, 8));
    expect((out.maxRevisions, out.helpersPerRun, out.stepTimeoutSec), (2, 4, 120));
    expect(out.summariser, isNull);
    expect(DemoSettings({'maxIterations': 6}).maxIterations, 6);
  });

  test('guard: a summariser is asked only where its provider is allowed', () async {
    var allowed = false;
    var builds = 0;
    final model = SummaryModel(
      spec: const ProviderModelSpec(providerType: 'google', model: 'gemini-2.5-flash'),
      allowed: () => allowed,
      build: () async {
        builds++;
        return _Summarises();
      },
    );
    expect((model.provider, model.modelId), ('google.generative-ai', 'gemini-2.5-flash'));
    await expectLater(model.doGenerate(ModelCallOptions(messages: const [])), throwsStateError);
    await expectLater(
      model.doStream(ModelCallOptions(messages: const [])),
      emitsError(isStateError),
    );
    expect(builds, 0, reason: 'nothing built, nothing sent');
    allowed = true;
    expect((await model.doGenerate(ModelCallOptions(messages: const []))).text, 'short');
    await model.doGenerate(ModelCallOptions(messages: const []));
    expect(builds, 1);
  });

  test('the thinking level as the controller names it', () {
    expect(controllerThinkingOf('off'), 'auto');
    expect(controllerThinkingOf('none'), 'off');
    expect(controllerThinkingOf('high'), 'high');
  });
}
