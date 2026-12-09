// The demo's Connect screen: a provider key for this device or a server's address, without an
// overflow at 320 px.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/connect.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart';

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  Future<void> pump(WidgetTester tester, Widget child) async {
    tester.view.physicalSize = const Size(320, 640) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: child));
    await tester.pump();
  }

  testWidgets('a server: its address goes to the app', (tester) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase('a'));
    String? remote;
    await pump(tester, ConnectScreen(db: db!, onLocal: (_) {}, onRemote: (u) => remote = u));
    await tester.tap(find.text('A server'));
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'ftp://nope');
    await tester.tap(find.text('Connect'));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pump();
    expect(remote, isNull);
    expect(find.text('The server is an http(s) address.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'https://agent.example.com');
    await tester.runAsync(() async {
      await tester.tap(find.text('Connect'));
      await Future<void>.delayed(const Duration(milliseconds: 100));
    });
    expect(remote, 'https://agent.example.com');
    await tester.pump(const Duration(seconds: 1));
    expect(tester.takeException(), isNull);
  });

  testWidgets('this device: the key is saved for its provider, the config names it', (
    tester,
  ) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase('b'));
    AgentConfig? local;
    await pump(tester, ConnectScreen(db: db!, onLocal: (c) => local = c, onRemote: (_) {}));
    await tester.enterText(find.widgetWithText(TextField, 'API key'), 'sk-test');
    await tester.runAsync(() async {
      await tester.tap(find.text('Start the chat'));
      await Future<void>.delayed(const Duration(milliseconds: 200));
    });
    expect(local, isNotNull);
    final spec = local!.model as ProviderModelSpec;
    expect(spec.providerType, 'anthropic');
    expect(spec.credentialRef, 'anthropic');
    expect(spec.apiKey, isNull, reason: 'never inlined into the config');
    final stored = await tester.runAsync(() => const FlutterSecureStorage().readAll());
    expect(stored!.keys.single, 'dudko-agent-demo/credential:anthropic');
    await tester.pump(const Duration(seconds: 1));
    expect(tester.takeException(), isNull);
  });
}
