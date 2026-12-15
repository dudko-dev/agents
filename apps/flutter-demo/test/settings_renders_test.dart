// Pictures of the settings for the record, shot for shot what the web demo's are compared with
// (the page as it opens, with a key, everything open; each card and each group on its own; a
// model on the device) at 1280, 390 and 320 px - drawn by the real page against a memory
// database and vault, with Roboto from the Flutter SDK's cache instead of the test font's boxes.
// Skipped unless DEMO_RENDERS_DIR names where the PNGs go:
//
//   DEMO_RENDERS_DIR=/tmp/renders flutter test test/settings_renders_test.dart

import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/demo_app.dart';
import 'package:dudko_agent_demo/settings/agent_settings_panel.dart';
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:dudko_agent_demo/settings/model_panel.dart';
import 'package:dudko_agent_demo/settings/models.dart';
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
  for (final name in {'Roboto', t.font.family ?? 'Roboto'}) {
    await family(name, roboto);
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

void main() {
  final out = Platform.environment['DEMO_RENDERS_DIR'];
  final skip = out == null || out.isEmpty ? 'set DEMO_RENDERS_DIR to write the pictures' : null;
  final shot = GlobalKey();
  var dbs = 0;

  setUpAll(() async {
    if (skip == null) await _loadFonts();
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
      final store = SettingsStore(db);
      await store.save(DemoSettings(settings));
      await store.saveModel(ModelChoice(id: model));
    });
    await tester.pumpWidget(
      RepaintBoundary(
        key: shot,
        child: DemoApp(
          key: UniqueKey(),
          deps: DemoDeps(
            db: db,
            vault: vault,
            mcp: McpServers(vault: MemoryVaultForTests(), redirectUrl: 'dudkoagent://oauth'),
            device: device,
            fetchSkill: (_) async => '',
            openLink: (_) async {},
          ),
        ),
      ),
    );
    await settle(tester);
  }

  final setup = find.byKey(const ValueKey('setup'));
  final modelCard = find.byType(ModelPanel);
  final agentCard = find.byType(AgentSettingsPanel);
  Finder agentTitle() => find.textContaining('Agent settings', findRichText: true);

  // The web demo's own look (dark) - what the web pictures show - and the light scheme.
  for (final theme in ['dark', 'light']) {
    final suffix = theme == 'dark' ? '' : '-light';
    for (final width in [1280.0, 390.0, 320.0]) {
      final w = width.toInt();
      final view = Size(width, width == 1280 ? 800 : 780);
      // Tall enough for a card with everything open (the wide layout gives the settings half).
      final tall = Size(width, 9000);
      // The web pictures are of autopilot, the web demo's default.
      final base = <String, Object?>{'theme': theme, 'approvalMode': 'autopilot'};

      testWidgets('render: as the page opens, $w px $theme', skip: skip != null, (tester) async {
        await page(tester, view, settings: base);
        await save(tester, 'page-first-$w$suffix');
        await save(tester, 'setup-first-$w$suffix', part: setup);
        await save(tester, 'model-nokey-$w$suffix', part: modelCard);
        expect(tester.takeException(), isNull);
      });

      testWidgets('render: with a key, $w px $theme', skip: skip != null, (tester) async {
        await page(tester, view, key: true, settings: base);
        await save(tester, 'page-ready-$w$suffix');
        await save(tester, 'setup-ready-$w$suffix', part: setup);
        await tap(tester, find.text('Model'));
        await save(tester, 'model-key-$w$suffix', part: modelCard);
        await tap(tester, agentTitle());
        await save(tester, 'page-open-$w$suffix');
        expect(tester.takeException(), isNull);
      });

      testWidgets('render: everything open, $w px $theme', skip: skip != null, (tester) async {
        await page(tester, tall, key: true, settings: base);
        await tap(tester, agentTitle());
        await tap(tester, find.text('Add a skill (SKILL.md)'));
        await save(tester, 'agent-open-$w$suffix', part: agentCard);
        for (final group in ['consent', 'caps', 'tiers', 'loop', 'chatui', 'skills']) {
          await save(tester, 'group-$group-$w$suffix', part: find.byKey(ValueKey('group-$group')));
        }
        await tap(tester, find.text('Ask before changes'));
        await tap(tester, find.text('Insert template'));
        await tap(tester, find.byKey(const ValueKey('skill-add')));
        await save(
          tester,
          'group-consent-ask-$w$suffix',
          part: find.byKey(const ValueKey('group-consent')),
        );
        await save(
          tester,
          'group-skills-added-$w$suffix',
          part: find.byKey(const ValueKey('group-skills')),
        );
        expect(tester.takeException(), isNull);
      });

      testWidgets('render: a model on the device, $w px $theme', skip: skip != null, (
        tester,
      ) async {
        // The browser's built-in model on a device that has none (as the web picture's).
        final device = LocalModelController('tiny', createOnDeviceEngine(FakeHost(canRun: false)));
        addTearDown(device.dispose);
        await page(
          tester,
          view,
          key: true,
          settings: base,
          model: deviceModelOptionId,
          device: device,
        );
        await save(tester, 'model-device-$w$suffix', part: modelCard);
        expect(tester.takeException(), isNull);
      });
    }
  }
}
