// The store builds and the privacy work (`lib/distribution.dart`, `lib/privacy/`):
// - GUARD: nothing goes to a provider or an MCP server before the person allowed it - the consent
//   is asked in the send path (`ConsentedAgentController`), a "no" sends nothing, a "yes" is kept
//   per recipient and can be withdrawn in Settings;
// - GUARD: a store build has no agent on a server (no card, the start-up option ignored), no MCP
//   Apps on iOS / macOS, and MCP Apps and `run_js` off by default; without the flag nothing
//   changes;
// - Settings → App and data → Your data: the facts and the privacy policy.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/privacy/contact.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart' show harness, pumpApp, tap, settle, openSettings, chatOf;

/// A model that records each call and answers none: what reached "the provider".
class RecordingModel extends LanguageModel {
  final calls = <ModelCallOptions>[];

  @override
  String get provider => 'google.generative-ai';

  @override
  String get modelId => 'recorder';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) {
    calls.add(options);
    return Stream.error(StateError('the recorder answers nothing'));
  }
}

AgentConfig Function(AgentConfig) recordInto(RecordingModel m) =>
    (c) => c.copyWith(model: m, planner: m, synthesizer: m, clear: const {'executorTiers'});

/// A link's words: tapped at their start (the line is wider than its words).
Future<void> tapLink(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tapAt(tester.getTopLeft(finder) + const Offset(12, 8));
  await settle(tester);
}

Future<void> sendFirstSuggestion(WidgetTester tester) async {
  await tap(tester, find.byKey(const ValueKey('try-0')));
}

Future<void> runOut(WidgetTester tester) async {
  final c = chatOf(tester).controller;
  for (var i = 0; i < 20 && c.value.isRunning; i++) {
    await settle(tester);
  }
  await tester.pump(const Duration(minutes: 3));
}

Distribution store(TargetPlatform? platform) => Distribution(store: true, platform: platform);

