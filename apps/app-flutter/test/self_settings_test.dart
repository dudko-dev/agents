// The assistant sets up the app (`lib/self_settings.dart`), through the whole app and its real
// agent with a scripted model: every change asks - in autopilot with a rule that allows it too -,
// the card says what was and what will be in the person's words, nothing is written before the
// answer, a rebuild waits for the run, secrets never pass the model, and the built-in "App
// settings" card is first on the MCP servers tab.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart'
    show Harness, harness, pumpApp, tap, settle, openSettings, openConnect, type, chatOf;

const _tools = ['get_app_settings', 'set_app_setting', 'run_app_action'];

/// A model that makes the scripted calls, one a request, then answers in words.
class ScriptedCalls extends LanguageModel {
  final calls = <(String, Map<String, Object?>)>[];

  /// The tools each request was offered, and everything it was sent.
  final offered = <List<String>>[];
  final sent = <String>[];

  /// What each tool answered last, as the model read it.
  final results = <String, Object?>{};

  /// Agents built when each request came (a rebuild during a run would raise it).
  final built = <int>[];
  int Function()? countBuilt;
  var _ids = 0;

  @override
  String get provider => 'google.generative-ai';

  @override
  String get modelId => 'scripted';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final tools = [for (final t in options.tools ?? const <ToolSpec>[]) t.name];
    offered.add(tools);
    built.add(countBuilt?.call() ?? 0);
    sent.add(options.system ?? '');
    for (final m in options.messages) {
      sent.add(m.text);
      for (final p in m.content.whereType<ToolResultPart>()) {
        results[p.toolName] = p.output.value;
        sent.add(jsonEncode(p.output.value));
      }
    }
    if (calls.isNotEmpty && tools.contains(calls.first.$1)) {
      final (name, input) = calls.removeAt(0);
      yield ToolCallStreamPart(
        toolCallId: 'call-${_ids++}',
        toolName: name,
        inputText: jsonEncode(input),
      );
      yield const FinishPart(
        finishReason: 'tool-calls',
        usage: Usage(inputTokens: 10, outputTokens: 5),
      );
    } else {
      yield const TextDeltaPart('Done.');
      yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 10, outputTokens: 5));
    }
  }

  void change(String setting, Object value) =>
      calls.add(('set_app_setting', {'setting': setting, 'value': value}));

  void act(String action, [Map<String, Object?> input = const {}]) =>
      calls.add(('run_app_action', {'action': action, ...input}));
}

AgentConfig Function(AgentConfig) scripted(ScriptedCalls m, {ToolApprovalConfig? approval}) =>
    (c) => c.copyWith(
      model: m,
      planner: m,
      synthesizer: m,
      planning: false,
      synthesize: false,
      // The host's mode and rules, with the chat's own card still asking.
      toolApproval: approval == null
          ? null
          : ToolApprovalConfig(
              mode: approval.mode,
              rules: approval.rules,
              onRequest: c.toolApproval?.onRequest,
            ),
      clear: const {'executorTiers'},
    );

/// Frames until [done], a consent before the first message answered on the way.
Future<void> until(WidgetTester tester, bool Function() done, String what) async {
  for (var i = 0; i < 600 && (i < 2 || !done()); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
    await tester.pump(const Duration(milliseconds: 100));
    final consent = find.byKey(const ValueKey('consent-continue'));
    if (consent.evaluate().isNotEmpty) {
      await tester.ensureVisible(consent);
      await tester.pump();
      await tester.tap(consent);
      await tester.pump();
    }
  }
  expect(done(), isTrue, reason: 'timed out waiting for $what');
}

/// Send a message; returns once a card asks.
Future<ApprovalView> ask(WidgetTester tester, AgentController c) async {
  unawaited(c.run('Set up the app.'));
  await until(tester, () => c.value.pendingApprovals.isNotEmpty, 'a change to be asked');
  return c.value.pendingApprovals.single;
}

Future<void> finish(WidgetTester tester, AgentController c) =>
    until(tester, () => !c.value.isRunning, 'the run to end');

