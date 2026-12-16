// Search by meaning ON THIS DEVICE in Settings → Memory, as the app's `CapabilityPicker` draws it:
// "On this device" among the providers, its model with its state, nothing fetched before the
// download's consent (its size, its source, its licence) - Cancel fetches nothing -, the model
// chosen once it is whole on the device, turned on with NO provider's consent (nothing leaves the
// device), "Manage downloads" with Delete asked first, and search by meaning turned off by itself,
// saying why, when its model is gone. Without a runtime there is no "On this device".

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_demo/app/controls.dart';
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/search/device/device_ui.dart';
import 'package:dudko_agent_demo/search/device/download.dart' show DownloadConsent;
import 'package:dudko_agent_demo/search/device/engine.dart';
import 'package:dudko_agent_demo/search/device/licences.dart';
import 'package:dudko_agent_demo/search/device/model.dart';
import 'package:dudko_agent_demo/search/embed.dart';
import 'package:dudko_agent_demo/settings/controls.dart' show SelectBox, LinkLine;
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:dudko_agent_demo/speech/stt_catalog.dart' show deviceSpeechModels;
import 'package:dudko_agent_demo/tts/tts_catalog.dart' show deviceTtsModels;
import 'package:flutter/foundation.dart' show LicenseRegistry;
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart' show harness, pumpApp, tap, settle, openSettings;
import 'device_embedding_test.dart' show Hub, MemoryStore, testModel;

class _Engine implements E5Engine {
  final calls = <List<String>>[];
  @override
  Future<List<List<double>>> embed(List<String> inputs) async {
    calls.add(inputs);
    return [for (final _ in inputs) List.filled(384, 0.05)];
  }

  @override
  Future<void> close() async {}
}

SelectBox<String> _select(WidgetTester tester, String key) =>
    tester.widget<SelectBox<String>>(find.byKey(ValueKey(key)));

Future<void> _pick(WidgetTester tester, String key, String value) async {
  await tester.ensureVisible(find.byKey(ValueKey(key)));
  _select(tester, key).onChanged!(value);
  await settle(tester);
}

bool _switchOn(WidgetTester tester) =>
    tester.widget<SwitchRow>(find.byKey(const ValueKey('semantic-switch'))).value;

bool _switchEnabled(WidgetTester tester) =>
    tester.widget<SwitchRow>(find.byKey(const ValueKey('semantic-switch'))).onChanged != null;