void main() {
  group('the consent before a third party receives anything', () {
    testWidgets('GUARD: Cancel sends nothing; Continue sends, once, and is kept', (tester) async {
      final h = await harness(tester);
      final rec = RecordingModel();
      final opened = <Uri>[];
      await pumpApp(tester, h, alter: recordInto(rec), openLink: (u) async => opened.add(u));
      final c = chatOf(tester).controller;
      expect(c.value.isReady, isTrue);

      await sendFirstSuggestion(tester);
      expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
      expect(find.text('Send to Google AI?'), findsOneWidget);
      expect(find.textContaining('your messages, their attachments'), findsOneWidget);
      // The provider's own policy, linked.
      await tapLink(tester, find.byKey(const ValueKey('consent-policy')));
      expect(opened.map((u) => '$u'), contains(providerPolicies['google']));

      await tap(tester, find.byKey(const ValueKey('consent-cancel')));
      expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
      expect(rec.calls, isEmpty, reason: 'nothing reached the provider');
      expect(c.value.messages, isEmpty, reason: 'the message was not sent');
      expect(c.value.isRunning, isFalse);

      // Asked again next time: a "no" is not kept.
      await sendFirstSuggestion(tester);
      expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('consent-continue')));
      await runOut(tester);
      expect(rec.calls, isNotEmpty, reason: 'sent after the consent');
      expect(c.value.messages.where((m) => m.isUser), hasLength(1));

      // Kept: the next message goes without a question.
      final before = rec.calls.length;
      await tester.runAsync(() => c.run('and one more'));
      await runOut(tester);
      expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
      expect(rec.calls.length, greaterThan(before));
    });

    for (final scale in [1.0, 1.5, 2.0]) {
      testWidgets('320 x 640, text x$scale: the whole dialog on screen, Continue tapped as it is', (
        tester,
      ) async {
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        final h = await harness(tester);
        final rec = RecordingModel();
        await pumpApp(tester, h, alter: recordInto(rec), size: const Size(320, 640));
        // Sent as the box sends it (the suggestions may be below the fold at this size).
        unawaited(chatOf(tester).controller.run('Plan a trip to Lisbon'));
        await settle(tester);
        const screen = Rect.fromLTWH(0, 0, 320, 640);
        final dialog = tester.getRect(find.byKey(const ValueKey('consent-dialog')));
        expect(
          screen.contains(dialog.topLeft) &&
              screen.contains(dialog.bottomRight - const Offset(1, 1)),
          isTrue,
          reason: '$dialog',
        );
        for (final key in ['consent-continue', 'consent-cancel']) {
          final button = find.byKey(ValueKey(key));
          expect(button.hitTestable(), findsOneWidget, reason: key);
          final r = tester.getRect(button);
          expect(
            dialog.contains(r.topLeft) && dialog.contains(r.bottomRight - const Offset(1, 1)),
            isTrue,
            reason: '$key $r',
          );
        }
        expect(tester.takeException(), isNull);
        // Tapped where it is: no scrolling.
        await tester.tap(find.byKey(const ValueKey('consent-continue')), warnIfMissed: true);
        await settle(tester);
        expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
        await runOut(tester);
        expect(rec.calls, isNotEmpty, reason: 'sent after Continue');
      });
    }

    testWidgets('GUARD: Cancel keeps the typed message in the box; Continue sends it', (
      tester,
    ) async {
      final h = await harness(tester);
      final rec = RecordingModel();
      await pumpApp(tester, h, alter: recordInto(rec));
      final box = find.descendant(of: find.byType(AgentComposer), matching: find.byType(TextField));
      String text() => tester.widget<TextField>(box).controller!.text;
      await tester.enterText(box, 'Plan a trip to Lisbon');
      await tester.pump();
      await tap(tester, find.byTooltip('Send'));
      expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('consent-cancel')));
      expect(rec.calls, isEmpty, reason: 'nothing reached the provider');
      expect(text(), 'Plan a trip to Lisbon', reason: 'the words stay in the box');

      await tap(tester, find.byTooltip('Send'));
      await tap(tester, find.byKey(const ValueKey('consent-continue')));
      await runOut(tester);
      expect(rec.calls, isNotEmpty);
      expect(text(), isEmpty);
      expect(find.byKey(const ValueKey('consent-dialog')), findsNothing, reason: 'asked once');
    });

    testWidgets('GUARD: a consent withdrawn in Settings is asked again', (tester) async {
      final h = await harness(tester);
      final rec = RecordingModel();
      await pumpApp(tester, h, alter: recordInto(rec));
      await sendFirstSuggestion(tester);
      await tap(tester, find.byKey(const ValueKey('consent-continue')));
      await runOut(tester);
      final sent = rec.calls.length;
      expect(sent, greaterThan(0));

      await openSettings(tester, 'app');
      final line = find.byKey(const ValueKey('consent-provider:google'));
      expect(line, findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('withdraw-provider:google')));
      expect(line, findsNothing);
      await tap(tester, find.byKey(const ValueKey('screen-close')));

      final c = chatOf(tester).controller;
      final run = c.run('again');
      await settle(tester);
      expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('consent-cancel')));
      expect(await tester.runAsync(() => run), isNull);
      expect(rec.calls.length, sent, reason: 'nothing more was sent');
    });

    testWidgets('an MCP server is asked about too, by its address', (tester) async {
      final h = await harness(tester);
      final rec = RecordingModel();
      final mcp = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
      );
      await pumpApp(tester, h, servers: mcp, alter: recordInto(rec));
      await tester.runAsync(
        () => mcp
            .add(const McpServerSpec(name: 'tools', url: 'https://mcp.example/mcp'))
            .catchError((Object _) {}),
      );
      await settle(tester);
      await sendFirstSuggestion(tester);
      await tap(tester, find.byKey(const ValueKey('consent-continue')));
      expect(find.text('Send to tools?'), findsOneWidget);
      expect(find.textContaining('(mcp.example)'), findsOneWidget);
      expect(find.byKey(const ValueKey('consent-policy')), findsNothing);
      await tap(tester, find.byKey(const ValueKey('consent-cancel')));
      expect(rec.calls, isEmpty, reason: 'the server said no: nothing is sent to anyone');
    });
  });

  group('ConsentGate', () {
    late ConsentStore consent;
    setUp(() async {
      consent = ConsentStore(await databaseFactoryMemory.openDatabase('consent-${_n++}'));
      await consent.load();
    });

    test('asks only for the recipients not allowed yet, and keeps each yes', () async {
      final a = Recipient.provider('google', 'Google AI');
      final b = Recipient.mcp('tools', 'https://mcp.example/mcp')!;
      final asked = <String>[];
      final gate = ConsentGate(
        store: consent,
        recipients: () => [a, b],
        ask: (r) async {
          asked.add(r.key);
          return true;
        },
      );
      expect(await gate.ensure(), isTrue);
      expect(asked, ['provider:google', 'mcp:https://mcp.example']);
      expect(await gate.ensure(), isTrue);
      expect(asked, hasLength(2), reason: 'kept');
      await consent.withdraw(a.key);
      expect(await gate.ensure(), isTrue);
      expect(asked.last, 'provider:google');
    });

    test('GUARD: a no stops there - false, and nothing after it is asked or kept', () async {
      final asked = <String>[];
      final gate = ConsentGate(
        store: consent,
        recipients: () => [
          Recipient.provider('openai', 'OpenAI'),
          Recipient.provider('anthropic', 'Anthropic'),
        ],
        ask: (r) async {
          asked.add(r.id);
          return false;
        },
      );
      expect(await gate.ensure(), isFalse);
      expect(asked, ['openai']);
      expect(consent.given, isEmpty);
    });

    test('two sends at once share one question', () async {
      var asked = 0;
      final answer = Completer<bool>();
      final gate = ConsentGate(
        store: consent,
        recipients: () => [Recipient.provider('google', 'Google AI')],
        ask: (_) {
          asked++;
          return answer.future;
        },
      );
      final one = gate.ensure();
      final two = gate.ensure();
      answer.complete(true);
      expect(await one, isTrue);
      expect(await two, isTrue);
      expect(asked, 1);
    });

    test('kept across a restart; an address that is not http(s) is nobody', () async {
      await consent.grant(Recipient.provider('google', 'Google AI'));
      final again = ConsentStore(consent.db);
      await again.load();
      expect(again.has(Recipient.provider('google', 'Google AI')), isTrue);
      expect(Recipient.mcp('x', 'ftp://files.example'), isNull);
      expect(Recipient.server('https://my.example:8443/v1')!.key, 'server:https://my.example:8443');
    });
  });

  group('the store build', () {
    test('the flag is read from the build, and a STORE binary is one whatever it is handed', () {
      expect(storeBuild, const bool.fromEnvironment('STORE'));
      expect(const Distribution(store: false, platform: TargetPlatform.iOS).store, storeBuild);
    });

    test('what a store build offers, platform by platform', () {
      for (final p in [null, ...TargetPlatform.values]) {
        final d = store(p);
        expect(d.serverMode, isFalse, reason: '$p');
        final apple = p == TargetPlatform.iOS || p == TargetPlatform.macOS;
        expect(d.mcpApps, !apple, reason: '$p');
      }
      if (!storeBuild) {
        for (final p in [null, ...TargetPlatform.values]) {
          final d = Distribution(store: false, platform: p);
          expect(d.serverMode, isTrue);
          expect(d.mcpApps, isTrue);
        }
      }
    });

    test('defaults: MCP Apps and run_js start off in a store build, only names it has', () {
      final base = {...baseSettings, 'runJs': true};
      final s = store(TargetPlatform.android).defaultsOver(base);
      expect(s['mcpApps'], isFalse);
      expect(s['runJs'], isFalse);
      expect(s['runSql'], base['runSql']);
      // The app has run_js, so the store default is real, not a name nobody reads.
      expect(baseSettings['runJs'], isTrue);
      expect(store(TargetPlatform.android).defaultsOver(baseSettings)['runJs'], isFalse);
      if (!storeBuild) {
        expect(
          const Distribution(store: false, platform: TargetPlatform.android).defaultsOver(base),
          same(base),
        );
        expect(defaultSettings['mcpApps'], baseSettings['mcpApps']);
        expect(defaultSettings['runJs'], isTrue);
      } else {
        expect(defaultSettings['mcpApps'], isFalse);
        expect(defaultSettings['runJs'], isFalse);
      }
    });

    testWidgets(
      'GUARD: run_js is off by default in the store build, on otherwise; the switch turns '
      'it on',
      (tester) async {
        final h = await harness(tester);
        final app = await pumpApp(tester, h);
        if (storeBuild) {
          expect(app.settings.runJs, isFalse);
          expect(h.config.sandbox, isNull, reason: 'no sandbox at all');
          expect(h.config.excludedTools, contains(runJsTool));
          await openSettings(tester, 'app');
          await tap(tester, find.byKey(const ValueKey('runjs-switch')));
          expect(app.settings.runJs, isTrue);
          expect(h.config.sandbox, isNotNull);
        } else {
          expect(app.settings.runJs, isTrue);
          expect(h.config.sandbox, isNotNull);
          expect(h.config.excludedTools ?? const <String>[], isNot(contains(runJsTool)));
        }
      },
    );

    testWidgets('GUARD: no agent on a server - no card, its start-up option ignored', (
      tester,
    ) async {
      final h = await harness(tester, googleKey: false);
      await pumpApp(tester, h, distribution: store(TargetPlatform.android));
      expect(find.byKey(const ValueKey('provider-google')), findsOneWidget);
      expect(find.byKey(const ValueKey('provider-backend')), findsNothing);

      final h2 = await harness(tester, googleKey: false);
      final app = await pumpApp(
        tester,
        h2,
        distribution: store(TargetPlatform.android),
        options: const {'backend': 'https://agents.example/api'},
      );
      expect(app.controller, isNot(isA<RemoteAgentController>()));
      expect(app.choice.id, isNot('server'));
      expect(find.byKey(const ValueKey('provider-backend')), findsNothing);
      // And no other way in: the connection itself refuses in a store build.
      app.connectServer('https://agents.example/api');
      await settle(tester);
      expect(app.controller, isNot(isA<RemoteAgentController>()));
    });

    testWidgets('GUARD: MCP Apps are gone on iOS: no switch, nothing drawn', (tester) async {
      final h = await harness(tester);
      await pumpApp(tester, h, distribution: store(TargetPlatform.iOS));
      expect(chatOf(tester).showApps, isFalse);
      await openSettings(tester, 'mcp');
      expect(find.text('MCP servers'), findsWidgets);
      expect(find.text('MCP apps'), findsNothing);
    });

    testWidgets('on Android a store build keeps the MCP apps switch', (tester) async {
      final h = await harness(tester);
      await pumpApp(tester, h, distribution: store(TargetPlatform.android));
      await openSettings(tester, 'mcp');
      expect(find.text('MCP apps'), findsOneWidget);
    });
  });

  testWidgets('Your data: no server of ours, the privacy policy, nobody allowed yet', (
    tester,
  ) async {
    final h = await harness(tester);
    final opened = <Uri>[];
    await pumpApp(tester, h, openLink: (u) async => opened.add(u));
    await openSettings(tester, 'app');
    expect(find.textContaining('This app has no server of its own.'), findsOneWidget);
    expect(find.textContaining('Nobody yet'), findsOneWidget);
    await tapLink(tester, find.byKey(const ValueKey('privacy-policy')));
    expect(opened.map((u) => '$u'), [privacyPolicyUrl]);
  });
}

var _n = 0;
