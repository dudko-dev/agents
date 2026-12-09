// Golden images of the whole chat (a finished answer with its activity open, a consent card and a
// question waiting) in three looks, at a phone's 390 px. Linux only (fonts and the rasterizer
// differ elsewhere); CI's Flutter job runs on Linux with the same pinned Flutter. After a
// deliberate change of the look: `flutter test --update-goldens test/golden_test.dart`.

@Tags(['golden'])
@TestOn('linux')
library;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/fake_controller.dart';

void main() {
  for (final (name, preset, brightness) in [
    ('default-light', null, Brightness.light),
    ('graphite', 'graphite', Brightness.light),
    ('paper', 'paper', Brightness.light),
  ]) {
    testWidgets('golden: $name', (tester) async {
      tester.view.physicalSize = const Size(390, 844) * 2;
      tester.view.devicePixelRatio = 2;
      tester.platformDispatcher.platformBrightnessTestValue = brightness;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
      final c = FakeController(status: 'running')
        ..events([...conversation(), ...waitingForApproval()])
        ..ask([
          {...question(), 'expiresAt': null},
        ]);
      await tester.pumpWidget(
        MaterialApp(
          debugShowCheckedModeBanner: false,
          home: Scaffold(
            body: AgentChat(controller: c, title: 'Assistant', preset: preset),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 100));
      await expectLater(find.byType(AgentChat), matchesGoldenFile('goldens/chat-$name.png'));
      c.dispose();
    });
  }
}
