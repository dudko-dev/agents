// Pictures of the app's shell for the record, shot for shot what the web app's are compared with
// (the start screen, a Connect screen, the chat, each tab of Settings) at 1280, 390 and 320 px,
// in Standard and Paper, and the shell in Russian, German and Greek at 320 px - drawn by the real app against a memory database and vault, with Roboto
// from the Flutter SDK's cache instead of the test font's boxes.
// Skipped unless DEMO_RENDERS_DIR names where the PNGs go:
//
//   DEMO_RENDERS_DIR=/tmp/renders flutter test test/settings_renders_test.dart

import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/i18n.dart' show loadAppLanguage, readAppWords;
import 'package:dudko_agent_app/app/i18n/all.g.dart' show appWordsAsset;
import 'package:dudko_agent_app/decisions/classifier.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/device_models.dart';
import 'package:dudko_agent_app/device_models_panel.dart';
import 'package:dudko_agent_app/pictures/pictures.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/settings/controls.dart' show SelectBox;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/models.dart';
import 'package:dudko_agent_app/speech/stt_model.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'helpers/fake_device.dart';

Future<void> _loadFonts() async {
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  final dir = '$root/bin/cache/artifacts/material_fonts';
  Future<void> family(String name, List<String> files) async {
    final loader = FontLoader(name);
    for (final file in files) {
      if (!File(file).existsSync()) continue;
      loader.addFont(Future.value(ByteData.sublistView(File(file).readAsBytesSync())));
    }
    await loader.load();
  }

  final t = AgentChatTheme.resolve();
  final roboto = [
    for (final face in ['Regular', 'Medium', 'Bold']) '$dir/Roboto-$face.ttf',
  ];
  // Material's text on Apple platforms asks for the system's face (San Francisco): Roboto here.
  for (final name in {
    'Roboto',
    t.font.family ?? 'Roboto',
    'CupertinoSystemText',
    'CupertinoSystemDisplay',
    '.AppleSystemUIFont',
    '.SF UI Text',
    '.SF UI Display',
  }) {
    await family(name, roboto);
  }
  // A preset's own face (Paper's serif): what the browser of the web pictures draws it with.
  for (final id in chatPresetIds) {
    final name = AgentChatTheme.resolve(preset: id).font.family;
    if (name == null || name == t.font.family) continue;
    await family(
      name,
      id == 'paper'
          ? const [
              '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf',
              '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf',
            ]
          : roboto,
    );
  }
  // What the browser of the web pictures falls back to on this machine: its sans-serif for a
  // glyph Roboto lacks (an arrow), its monospace for a <code>.
  await family(t.font.fallback.lastOrNull ?? 'Arial', const [
    '/usr/share/fonts/opentype/inter/Inter-Regular.otf',
  ]);
  await family(t.mono.family ?? 'monospace', const [
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
  ]);
  await family('MaterialIcons', ['$dir/MaterialIcons-Regular.otf']);
}

/// A store with nothing in it: every model needs a download.
class _NoFiles implements ModelFileStore {
  @override
  Future<int?> sizeOf(String url) async => null;
  @override
  Future<ModelFileSink> create(String url) => throw StateError('nothing is written');
  @override
  Future<List<String>> keys() async => const [];
  @override
  Future<void> delete(String url) async {}
}

