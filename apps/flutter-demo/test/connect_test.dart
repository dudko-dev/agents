// The demo's Connect screen: a provider key for this device or a server's address, without an
// overflow at 320 px; and a model on this device, against a scripted runtime (no model file).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/connect.dart';
import 'package:dudko_agent_demo/engines/prompt_api.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart';

class FakeSession extends OnDeviceSession {
  @override
  int? get contextWindowTokens => 4096;
  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) =>
      Stream.value(const OnDeviceChunk.text('hi'));
  bool unloaded = false;
  @override
  Future<void> unload() async => unloaded = true;
}

class FakeRuntime extends OnDeviceRuntime {
  FakeRuntime({this.canRun = true});
  final bool canRun;
  final loads = <String>[];
  Completer<void>? gate;
  Object? failure;
  @override
  String get name => 'fake';
  @override
  bool get supported => canRun;
  @override
  String get unsupportedMessage => 'This device has no model.';
  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    loads.add(modelId);
    options.onProgress?.call(const OnDeviceLoadProgress(0.4, 'Downloading'));
    await gate?.future;
    if (failure case final err?) throw err;
    return FakeSession();
  }
}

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

  group('a model on this device', () {
    Future<LocalModelController<OnDeviceLanguageModel>> open(
      WidgetTester tester,
      FakeRuntime runtime, {
      ValueChanged<AgentConfig>? onLocal,
    }) async {
      final db = await tester.runAsync(
        () => databaseFactoryMemory.openDatabase('d${runtime.hashCode}'),
      );
      final device = LocalModelController('tiny', createOnDeviceEngine(runtime));
      addTearDown(device.dispose);
      await pump(
        tester,
        ConnectScreen(db: db!, onLocal: onLocal ?? (_) {}, onRemote: (_) {}, device: device),
      );
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text(onDeviceProvider).last);
      await tester.pumpAndSettle();
      return device;
    }

    testWidgets('a build without an engine: the menu has no such entry', (tester) async {
      // The test VM is such a build: the only engine here is the browser's built-in model.
      expect(deviceRuntime(), isNull);
      final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase('c'));
      await pump(tester, ConnectScreen(db: db!, onLocal: (_) {}, onRemote: (_) {}));
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      expect(find.text(onDeviceProvider), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('guard: nothing is loaded until the person asks; then progress, then the chat', (
      tester,
    ) async {
      final runtime = FakeRuntime()..gate = Completer<void>();
      AgentConfig? local;
      final device = await open(tester, runtime, onLocal: (c) => local = c);
      expect(runtime.loads, isEmpty, reason: 'choosing the entry downloads nothing');
      expect(find.text('API key'), findsNothing, reason: 'no key for a model on the device');
      expect(find.text('Start the chat'), findsNothing);

      await tester.tap(find.text('Download and load'));
      await tester.pump();
      await tester.pump();
      expect(runtime.loads, ['tiny']);
      expect(find.byType(ModelLoadBar), findsOneWidget);
      expect(find.text('Downloading'), findsOneWidget);
      expect(find.text('Start the chat'), findsNothing);

      runtime.gate!.complete();
      await tester.pumpAndSettle();
      expect(device.ready, isTrue);
      expect(find.text('The model is loaded: 4096 tokens.'), findsOneWidget);
      await tester.runAsync(() async {
        await tester.tap(find.text('Start the chat'));
        await Future<void>.delayed(const Duration(milliseconds: 100));
      });
      expect(local!.model, same(device.model));
      expect(selectToolMode(device.model!), 'prompted');
      await tester.pump(const Duration(seconds: 1));
      expect(tester.takeException(), isNull);
    });

    testWidgets('a failed load is said in words, and can be tried again', (tester) async {
      final runtime = FakeRuntime()..failure = StateError('The download stopped.');
      final device = await open(tester, runtime);
      await tester.tap(find.text('Download and load'));
      await tester.pumpAndSettle();
      expect(find.textContaining('The download stopped.'), findsOneWidget);
      expect(device.ready, isFalse);
      runtime.failure = null;
      await tester.tap(find.text('Download and load'));
      await tester.pumpAndSettle();
      expect(device.ready, isTrue);
      expect(runtime.loads, ['tiny', 'tiny']);
      expect(tester.takeException(), isNull);
    });

    testWidgets('guard: a device that cannot run it is told so, and nothing is asked of it', (
      tester,
    ) async {
      final runtime = FakeRuntime(canRun: false);
      await open(tester, runtime);
      expect(find.text('This device has no model.'), findsOneWidget);
      expect(find.text('Download and load'), findsNothing);
      expect(runtime.loads, isEmpty);
      expect(tester.takeException(), isNull);
    });
  });
}
