// The picker of a model on this device, against a scripted runtime and disk (no model file, no
// engine): the offered models with their licence and size, the consent before a byte is fetched,
// the progress, Stop, a failure, Delete, the person's own file, the chat - at 320 px without an
// overflow and with the tap-target, label and contrast guidelines.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/chat_commands.dart';
import 'package:dudko_agent_demo/connect.dart';
import 'package:dudko_agent_demo/device_models.dart';
import 'package:dudko_agent_demo/device_models_panel.dart';
import 'package:dudko_agent_demo/engines/llama_licences.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'helpers/fake_device.dart';

final smol = curatedDeviceModels[0];
final qwen = curatedDeviceModels[1];

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  Future<DeviceModels> open(
    WidgetTester tester,
    FakeHost host, {
    double width = 320,
    VoidCallback? onStart,
  }) async {
    tester.view.physicalSize = Size(width, 900) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final models = DeviceModels(host: host);
    addTearDown(models.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              DeviceModelsPanel(
                models: models,
                onStart: onStart ?? () {},
                onOpenLink: (_) {},
                onLicences: () {},
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    return models;
  }

  Finder inCard(String model, Finder what) => find.descendant(
    of: find
        .ancestor(of: find.text(model), matching: find.byType(Container))
        .first,
    matching: what,
  );

  Future<void> guidelines(WidgetTester tester) async {
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
  }

  testWidgets(
    'the offered models: each with its licence and its size, and a file of your own',
    (tester) async {
      final handle = tester.ensureSemantics();
      final host = FakeHost();
      await open(tester, host);
      expect(find.text('Models on this device'), findsOneWidget);
      expect(find.text('SmolLM2 360M Instruct'), findsOneWidget);
      expect(find.text('Apache-2.0 · 386 MB'), findsOneWidget);
      expect(find.text('Qwen2.5 1.5B Instruct'), findsOneWidget);
      expect(find.text('Apache-2.0 · 1.1 GB'), findsOneWidget);
      expect(find.text('Phi-4 mini Instruct'), findsOneWidget);
      expect(find.text('MIT · 2.5 GB'), findsOneWidget);
      expect(find.text('Download 386 MB'), findsOneWidget);
      expect(find.text('A file on this device'), findsOneWidget);
      expect(find.text('Choose a GGUF file'), findsOneWidget);
      expect(host.loads, isEmpty, reason: 'looking at the list loads nothing');
      expect(tester.takeException(), isNull, reason: 'no overflow at 320 px');
      await guidelines(tester);
      handle.dispose();
    },
  );

  testWidgets(
    'guard: nothing is fetched before the consent - and nothing when it is declined',
    (tester) async {
      final handle = tester.ensureSemantics();
      final host = FakeHost()..gate = Completer<void>();
      await open(tester, host);
      await tester.tap(find.text('Download 386 MB'));
      await tester.pumpAndSettle();
      // The consent: what, how much, from where, where it stays, how it goes away, its licence.
      expect(find.text('Download SmolLM2 360M Instruct?'), findsOneWidget);
      expect(
        find.textContaining('386 MB will be downloaded from huggingface.co'),
        findsOneWidget,
      );
      expect(
        find.textContaining('kept in this app\'s own storage on this device'),
        findsOneWidget,
      );
      expect(find.textContaining('delete the model here'), findsOneWidget);
      expect(find.textContaining('metered connection'), findsOneWidget);
      expect(find.text('From: huggingface.co.'), findsOneWidget);
      expect(find.textContaining('Apache-2.0'), findsWidgets);
      expect(
        host.allowed,
        isEmpty,
        reason: 'the question alone allows nothing',
      );
      expect(host.loads, isEmpty, reason: 'the question alone loads nothing');
      expect(tester.takeException(), isNull, reason: 'the consent fits 320 px');
      await guidelines(tester);

      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(host.allowed, isEmpty);
      expect(host.loads, isEmpty);
      expect(find.byType(ModelLoadBar), findsNothing);

      // Dismissed by a tap outside: the same as a no.
      await tester.tap(find.text('Download 386 MB'));
      await tester.pumpAndSettle();
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(host.allowed, isEmpty);
      expect(host.loads, isEmpty);

      await tester.tap(find.text('Download 386 MB'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(deviceModelConsentOk));
      await tester.pump();
      await tester.pump();
      expect(host.allowed, [smol.id], reason: 'allowed once, for this model');
      expect(host.loads, [smol.id]);
      handle.dispose();
    },
  );

  testWidgets('progress in the bar, one load at a time, then the chat', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    final host = FakeHost()..gate = Completer<void>();
    var started = 0;
    final models = await open(tester, host, onStart: () => started += 1);
    await tester.tap(find.text('Download 386 MB'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(deviceModelConsentOk));
    await tester.pump();
    await tester.pump();
    expect(find.byType(ModelLoadBar), findsOneWidget);
    // 0.45 of the bar is half of the download (the last tenth is the engine's start).
    expect(find.text('Downloading: 193 MB of 386 MB'), findsOneWidget);
    expect(find.text('Stop the download'), findsOneWidget);
    expect(find.text('Start the chat'), findsNothing);
    // The other models cannot be started meanwhile.
    final other = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, 'Download 1.1 GB'),
    );
    expect(other.onPressed, isNull);
    await models.load(qwen.id, download: true);
    expect(host.loads, [smol.id], reason: 'a second load is not started');
    expect(host.allowed, [smol.id]);
    expect(tester.takeException(), isNull);
    await guidelines(tester);

    host.gate!.complete();
    await tester.pumpAndSettle();
    expect(models.device.ready, isTrue);
    expect(find.text('The model is loaded: 4096 tokens.'), findsOneWidget);
    expect(find.text('On the device'), findsOneWidget);
    expect(find.text('On this device: 386 MB'), findsOneWidget);
    await tester.tap(find.text('Start the chat'));
    expect(started, 1);
    expect(tester.takeException(), isNull);
    await guidelines(tester);
    handle.dispose();
  });

  testWidgets(
    'Stop aborts the download itself; its part stays and is taken up after a consent',
    (tester) async {
      final host = FakeHost()..gate = Completer<void>();
      final models = await open(tester, host);
      await tester.tap(find.text('Download 386 MB'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(deviceModelConsentOk));
      await tester.pump();
      await tester.pump();
      await tester.tap(find.text('Stop the download'));
      await tester.pumpAndSettle();
      expect(host.aborted, [
        smol.id,
      ], reason: 'the runtime was told to stop, not only forgotten');
      expect(models.device.loading, isFalse);
      expect(models.device.ready, isFalse);
      expect(models.device.error, isNull, reason: 'a stop is not an error');
      expect(find.byType(ModelLoadBar), findsNothing);
      expect(find.textContaining('Stopped.'), findsOneWidget);
      expect(find.text('Partly downloaded: 150 MB'), findsOneWidget);
      expect(find.text('Continue the download'), findsOneWidget);
      expect(tester.takeException(), isNull);

      // Going on fetches bytes again: asked again.
      host.gate = null;
      await tester.tap(find.text('Continue the download'));
      await tester.pumpAndSettle();
      expect(host.loads, [smol.id], reason: 'not before the yes');
      await tester.tap(find.byKey(deviceModelConsentOk));
      await tester.pumpAndSettle();
      expect(host.allowed, [smol.id, smol.id]);
      expect(host.loads, [smol.id, smol.id]);
      expect(models.device.ready, isTrue);
    },
  );

  testWidgets('a failed download is said in words and can be tried again', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    final host = FakeHost()
      ..failure = StateError('The model server answered 503.');
    final models = await open(tester, host);
    await tester.tap(find.text('Download 386 MB'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(deviceModelConsentOk));
    await tester.pumpAndSettle();
    expect(find.text('The model server answered 503.'), findsOneWidget);
    expect(models.device.ready, isFalse);
    expect(find.byType(ModelLoadBar), findsNothing);
    expect(tester.takeException(), isNull);
    await guidelines(tester);

    host.failure = null;
    await tester.tap(find.text('Download 386 MB'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(deviceModelConsentOk));
    await tester.pumpAndSettle();
    expect(models.device.ready, isTrue);
    expect(find.text('The model server answered 503.'), findsNothing);
    handle.dispose();
  });

  testWidgets(
    'a model on the disk loads without a question; Delete asks, unloads and removes it',
    (tester) async {
      final handle = tester.ensureSemantics();
      final host = FakeHost()
        ..disk[smol.id] = DeviceModelOnDisk(
          DeviceModelPresence.ready,
          smol.bytes,
        );
      final models = await open(tester, host);
      expect(find.text('On the device'), findsOneWidget);
      expect(inCard(smol.name, find.text('Load')), findsOneWidget);
      expect(inCard(smol.name, find.text('Delete the model')), findsOneWidget);
      expect(inCard(qwen.name, find.text('Delete the model')), findsNothing);
      await guidelines(tester);

      await tester.tap(inCard(smol.name, find.text('Load')));
      await tester.pumpAndSettle();
      expect(
        find.byType(AlertDialog),
        findsNothing,
        reason: 'nothing to fetch, nothing to ask',
      );
      expect(host.allowed, isEmpty, reason: 'and no download is allowed');
      expect(host.loads, [smol.id]);
      expect(models.device.ready, isTrue);

      await tester.tap(find.text('Unload'));
      await tester.pumpAndSettle();
      await tester.tap(inCard(smol.name, find.text('Load')));
      await tester.pumpAndSettle();
      expect(models.device.loadedModelId, smol.id);

      // Delete: a question first; a no keeps it.
      await tester.tap(find.text('Unload'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete the model'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Delete SmolLM2 360M Instruct from this device?'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
      await guidelines(tester);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(host.deleted, isEmpty);

      await tester.tap(inCard(smol.name, find.text('Load')));
      await tester.pumpAndSettle();
      // Deleting the model that is in memory frees it first.
      await models.delete(smol);
      await tester.pumpAndSettle();
      expect(models.device.loadedModelId, isNull);
      expect(host.deleted, [smol.id]);
      expect(find.text('On the device'), findsNothing);
      expect(find.text('Download 386 MB'), findsOneWidget);

      host.disk[smol.id] = DeviceModelOnDisk(
        DeviceModelPresence.ready,
        smol.bytes,
      );
      await models.refresh();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete the model'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
      await tester.pumpAndSettle();
      expect(host.deleted, [smol.id, smol.id]);
      expect(find.text('Download 386 MB'), findsOneWidget);
      expect(tester.takeException(), isNull);
      handle.dispose();
    },
  );

  testWidgets(
    'a file of your own: picked, loaded by its path, nothing downloaded',
    (tester) async {
      final handle = tester.ensureSemantics();
      final host = FakeHost();
      final models = await open(tester, host);
      // Not a model file: said in words, nothing chosen.
      host.pick = '/home/me/notes.txt';
      await tester.tap(find.text('Choose a GGUF file'));
      await tester.pumpAndSettle();
      expect(find.text('That is not a .gguf file.'), findsOneWidget);
      expect(models.ownFile, isNull);
      // Nothing picked: nothing changes.
      host.pick = null;
      await tester.tap(find.text('Choose a GGUF file'));
      await tester.pumpAndSettle();
      expect(models.ownFile, isNull);

      host.pick = r'C:\Users\me\Models\my-model.Q4_K_M.gguf';
      await tester.tap(find.text('Choose a GGUF file'));
      await tester.pumpAndSettle();
      expect(find.text('my-model.Q4_K_M.gguf'), findsOneWidget);
      expect(host.loads, isEmpty, reason: 'choosing a file loads nothing');
      await guidelines(tester);
      await tester.tap(inCard('A file on this device', find.text('Load')));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(host.loads, [r'C:\Users\me\Models\my-model.Q4_K_M.gguf']);
      expect(
        host.allowed,
        isEmpty,
        reason: 'a file of your own is never a download',
      );
      expect(models.device.ready, isTrue);
      expect(models.currentName, 'my-model.Q4_K_M.gguf');
      expect(find.text('Start the chat'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await guidelines(tester);
      handle.dispose();
    },
  );

  testWidgets(
    'guard: a device the engine cannot run on is told so, and nothing is offered',
    (tester) async {
      final host = FakeHost(canRun: false);
      await open(tester, host);
      expect(find.text('This device has no model.'), findsOneWidget);
      expect(find.textContaining('Download'), findsNothing);
      expect(find.text('Choose a GGUF file'), findsNothing);
      expect(host.loads, isEmpty);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'the Connect screen: "on this device" opens the picker, the loaded model the chat',
    (tester) async {
      tester.view.physicalSize = const Size(320, 640) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final host = FakeHost()
        ..disk[smol.id] = DeviceModelOnDisk(
          DeviceModelPresence.ready,
          smol.bytes,
        );
      final models = DeviceModels(host: host);
      addTearDown(models.dispose);
      final db = await tester.runAsync(
        () => databaseFactoryMemory.openDatabase('models'),
      );
      AgentConfig? local;
      await tester.pumpWidget(
        MaterialApp(
          home: ConnectScreen(
            db: db!,
            onLocal: (c) => local = c,
            onRemote: (_) {},
            models: models,
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text(onDeviceProvider).last);
      await tester.pumpAndSettle();
      expect(
        find.text('API key'),
        findsNothing,
        reason: 'no key for a model on the device',
      );
      expect(find.text('Models on this device'), findsOneWidget);
      expect(host.loads, isEmpty, reason: 'choosing the entry loads nothing');
      await tester.tap(find.text('Load'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Start the chat'));
      await tester.runAsync(() async {
        await tester.tap(find.text('Start the chat'));
        await Future<void>.delayed(const Duration(milliseconds: 100));
      });
      expect(local!.model, same(models.device.model));
      expect(selectToolMode(models.device.model!), 'prompted');
      await tester.pump(const Duration(seconds: 1));
      expect(tester.takeException(), isNull);
    },
  );

  test(
    'one generation at a time: a model on the device gets no graph of agents',
    () async {
      final host = FakeHost();
      final model = await createOnDeviceModel(host, 'tiny', preload: false);
      final onDevice = LocalAgentController(AgentConfig(model: model));
      addTearDown(onDevice.dispose);
      expect(chatCommands(onDevice, onDevice: model), isEmpty);
      // A provider's model runs several calls at once: the command stays.
      const cloud = ProviderModelSpec(
        providerType: 'openai',
        model: 'gpt-4.1-mini',
      );
      expect(
        chatCommands(onDevice, onDevice: cloud).single.name,
        'orchestrate',
      );
    },
  );

  test('one generation at a time: a second message while the model writes starts no run', () async {
    final host = _SlowHost();
    final model = await createOnDeviceModel(host, 'tiny', preload: false);
    final c = LocalAgentController(
      AgentConfig(model: model, planning: false, synthesize: false),
    );
    addTearDown(c.dispose);
    // The agent is built in the background.
    for (var i = 0; i < 100 && c.agent == null; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
    expect(c.agent, isNotNull);
    final first = c.run('one');
    for (var i = 0; i < 100 && host.generations == 0; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
    expect(host.generations, 1, reason: 'the first answer is being written');
    expect(
      await c.run('two'),
      isNull,
      reason: 'the controller refuses a run while one goes',
    );
    host.release.complete();
    await first;
    expect(host.generations, 1);
    expect(host.peak, 1);
  });

  test('the engine\'s notices are in the app\'s licences', () async {
    registerLlamaLicences();
    registerLlamaLicences();
    final entries = await LicenseRegistry.licenses
        .where(
          (e) => e.packages.any((p) => p == 'llama.cpp' || p == 'llamadart'),
        )
        .toList();
    expect(entries, hasLength(2), reason: 'each once');
    final text = entries
        .map((e) => e.paragraphs.map((p) => p.text).join('\n'))
        .join('\n');
    expect(text, contains('The ggml authors'));
    expect(text, contains('Jhin Lee'));
    expect(text, contains('Permission is hereby granted, free of charge'));
  });
}

class _SlowSession extends OnDeviceSession {
  _SlowSession(this.host);
  final _SlowHost host;
  @override
  int? get contextWindowTokens => 4096;
  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) async* {
    host.generations += 1;
    host.running += 1;
    if (host.running > host.peak) host.peak = host.running;
    await host.release.future;
    host.running -= 1;
    yield const OnDeviceChunk.text('done');
    yield const OnDeviceChunk(finishReason: 'stop');
  }

  @override
  Future<void> unload() async {}
}

class _SlowHost extends OnDeviceRuntime {
  final release = Completer<void>();
  int generations = 0;
  int running = 0;
  int peak = 0;
  @override
  String get name => 'slow';
  @override
  bool get supported => true;
  @override
  String get unsupportedMessage => '';
  @override
  Future<OnDeviceSession> load(
    String modelId,
    OnDeviceLoadOptions options,
  ) async => _SlowSession(this);
}
