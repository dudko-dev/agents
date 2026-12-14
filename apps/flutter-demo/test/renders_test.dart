// Pictures of the model picker for the record - the list, the consent, the progress and the chat
// at 390 and 320 px - drawn by the widgets against the scripted runtime of the tests (no model,
// no engine), with Roboto from the Flutter SDK's cache instead of the test font's boxes.
// Skipped unless DEMO_RENDERS_DIR names where the PNGs go:
//
//   DEMO_RENDERS_DIR=/tmp/renders flutter test test/renders_test.dart

import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/device_models.dart';
import 'package:dudko_agent_demo/device_models_panel.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_device.dart';

Future<void> _loadFonts() async {
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  final dir = '$root/bin/cache/artifacts/material_fonts';
  final t = AgentChatTheme.resolve();
  for (final family in {'Roboto', t.font.family ?? 'Roboto', t.mono.family ?? 'monospace'}) {
    final loader = FontLoader(family);
    for (final face in ['Regular', 'Medium', 'Bold']) {
      final bytes = File('$dir/Roboto-$face.ttf').readAsBytesSync();
      loader.addFont(Future.value(ByteData.sublistView(bytes)));
    }
    await loader.load();
  }
  final icons = FontLoader('MaterialIcons')
    ..addFont(
      Future.value(ByteData.sublistView(File('$dir/MaterialIcons-Regular.otf').readAsBytesSync())),
    );
  await icons.load();
}

void main() {
  final out = Platform.environment['DEMO_RENDERS_DIR'];
  final skip = out == null || out.isEmpty ? 'set DEMO_RENDERS_DIR to write the pictures' : null;
  final shot = GlobalKey();

  setUpAll(() async {
    if (skip == null) await _loadFonts();
  });

  Future<void> save(WidgetTester tester, String name) async {
    final boundary = shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 2);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      final file = File('$out/$name.png');
      await file.parent.create(recursive: true);
      await file.writeAsBytes(data!.buffer.asUint8List());
    });
  }

  Widget app(Widget home) => RepaintBoundary(
    key: shot,
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        fontFamily: 'Roboto',
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xff4f6bed)),
      ),
      home: home,
    ),
  );

  for (final width in [390.0, 320.0]) {
    final w = width.toInt();

    Future<(DeviceModels, FakeHost)> picker(WidgetTester tester, {FakeHost? host}) async {
      tester.view.physicalSize = Size(width, 900) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final h = host ?? FakeHost();
      final models = DeviceModels(host: h);
      addTearDown(models.dispose);
      await tester.pumpWidget(
        app(
          Scaffold(
            appBar: AppBar(title: const Text('Connect the agent')),
            body: ListView(
              padding: const EdgeInsets.all(16),
              children: [DeviceModelsPanel(models: models, onStart: () {}, onOpenLink: (_) {})],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return (models, h);
    }

    testWidgets('render: the picker, $w px', skip: skip != null, (tester) async {
      final host = FakeHost()
        ..disk[curatedDeviceModels[1].id] = DeviceModelOnDisk(
          DeviceModelPresence.ready,
          curatedDeviceModels[1].bytes,
        );
      await picker(tester, host: host);
      await save(tester, 'picker-$w');
      expect(tester.takeException(), isNull);
    });

    testWidgets('render: the consent, $w px', skip: skip != null, (tester) async {
      await picker(tester);
      await tester.tap(find.text('Download 386 MB'));
      await tester.pumpAndSettle();
      await save(tester, 'consent-$w');
      expect(tester.takeException(), isNull);
    });

    testWidgets('render: the progress, $w px', skip: skip != null, (tester) async {
      final host = FakeHost()
        ..gate = Completer<void>()
        ..share = 0.36;
      await picker(tester, host: host);
      await tester.tap(find.text('Download 386 MB'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(deviceModelConsentOk));
      await tester.pumpAndSettle();
      await save(tester, 'progress-$w');
      expect(tester.takeException(), isNull);
      host.gate!.complete();
      await tester.pumpAndSettle();
      await save(tester, 'loaded-$w');
    });

    testWidgets('render: the chat on the device model, $w px', skip: skip != null, (tester) async {
      tester.view.physicalSize = Size(width, 700) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final host = FakeHost();
      final model = (await tester.runAsync(
        () => createOnDeviceModel(host, curatedDeviceModels.first.id, preload: false),
      ))!;
      final controller = LocalAgentController(
        AgentConfig(model: model, planning: false, synthesize: false),
      );
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        app(
          Scaffold(
            appBar: AppBar(title: const Text('Agent')),
            body: SafeArea(
              child: AgentChat(
                controller: controller,
                model: ComposerModelChip(label: curatedDeviceModels.first.name),
              ),
            ),
          ),
        ),
      );
      await tester.runAsync(() async {
        for (var i = 0; i < 200 && controller.agent == null; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 10));
        }
        await controller.run('Hello! Where do you run?');
      });
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(const Duration(seconds: 1));
      await save(tester, 'chat-$w');
    });
  }
}