void main() {
  testWidgets('"On this device": consent first, chosen once whole, on with no provider asked, '
      'deleted → off with the reason', (tester) async {
    final h = await harness(tester);
    final model = testModel();
    final hub = Hub(model);
    final store = MemoryStore();
    final engine = _Engine();
    final device = DeviceModelController(
      model: model,
      store: () async => store,
      fetch: hub.fetch,
      engineOf: (_, _) => engine,
    );
    addTearDown(device.dispose);
    final app = await pumpApp(tester, h, embeddingModel: device);
    await openSettings(tester, 'memory');
    expect(device.status.phase, 'missing');
    // "On this device" is a provider like the others.
    expect(
      _select(tester, 'semantic-provider').options.map((o) => o.value),
      containsAll(['google', 'device']),
    );
    expect(
      _select(tester, 'semantic-provider').options.firstWhere((o) => o.value == 'device').label,
      odTitle,
    );
    await _pick(tester, 'semantic-provider', 'device');
    // Shown, nothing chosen: "Choose a model…", the model's size, the device's lead; the switch
    // waits for a model that is here.
    expect(_select(tester, 'semantic-device-model').value, '');
    final row = _select(
      tester,
      'semantic-device-model',
    ).options.firstWhere((o) => o.value == model.id).label;
    expect(row, '${model.label} · ${pickDownload(formatModelSize(model.bytes))}');
    expect(find.byKey(const ValueKey('semantic-device-first')), findsOneWidget);
    expect(find.byKey(const ValueKey('semantic-sends')), findsNothing);
    expect(_switchEnabled(tester), isFalse);
    // Picked: the download's consent, attached - nothing fetched before the yes.
    await _pick(tester, 'semantic-device-model', model.id);
    expect(find.byKey(const ValueKey('semantic-pending')), findsOneWidget);
    expect(find.byKey(const ValueKey('device-consent')), findsOneWidget);
    expect(find.text(odConsentAsk(model.label)), findsOneWidget);
    final what = tester.widget<Text>(find.byKey(const ValueKey('device-consent-text'))).data!;
    expect(what, contains(formatModelSize(model.bytes)));
    expect(what, contains('huggingface.co'));
    expect(find.text(odLicenceLead), findsWidgets);
    expect(find.widgetWithText(LinkLine, 'MIT'), findsWidgets);
    expect(hub.asked, isEmpty);
    // Cancel: nothing fetched, nothing chosen.
    await tap(tester, find.text('Cancel').last);
    expect(find.byKey(const ValueKey('semantic-pending')), findsNothing);
    expect(hub.asked, isEmpty);
    // "Keep the current choice" closes it too.
    await _pick(tester, 'semantic-device-model', model.id);
    await tap(
      tester,
      find.descendant(
        of: find.byKey(const ValueKey('semantic-keep')),
        matching: find.byType(LinkLine),
        matchRoot: true,
      ),
    );
    expect(find.byKey(const ValueKey('semantic-pending')), findsNothing);
    expect(hub.asked, isEmpty);
    // Yes: downloaded, checked, and then the model shown.
    await _pick(tester, 'semantic-device-model', model.id);
    await tap(tester, find.byKey(const ValueKey('device-consent-ok')));
    await tester.runAsync(() async {
      for (var i = 0; i < 50 && !device.status.ready; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
    });
    await settle(tester);
    expect(device.status.ready, isTrue);
    expect(hub.asked, isNotEmpty);
    expect(app.settings.semanticProvider, 'device');
    expect(app.settings.semanticModel, model.id);
    expect(app.settings.semanticSearch, isFalse);
    expect(_select(tester, 'semantic-device-model').value, model.id);
    expect(find.byKey(const ValueKey('semantic-sends-device')), findsOneWidget);
    // On: no provider's consent - nothing leaves the device.
    expect(_switchEnabled(tester), isTrue);
    await tap(tester, find.byKey(const ValueKey('semantic-switch')));
    expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
    expect(app.settings.semanticSearch, isTrue);
    expect(_switchOn(tester), isTrue);
    // "Manage downloads": the model's size, Delete asked first in place.
    await tap(tester, find.text(pickManage));
    expect(find.text(odReady(formatModelSize(model.bytes))), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('device-delete')));
    expect(find.byKey(const ValueKey('device-delete-ask')), findsOneWidget);
    await tap(tester, find.text('Cancel').last);
    expect(store.files, isNotEmpty);
    await tap(tester, find.byKey(const ValueKey('device-delete')));
    await tap(tester, find.byKey(const ValueKey('device-delete-confirm')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await settle(tester);
    expect(store.files, isEmpty);
    // Gone from the device: off by itself, the reason said - never a provider in its place.
    expect(app.settings.semanticSearch, isFalse);
    expect(app.settings.semanticOff, const SemanticOff('device').encode());
    expect(find.text(semOffDevice), findsOneWidget);
  });

  testWidgets('saved for the device, its model gone: off by itself, never a provider instead', (
    tester,
  ) async {
    final h = await harness(tester);
    final model = testModel();
    final device = DeviceModelController(
      model: model,
      store: () async => MemoryStore(),
      fetch: Hub(model).fetch,
      engineOf: (_, _) => _Engine(),
    );
    addTearDown(device.dispose);
    await tester.runAsync(
      () => StoreRef<String, Object?>.main()
          .record('settings')
          .put(
            h.db,
            DemoSettings({
              'semanticSearch': true,
              'semanticProvider': 'device',
              'semanticModel': model.id,
            }).toStored(),
          ),
    );
    final app = await pumpApp(tester, h, embeddingModel: device);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await settle(tester);
    expect(app.settings.semanticSearch, isFalse);
    expect(app.settings.semanticOff, 'device||');
    expect(app.settings.semanticProvider, 'device');
  });

  testWidgets('saved for the device with a model id it does not have: off, even with its model '
      'here', (tester) async {
    final h = await harness(tester);
    final model = testModel();
    final store = MemoryStore();
    final hub = Hub(model);
    final device = DeviceModelController(
      model: model,
      store: () async => store,
      fetch: hub.fetch,
      engineOf: (_, _) => _Engine(),
    );
    addTearDown(device.dispose);
    await tester.runAsync(() => device.download(DownloadConsent(model.id, model.bytes)));
    expect(device.status.ready, isTrue);
    await tester.runAsync(
      () => StoreRef<String, Object?>.main()
          .record('settings')
          .put(
            h.db,
            DemoSettings({
              'semanticSearch': true,
              'semanticProvider': 'device',
              'semanticModel': 'another-model',
            }).toStored(),
          ),
    );
    final app = await pumpApp(tester, h, embeddingModel: device);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await settle(tester);
    expect(app.settings.semanticSearch, isFalse);
    expect(app.settings.semanticOff, 'device||');
  });

  testWidgets('no runtime here: no "On this device"', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    await openSettings(tester, 'memory');
    expect(
      _select(tester, 'semantic-provider').options.map((o) => o.value),
      isNot(contains('device')),
    );
  });

  test('the settings keep "device" as who embeds, and its reason', () {
    expect(DemoSettings({'semanticProvider': 'device'}).semanticProvider, 'device');
    expect(DemoSettings({'semanticProvider': 'elsewhere'}).semanticProvider, '');
    expect(SemanticOff.decode('device||'), const SemanticOff('device'));
  });

  test('resolveDeviceSemantic: ready on, checked or downloading unknown, else gone', () {
    expect(
      resolveDeviceSemantic(on: false, modelId: e5Small.id, phase: 'ready'),
      isA<SemanticOffNow>(),
    );
    final on = resolveDeviceSemantic(on: true, modelId: e5Small.id, phase: 'ready');
    expect(on, isA<SemanticOn>());
    expect((on as SemanticOn).provider, 'device');
    for (final p in ['unknown', 'downloading']) {
      expect(
        resolveDeviceSemantic(on: true, modelId: e5Small.id, phase: p),
        isA<SemanticUnknown>(),
      );
    }
    for (final p in ['missing', 'stopped', 'failed']) {
      final r = resolveDeviceSemantic(on: true, modelId: e5Small.id, phase: p);
      expect(r, isA<SemanticGone>());
      expect((r as SemanticGone).off.reason, 'device');
    }
  });

  test('the embedder of the device is local: tokens 0', () async {
    final e = DeviceModelController(
      model: e5Small,
      store: () async => MemoryStore(),
      fetch: Hub(e5Small).fetch,
      engineOf: (_, _) => _Engine(),
    ).embedder();
    expect(e, isA<LocalEmbedder>());
    final r = await e.embed(['a'], 'query', AbortSignal.never());
    expect(r.tokens, 0);
  });

  testWidgets(
    'ONNX Runtime\'s and misaki-js\' notices on the licence page, no model downloaded on request',
    (tester) async {
      final files = {
        for (final f in Directory('assets/licences/onnxruntime').listSync())
          f.uri.pathSegments.last,
      };
      expect({for (final (_, f) in onnxRuntimeNotices) f}, files);
      registerDeviceModelLicences();
      final entries = await tester.runAsync(() => LicenseRegistry.licenses.toList());
      final names = {for (final e in entries!) ...e.packages};
      expect(names, containsAll(['ONNX Runtime', 'onnxruntime-web']));
      expect(names, containsAll({for (final (p, _) in misakiNotices) ...p}));
      // guard: a model is not part of the build - its licence is on its row and its consent, not
      // here (the owner's decision).
      for (final DeviceModel m in [
        ...deviceEmbeddingModels,
        ...deviceSpeechModels,
        ...deviceTtsModels,
      ]) {
        expect(names.where((n) => n.contains(m.label)), isEmpty, reason: m.id);
      }
      final ort = entries.firstWhere((e) => e.packages.contains('ONNX Runtime'));
      expect(ort.paragraphs.map((p) => p.text).join('\n'), contains('Microsoft Corporation'));
    },
  );
}
