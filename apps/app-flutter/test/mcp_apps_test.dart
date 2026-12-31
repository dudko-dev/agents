// MCP Apps in the app (`lib/mcp_apps.dart`), on every platform - Linux and Windows in a window of
// their own:
// - GUARD: the apps run on the web app's sandbox page (another site), and the frame's page on a
//   device has an origin that page lets hand it an app - both read from the web app's and the
//   sandbox Worker's own files, so the three cannot drift apart;
// - GUARD: a server's apps switch is offered where the build draws them, and is OFF until the
//   person turns it on; every build has them - a store build (Android, iOS, macOS) starts with
//   the setting off, Linux and Windows are not store builds (on by default, as every other build);
// - GUARD: an app's tool call and sampling request wait for the same consent as a message.
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/mcp_apps.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart' show baseSettings;
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart' show harness, pumpApp, tap, openSettings, chatOf;

String _read(String path) => File(path).readAsStringSync();

/// The apps switch's value (the row is the package's own private widget).
bool _switchOn(WidgetTester tester, Finder row) => (tester.widget(row) as dynamic).value as bool;

/// Settings → MCP servers, its "Add a server" form open.
Future<void> _openAddForm(WidgetTester tester) async {
  await openSettings(tester, 'mcp');
  await tap(tester, find.byKey(const ValueKey('mcp-add-open')));
  // The panel is part of the screen's one scroll view.
  await tester.ensureVisible(find.byKey(const ValueKey('mcp-save')));
  await tester.pump();
}

/// A model nothing reaches here.
class _Model extends LanguageModel {
  @override
  String get provider => 'google.generative-ai';
  @override
  String get modelId => 'none';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) => Stream.error(StateError('no'));
}

