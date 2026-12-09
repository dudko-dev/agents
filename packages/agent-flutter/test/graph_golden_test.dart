// Golden images of the graph sheet's canvas (the painter: the dot grid, the cards, the ports, the
// routed edges with their arrowheads, the label pills) with the owner's run
// (test/generated/graph_owner_run.json), at 1280 and 390 px, light and dark. The text is set in
// Roboto from the pinned Flutter SDK's own cache (the same file on every Linux machine with that
// Flutter), not the test font's boxes, so a golden shows what a person sees. Linux only; after a
// deliberate change of the look: `flutter test --update-goldens test/graph_golden_test.dart`.

@Tags(['golden'])
@TestOn('linux')
library;

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Future<void> loadRoboto() async {
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  final dir = '$root/bin/cache/artifacts/material_fonts';
  // The first family of the chat's font stacks (the sans one and the mono one) gets Roboto.
  final t = AgentChatTheme.resolve();
  for (final family in {t.font.family ?? 'Roboto', t.mono.family ?? 'monospace'}) {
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
  final fixture =
      (jsonDecode(File('test/generated/graph_owner_run.json').readAsStringSync()) as Map)
          .cast<String, Object?>();
  final graph = GraphView((fixture['graph']! as Map).cast<String, Object?>());

  setUpAll(loadRoboto);

  for (final (width, height) in [(1280.0, 800.0), (390.0, 844.0)]) {
    for (final scheme in ['light', 'dark']) {
      testWidgets('golden: the graph sheet, ${width.toInt()} px, $scheme', (tester) async {
        tester.view.physicalSize = Size(width, height) * 2;
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(
          MaterialApp(
            debugShowCheckedModeBanner: false,
            home: Scaffold(
              backgroundColor: const Color(0xff04070e),
              body: AgentChatThemeScope(
                theme: AgentChatTheme.resolve(theme: scheme),
                child: GraphSheet(graph: graph, onClose: () {}),
              ),
            ),
          ),
        );
        await tester.pump();
        expect(tester.takeException(), isNull);
        await expectLater(
          find.byType(GraphSheet),
          matchesGoldenFile('goldens/graph-${width.toInt()}-$scheme.png'),
        );
      });
    }
  }
}
