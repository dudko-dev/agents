// The composer's toolbar with everything on it (attach, commands, clock, agents, model and
// thinking level, approvals, Steer, Stop), in every language, where a sidebar leaves the chat
// narrow: nothing overflows, no chip lies over another, Stop stays on screen.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' show databaseFactoryMemory;

import 'helpers/fake_controller.dart';

const toolbar = [
  'composer-attach',
  'composer-commands',
  'agents-chip',
  'model-chip',
  'mode-chip',
  'composer-stop',
];

void main() {
  testWidgets('the toolbar fits at 507 and 768 in every language', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(768, 1024);
    addTearDown(tester.view.reset);
    late ChatStore store;
    await tester.runAsync(() async {
      store = ChatStore(await databaseFactoryMemory.openDatabase('toolbar'));
    });
    final failed = <String>[];
    for (final width in [507.0, 768.0]) {
      for (final tag in agentLabelLocales) {
        tester.view.physicalSize = Size(width, 1024);
        final controller = FakeController(thinkingLevels: const ['low', 'medium', 'high']);
        addTearDown(controller.dispose);
        controller.events([
          {'type': 'run.start', 'goal': 'go'},
          for (var i = 0; i < 6; i++)
            {'type': 'subagent.start', 'id': '$i', 'name': 'research', 'task': 'look'},
        ]);
        controller.status('running');
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey('$tag $width'),
            home: Scaffold(
              body: AgentChat(
                controller: controller,
                history: store,
                locale: tag,
                commands: [SlashCommand(name: 'compact', description: 'c', run: (_) async {})],
                model: ComposerModelChip(
                  label: 'Google AI · Auto',
                  shortLabel: 'Auto',
                  options: const [ComposerModelOption(id: 'a', label: 'A')],
                  onSelect: (_) {},
                ),
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 400));
        final at = '$tag ${width.round()}';
        if (tester.takeException() case final e?) failed.add('$at: ${'$e'.split('\n').first}');
        final boxes = <String, Rect>{
          for (final key in toolbar)
            if (find.byKey(ValueKey(key)).hitTestable().evaluate().isNotEmpty)
              key: tester.getRect(find.byKey(ValueKey(key))),
        };
        if (!boxes.containsKey('composer-stop')) failed.add('$at: no Stop');
        final names = boxes.keys.toList();
        for (var i = 0; i < names.length; i++) {
          final a = boxes[names[i]]!;
          if (a.left < 0 || a.right > width) failed.add('$at: ${names[i]} off screen');
          for (var j = i + 1; j < names.length; j++) {
            final over = a.intersect(boxes[names[j]]!);
            if (over.width > 0.5 && over.height > 0.5) {
              failed.add('$at: ${names[i]} over ${names[j]}');
            }
          }
        }
      }
    }
    expect(failed, isEmpty);
    // The clock and the store's timers are let go.
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 30));
  });
}