void main() {
  group('GUARD: where an app runs', () {
    test('the web app\'s sandbox page, on another site than the frame\'s page', () {
      final web = _read('../app/src/mcp/app-sandbox.ts');
      expect(web, contains("APP_SANDBOX_ORIGIN = '$appSandboxOrigin'"));
      expect(web, contains(r'url: `${APP_SANDBOX_ORIGIN}/sandbox/v1`'));
      expect(appSandboxUrl, '$appSandboxOrigin/sandbox/v1');
      expect(Uri.parse(appSandboxOrigin).host, endsWith('.workers.dev'));
      expect(Uri.parse(appDevicePageOrigin).host, isNot(endsWith('.workers.dev')));
    });

    test('the device\'s page origin is one the sandbox page lets hand it an app', () {
      final hosts = RegExp(
        r'"ALLOWED_HOST_ORIGINS":\s*"([^"]*)"',
      ).firstMatch(_read('../app-sandbox/wrangler.jsonc'))!.group(1)!.split(' ');
      expect(hosts, contains(appDevicePageOrigin));
      expect(mcpAppWindowUrl(appDevicePageOrigin), '$appDevicePageOrigin$mcpAppWindowPath');
    });

    test('the host: that page, that origin, the agent\'s consent gate and model', () {
      final servers = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
      );
      addTearDown(servers.dispose);
      final c = LocalAgentController(AgentConfig(model: _Model()), autoStart: false);
      addTearDown(c.dispose);
      final host = appMcpAppHost(servers: servers, controller: c, openUrl: (_) async {});
      addTearDown(host.dispose);
      expect(host.sandboxUrl, appSandboxUrl);
      expect(host.pageOrigin, appDevicePageOrigin);
      expect(host.approve, isNotNull);
      expect(host.sampling, isTrue);
      expect(host.downloads, isFalse);
      final target = mcpAppSandboxTarget(host.sandboxUrl, 'weather', host.pageOrigin);
      expect(target.ok, isTrue, reason: target.reason);
      expect(target.origin, appSandboxOrigin);
    });
  });

  group('GUARD: which builds draw them', () {
    for (final platform in [TargetPlatform.linux, TargetPlatform.windows]) {
      testWidgets('${platform.name}: not a store build - drawn, each server\'s switch off', (
        tester,
      ) async {
        final h = await harness(tester);
        await pumpApp(tester, h, distribution: Distribution(store: false, platform: platform));
        if (storeBuild) return; // A STORE binary is one whatever it is handed.
        final host = chatOf(tester).mcpApps;
        expect(chatOf(tester).showApps, isTrue);
        expect(host, isNotNull);
        expect(host!.sandboxUrl, appSandboxUrl);
        await _openAddForm(tester);
        await tap(tester, find.byKey(const ValueKey('mcp-advanced')));
        final apps = find.byKey(const ValueKey('mcp-apps'));
        expect(apps, findsOneWidget);
        expect(_switchOn(tester, apps), isFalse);
      });
    }

    // Every build has them; a store build (Android, iOS, macOS) starts with the setting off.
    final matrix = <String, ({TargetPlatform? platform, bool store, bool startsOff})>{
      'iOS store': (platform: TargetPlatform.iOS, store: true, startsOff: true),
      'macOS store': (platform: TargetPlatform.macOS, store: true, startsOff: true),
      'Android store': (platform: TargetPlatform.android, store: true, startsOff: true),
      'Linux': (platform: TargetPlatform.linux, store: false, startsOff: false),
      'Windows': (platform: TargetPlatform.windows, store: false, startsOff: false),
      'the web': (platform: null, store: false, startsOff: false),
    };

    test('the store-build matrix: available everywhere, off by default in a store build', () {
      for (final MapEntry(key: name, value: b) in matrix.entries) {
        final d = Distribution(store: b.store, platform: b.platform);
        expect(d.mcpApps, isTrue, reason: name);
        // Servers are told of apps wherever the build draws them (null: the platform decides).
        expect(appMcpAppsSupported(d), isNull, reason: name);
        if (b.store || storeBuild) {
          expect(d.defaultsOver(baseSettings)['mcpApps'], isFalse, reason: name);
        } else {
          expect(b.startsOff, isFalse);
          expect(d.defaultsOver(baseSettings)['mcpApps'], baseSettings['mcpApps'], reason: name);
        }
      }
      expect(storeOffByDefault, contains('mcpApps'));
      // Off in a store build on every platform, Linux / Windows included (never ours, but alike).
      for (final p in [null, ...TargetPlatform.values]) {
        final d = Distribution(store: true, platform: p);
        expect(d.mcpApps, isTrue, reason: '$p');
        expect(d.defaultsOver(baseSettings)['mcpApps'], isFalse, reason: '$p');
      }
    });

    for (final platform in [TargetPlatform.iOS, TargetPlatform.macOS, TargetPlatform.android]) {
      testWidgets('a store build on ${platform.name}: the switch is shown, turned on the apps are '
          'drawn, each server\'s switch off', (tester) async {
        final h = await harness(tester);
        final app = await pumpApp(
          tester,
          h,
          distribution: Distribution(store: true, platform: platform),
        );
        // The setting's default is the build's own (`defaultSettings`): start from off, as a
        // store binary does.
        if (app.settings.mcpApps) {
          await openSettings(tester, 'mcp');
          await tap(tester, find.byKey(const ValueKey('check-mcpApps')));
        }
        expect(app.settings.mcpApps, isFalse);
        expect(chatOf(tester).showApps, isFalse);
        expect(chatOf(tester).mcpApps, isNull);
        await openSettings(tester, 'mcp');
        expect(find.text('MCP apps'), findsOneWidget);
        await tap(tester, find.byKey(const ValueKey('check-mcpApps')));
        expect(app.settings.mcpApps, isTrue);
        expect(chatOf(tester).showApps, isTrue);
        final host = chatOf(tester).mcpApps;
        expect(host, isNotNull);
        expect(host!.sandboxUrl, appSandboxUrl);
        expect(host.pageOrigin, appDevicePageOrigin);
        await _openAddForm(tester);
        await tap(tester, find.byKey(const ValueKey('mcp-advanced')));
        final apps = find.byKey(const ValueKey('mcp-apps'));
        expect(apps, findsOneWidget);
        expect(_switchOn(tester, apps), isFalse);
      });
    }
  });

  var databases = 0;
  group('GUARD: an app waits for the consent', () {
    late ConsentStore consent;
    setUp(() async {
      consent = ConsentStore(
        SembastRecords.main(
          await databaseFactoryMemory.openDatabase('apps-consent-${databases++}'),
        ),
      );
      await consent.load();
    });

    ConsentedAgentController controller(bool yes, List<String> asked) => ConsentedAgentController(
      AgentConfig(model: _Model()),
      autoStart: false,
      gate: ConsentGate(
        store: consent,
        recipients: () => [Recipient.provider('google', 'Google AI')],
        ask: (r) async {
          asked.add(r.key);
          return yes;
        },
      ),
    );

    const call = AppToolCallRequest(
      tool: 'weather__refresh',
      toolName: 'refresh',
      server: 'weather',
      resourceUri: 'ui://weather/app.html',
      input: {},
      readOnly: false,
    );

    test('refused: neither an app\'s tool call nor its sampling reaches the agent', () async {
      final asked = <String>[];
      final c = controller(false, asked);
      addTearDown(c.dispose);
      await expectLater(
        c.approveAppToolCall(call),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('not allowed'))),
      );
      await expectLater(
        c.sampleForApp(
          server: 'weather',
          resourceUri: 'ui://weather/app.html',
          params: const {},
          approve: (_) async => true,
        ),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('not allowed'))),
      );
      expect(asked, ['provider:google', 'provider:google']);
    });

    test('GUARD: a background task sends nothing before the same consent', () async {
      final asked = <String>[];
      final refused = controller(false, asked);
      addTearDown(refused.dispose);
      await expectLater(
        refused.taskHost.agentForTask(),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('not allowed'))),
      );
      expect(asked, ['provider:google']);
      final allowed = controller(true, asked);
      addTearDown(allowed.dispose);
      await expectLater(
        allowed.taskHost.agentForTask(),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('not ready'))),
      );
    });

    test('allowed: the agent is asked (here: not ready, as nothing was built)', () async {
      final asked = <String>[];
      final c = controller(true, asked);
      addTearDown(c.dispose);
      await expectLater(
        c.approveAppToolCall(call),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('not ready'))),
      );
      expect(asked, ['provider:google']);
    });
  });
}
