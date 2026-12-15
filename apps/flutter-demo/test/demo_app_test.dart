// The page: the settings folded on top of the chat, each control changing the config the agent
// is BUILT with (`createAgentWith` records it), the model chip switching the model without a new
// chat, a model on this device through the scripted runtime, the settings kept across a restart,
// and no overflow at 320 px.
//
// GUARD (with `settings_store_test.dart`): a key typed into the page goes to the vault and
// nowhere else - not the demo's database, not a log line.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/demo_app.dart';
import 'package:dudko_agent_demo/device_models.dart';
import 'package:dudko_agent_demo/settings/agent_config.dart';
import 'package:dudko_agent_demo/settings/controls.dart';
import 'package:dudko_agent_demo/settings/models.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'helpers/fake_device.dart';

// Shaped like a key, made here: no real credential is in this file.
final fakeKey = 'AIza${'Zz09' * 9}';
final fakeToken = 'tok-${'q7Wx' * 8}';

class Harness {
  Harness(this.db, this.vault);
  final Database db;
  final MemoryVaultForTests vault;
  final built = <AgentConfig>[];
  final logs = <String>[];
  late final keys = ProviderCredentialStore(vault);

  AgentConfig get config => built.last;

  Future<String> dump() async {
    final records = await StoreRef<String, Object?>.main().find(db);
    return jsonEncode({for (final r in records) r.key: '${r.value}'});
  }
}

var _dbs = 0;

Future<Harness> harness(WidgetTester tester, {bool googleKey = true}) async {
  final db = (await tester.runAsync(() => databaseFactoryMemory.openDatabase('app-${_dbs++}')))!;
  final h = Harness(db, MemoryVaultForTests());
  if (googleKey) {
    await h.keys.saveKey(ref: 'google', providerType: 'google', apiKey: fakeKey);
  }
  return h;
}

Future<DemoAppState> pumpApp(
  WidgetTester tester,
  Harness h, {
  Size size = const Size(390, 844),
  DeviceModels? models,
  LocalModelController<OnDeviceLanguageModel>? device,
  Map<String, String> options = const {},
  Future<String> Function(Uri)? fetchSkill,
  http.Client? remoteClient,
  McpServers? servers,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final mcp =
      servers ?? McpServers(vault: MemoryVaultForTests(), redirectUrl: 'dudkoagent://oauth');
  final print = debugPrint;
  debugPrint = (String? message, {int? wrapWidth}) => h.logs.add('$message');
  addTearDown(() => debugPrint = print);
  await tester.pumpWidget(
    DemoApp(
      key: UniqueKey(),
      deps: DemoDeps(
        db: h.db,
        vault: h.vault,
        mcp: mcp,
        models: models,
        device: device,
        options: options,
        fetchSkill: fetchSkill,
        remoteClient: remoteClient,
        openLink: (_) async {},
        createAgentWith: (config) {
          h.built.add(config);
          return createAgent(config);
        },
      ),
    ),
  );
  await settle(tester);
  return tester.state<DemoAppState>(find.byType(DemoApp));
}

/// The page's own work (the database, the vault, the agent's creation) is real async.
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Future<void> openAgentSettings(WidgetTester tester) async {
  await tap(tester, find.textContaining('Agent settings', findRichText: true));
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder.first);
  await tester.pump();
  await tester.tap(finder.first);
  await settle(tester);
}

Future<void> choose(WidgetTester tester, String key, String label) async {
  await tap(tester, find.byKey(ValueKey(key)));
  await tester.ensureVisible(find.text(label).last);
  await tester.pump();
  await tester.tap(find.text(label).last);
  await settle(tester);
}

Future<void> type(WidgetTester tester, String key, String text) async {
  final field = find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(TextField));
  await tester.ensureVisible(field);
  await tester.enterText(field, text);
  await settle(tester);
}

AgentChat chatOf(WidgetTester tester) => tester.widget<AgentChat>(find.byType(AgentChat));

