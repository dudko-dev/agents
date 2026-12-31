// The Decisions role and pictures ON THIS DEVICE in Settings, as the app draws its device rows:
// "On this device · <model>" among the choices, its consent attached before a byte is fetched (its
// size, its source, its licence - and, for pictures, what OpenRAIL-M forbids), Cancel fetching
// nothing, the model picked once it is whole on the device, the note of what happens while it is
// in use, and the agent's config built with the device's model - never a provider in its place
// while the model is gone.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/images.dart';
import 'package:dudko_agent_app/app/images_ui.dart';
import 'package:dudko_agent_app/decisions/classifier.dart';
import 'package:dudko_agent_app/decisions/decision_catalog.dart';
import 'package:dudko_agent_app/decisions/decision_ui.dart';
import 'package:dudko_agent_app/decisions/nli.dart' show deviceDecisionThreshold;
import 'package:dudko_agent_app/ondevice/parts.dart';
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/pictures/pictures.dart';
import 'package:dudko_agent_app/pictures/pictures_ui.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/device_ui.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/search/device/model.dart' show DeviceFilesController;
import 'package:dudko_agent_app/settings/controls.dart' show SelectBox;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart' show harness, pumpApp, tap, settle, openSettings;

class _Store implements ModelFileStore {
  final files = <String, int>{};
  void fill(DeviceModel model) {
    for (final f in model.files) {
      files[fileUrl(model, f)] = f.bytes;
    }
  }

  @override
  Future<int?> sizeOf(String url) async => files[url];
  @override
  Future<ModelFileSink> create(String url) => throw StateError('no download here');
  @override
  Future<List<String>> keys() async => files.keys.toList();
  @override
  Future<void> delete(String url) async => files.remove(url);
}

/// A classifier that is sure of nothing (the chat's model answers).
class _Runtime extends PartsRuntime {
  var starts = 0;
  @override
  Future<Map<String, Uint8List>> start() async {
    starts++;
    return {
      classifierTokenizerPath: utf8.encode(
        jsonEncode({
          'model': {
            'type': 'Unigram',
            'unk_id': 3,
            'vocab': [
              ['[PAD]', 0],
              ['[CLS]', 0],
              ['[SEP]', 0],
              ['[UNK]', 0],
              ['▁', -2],
            ],
          },
        }),
      ),
      classifierConfigPath: utf8.encode(jsonEncode({'label2id': {}})),
    };
  }

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    final rows = (feeds['input_ids']! as FeedTensor).tensor.shape[0];
    return {
      'logits': SttTensor('float32', [rows, 3], Float32List(rows * 3)),
    };
  }

  @override
  Future<void> clear() async {}

  @override
  void close() {}
}

class _Fetches {
  final asked = <Uri>[];
  Future<FetchAnswer> call(Uri url, AbortSignal signal) {
    asked.add(url);
    throw StateError('nothing is fetched in this test');
  }
}

SelectBox<String> _select(WidgetTester tester, String key) =>
    tester.widget<SelectBox<String>>(find.byKey(ValueKey(key)));

Future<void> _pick(WidgetTester tester, String key, String value) async {
  await tester.ensureVisible(find.byKey(ValueKey(key)));
  _select(tester, key).onChanged!(value);
  await settle(tester);
}

Future<void> _refresh(WidgetTester tester, DeviceFilesController c) async {
  await tester.runAsync(c.refresh);
  await settle(tester);
}

