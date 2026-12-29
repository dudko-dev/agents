// Rows of the chat: a subagent's activity in the chat's language and without Markdown marks, and
// the saved chat in view told apart from the one under the pointer.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/fake_controller.dart';

const _step = {'id': 's1', 'description': 'Find the **price**', 'expectedOutcome': 'x'};

Map<String, Object?> _start(String id, {String task = 'Count'}) => {
  'type': 'subagent.start',
  'id': id,
  'name': 'worker-$id',
  'task': task,
  'parentId': 'run-1',
  'depth': 1,
};

Map<String, Object?> _inner(String id, Map<String, Object?> e) => {
  'type': 'subagent.event',
  'id': id,
  'name': 'worker-$id',
  'event': e,
};

final events = <Map<String, Object?>>[
  {'type': 'run.start', 'goal': 'Research.', 'runId': 'run-1'},
  _start('new'),
  _start('step'),
  _inner('step', {'type': 'step.start', 'step': _step, 'index': 1, 'total': 5}),
  _start('writing'),
  _inner('writing', {'type': 'final.text-delta', 'delta': 'Bold'}),
  _start('done', task: 'Look up **order** `42`'),
  {
    'type': 'subagent.complete',
    'id': 'done',
    'name': 'worker-done',
    'text': '## Result\n**Price:** 12. See `order_42` and [the link](https://example.com).',
    'usage': {'inputTokens': 1, 'outputTokens': 1, 'totalTokens': 2},
  },
];

void main() {
  test('plainText: Markdown as the words it reads as (the web\'s rules)', () {
    expect(plainText('## Title\n**bold** and *it* _too_ ~~gone~~'), 'Title\nbold and it too gone');
    expect(plainText('see [the page](https://a.example/x_(y)) ![pic](a.png)'), 'see the page pic');
    expect(plainText('> quoted\n- one\n* two'), 'quoted\n• one\n• two');
    expect(
      plainText('`a_*b*_` stays, snake_case_name stays, 2*3*4 stays'),
      'a_*b*_ stays, '
      'snake_case_name stays, 2*3*4 stays',
    );
    expect(plainText('cut off **bol'), 'cut off bol');
  });

  testWidgets('a subagent says what it does in the chat\'s language, as plain text', (
    tester,
  ) async {
    final c = FakeController()..events(events);
    addTearDown(c.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentLabelsScope(
            labels: AgentLabels.forLocale('ru'),
            child: SingleChildScrollView(
              child: SubagentTree(subagents: AgentUiState(c.value.json).subagents),
            ),
          ),
        ),
      ),
    );
    expect(find.text('запускается'), findsOneWidget);
    expect(find.text('шаг 1/5: Find the price'), findsOneWidget);
    expect(find.text('пишет ответ…'), findsOneWidget);
    expect(find.textContaining('starting'), findsNothing);
    expect(find.textContaining('writing'), findsOneWidget, reason: 'only the worker\'s name');
    expect(find.text('Result Price: 12. See order_42 and the link.'), findsOneWidget);
    expect(find.text('Look up order 42'), findsOneWidget);
    expect(find.textContaining('**'), findsNothing);
  });

  testWidgets('the saved chat in view and the one under the pointer look different', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final semantics = tester.ensureSemantics();
    var at = 1700000000000;
    final chats = <ChatRecord>[];
    await tester.runAsync(() async {
      final db = await databaseFactoryMemory.openDatabase('rows');
      final store = ChatStore(db);
      for (final title in ['In view', 'Another', 'Third']) {
        await store.save('chat-$title', [
          {'id': 'u', 'role': 'user', 'content': title},
        ], now: () => at += 100000);
      }
      chats.addAll(await store.list());
    });
    for (final brightness in Brightness.values) {
      tester.platformDispatcher.platformBrightnessTestValue = brightness;
      addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              width: 260,
              // On the panel's own colour, as in the chat.
              child: Builder(
                builder: (context) => ColoredBox(
                  color: AgentChatTheme.of(context).subtle,
                  child: ChatHistoryList(
                    chats: chats,
                    activeId: 'chat-In view',
                    onSelect: (_) {},
                    onNew: () {},
                    onDelete: (_) {},
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer(location: const Offset(800, 500));
      addTearDown(mouse.removePointer);
      BoxDecoration fill(String title) =>
          tester
                  .widget<Container>(
                    find
                        .ancestor(of: find.text(title), matching: find.byType(Container))
                        .evaluate()
                        .map((e) => find.byWidget(e.widget))
                        .firstWhere((f) => tester.widget<Container>(f).decoration is BoxDecoration),
                  )
                  .decoration!
              as BoxDecoration;
      final titleAt = tester.getTopLeft(find.text('Another'));
      await mouse.moveTo(tester.getCenter(find.text('Another')));
      await tester.pump();
      final active = fill('In view');
      final hovered = fill('Another');
      expect(active.color, isNot(hovered.color), reason: brightness.name);
      expect(active.border, isNot(hovered.border), reason: brightness.name);
      // The outline takes room in both: nothing moves as a row becomes the one in view.
      expect(tester.getTopLeft(find.text('Another')), titleAt);
      expect(tester.getTopLeft(find.text('In view')).dx, titleAt.dx);
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      await mouse.removePointer();
    }
    semantics.dispose();
  });
}
