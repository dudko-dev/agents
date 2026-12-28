// "About AI Agent" (`lib/app/about.dart`). With DEMO_RENDERS_DIR, its pictures are written there.
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent_app/app/about.dart';
import 'package:dudko_agent_app/app/look.dart';
import 'package:dudko_agent_app/settings/look.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  final out = Platform.environment['DEMO_RENDERS_DIR'] ?? '';
  final shot = GlobalKey();

  Future<void> open(
    WidgetTester tester,
    Appearance a, {
    List<String>? links,
    VoidCallback? onCheck,
  }) async {
    tester.view.physicalSize = const Size(900, 640) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final chat = AgentChatTheme.resolve(
      platformBrightness: Brightness.dark,
      preset: a.patch['preset'] == 'default' ? null : a.patch['preset']! as String,
      theme: a.patch['theme'] == 'auto' ? null : a.patch['theme']! as String,
      extra: chatTokensOf(a),
    );
    final look = appLookOf(a, chat);
    await tester.pumpWidget(
      RepaintBoundary(
        key: shot,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          home: DemoLookScope(
            look: look,
            child: Builder(
              builder: (context) => ColoredBox(
                color: look.bg,
                child: Center(
                  child: TextButton(
                    onPressed: () => showAbout(
                      context,
                      version: '0.0.7',
                      openLink: (links ?? []).add,
                      onCheck: onCheck,
                    ),
                    child: const Text('open'),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
  }

  testWidgets('says the version, opens the pages, checks for updates and closes', (tester) async {
    final links = <String>[];
    var checks = 0;
    await open(tester, Appearance.standard, links: links, onCheck: () => checks++);
    expect(find.text('Version 0.0.7'), findsOneWidget);
    await tester.tap(find.text('agent.dudko.dev'));
    await tester.tap(find.text('Privacy policy'));
    await tester.tap(find.text('Terms of use'));
    expect(links, [
      appSiteUrl,
      'https://agent.dudko.dev/privacy/',
      'https://agent.dudko.dev/terms/',
    ]);
    await tester.tap(find.byKey(const ValueKey('about-check')));
    await tester.pumpAndSettle();
    expect(checks, 1);
    expect(find.byKey(const ValueKey('about')), findsNothing);
  });

  testWidgets('a store build has no check; Escape closes', (tester) async {
    await open(tester, Appearance.standard);
    expect(find.byKey(const ValueKey('about-check')), findsNothing);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('about')), findsNothing);
  });

  for (final a in [Appearance.standard, Appearance.paper]) {
    testWidgets('render: about, ${a.name}', skip: out.isEmpty, (tester) async {
      await tester.runAsync(() async {
        final t = AgentChatTheme.resolve();
        final paper = AgentChatTheme.resolve(preset: 'paper');
        for (final family in {'Roboto', ?t.font.family, ?paper.font.family}) {
          final loader = FontLoader(family);
          for (final f in ['Regular', 'SemiBold', 'Bold']) {
            loader.addFont(
              File(
                '/usr/share/fonts/opentype/inter/Inter-$f.otf',
              ).readAsBytes().then(ByteData.sublistView),
            );
          }
          await loader.load();
        }
      });
      debugDisableShadows = false;
      await open(tester, a, onCheck: () {});
      final boundary = shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: 2);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        await File(
          '$out/about-${a.name}.png',
        ).create(recursive: true).then((f) => f.writeAsBytes(data!.buffer.asUint8List()));
      });
      debugDisableShadows = true;
    });
  }
}
