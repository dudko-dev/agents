// The Mac's menu bar (`lib/app/mac_menu.dart`): what is in it, what is grey when, and what each
// item does in the app. The bar itself is AppDelegate.swift's: integration_test/macos_menu_test.
import 'package:dudko_agent_app/app/mac_menu.dart';
import 'package:dudko_agent_app/distribution.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'demo_app_test.dart';
import 'helpers/fake_updater.dart';

const _channel = MethodChannel(macMenuChannel);
const _site = Distribution(store: false, platform: TargetPlatform.macOS);

List<Map<Object?, Object?>> _bar = const [];

Map<Object?, Object?> _item(String id) => _bar
    .expand((m) => (m['items']! as List).cast<Map<Object?, Object?>>())
    .firstWhere((item) => item['id'] == id);

Future<void> _pick(WidgetTester tester, String id) async {
  await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
    macMenuChannel,
    _channel.codec.encodeMethodCall(MethodCall('pick', id)),
    (_) {},
  );
  await settle(tester);
}

void _onMac(String name, Future<void> Function(WidgetTester tester) body) {
  testWidgets(name, (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
    _bar = const [];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(_channel, (call) async {
      if (call.method == 'set') _bar = (call.arguments as List).cast();
      return null;
    });
    try {
      await body(tester);
      expect(tester.takeException(), isNull);
    } finally {
      debugDefaultTargetPlatformOverride = null;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(_channel, null);
    }
  });
}

Finder _key(String key) => find.byKey(ValueKey(key));

void main() {
  _onMac('the menus, in order', (tester) async {
    await pumpApp(
      tester,
      await harness(tester),
      size: const Size(1280, 800),
      distribution: _site,
      updater: FakeUpdater(),
      appVersion: () async => '0.0.3',
    );
    expect(
      {
        for (final m in _bar)
          m['title']: [for (final item in m['items']! as List) (item as Map)['title'] ?? '-'],
      },
      {
        'AI Agent': [
          'Settings…', '-', 'Providers', 'Models', 'Images', 'Web Search', 'Voice', 'Tools', //
          'Memory', 'Skills', 'MCP Servers', 'App and Data', '-', 'Back Up and Restore',
        ],
        'Chat': ['New Chat', 'Stop'],
        'Window': ['Minimize', 'Full Screen'],
        'Help': [
          'About AI Agent', 'Check for Updates', '-', 'Help', 'Contact Us', '-', //
          'Privacy Policy', 'Terms of Use', '-', 'Quit AI Agent',
        ],
      },
    );
    expect(_item('newChat')['enabled'], true);
    expect(_item('stop')['enabled'], false);
  });

  _onMac('nothing connected: no new chat; a store build has no check for updates', (tester) async {
    await pumpApp(
      tester,
      await harness(tester, googleKey: false),
      distribution: const Distribution(store: true, platform: TargetPlatform.macOS),
    );
    expect(_item('newChat')['enabled'], false);
    expect(_item('tab:search')['enabled'], false);
    expect(_bar.expand((m) => m['items']! as List).any((i) => (i as Map)['id'] == 'update'), false);
    await _pick(tester, 'settings');
    expect(_key('settings-screen'), findsOneWidget);
  });

  _onMac('each item opens its place', (tester) async {
    final opened = <String>[];
    final app = await pumpApp(
      tester,
      await harness(tester),
      size: const Size(1280, 800),
      distribution: _site,
      updater: FakeUpdater(latest: '0.0.3'),
      appVersion: () async => '0.0.3',
      openLink: (url) async => opened.add('$url'),
    );
    for (final tab in macMenuTabs) {
      await _pick(tester, 'tab:$tab');
      expect(_key('tab-body-$tab').evaluate().isNotEmpty || tab == 'mcp', true, reason: tab);
      expect(app.screens, ['settings']);
    }
    await _pick(tester, 'backup');
    expect(tester.getRect(find.text('Back up').first).top, inInclusiveRange(0, 800));
    await _pick(tester, 'update');
    expect(find.text('You have the latest version.'), findsOneWidget);
    // From a screen above Settings: Settings alone, not one over the other.
    await openConnect(tester, 'openai');
    await _pick(tester, 'tab:skills');
    expect(app.screens, ['settings']);

    final chat = chatOf(tester).controller;
    // (An empty chat is a new one already: it stays.)
    chat.loadChat(
      'with-words',
      messages: [
        {'id': 'm1', 'role': 'user', 'content': 'Hello', 'pending': false},
      ],
    );
    await settle(tester);
    await _pick(tester, 'newChat');
    expect(app.screens, isEmpty);
    expect(chat.value.sessionId, isNot('with-words'));
    expect(chat.value.messages, isEmpty);

    for (final id in ['help', 'contact', 'privacy', 'terms']) {
      await _pick(tester, id);
    }
    expect(opened, [
      for (final page in ['help', 'contact', 'privacy', 'terms']) 'https://agent.dudko.dev/$page/',
    ]);
    await _pick(tester, 'about');
    expect(_key('about'), findsOneWidget);
    // Under a dialog the menu does nothing.
    await _pick(tester, 'settings');
    expect(app.screens, isEmpty);
  });

  _onMac('typed text not saved: asked about before the menu leaves it', (tester) async {
    final app = await pumpApp(tester, await harness(tester), size: const Size(1280, 800));
    await openConnect(tester, 'openai');
    await type(tester, 'key-input', 'half a key');
    await _pick(tester, 'newChat');
    expect(app.screens, isNotEmpty);
    await tap(tester, find.text('Close').last);
    expect(app.screens, isEmpty);
  });
}
