// Frames of a streamed answer, for the eye: every frame drawn while the answer is written, at the
// end of the transcript (the view follows) and with the person reading further up (the view
// stays), on a 390 px phone, text in Roboto from the Flutter SDK's cache. Skipped unless
// FOLLOW_SCROLL_RENDERS_DIR names where the PNGs go:
//
//   FOLLOW_SCROLL_RENDERS_DIR=/tmp/frames flutter test test/follow_scroll_render_test.dart

import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'follow_scroll_test.dart' show answerPieces;
import 'helpers/fake_controller.dart';

Future<void> _loadFonts() async {
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  final dir = '$root/bin/cache/artifacts/material_fonts';
  final t = AgentChatTheme.resolve();
  for (final family in {'Roboto', t.font.family ?? 'Roboto', t.mono.family ?? 'monospace'}) {
    final loader = FontLoader(family);
    for (final face in ['Regular', 'Medium', 'Bold']) {
      loader.addFont(
        Future.value(ByteData.sublistView(File('$dir/Roboto-$face.ttf').readAsBytesSync())),
      );
    }
    await loader.load();
  }
}

void main() {
  final out = Platform.environment['FOLLOW_SCROLL_RENDERS_DIR'];
  final skip = out == null || out.isEmpty
      ? 'set FOLLOW_SCROLL_RENDERS_DIR to write the frames'
      : null;
  final shot = GlobalKey();

  setUpAll(() async {
    if (skip == null) await _loadFonts();
  });

  Future<void> save(WidgetTester tester, String name) async {
    final boundary = shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 1);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      final file = File('$out/$name.png');
      await file.parent.create(recursive: true);
      await file.writeAsBytes(data!.buffer.asUint8List());
    });
  }

  Future<FakeController> chat(WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 700) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = FakeController()..events(conversation());
    await tester.pumpWidget(
      RepaintBoundary(
        key: shot,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: ThemeData(fontFamily: 'Roboto'),
          home: Scaffold(
            body: SafeArea(
              child: AgentChat(controller: c, title: 'Assistant'),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'Tell me more, at length.'},
    ]);
    await tester.pump();
    return c;
  }

  testWidgets('frames: following the end', skip: skip != null, (tester) async {
    final c = await chat(tester);
    var i = 0;
    for (final p in answerPieces().take(140)) {
      c.events([
        {'type': 'final.text-delta', 'delta': p},
      ]);
      await tester.pump(const Duration(milliseconds: 16));
      await save(tester, 'follow/${'${i++}'.padLeft(4, '0')}');
    }
    c.dispose();
  });

  testWidgets('frames: reading further up', skip: skip != null, (tester) async {
    final c = await chat(tester);
    final pieces = answerPieces();
    for (final p in pieces.take(60)) {
      c.events([
        {'type': 'final.text-delta', 'delta': p},
      ]);
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.drag(find.byType(MessageList), const Offset(0, 250));
    await tester.pumpAndSettle();
    var i = 0;
    for (final p in pieces.skip(60).take(60)) {
      c.events([
        {'type': 'final.text-delta', 'delta': p},
      ]);
      await tester.pump(const Duration(milliseconds: 16));
      await save(tester, 'reading/${'${i++}'.padLeft(4, '0')}');
    }
    c.dispose();
  });
}