void main() {
  final out = Platform.environment['DEMO_RENDERS_DIR'];
  final skip = out == null || out.isEmpty ? 'set DEMO_RENDERS_DIR to write the pictures' : null;
  final shot = GlobalKey();
  var dbs = 0;

  setUpAll(() async {
    if (skip == null) await _loadFonts();
    // The languages' words from their asset files, read before any widget test's fake clock.
    readAppWords = (tag) async => File(appWordsAsset(tag)).readAsStringSync();
    for (final tag in ['ru', 'de', 'el']) {
      await loadAppLanguage(tag);
    }
  });

  /// The whole view, or only what [part] covers of it.
  Future<void> save(WidgetTester tester, String name, {Finder? part}) async {
    final boundary = shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final rect = part == null ? null : tester.getRect(part.first);
    await tester.runAsync(() async {
      var image = await boundary.toImage(pixelRatio: 2);
      if (rect != null) {
        final recorder = ui.PictureRecorder();
        final size = rect.size * 2;
        Canvas(recorder).drawImageRect(
          image,
          Rect.fromLTWH(rect.left * 2, rect.top * 2, size.width, size.height),
          Offset.zero & size,
          Paint(),
        );
        image = await recorder.endRecording().toImage(size.width.round(), size.height.round());
      }
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      final file = File('$out/$name.png');
      await file.parent.create(recursive: true);
      await file.writeAsBytes(data!.buffer.asUint8List());
    });
  }

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder.first);
    await tester.pump();
    await tester.tap(finder.first);
    await settle(tester);
  }

  /// The page at [size], on a database and a vault that are [prepare]d first.
  Future<void> page(
    WidgetTester tester,
    Size size, {
    bool key = false,
    Map<String, Object?> settings = const {},
    String model = defaultModelId,
    LocalModelController<OnDeviceLanguageModel>? device,
    DeviceSpeech? speechModels,
    DeviceDecisionController? decisionModel,
    DevicePictures? pictureModel,
    DeviceModelPicker? models,
  }) async {
    tester.view.physicalSize = size * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final db = (await tester.runAsync(
      () => databaseFactoryMemory.openDatabase('renders-${dbs++}'),
    ))!;
    final vault = MemoryVaultForTests();
    await tester.runAsync(() async {
      if (key) {
        await ProviderCredentialStore(
          vault,
        ).saveKey(ref: 'google', providerType: 'google', apiKey: 'a-key-for-the-picture');
      }
      final store = SettingsStore(SembastRecords.main(db));
      await store.save(DemoSettings(settings));
      await store.saveModel(ModelChoice(id: model));
    });
    await tester.pumpWidget(
      RepaintBoundary(
        key: shot,
        child: DemoApp(
          key: UniqueKey(),
          deps: DemoDeps(
            storage: SembastStorage(db),
            vault: vault,
            mcp: McpServers(
              vault: MemoryVaultForTests(),
              redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
            ),
            device: device,
            speechModels: speechModels,
            decisionModel: decisionModel,
            pictureModel: pictureModel,
            models: models,
            openLink: (_) async {},
          ),
        ),
      ),
    );
    await settle(tester);
  }

  // The shell in other languages at the narrowest width: Russian, and the longest words of the
  // 33 (German, Greek). None of the 33 is written right to left.
  for (final lang in ['ru', 'de', 'el']) {
    final settings = <String, Object?>{'preset': 'default', 'theme': 'dark', 'lang': lang};
    const tall = Size(320, 2600);
    testWidgets('render: the shell in $lang, 320 px', skip: skip != null, (tester) async {
      await page(tester, tall, settings: settings);
      await save(tester, '$lang/start-320');
      await tap(tester, find.byKey(const ValueKey('provider-google')));
      await save(tester, '$lang/connect-google-320');
      expect(tester.takeException(), isNull);
      await page(tester, tall, key: true, settings: settings);
      await tap(tester, find.byKey(const ValueKey('open-settings')));
      for (final tab in ['providers', 'models', 'tools', 'memory', 'skills', 'mcp', 'app']) {
        await tap(tester, find.byKey(ValueKey('tab-$tab')));
        await save(tester, '$lang/settings-$tab-320');
      }
      expect(tester.takeException(), isNull);
    });
  }

  // The app's two looks the web pictures are of: Standard (dark) and Paper (light).
  for (final look in ['standard', 'paper']) {
    final settings = <String, Object?>{
      'preset': look == 'paper' ? 'paper' : 'default',
      'theme': look == 'paper' ? 'light' : 'dark',
    };
    final suffix = look == 'standard' ? '' : '-paper';
    for (final width in [1280.0, 390.0, 320.0]) {
      final w = width.toInt();
      final view = Size(width, width == 1280 ? 800 : 780);
      // Tall enough for a whole tab (the web's are full-page pictures).
      final tall = Size(width, 2600);

      testWidgets('render: the start screen, $w px $look', skip: skip != null, (tester) async {
        await page(tester, tall, settings: settings);
        await save(tester, 'start-$w$suffix');
        await tap(tester, find.byKey(const ValueKey('provider-google')));
        await save(tester, 'connect-google-$w$suffix');
        expect(tester.takeException(), isNull);
      });

      testWidgets('render: the chat, $w px $look', skip: skip != null, (tester) async {
        await page(tester, view, key: true, settings: settings);
        await save(tester, 'chat-$w$suffix');
        expect(tester.takeException(), isNull);
      });

      testWidgets('render: Settings, each tab, $w px $look', skip: skip != null, (tester) async {
        await page(tester, tall, key: true, settings: settings);
        await tap(tester, find.byKey(const ValueKey('open-settings')));
        for (final tab in ['providers', 'models', 'tools', 'memory', 'skills', 'mcp', 'app']) {
          await tap(tester, find.byKey(ValueKey('tab-$tab')));
          await save(tester, 'settings-$tab-$w$suffix');
        }
        expect(tester.takeException(), isNull);
      });

      testWidgets('render: Voice, "On this device", $w px $look', skip: skip != null, (
        tester,
      ) async {
        final speech = DeviceSpeech.of(
          store: () async => _NoFiles(),
          fetch: (_, _) async => throw StateError('no download in a picture'),
          engineOf: (_, _) => throw StateError('no runtime in a picture'),
        );
        addTearDown(speech.dispose);
        await page(tester, tall, key: true, settings: settings, speechModels: speech);
        await tap(tester, find.byKey(const ValueKey('open-settings')));
        await tap(tester, find.byKey(const ValueKey('tab-voice')));
        tester.widget<SelectBox<String>>(find.byKey(const ValueKey('stt-provider'))).onChanged!(
          'device',
        );
        await settle(tester);
        await save(tester, 'voice-device-$w$suffix');
        tester.widget<SelectBox<String>>(find.byKey(const ValueKey('stt-device-model'))).onChanged!(
          'whisper-base',
        );
        await settle(tester);
        await save(tester, 'voice-consent-$w$suffix');
        expect(tester.takeException(), isNull);
      });

      testWidgets(
        'render: decisions and pictures "On this device", $w px $look',
        skip: skip != null,
        (tester) async {
          Future<FetchAnswer> noFetch(Uri url, AbortSignal signal) =>
              throw StateError('no download in a picture');
          final decisions = DeviceDecisionController(
            store: () async => _NoFiles(),
            fetch: noFetch,
            runtimeOf: (_, _) => throw StateError('no runtime in a picture'),
          );
          final pictures = DevicePicturesController(
            store: () async => _NoFiles(),
            fetch: noFetch,
            runtimeOf: (_, _) => throw StateError('no runtime in a picture'),
          );
          addTearDown(decisions.dispose);
          addTearDown(pictures.dispose);
          await page(
            tester,
            tall,
            key: true,
            settings: settings,
            decisionModel: decisions,
            pictureModel: DevicePictures.only(pictures),
          );
          await tap(tester, find.byKey(const ValueKey('open-settings')));
          await tap(tester, find.byKey(const ValueKey('tab-models')));
          tester
              .widget<SelectBox<String>>(find.byKey(const ValueKey('decision-provider')))
              .onChanged!('device');
          await settle(tester);
          await tester.ensureVisible(find.byKey(const ValueKey('decision-picker')));
          await settle(tester);
          await save(
            tester,
            'decisions-consent-$w$suffix',
            part: find.byKey(const ValueKey('decision-picker')),
          );
          await tap(tester, find.byKey(const ValueKey('tab-images')));
          await save(tester, 'images-device-$w$suffix');
          tester.widget<SelectBox<String>>(find.byKey(const ValueKey('image-provider'))).onChanged!(
            'device',
          );
          await settle(tester);
          await save(tester, 'images-consent-$w$suffix');
          expect(tester.takeException(), isNull);
        },
      );
    }
  }

  // "Models on this device" as a computer (macOS) and a phone (iOS) draw it: a model's row with
  // its licence and size over the Download button, a file of your own - and Settings → App and data, where the app's open-source licences are.
  for (final look in ['standard', 'paper']) {
    final settings = <String, Object?>{
      'preset': look == 'paper' ? 'paper' : 'default',
      'theme': look == 'paper' ? 'light' : 'dark',
    };
    final suffix = look == 'standard' ? '' : '-paper';
    for (final (size, platform) in const [
      (Size(1280, 800), TargetPlatform.macOS),
      (Size(390, 844), TargetPlatform.iOS),
    ]) {
      final w = size.width.toInt();
      testWidgets(
        'render: Models on this device, $w px $look',
        skip: skip != null,
        variant: TargetPlatformVariant.only(platform),
        (tester) async {
          final models = DeviceModelPicker(host: FakeHost());
          addTearDown(models.dispose);
          await page(tester, size, key: true, settings: settings, models: models);
          await tap(tester, find.byKey(const ValueKey('open-settings')));
          await tap(tester, find.byKey(const ValueKey('tab-providers')));
          await tap(tester, find.byKey(const ValueKey('connect-device')));
          final panel = find.byType(DeviceModelsPanel);
          await tester.ensureVisible(panel);
          await settle(tester);
          await save(tester, 'model-card/models-$w$suffix');
          await save(tester, 'model-card/panel-$w$suffix', part: panel);
          expect(tester.takeException(), isNull);
        },
      );

      testWidgets(
        'render: App and data, $w px $look',
        skip: skip != null,
        variant: TargetPlatformVariant.only(platform),
        (tester) async {
          await page(tester, Size(size.width, 3200), key: true, settings: settings);
          await tap(tester, find.byKey(const ValueKey('open-settings')));
          await tap(tester, find.byKey(const ValueKey('tab-app')));
          await save(tester, 'model-card/app-data-$w$suffix');
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
}