void main() {
  testWidgets('Decisions "On this device": consent first, picked once whole, the config uses it', (
    tester,
  ) async {
    final h = await harness(tester);
    final store = _Store();
    final fetches = _Fetches();
    final runtime = _Runtime();
    final device = DeviceDecisionController(
      store: () async => store,
      fetch: fetches.call,
      runtimeOf: (_, _) => runtime,
    );
    addTearDown(device.dispose);
    // The decision model is off until turned on.
    await tester.runAsync(
      () => SembastRecords.main(h.db).put('settings', {
        'v': settingsVersion,
        'set': {'decision': true},
      }),
    );
    final app = await pumpApp(tester, h, decisionModel: device);
    expect(app.settings.decisionBy, 'google');
    expect((h.config.decisionModel! as DecisionModel).name, 'google:gemini-decision-1');
    await openSettings(tester, 'models');
    // Google's model, and "On this device" with the model's size.
    final options = _select(tester, 'decision-provider').options;
    expect(options.map((o) => o.value), ['google', 'device']);
    expect(options.last.label, startsWith('$odTitle · ${mdebertaXnli.label}'));
    await _pick(tester, 'decision-provider', 'device');
    // Not here: its consent, attached - nothing fetched, nothing chosen.
    expect(find.byKey(const ValueKey('decision-pending')), findsOneWidget);
    expect(find.text(odConsentAsk(mdebertaXnli.label)), findsOneWidget);
    final what = tester.widget<Text>(find.byKey(const ValueKey('device-consent-text'))).data!;
    expect(what, contains(formatModelSize(mdebertaXnli.bytes)));
    expect(what, contains('huggingface.co'));
    expect(what, contains('only when it is sure'));
    expect(find.text(mdebertaXnli.license), findsWidgets);
    expect(app.settings.decisionBy, 'google');
    await tap(tester, find.text('Cancel').last);
    expect(find.byKey(const ValueKey('decision-pending')), findsNothing);
    expect(fetches.asked, isEmpty);
    expect(app.settings.decisionBy, 'google');
    // Picked again and whole on the device (its download done): chosen, the note said.
    await _pick(tester, 'decision-provider', 'device');
    store.fill(mdebertaXnli);
    await _refresh(tester, device);
    expect(app.settings.decisionBy, 'device');
    expect(find.byKey(const ValueKey('decision-sends')), findsOneWidget);
    expect(find.text(decSendsDevice), findsOneWidget);
    // The config: the classifier, the measured threshold, the triage asked of it.
    final model = h.config.decisionModel;
    expect(model, isA<DecisionModel>());
    expect((model! as DecisionModel).name, startsWith('device:'));
    expect(h.config.decision?.confidenceThreshold, deviceDecisionThreshold);
    expect(h.config.planning, 'auto');
    expect(fetches.asked, isEmpty);
    // Gone from the device: no decision model at all - never Google's in its place.
    store.files.clear();
    await _refresh(tester, device);
    expect(app.settings.decisionBy, 'device');
    expect(h.config.decisionModel, isNull);
    expect(find.byKey(const ValueKey('decision-needs')), findsOneWidget);
    expect(find.byKey(const ValueKey('decision-redownload')), findsOneWidget);
  });

  testWidgets('Images "On this device": the consent names the licence and what it forbids', (
    tester,
  ) async {
    final h = await harness(tester);
    final store = _Store();
    final fetches = _Fetches();
    final device = DevicePicturesController(
      store: () async => store,
      fetch: fetches.call,
      runtimeOf: (_, _) => throw StateError('no picture is made here'),
    );
    addTearDown(device.dispose);
    final app = await pumpApp(tester, h, pictureModel: DevicePictures.only(device));
    await openSettings(tester, 'images');
    expect(_select(tester, 'image-provider').options.map((o) => o.value), contains('device'));
    await _pick(tester, 'image-provider', 'device');
    expect(find.byKey(const ValueKey('image-pending')), findsOneWidget);
    final what = tester.widget<Text>(find.byKey(const ValueKey('device-consent-text'))).data!;
    expect(what, contains(formatModelSize(lcmDreamshaper.bytes)));
    expect(what, contains('huggingface.co'));
    expect(
      tester.widget<Text>(find.byKey(const ValueKey('device-use-restrictions'))).data,
      odImageLicenceRail('OpenRAIL-M'),
    );
    expect(find.byKey(const ValueKey('device-consent-licence-link')), findsOneWidget);
    await tap(tester, find.text('Cancel').last);
    expect(fetches.asked, isEmpty);
    expect(app.settings.imageProvider, isNot('device'));
    // Whole on the device: chosen, its lead and note, the device's rule in the instruction.
    await _pick(tester, 'image-provider', 'device');
    store.fill(lcmDreamshaper);
    await _refresh(tester, device);
    expect(app.settings.imageGeneration, isTrue);
    expect(app.settings.imageProvider, deviceImageProvider);
    expect(find.text(imagesLeadDevice(lcmDreamshaper.label)), findsOneWidget);
    expect(find.text(pictureNote(lcmDreamshaper)), findsOneWidget);
    expect(find.text(imagesPicturesNoteDevice), findsOneWidget);
    final image = h.config.media!.imageModel! as ImageModel;
    expect(image.provider, deviceImageProvider);
    expect(image.modelId, lcmDreamshaper.id);
    expect(h.config.media!.timeoutMs, deviceImageTimeoutMs);
    expect(h.config.systemPrompt, contains(devicePictureLine));
    expect(h.config.systemPrompt, contains(pictureRule('ask', lcmDreamshaper.label, device: true)));
    expect(fetches.asked, isEmpty);
    // Gone: no image model - never a provider instead.
    store.files.clear();
    await _refresh(tester, device);
    expect(h.config.media?.imageModel, isNull);
    expect(find.byKey(const ValueKey('image-needs')), findsOneWidget);
  });

  testWidgets('saved for the device, the model not here: no picture model and no decision model', (
    tester,
  ) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => StoreRef<String, Object?>.main()
          .record('settings')
          .put(
            h.db,
            DemoSettings({
              'decisionBy': 'device',
              'imageGeneration': true,
              'imageProvider': 'device',
            }).toStored(),
          ),
    );
    final fetches = _Fetches();
    final decisions = DeviceDecisionController(
      store: () async => _Store(),
      fetch: fetches.call,
      runtimeOf: (_, _) => _Runtime(),
    );
    final pictures = DevicePicturesController(
      store: () async => _Store(),
      fetch: fetches.call,
      runtimeOf: (_, _) => throw StateError('no picture is made here'),
    );
    addTearDown(decisions.dispose);
    addTearDown(pictures.dispose);
    await pumpApp(tester, h, decisionModel: decisions, pictureModel: DevicePictures.only(pictures));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await settle(tester);
    expect(h.config.decisionModel, isNull);
    expect(h.config.media?.imageModel, isNull);
    expect(fetches.asked, isEmpty);
  });

  testWidgets('no runtime here: no "On this device" for decisions or pictures', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    await openSettings(tester, 'models');
    expect(find.byKey(const ValueKey('decision-provider')), findsNothing);
    await openSettings(tester, 'images');
    expect(
      _select(tester, 'image-provider').options.map((o) => o.value),
      isNot(contains('device')),
    );
  });

  test('the settings keep who decides, and pictures on the device', () {
    expect(DemoSettings(const {}).decisionBy, 'google');
    expect(DemoSettings({'decisionBy': 'device'}).decisionBy, 'device');
    expect(DemoSettings({'decisionBy': 'elsewhere'}).decisionBy, 'google');
    expect(DemoSettings({'imageProvider': 'device'}).imageProvider, 'device');
  });

  test('the instruction: the device line only while the device makes the pictures', () {
    const device = (provider: 'device', modelId: 'lcm', label: 'LCM', references: false);
    const google = (provider: 'google', modelId: 'g', label: 'G', references: true);
    for (final files in [true, false]) {
      expect(
        imagesInstruction(choice: 'ask', image: device, runJs: true, files: files),
        contains(devicePictureLine),
      );
      expect(
        imagesInstruction(choice: 'ask', image: google, runJs: true, files: files),
        isNot(contains(devicePictureLine)),
      );
    }
    expect(pictureRule('ask', 'LCM', device: true), contains('on this device'));
    expect(pictureRule('ask', 'LCM', device: true), isNot(contains('key')));
  });

  test('the consent words say what each download is', () {
    expect(
      odConsentDecisions('339 MB', keptWhere: 'here', runtime: 'R.'),
      allOf(contains('339 MB'), contains('huggingface.co'), contains('not sent')),
    );
    expect(
      odConsentImagesCpu('1.4 GB', keptWhere: 'here', runtime: 'R.'),
      allOf(contains('1.4 GB'), contains('huggingface.co'), contains('512 × 512')),
    );
    expect(odImageLicenceRail('OpenRAIL-M'), contains('Attachment A'));
  });
}
