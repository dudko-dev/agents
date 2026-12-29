// A phone on its side, the keyboard up and messages waiting: the footer gives way, and what a
// person needs stays - the line they type in and Stop.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

void main() {
  testWidgets('a low chat keeps the input and Stop on screen', (tester) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final controller = FakeController();
    addTearDown(controller.dispose);
    controller.events([
      {'type': 'run.start', 'goal': 'go'},
      for (var i = 0; i < 3; i++)
        {
          'type': 'message.queued',
          'id': 'q$i',
          'text': 'Waiting message $i, long enough to wrap onto a second line of the box',
        },
    ]);
    controller.status('running');
    for (final size in const [Size(568, 320), Size(844, 390)]) {
      for (final keyboard in [0.0, 180.0]) {
        tester.view.physicalSize = size;
        tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey('$size $keyboard'),
            home: Scaffold(body: AgentChat(controller: controller)),
          ),
        );
        await tester.pump(const Duration(milliseconds: 400));
        final at = '${size.width.round()}x${size.height.round()}, keyboard ${keyboard.round()}';
        expect(tester.takeException(), isNull, reason: at);
        final shown = Offset.zero & Size(size.width, size.height - keyboard);
        for (final key in ['composer-input', 'composer-stop']) {
          final rect = tester.getRect(find.byKey(ValueKey(key)));
          expect(shown.contains(rect.topLeft), isTrue, reason: '$at: $key $rect');
          expect(rect.bottom, lessThanOrEqualTo(shown.bottom), reason: '$at: $key $rect');
          expect(rect.height, greaterThanOrEqualTo(20), reason: '$at: $key $rect');
        }
        // The newest of those that wait is in view or a scroll away, never off the screen.
        expect(
          tester.getRect(find.textContaining('Waiting message 2')).top,
          lessThan(shown.bottom),
          reason: at,
        );
      }
    }
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 30));
  });
}