void main() {
  testWidgets('opens on the chat with the settings folded on top of it', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h);
    expect(find.text('Model'), findsOneWidget);
    expect(find.textContaining('Agent settings', findRichText: true), findsOneWidget);
    expect(find.byType(AgentChat), findsOneWidget);
    expect(find.text('add a key'), findsOneWidget);
    expect(h.built, isEmpty, reason: 'no key, no agent yet');
    // The agent's settings are folded until asked for.
    expect(find.text('Tool consent'), findsNothing);
    await openAgentSettings(tester);
    for (final group in [
      'Tool consent',
      'What the agent can do — all on by default',
      'Model tiers',
      'The loop',
      'Chat UI — every part is a prop',
      'Skills',
    ]) {
      expect(find.text(group.toUpperCase()), findsOneWidget, reason: group);
    }
    expect(find.text('Reset settings'), findsOneWidget);
  });

  testWidgets('a key typed into the page is in the vault and nowhere else', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h);
    await tester.enterText(find.byType(TextField).first, fakeKey);
    await tester.pump();
    await tap(tester, find.text('Save'));
    // With its key the model is ready: the card folds, and says so.
    expect(find.text('key stored ✓'), findsOneWidget);
    await tap(tester, find.text('Model'));
    expect(find.text('stored, encrypted'), findsOneWidget);
    expect(h.vault.raw.values.join('\n'), contains(fakeKey), reason: 'the vault has it');
    expect(await tester.runAsync(h.dump), isNot(contains(fakeKey)), reason: 'the database');
    expect(h.logs.join('\n'), isNot(contains(fakeKey)), reason: 'the log');
    expect(find.textContaining(fakeKey, findRichText: true), findsNothing, reason: 'the screen');
    // ... the field it was typed into is empty again (a field's text is not a Text widget).
    for (final field in tester.widgetList<EditableText>(find.byType(EditableText))) {
      expect(field.controller.text, isNot(contains(fakeKey)), reason: 'a field on the screen');
    }
    // And the agent is built on the model the key is for, the key by its name in the vault.
    final model = h.config.model as ProviderModelSpec;
    expect(model.providerType, 'google');
    expect(model.credentialRef, 'google');
    expect('${h.config}', isNot(contains(fakeKey)));
    // Changing settings afterwards writes none of it either.
    await openAgentSettings(tester);
    await tap(tester, find.byKey(const ValueKey('check-showUsage')));
    expect(await tester.runAsync(h.dump), isNot(contains(fakeKey)));
  });

  testWidgets('a saved key does not stay in the field it was typed into', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h);
    // A card the person opened themselves stays open when the key is saved.
    await tap(tester, find.text('Model'));
    await tap(tester, find.text('Model'));
    await tester.enterText(find.byType(TextField).first, fakeKey);
    await tester.pump();
    await tap(tester, find.text('Save'));
    expect(find.text('stored, encrypted'), findsOneWidget);
    expect(h.vault.raw.values.join('\n'), contains(fakeKey));
    final fields = tester.widgetList<EditableText>(find.byType(EditableText)).toList();
    expect(fields, isNotEmpty);
    for (final field in fields) {
      expect(field.controller.text, isNot(contains(fakeKey)));
    }
  });

  testWidgets('tool consent: applied live, the agent is not built again', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    final built = h.built.length;
    expect(built, greaterThan(0));
    expect(h.config.toolApproval?.mode, ToolApprovalMode.askWrites);
    await openAgentSettings(tester);
    await tap(tester, find.text('Autopilot'));
    expect(app.settings.approvalMode, 'autopilot');
    expect(app.controller!.value.approvalMode, 'autopilot');
    expect(h.built, hasLength(built));
    // The chat's own switch is the same setting.
    app.controller!.setApprovalMode('read-only');
    await settle(tester);
    expect(app.settings.approvalMode, 'read-only');
  });

  testWidgets('what the agent can do: each switch reaches the config', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    expect(h.config.learning, isNotNull);
    expect(h.config.subagents?.dynamic, isTrue);
    expect(h.config.askUser, isNotNull);
    expect((h.config.decisionModel! as DecisionModelSpec).model, decisionModelId);
    await openAgentSettings(tester);
    await tap(tester, find.textContaining('Let the agent learn', findRichText: true));
    expect(h.config.learning, isNull);
    await tap(tester, find.textContaining('Let it start helpers', findRichText: true));
    expect(h.config.subagents, isNull);
    // The web: the hosts typed are the policy's list; the switch takes the tool away.
    expect((h.config.egress! as EgressPolicy).allow, ['en.wikipedia.org', 'api.github.com']);
    await tester.enterText(find.byKey(const ValueKey('input-egressAllow')), 'example.com');
    await settle(tester);
    expect((h.config.egress! as EgressPolicy).allow, ['example.com']);
    await tap(tester, find.textContaining('Let it read the web', findRichText: true));
    expect(h.config.egress, isNull);
    expect(find.byKey(const ValueKey('input-egressAllow')), findsNothing);
    await tap(tester, find.textContaining('Let it ask you', findRichText: true));
    expect(h.config.askUser, isNull);
    await tap(tester, find.textContaining('Use a decision model', findRichText: true));
    expect(h.config.decisionModel, isNull);
  });

  testWidgets('model tiers: light and strong, escalation from one to the other', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    final tiers = h.config.executorTiers!;
    expect((tiers[ModelTier.light]! as ProviderModelSpec).model, isNot(isEmpty));
    expect(tiers.keys, containsAll([ModelTier.light, ModelTier.strong]));
    await openAgentSettings(tester);
    await choose(tester, 'select-tierLight', 'none');
    expect(h.config.executorTiers!.keys, [ModelTier.strong]);
    await choose(tester, 'select-tierStrong', 'none');
    expect(h.config.executorTiers, isNull);
  });

  testWidgets('the loop: thinking live, the limits in the config', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openAgentSettings(tester);
    final before = h.built.length;
    await choose(tester, 'select-thinking', 'high');
    expect(app.controller!.value.thinking, 'high');
    expect(h.built, hasLength(before), reason: 'thinking is applied live');
    await choose(tester, 'select-maxTotalTokens', '100k');
    expect(h.config.limits?.maxTotalTokens, 100000);
    await choose(tester, 'select-maxToolCalls', '25');
    expect(h.config.maxToolCalls, 25);
    await type(tester, 'input-maxIterations', '9');
    expect(h.config.maxIterations, 9);
    await type(tester, 'input-maxStepsPerTask', '2');
    expect(h.config.maxStepsPerTask, 2);
    await choose(tester, 'select-contextWindowTokens', '32k');
    expect(h.config.compaction?.contextWindowTokens, 32000);
    await tap(tester, find.textContaining('Auto-compact', findRichText: true));
    expect(h.config.compaction?.auto, isFalse);
    await tap(tester, find.textContaining('Skip the replanner', findRichText: true));
    expect(h.config.replan, isFalse);
    expect(h.config.synthesize, isFalse);
  });

  testWidgets('chat UI: the toggles are the chat\'s own props', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    final built = h.built.length;
    var chat = chatOf(tester);
    expect(chat.transcript.showThoughts, isTrue);
    expect(chat.transcript.showToolCalls, isTrue);
    expect(chat.transcript.showUsage, isTrue);
    expect(chat.history, isNotNull);
    expect(chat.showFiles, isTrue);
    expect(chat.longText?.maxInputChars, 4000);
    expect(chat.locale, 'en');
    await openAgentSettings(tester);
    for (final key in [
      'showThoughts',
      'showToolCalls',
      'showUsage',
      'history',
      'filesPanel',
      'messageLimit',
    ]) {
      await tap(tester, find.byKey(ValueKey('check-$key')));
    }
    await choose(tester, 'select-lang', 'Deutsch');
    await choose(tester, 'select-skin', 'Liquid glass');
    await choose(tester, 'select-theme', 'Light');
    chat = chatOf(tester);
    expect(chat.transcript.showThoughts, isFalse);
    expect(chat.transcript.showToolCalls, isFalse);
    expect(chat.transcript.showUsage, isFalse);
    expect(chat.showTotalUsage, isFalse);
    expect(chat.history, isNull);
    expect(chat.showFiles, isFalse);
    expect(chat.longText, isNull);
    expect(chat.locale, 'de');
    expect(chat.skin, 'glass');
    expect(chat.theme, 'light');
    expect(h.built, hasLength(built), reason: 'the chat\'s look builds no agent');
  });

  testWidgets('skills: switched off, added from a SKILL.md, removed', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    expect(h.config.skills?.map((s) => s.name), ['precise-answers']);
    await openAgentSettings(tester);
    await tap(tester, find.byKey(const ValueKey('skill-precise-answers')));
    expect(h.config.skills, isNull);
    await tap(tester, find.text('Add a skill (SKILL.md)'));
    await type(
      tester,
      'skill-draft',
      '---\nname: tone\ndescription: Be brief.\n---\nShort answers.',
    );
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    expect(h.config.skills?.map((s) => s.name), ['tone']);
    expect(h.config.skills!.single.content, 'Short answers.');
    // A text that is no skill, or holds a key, is refused in words and changes nothing.
    await type(tester, 'skill-draft', '---\nname: leak\ndescription: x\n---\nUse sk-${'a' * 24}.');
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    expect(find.textContaining('no place for a key'), findsOneWidget);
    expect(h.config.skills?.map((s) => s.name), ['tone']);
    await tap(tester, find.byKey(const ValueKey('remove-tone')));
    expect(h.config.skills, isNull);
  });

  testWidgets('a skill imported from an address is parsed as data', (tester) async {
    final h = await harness(tester);
    final asked = <Uri>[];
    await pumpApp(
      tester,
      h,
      fetchSkill: (url) async {
        asked.add(url);
        return '---\nname: fetched\ndescription: From the web.\n---\nBe kind.';
      },
    );
    await openAgentSettings(tester);
    await tap(tester, find.text('Add a skill (SKILL.md)'));
    await type(tester, 'skill-url', 'http://example.com/SKILL.md');
    await tap(tester, find.byKey(const ValueKey('skill-import')));
    expect(asked, isEmpty, reason: 'not https: never asked for');
    await type(tester, 'skill-url', 'https://example.com/SKILL.md');
    await tap(tester, find.byKey(const ValueKey('skill-import')));
    expect(asked.single.host, 'example.com');
    expect(h.config.skills?.map((s) => s.name), ['precise-answers', 'fetched']);
  });

  testWidgets('reset brings the defaults back', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openAgentSettings(tester);
    await type(tester, 'input-maxIterations', '9');
    await tap(tester, find.text('Autopilot'));
    expect(h.config.maxIterations, 9);
    await tap(tester, find.text('Reset settings'));
    expect(app.settings.overrides, isEmpty);
    expect(h.config.maxIterations, 6);
    expect(app.controller!.value.approvalMode, 'ask-writes');
  });

  testWidgets('the model chip switches the model in the same chat', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    final controller = app.controller;
    final chip = chatOf(tester).model!;
    expect(chip.value, 'google-flash');
    expect(chip.options.map((o) => o.id), containsAll(['google-pro', 'anthropic-sonnet']));
    chip.onSelect!('anthropic-sonnet');
    await settle(tester);
    expect(app.controller, same(controller), reason: 'the same chat: no new controller');
    final model = h.config.model as ProviderModelSpec;
    expect(model.providerType, 'anthropic');
    expect(model.credentialRef, 'anthropic');
    expect(chatOf(tester).model!.value, 'anthropic-sonnet');
    // The settings' own picker is the same choice.
    await tap(tester, find.text('Model'));
    await choose(
      tester,
      'model-select',
      modelOptions().firstWhere((m) => m.id == 'google-pro').label,
    );
    expect(app.controller, same(controller));
    expect((h.config.model as ProviderModelSpec).model, contains('pro'));
    expect(chatOf(tester).model!.value, 'google-pro');
  });

  testWidgets('a model without a key waits for it; the chat stays', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    final controller = app.controller;
    final built = h.built.length;
    chatOf(tester).model!.onSelect!('openai-sol');
    await settle(tester);
    expect(find.text('add a key'), findsOneWidget);
    expect(h.built, hasLength(built), reason: 'nothing is built without a key');
    expect(app.controller, same(controller));
    // The chat stays on the model it has, and the page says so; the chip names that model.
    expect(find.byKey(const ValueKey('still-on')), findsOneWidget);
    expect(chatOf(tester).model!.value, 'google-flash');
    // With its key the chosen model takes over, in the same chat.
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'test-openai');
    await tester.enterText(find.byType(TextField).first, 'test-openai-2');
    await tester.pump();
    await tap(tester, find.text('Save'));
    expect((h.config.model as ProviderModelSpec).providerType, 'openai');
    expect(chatOf(tester).model!.value, 'openai-sol');
    expect(app.controller, same(controller));
  });

  testWidgets('a model on this device: the scripted runtime, one direct step', (tester) async {
    final h = await harness(tester);
    final device = LocalModelController('tiny', createOnDeviceEngine(FakeHost()));
    addTearDown(device.dispose);
    final app = await pumpApp(tester, h, device: device);
    chatOf(tester).model!.onSelect!(deviceModelOptionId);
    await settle(tester);
    expect(find.text('Start the built-in model'), findsOneWidget);
    final before = h.built.length;
    await tap(tester, find.text('Start the built-in model'));
    await settle(tester);
    expect(h.built.length, greaterThan(before));
    expect(h.config.model, same(device.model));
    expect(h.config.planning, isFalse);
    expect(h.config.subagents, isNull);
    expect(h.config.executorTiers, isNull);
    expect(app.choice.id, deviceModelOptionId);
  });

  testWidgets('the models on this device: the picker in the Model card, the loaded one the chat', (
    tester,
  ) async {
    final h = await harness(tester);
    final smol = curatedDeviceModels[0];
    final host = FakeHost()
      ..disk[smol.id] = DeviceModelOnDisk(DeviceModelPresence.ready, smol.bytes);
    final models = DeviceModels(host: host);
    addTearDown(models.dispose);
    await pumpApp(tester, h, size: const Size(320, 640), models: models);
    chatOf(tester).model!.onSelect!(deviceModelOptionId);
    await settle(tester);
    expect(find.text('API key'), findsNothing, reason: 'no key for a model on the device');
    expect(find.text('Models on this device'), findsOneWidget);
    expect(host.loads, isEmpty, reason: 'choosing the entry loads nothing');
    final before = h.built.length;
    await tap(tester, find.text('Load'));
    await settle(tester);
    expect(h.built.length, greaterThan(before));
    expect(h.config.model, same(models.device.model));
    expect(selectToolMode(models.device.model!), 'prompted');
    expect(h.config.planning, isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the settings and the model are kept across a restart', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    await pumpApp(tester, h);
    chatOf(tester).model!.onSelect!('anthropic-sonnet');
    await settle(tester);
    await openAgentSettings(tester);
    await type(tester, 'input-maxIterations', '9');
    await tap(tester, find.textContaining('Let it start helpers', findRichText: true));
    await choose(tester, 'select-lang', 'Deutsch');
    await tester.pumpWidget(const SizedBox());
    h.built.clear();
    final again = await pumpApp(tester, h);
    expect(again.choice.id, 'anthropic-sonnet');
    expect(again.settings.maxIterations, 9);
    expect(again.settings.helpers, isFalse);
    expect(chatOf(tester).locale, 'de');
    expect((h.config.model as ProviderModelSpec).providerType, 'anthropic');
    expect(h.config.maxIterations, 9);
    expect(h.config.subagents, isNull);
  });

  testWidgets('a server: its address connects the chat to it', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    chatOf(tester).model!.onSelect!(serverModelOptionId);
    await settle(tester);
    await type(tester, 'backend', 'ftp://agents.example');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<LocalAgentController>(), reason: 'not an http(s) address');
    await type(tester, 'backend', 'https://agents.example/api');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<RemoteAgentController>());
    await openAgentSettings(tester);
    // What the server decides stays in its place and says so.
    expect(find.text('TOOL CONSENT'), findsOneWidget);
    for (final group in ['MODEL TIERS', 'SKILLS', 'WHAT THE AGENT CAN DO — ALL ON BY DEFAULT']) {
      expect(find.text(group), findsOneWidget, reason: group);
    }
    expect(find.text('Set by the server.'), findsNWidgets(3));
    expect(find.byKey(const ValueKey('select-tierLight')), findsNothing);
    expect(find.byKey(const ValueKey('check-orchestrate')), findsNothing);
    expect(find.byKey(const ValueKey('chatui-by-server')), findsOneWidget);
    expect(find.byKey(const ValueKey('select-thinking')), findsOneWidget);
  });

  testWidgets('a server: http only on this computer', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    chatOf(tester).model!.onSelect!(serverModelOptionId);
    await settle(tester);
    await type(tester, 'backend', 'http://agents.example/api');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<LocalAgentController>(), reason: 'a token would go in the clear');
    expect(find.textContaining('http only for this computer'), findsOneWidget);
    await type(tester, 'backend', 'http://127.0.0.1:8787');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<RemoteAgentController>());
  });

  testWidgets('a server\'s token: in the vault, in the header, nowhere else', (tester) async {
    final h = await harness(tester);
    final seen = <http.BaseRequest>[];
    final client = MockClient((request) async {
      seen.add(request);
      return http.Response('{"error":{"code":"unauthorized","message":"no"}}', 401);
    });
    final app = await pumpApp(tester, h, remoteClient: client);
    chatOf(tester).model!.onSelect!(serverModelOptionId);
    await settle(tester);
    const url = 'https://agents.example/api';
    await type(tester, 'backend', url);
    // The token is typed into the page, like a key.
    await tester.enterText(
      find.descendant(of: find.byType(ApiKeyForm), matching: find.byType(TextField)),
      fakeToken,
    );
    await tester.pump();
    await tap(tester, find.text('Save'));
    expect(h.vault.raw.values.join('\n'), contains(fakeToken), reason: 'the vault has it');
    await tap(tester, find.text('Connect'));
    final remote = app.controller! as RemoteAgentController;
    await tester.runAsync(() async {
      try {
        await remote.run('hello');
      } on Object catch (_) {}
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await settle(tester);
    expect(seen, isNotEmpty);
    for (final request in seen) {
      expect(request.headers['authorization'], 'Bearer $fakeToken');
      expect('${request.url}', isNot(contains(fakeToken)), reason: 'never in the address');
    }
    expect(await tester.runAsync(h.dump), isNot(contains(fakeToken)), reason: 'the database');
    expect(h.logs.join('\n'), isNot(contains(fakeToken)), reason: 'the log');
    expect('${remote.value.error}', isNot(contains(fakeToken)));
    expect(find.textContaining(fakeToken, findRichText: true), findsNothing, reason: 'the screen');
    for (final field in tester.widgetList<EditableText>(find.byType(EditableText))) {
      expect(field.controller.text, isNot(contains(fakeToken)));
    }
  });

  testWidgets('a server\'s token goes to its own server only', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(
      ref: serverCredentialRef,
      providerType: serverCredentialType,
      baseURL: 'https://agents.example/api',
      apiKey: fakeToken,
    );
    final seen = <http.BaseRequest>[];
    final client = MockClient((request) async {
      seen.add(request);
      return http.Response('{}', 500);
    });
    final app = await pumpApp(tester, h, remoteClient: client);
    chatOf(tester).model!.onSelect!(serverModelOptionId);
    await settle(tester);
    await type(tester, 'backend', 'https://other.example/api');
    await tap(tester, find.text('Connect'));
    final remote = app.controller! as RemoteAgentController;
    await tester.runAsync(() async {
      try {
        await remote.run('hello');
      } on Object catch (_) {}
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    expect(seen, isNotEmpty);
    for (final request in seen) {
      expect(request.headers.containsKey('authorization'), isFalse);
    }
  });

  testWidgets('a server: the session last open is asked for again', (tester) async {
    final h = await harness(tester);
    const url = 'https://agents.example/api';
    await tester.runAsync(
      () => SettingsStore(h.db).saveModel(
        const ModelChoice(id: serverModelOptionId, backend: url, sessions: {url: 'sess-1'}),
      ),
    );
    final seen = <String>[];
    final client = MockClient((request) async {
      seen.add(request.url.path);
      return http.Response('{}', 500);
    });
    final app = await pumpApp(tester, h, remoteClient: client);
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<RemoteAgentController>());
    await settle(tester);
    expect(seen.where((p) => p.contains('/sessions/sess-1/')), isNotEmpty);
  });

  testWidgets('every feature of the chat has a switch that takes it away', (tester) async {
    final h = await harness(tester);
    // A server of the person's with a rule for one of its tools: the rule is in the agent's
    // consent gate while MCP is on.
    final servers = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: 'dudkoagent://oauth',
      httpClient: MockClient((_) async => http.Response('', 500)),
    );
    await tester.runAsync(() async {
      try {
        await servers.add(
          const McpServerSpec(
            name: 'notes',
            url: 'https://mcp.example/mcp',
            toolPermissions: {'notes__write': ToolPermission.ask},
          ),
        );
      } on Object catch (_) {}
    });
    await pumpApp(tester, h, size: const Size(1280, 800), servers: servers);
    expect(h.config.toolApproval?.rules?.keys, contains('notes__write'));
    await openAgentSettings(tester);
    await choose(tester, 'select-maxTotalTokens', '20k');
    var chat = chatOf(tester);
    expect(chat.showThinking, isTrue);
    expect(chat.textOnly, isFalse);
    expect(chat.showMic, isTrue);
    expect(chat.showCommands, isTrue);
    expect(chat.commands.map((c) => c.name), contains('orchestrate'));
    expect(chat.showContext, 20000);
    expect(chat.mcp, isNotNull);
    expect(chat.showApps, isTrue);
    expect(find.byType(McpServersPanel), findsOneWidget);
    expect(find.text('MCP servers'), findsWidgets);
    final built = h.built.length;
    for (final key in [
      'thinkingChip',
      'attachments',
      'dictation',
      'commands',
      'orchestrate',
      'contextMeter',
      'mcpApps',
    ]) {
      await tap(tester, find.byKey(ValueKey('check-$key')));
    }
    chat = chatOf(tester);
    expect(chat.showThinking, isFalse);
    expect(chat.textOnly, isTrue);
    expect(chat.showMic, isFalse);
    expect(chat.speech, isNull);
    expect(chat.showCommands, isFalse);
    expect(chat.commands, isEmpty);
    expect(chat.showContext, isNull);
    expect(chat.showApps, isFalse);
    expect(h.built.length, built, reason: 'the chat\'s parts: the agent is not built again');
    // MCP off: no questions, no panel, no link, and the agent is built without its servers.
    await tap(tester, find.byKey(const ValueKey('check-mcp')));
    chat = chatOf(tester);
    expect(chat.mcp, isNull);
    expect(find.byType(McpServersPanel), findsNothing);
    expect(find.text('MCP servers'), findsNothing, reason: 'the header\'s link is gone');
    expect(h.built.length, built + 1);
    expect(h.config.toolApproval?.rules?.keys ?? const <String>[], isNot(contains('notes__write')));
  });

  for (final size in const [Size(320, 640), Size(390, 844), Size(1280, 800)]) {
    testWidgets('no overflow at ${size.width.round()} px, everything open', (tester) async {
      final h = await harness(tester);
      // Every layout error, in words (an overflow names its widget).
      final problems = <String>[];
      final report = FlutterError.onError;
      FlutterError.onError = (details) => problems.add('$details');
      addTearDown(() => FlutterError.onError = report);
      await pumpApp(tester, h, size: size);
      await openAgentSettings(tester);
      await tap(tester, find.text('Add a skill (SKILL.md)'));
      await tap(tester, find.text('Model'));
      FlutterError.onError = report;
      expect(problems, isEmpty);
      // Every card is inside the screen's width.
      for (final card in tester.widgetList<DetailsCard>(find.byType(DetailsCard))) {
        final box = tester.renderObject<RenderBox>(find.byWidget(card));
        final left = box.localToGlobal(Offset.zero).dx;
        expect(left, greaterThanOrEqualTo(0));
        expect(left + box.size.width, lessThanOrEqualTo(size.width));
      }
    });
  }
}