/// The answer's button on the card.
Future<void> answer(WidgetTester tester, AgentController c, String what, String id) async {
  await tap(tester, find.byKey(ValueKey('$what-$id')));
  await finish(tester, c);
}

/// What a person reads inside [of].
String words(WidgetTester tester, Finder of) => [
  for (final t in tester.widgetList<Text>(find.descendant(of: of, matching: find.byType(Text))))
    t.data ?? t.textSpan?.toPlainText() ?? '',
].join(' | ');

Future<Harness> _with(WidgetTester tester, Map<String, Object?> settings) async {
  final h = await harness(tester);
  await tester.runAsync(
    () => SettingsStore(SembastRecords.main(h.db)).save(DemoSettings(settings)),
  );
  return h;
}

/// An MCP server that lets anyone in, with one tool.
MockClient _openServer() => MockClient((request) async {
  if (request.method != 'POST') return http.Response('', 405);
  final msg = (jsonDecode(request.body) as Map).cast<String, Object?>();
  if (msg['id'] == null) return http.Response('', 202);
  final result = switch (msg['method']) {
    'initialize' => {
      'protocolVersion': '2025-11-25',
      'capabilities': {'tools': <String, Object?>{}},
      'serverInfo': {'name': 'fake', 'version': '1'},
    },
    'tools/list' => {
      'tools': [
        {
          'name': 'ping',
          'inputSchema': {'type': 'object'},
        },
      ],
    },
    _ => <String, Object?>{},
  };
  return http.Response(
    jsonEncode({'jsonrpc': '2.0', 'id': msg['id'], 'result': result}),
    200,
    headers: {'content-type': 'application/json'},
  );
});

McpServers _mcp(http.Client client) => McpServers(
  vault: MemoryVaultForTests(),
  redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
  httpClient: client,
);

/// The switch of one tool on the card.
Future<void> _switchTool(WidgetTester tester, String name, String to) async {
  await tap(tester, find.byKey(ValueKey('host-tool-permission-$name')));
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(find.text(to).last);
  await settle(tester);
}

