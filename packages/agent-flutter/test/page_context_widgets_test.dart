// The composer's "Sharing: …" chip as a person uses it (agent-web-react's `.awr-pagectx`): drawn
// only while something would be shared, opened to exactly those entries, "Don't share with this
// message" honoured for that one message only - at 320 and 390 px with the guidelines.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/web_targets.dart';

Future<void> pumpChat(WidgetTester tester, Widget chat, {double width = 390}) async {
  tester.view.physicalSize = Size(width, 844) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

Finder get input => find.byKey(const ValueKey('composer-input'));
Finder get chip => find.byKey(const ValueKey('page-context-chip'));

Future<void> send(WidgetTester tester, String text) async {
  await tester.enterText(input, text);
  await tester.pump();
  await tester.sendKeyEvent(LogicalKeyboardKey.enter);
  await tester.pumpAndSettle();
}

PageContextOptions screen(String name) => PageContextOptions(extra: () => {'screen': name, 'n': 2});

void main() {
  testWidgets('guard: nothing shared, no chip; a host that hides it, no chip', (tester) async {
    await pumpChat(tester, AgentChat(controller: FakeController()));
    expect(chip, findsNothing);
    await pumpChat(
      tester,
      AgentChat(
        controller: FakeController(pageContextOptions: screen('Orders')),
        showPageContext: false,
      ),
    );
    expect(chip, findsNothing);
  });

  for (final width in [320.0, 390.0]) {
    testWidgets('the chip names the keys and opens to the entries ($width px)', (tester) async {
      await pumpChat(
        tester,
        AgentChat(controller: FakeController(pageContextOptions: screen('Orders'))),
        width: width,
      );
      expect(find.text('Sharing: screen, n'), findsOneWidget);
      await tester.tap(chip);
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('page-context-details')), findsOneWidget);
      expect(find.text('Orders'), findsOneWidget);
      expect(find.text('Don’t share with this message'), findsOneWidget);
      await expectLater(tester, meetsGuideline(webTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(textContrastGuideline));
    });
  }

  testWidgets('guard: "Don\'t share" sends none with THIS message only', (tester) async {
    final c = FakeController(pageContextOptions: screen('Orders'));
    await pumpChat(tester, AgentChat(controller: c));
    await tester.tap(chip);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('page-context-off')));
    await tester.pumpAndSettle();
    expect(find.text('Not shared with this message'), findsOneWidget);
    await send(tester, 'first');
    expect(c.calls, contains('run:first'));
    expect(c.lastContext, isEmpty, reason: 'an empty context: the controller shares none');
    expect(find.text('Sharing: screen, n'), findsOneWidget, reason: 'the next one shares again');
    expect(find.byKey(const ValueKey('page-context-details')), findsNothing);
    await send(tester, 'second');
    expect(c.lastContext, isNull, reason: 'the controller reads its own');
  });

  testWidgets('guard: a message into a running turn honours the switch too', (tester) async {
    final c = FakeController(status: 'running', pageContextOptions: screen('Orders'));
    await pumpChat(tester, AgentChat(controller: c));
    await tester.tap(chip);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('page-context-off')));
    await tester.pump();
    await send(tester, 'also');
    expect(c.calls, contains('send:also'));
    expect(c.lastContext, isEmpty);
    expect(find.text('Sharing: screen, n'), findsOneWidget);
  });

  testWidgets("the chat's own options win over the controller's and are read at the send", (
    tester,
  ) async {
    var name = 'Inbox';
    final c = FakeController(pageContextOptions: screen('Ignored'));
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        pageContext: PageContextOptions(extra: () => {'screen': name}),
      ),
    );
    expect(find.text('Sharing: screen'), findsOneWidget);
    name = 'Settings';
    await send(tester, 'go');
    expect(c.lastContext, {'screen': 'Settings'});
  });
}
