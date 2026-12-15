// The agent's notebook's widgets (the device's side: notebook_device_test.dart) - `LearnedSkills` (never a lesson's instructions) and
// `MemoryCard` (Undo once, "Undone") drawn as a tool card in the answer - at 320 px with the
// tap-target, label and contrast guidelines.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

Future<void> guidelines(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

Future<void> pump(WidgetTester tester, Widget child) async {
  tester.view.physicalSize = const Size(320, 900) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: child)),
    ),
  );
  await tester.pump();
}

void main() {
  test('lessonsOf: the agent\'s own lessons only, never their instructions', () {
    final lessons = lessonsOf([
      Skill(name: 'host', description: 'h', content: 'Host way.'),
      Skill(
        name: 'mine',
        description: 'm',
        content: 'My way.',
        origin: const SkillOrigin(at: 1, revision: 3, sources: ['https://a.example/x']),
      ),
    ]);
    expect(lessons, [
      {
        'name': 'mine',
        'description': 'm',
        'revision': 3,
        'chars': 7,
        'sources': ['https://a.example/x'],
      },
    ]);
  });

  testWidgets('the notebook: lessons without their instructions, Forget by name', (tester) async {
    final forgot = <String>[];
    await pump(
      tester,
      LearnedSkills(
        lessons: const [
          LessonView({
            'name': 'retry-on-429',
            'description': 'When the API answers **429**.',
            'revision': 2,
            'chars': 46,
            'sources': ['https://docs.example/limits'],
          }),
        ],
        onForget: (name) async => forgot.add(name),
      ),
    );
    expect(find.text('Notebook'), findsOneWidget);
    expect(find.text('retry-on-429'), findsOneWidget);
    expect(find.text('revision 2'), findsOneWidget);
    expect(find.text('When the API answers **429**.'), findsOneWidget);
    expect(find.text('from https://docs.example/limits'), findsOneWidget);
    await guidelines(tester);
    await tester.tap(find.byTooltip('Forget: retry-on-429'));
    await tester.pump();
    expect(forgot, ['retry-on-429']);
    await pump(tester, const LearnedSkills(lessons: []));
    expect(find.text('The assistant has not written any lessons down yet.'), findsOneWidget);
  });

  testWidgets('a memory card: the fact as text, Undo once, then Undone', (tester) async {
    var undos = 0;
    final done = <bool>[false];
    await pump(
      tester,
      StatefulBuilder(
        builder: (context, set) => MemoryCard(
          kind: MemoryKind.saved,
          text: 'Prefers <b>tea</b>',
          undone: done.first,
          onUndo: () async {
            undos += 1;
            await Future<void>.delayed(const Duration(milliseconds: 50));
            set(() => done[0] = true);
            return null;
          },
        ),
      ),
    );
    expect(find.text('Remembered'), findsOneWidget);
    expect(find.text('Prefers <b>tea</b>'), findsOneWidget);
    await guidelines(tester);
    await tester.tap(find.text('Undo'));
    await tester.tap(find.text('Undo'));
    await tester.pump(const Duration(milliseconds: 100));
    expect(undos, 1);
    expect(find.text('Undone'), findsOneWidget);
    expect(find.text('Undo'), findsNothing);
  });

  testWidgets('the host\'s tool card in the answer; the "learned:" line', (tester) async {
    final c = FakeController()..events(conversation());
    final cards = <String>[];
    tester.view.physicalSize = const Size(390, 900) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(
            controller: c,
            toolCardBuilder: (context, call, message) {
              cards.add(call.name);
              return call.name == 'lookup_order'
                  ? const MemoryCard(kind: MemoryKind.updated, text: 'Order 42 is the latest')
                  : null;
            },
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('Memory updated'), findsOneWidget);
    expect(find.text('Order 42 is the latest'), findsOneWidget);
    expect(cards, contains('lookup_order'));
    c.dispose();
  });
}