void main() {
  group('the built-in "App settings" card', () {
    testWidgets('on by default: the tools are offered, the card is first on the MCP tab', (
      tester,
    ) async {
      final h = await harness(tester);
      final servers = _mcp(_openServer());
      final app = await pumpApp(tester, h, servers: servers);
      expect(app.settings.selfSettings, isTrue);
      expect(h.config.tools?.keys, containsAll(_tools));
      await tester.runAsync(
        () => servers.add(const McpServerSpec(name: 'notes', url: 'https://mcp.example/mcp')),
      );
      await settle(tester);
      await openSettings(tester, 'mcp');
      final card = find.byKey(const ValueKey('host-settings'));
      expect(card, findsOneWidget);
      // Before the person's own servers.
      expect(tester.getTopLeft(card).dy, lessThan(tester.getTopLeft(find.text('notes').first).dy));
      // No address, nothing to connect or delete.
      final said = words(tester, card);
      expect(said, contains('App settings'));
      expect(said, isNot(contains('https://')));
      for (final word in ['Connect', 'Delete', 'Remove', 'Allow']) {
        expect(
          find.descendant(of: card, matching: find.text(word)),
          findsNothing,
          reason: word,
        );
      }
      // A tool that changes something is asked or off, never allowed: and one sentence says why.
      expect(said, contains('you see every change first'));
      expect(find.byKey(const ValueKey('host-tool-connect_mcp_server')), findsOneWidget);
    });

    testWidgets('its switch is the one in Settings → Tools: one stored value', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls();
      final app = await pumpApp(tester, h, alter: scripted(rec));
      await openSettings(tester, 'tools');
      final line = find.byKey(const ValueKey('self-settings-line'));
      String state() =>
          tester.widget<Text>(find.byKey(const ValueKey('self-settings-state'))).data!;
      await tester.ensureVisible(line);
      expect(state(), 'On');
      final go = tester.getSize(find.byKey(const ValueKey('self-settings-go')));
      expect(go.height, greaterThanOrEqualTo(40), reason: 'a target for a finger');
      await tap(tester, find.byKey(const ValueKey('self-settings-go')));
      expect(find.byKey(const ValueKey('host-settings')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('host-settings-switch')));
      expect(app.settings.selfSettings, isFalse);
      // Off: no tool, nothing of it in the request.
      for (final name in _tools) {
        expect(h.config.tools?.keys ?? const <String>[], isNot(contains(name)));
      }
      expect(await tester.runAsync(h.dump), contains('selfSettings: false'));
      await openSettings(tester, 'tools');
      expect(state(), 'Off');
      await tap(tester, find.byKey(const ValueKey('screen-close')));
      final c = chatOf(tester).controller;
      unawaited(c.run('Set up the app.'));
      await until(tester, () => rec.offered.isNotEmpty && !c.value.isRunning, 'the answer');
      expect(rec.offered.last.toSet().intersection(_tools.toSet()), isEmpty);
      expect(rec.sent.join('\n'), isNot(contains('app_setting')));
    });

    testWidgets('a tool switched off on the card is not offered', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls();
      final app = await pumpApp(tester, h, alter: scripted(rec));
      await openSettings(tester, 'mcp');
      await _switchTool(tester, 'set_app_setting', 'Off');
      expect(app.settings.selfSettingsOff, ['set_app_setting']);
      expect(h.config.tools?.keys, contains('get_app_settings'));
      expect(h.config.tools?.keys, isNot(contains('set_app_setting')));
      // An action switched off is not in the one tool that runs actions.
      await _switchTool(tester, 'connect_mcp_server', 'Off');
      final spec = h.config.tools!['run_app_action']!.inputSchema;
      expect(jsonEncode(spec), isNot(contains('connect_mcp_server')));
      expect(jsonEncode(spec), contains('open_settings'));
    });

    testWidgets('with MCP off the card is still on its tab', (tester) async {
      final h = await _with(tester, {'mcp': false});
      final rec = ScriptedCalls()..act('connect_mcp_server', {'url': 'https://mcp.example/mcp'});
      final servers = _mcp(_openServer());
      await pumpApp(tester, h, servers: servers, alter: scripted(rec));
      final c = chatOf(tester).controller;
      unawaited(c.run('Connect it.'));
      await until(tester, () => rec.results.isNotEmpty && !c.value.isRunning, 'the refusal');
      expect(c.value.pendingApprovals, isEmpty);
      expect('${rec.results['run_app_action']}', contains('switched off'));
      expect(servers.servers, isEmpty);
      await openSettings(tester, 'mcp');
      expect(find.byKey(const ValueKey('host-settings')), findsOneWidget);
    });
  });

  group('every change asks', () {
    testWidgets('in autopilot, with a rule that allows it: the card says was → will be', (
      tester,
    ) async {
      final h = await _with(tester, {'approvalMode': 'autopilot'});
      final rec = ScriptedCalls()..change('appearance', 'paper');
      final app = await pumpApp(
        tester,
        h,
        alter: scripted(
          rec,
          approval: const ToolApprovalConfig(
            mode: ToolApprovalMode.autopilot,
            rules: {'set_app_setting': ToolPermission.allow},
          ),
        ),
      );
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      final card = find.byKey(ValueKey('change-${asked.id}'));
      expect(card, findsOneWidget);
      final said = words(tester, card);
      expect(said, contains('Appearance'));
      // Was → will be: a first start is Glass.
      expect(said, contains('Glass'));
      expect(said, contains('Paper'));
      expect(said, isNot(contains('Set up the app.')), reason: "never the model's words");
      expect(find.byKey(ValueKey('always-${asked.id}')), findsNothing);
      expect(app.settings.preset, 'default', reason: 'nothing before the answer');
      // Words typed while the card waits outlive the change of the look itself.
      final box = find.descendant(
        of: find.byType(AgentComposer),
        matching: find.byType(EditableText),
      );
      await tester.enterText(box, 'half a thought');
      await answer(tester, c, 'approve', asked.id);
      expect((app.settings.preset, app.settings.theme), ('paper', 'light'));
      expect(tester.widget<EditableText>(box).controller.text, 'half a thought');
      expect(find.byKey(ValueKey('change-${asked.id}')), findsNothing, reason: 'the card left');
      // The line under the answer undoes it.
      expect(find.byKey(const ValueKey('host-change-undo')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('host-change-undo')));
      expect(
        (app.settings.preset, app.settings.theme, app.settings.skin),
        ('default', 'dark', 'glass'),
      );
    });

    testWidgets('the chat’s language: this chat’s alone, the app keeps its own', (tester) async {
      final h = await _with(tester, {'approvalMode': 'autopilot'});
      final rec = ScriptedCalls()..change('chat_language', 'es-ES');
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final was = app.settings.lang;
      final asked = await ask(tester, c);
      final said = words(tester, find.byKey(ValueKey('change-${asked.id}')));
      expect(said, contains('es-ES'));
      expect(c.getChatLanguage(), isNot('es-ES'), reason: 'nothing before the answer');
      await answer(tester, c, 'approve', asked.id);
      expect(c.value.chatLanguage, 'es-ES');
      expect(app.settings.lang, was);
      expect('${rec.results['set_app_setting']}', contains('es-ES'));
      // Another chat has the app's language, not this one's.
      c.loadChat('another', messages: const []);
      expect(c.value.chatLanguage, isNot('es-ES'));
      await settle(tester);
    });

    testWidgets('asked of one chat, answered while another is read: that chat changes', (
      tester,
    ) async {
      final h = await _with(tester, {'approvalMode': 'autopilot'});
      final rec = ScriptedCalls()..change('chat_language', 'es-ES');
      await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final first = c.value.sessionId;
      final asked = await ask(tester, c);
      c.loadChat('another', messages: const []);
      await settle(tester);
      expect(c.value.sessionId, 'another');
      c.approve(asked.id);
      await until(tester, () => rec.results.containsKey('set_app_setting'), 'the change');
      await settle(tester);
      // The chat left keeps it in what is saved of it; the chat read has the app's.
      final saved = await tester.runAsync(() => SembastStorage(h.db).chats.get(first));
      // The answer under way is written in the new language, and keeps it.
      expect(saved!.messages.last['lang'], 'es-ES');
      expect(c.value.chatLanguage, isNot('es-ES'));
    });

    testWidgets('Deny writes nothing', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..change('appearance', 'paper');
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      await answer(tester, c, 'deny', asked.id);
      expect(app.settings.preset, 'default');
      expect(find.byKey(const ValueKey('host-change-undo')), findsNothing);
    });

    testWidgets('a value changed while the card waited is refused', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..change('appearance', 'paper');
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      // The person picks another look in Settings meanwhile.
      await openSettings(tester, 'app');
      await tap(tester, find.byKey(const ValueKey('look-contrast')));
      await tap(tester, find.byKey(const ValueKey('screen-close')));
      await answer(tester, c, 'approve', asked.id);
      expect(app.settings.preset, 'contrast');
      expect('${rec.results['set_app_setting']}', contains('changed while the user was deciding'));
    });

    testWidgets('a change that rebuilds the agent waits for the answer', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..change('run_js', 'off');
      rec.countBuilt = () => h.built.length;
      final app = await pumpApp(tester, h, alter: scripted(rec));
      expect(h.config.sandbox, isNotNull);
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      await answer(tester, c, 'approve', asked.id);
      expect(app.settings.runJs, isFalse);
      // The same agent answered after the change, and said the change comes with the next message.
      expect(rec.built.toSet(), hasLength(1));
      expect(c.value.messages.last.content, 'Done.');
      expect('${rec.results['set_app_setting']}', contains('next-message'));
      expect(rec.offered.last, contains('run_js'), reason: 'the running answer keeps its tools');
      await until(tester, () => h.config.sandbox == null, 'the rebuild');
    });

    testWidgets('a model chosen by the assistant is the menu\'s choice', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..calls.add(('get_app_settings', {'setting': 'chat_model'}));
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      unawaited(c.run('Which models are there?'));
      await until(tester, () => rec.results.isNotEmpty && !c.value.isRunning, 'the list');
      final read = rec.results['get_app_settings']! as Map;
      final choice = (read['choices'] as List)
          .map((v) => v is Map ? '${v['value']}' : '$v')
          .firstWhere((v) => v.contains('/'));
      rec.change('chat_model', choice);
      final asked = await ask(tester, c);
      expect(app.listings.chatModel, isNull, reason: 'Auto until the answer');
      await answer(tester, c, 'approve', asked.id);
      final chosen = app.listings.chatModel!;
      expect('${chosen.provider}/${chosen.id}', choice);
    });

    testWidgets('never offered: the approval mode, keys, budgets, this switch', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..calls.add(('get_app_settings', {}));
      await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      unawaited(c.run('What can you change?'));
      await until(tester, () => rec.results.isNotEmpty && !c.value.isRunning, 'the list');
      final ids = [
        for (final s in (rec.results['get_app_settings']! as Map)['settings'] as List)
          '${(s as Map)['id']}',
      ];
      expect(ids, containsAll(['appearance', 'language', 'chat_model', 'run_js', 'memory']));
      expect(
        ids.where(
          (id) => RegExp(
            'approval|permission|consent|key|token|budget|max|limit|thinking|self|backup|delete',
            caseSensitive: false,
          ).hasMatch(id),
        ),
        isEmpty,
      );
      expect(jsonEncode(rec.results), isNot(contains('AIza')));
    });
  });

  group('sites with keys', () {
    testWidgets('guard: they are the person\'s alone: no tool names, sets or takes away one', (
      tester,
    ) async {
      const site = {
        'host': 'api.example.test',
        'headers': ['X-Fake-Key'],
      };
      final h = await _with(tester, {
        'egressAllow': 'api.example.test',
        'siteKeys': [site],
      });
      final rec = ScriptedCalls()
        ..calls.add(('get_app_settings', <String, Object?>{}))
        ..change('siteKeys', 'none')
        ..change('egressAllow', 'other.example.test');
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      unawaited(c.run('Set up the app.'));
      await until(tester, () => rec.sent.isNotEmpty && !c.value.isRunning, 'the answer');
      expect(rec.calls, isEmpty, reason: 'every call was made');
      expect(c.value.pendingApprovals, isEmpty, reason: 'nothing to confirm');
      // What the tools declare and answer: nothing of the sites, their headers or their keys.
      final declared = [
        for (final name in _tools) jsonEncode(h.config.tools![name]!.inputSchema),
        jsonEncode(rec.results['get_app_settings']),
      ].join('\n');
      expect(declared, contains('appearance'), reason: 'the settings were read');
      for (final word in ['siteKeys', 'egressAllow', 'api.example.test', 'X-Fake-Key']) {
        expect(declared, isNot(contains(word)), reason: word);
      }
      expect(app.settings.siteKeys.map((k) => (k.host, k.write)), [('api.example.test', false)]);
      expect(app.settings.egressAllow, 'api.example.test');
    });
  });

  group('actions', () {
    testWidgets('a look-alike address is shown as punycode; Deny adds nothing', (tester) async {
      final h = await harness(tester);
      // A Cyrillic "с" in place of the Latin one.
      final rec = ScriptedCalls()..act('connect_mcp_server', {'url': 'https://mсp.example/mcp'});
      final servers = _mcp(_openServer());
      await pumpApp(tester, h, servers: servers, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      final said = words(tester, find.byKey(ValueKey('change-${asked.id}')));
      expect(said, contains('https://xn--'));
      expect(said, contains('.example/mcp'));
      expect(said, isNot(contains('mсp')));
      await answer(tester, c, 'deny', asked.id);
      expect(servers.servers, isEmpty);
    });

    testWidgets('a server that lets anyone in is added and connected, and undone', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()
        ..act('connect_mcp_server', {'url': 'https://mcp.example/mcp', 'name': 'notes'});
      final servers = _mcp(_openServer());
      await pumpApp(tester, h, servers: servers, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      expect(
        words(tester, find.byKey(ValueKey('change-${asked.id}'))),
        contains('https://mcp.example/mcp'),
      );
      expect(servers.servers, isEmpty, reason: 'nothing before the answer');
      await answer(tester, c, 'approve', asked.id);
      expect(servers.server('notes')?.status, McpServerStatus.connected);
      expect('${rec.results['run_app_action']}', contains('connected'));
      await tap(tester, find.byKey(const ValueKey('host-change-undo')));
      expect(servers.servers, isEmpty);
    });

    testWidgets('a server that wants a key gets the app\'s form, filled in; no key passes', (
      tester,
    ) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()
        ..act('connect_mcp_server', {'url': 'https://mcp.example/mcp', 'name': 'notes'});
      final servers = _mcp(
        MockClient((request) async => http.Response('', request.method == 'POST' ? 401 : 404)),
      );
      final app = await pumpApp(tester, h, servers: servers, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      await answer(tester, c, 'approve', asked.id);
      final result = '${rec.results['run_app_action']}';
      expect(result, contains('not-finished'));
      expect(result, contains('the server needs a key'));
      expect(servers.servers, isEmpty);
      expect(app.screens, ['settings']);
      final url = find.descendant(
        of: find.byKey(const ValueKey('mcp-url')),
        matching: find.byType(EditableText),
      );
      expect(tester.widget<EditableText>(url).controller.text, 'https://mcp.example/mcp');
      // On this phone-sized screen the person is brought to the key field, below the card.
      await settle(tester);
      final key = find.descendant(
        of: find.byKey(const ValueKey('mcp-header-value')),
        matching: find.byType(EditableText),
      );
      final field = tester.widget<EditableText>(key);
      expect((field.controller.text, field.focusNode.hasFocus), ('', true));
      final screen = tester.view.physicalSize / tester.view.devicePixelRatio;
      expect(tester.getRect(key).bottom, lessThanOrEqualTo(screen.height));
      // The sign-in's discovery arms a 30 s bound it lets run out.
      await tester.pump(const Duration(seconds: 31));
    });

    testWidgets('a key being typed is not left for the server\'s form', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()
        ..act('connect_mcp_server', {'url': 'https://mcp.example/mcp', 'name': 'notes'});
      final slow = Completer<void>();
      final servers = _mcp(
        MockClient((request) async {
          await slow.future;
          return http.Response('', request.method == 'POST' ? 401 : 404);
        }),
      );
      final app = await pumpApp(tester, h, servers: servers, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      await tap(tester, find.byKey(ValueKey('approve-${asked.id}')));
      // The server takes its time; meanwhile the person types a key.
      await openConnect(tester, 'anthropic');
      await type(tester, 'key-input', 'half a key');
      slow.complete();
      await finish(tester, c);
      expect(app.screens.last, 'connect');
      expect('${rec.results['run_app_action']}', contains('adds it in Settings'));
      await tester.pump(const Duration(seconds: 31));
    });

    testWidgets('a key being typed is not left for another page', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..act('open_settings', {'page': 'models'});
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      await openConnect(tester, 'anthropic');
      await type(tester, 'key-input', 'half a key');
      c.approve(asked.id);
      await finish(tester, c);
      expect(app.screens.last, 'connect');
      expect('${rec.results['run_app_action']}', contains('the user is typing'));
    });

    testWidgets('no secret in an argument: an address with a password is refused', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()
        ..act('connect_mcp_server', {'url': 'https://me:hunter2@mcp.example/mcp'});
      final servers = _mcp(_openServer());
      await pumpApp(tester, h, servers: servers, alter: scripted(rec));
      final c = chatOf(tester).controller;
      unawaited(c.run('Connect it.'));
      await until(tester, () => rec.results.isNotEmpty && !c.value.isRunning, 'the refusal');
      expect(c.value.pendingApprovals, isEmpty);
      expect(servers.servers, isEmpty);
    });

    testWidgets('connect_provider opens the provider\'s own form', (tester) async {
      final h = await harness(tester);
      final rec = ScriptedCalls()..act('connect_provider', {'provider': 'anthropic'});
      final app = await pumpApp(tester, h, alter: scripted(rec));
      final c = chatOf(tester).controller;
      final asked = await ask(tester, c);
      await answer(tester, c, 'approve', asked.id);
      expect(app.screens.last, 'connect');
      expect(find.text('Connect Anthropic'), findsOneWidget);
      expect('${rec.results['run_app_action']}', contains('not-finished'));
    });
  });
}
