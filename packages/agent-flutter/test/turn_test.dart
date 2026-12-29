// A screen turned, or a window resized across the narrow width: what was typed, attached,
// scrolled, searched and opened stays where it was.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' show databaseFactoryMemory;

import 'helpers/fake_controller.dart';

const wide = Size(844, 600);
const narrow = Size(390, 720);

/// The events of a run that drew a graph of agents.
List<Json> graphRun() {
  final file = File('../agent-protocol/conformance/reducer-traces/orchestrator-review-loop.json');
  final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
  return [for (final e in trace['events'] as List) (e as Map).cast<String, Object?>()];
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 200));
  }
}

Future<void> turn(WidgetTester tester, Size size) async {
  tester.view.physicalSize = size;
  await settle(tester);
}

Future<void> tap(WidgetTester tester, String key) async {
  await tester.tap(find.byKey(ValueKey(key)));
  await settle(tester);
}

String textOf(WidgetTester tester, String key) =>
    tester.widget<TextField>(find.byKey(ValueKey(key))).controller!.text;

ScrollPosition transcript(WidgetTester tester) => tester
    .state<ScrollableState>(
      find.descendant(of: find.byType(MessageList), matching: find.byType(Scrollable)).first,
    )
    .position;

void main() {
  testWidgets('turned across the narrow width and back, nothing is lost', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = wide;
    addTearDown(tester.view.reset);
    final controller = FakeController();
    addTearDown(controller.dispose);
    late ChatStore store;
    final vfs = VirtualFileSystem();
    await tester.runAsync(() async {
      store = ChatStore(await databaseFactoryMemory.openDatabase('turn'));
      await store.save('chat-a', [
        {'id': 'u', 'role': 'user', 'content': 'A saved chat about zebras'},
      ]);
      await vfs.write('/notes/a.md', '# A note');
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: controller, history: store, files: vfs),
        ),
      ),
    );
    await settle(tester);
    controller.loaded(
      LoadAction([
        for (var i = 0; i < 40; i++)
          {'id': 'm$i', 'role': i.isEven ? 'user' : 'assistant', 'content': 'Message number $i'},
      ]),
    );
    await settle(tester);

    await tester.enterText(find.byKey(const ValueKey('composer-input')), 'half a question');
    await tester.runAsync(
      () => tester.state<AgentComposerState>(find.byType(AgentComposer)).addFiles([
        PickedFile(
          name: 'stock.csv',
          mediaType: 'text/csv',
          bytes: utf8.encode('name,left\nbolts,4'),
        ),
      ]),
    );
    await settle(tester);
    expect(find.byType(ChatFileChip), findsOneWidget, reason: 'attached');
    final scrolled = transcript(tester);
    scrolled.jumpTo(scrolled.maxScrollExtent / 2);
    await tester.pump();
    await tap(tester, 'files-open');
    await tap(tester, 'files-row-/notes/a.md');
    final preview = find.byKey(const ValueKey('files-preview-/notes/a.md'));
    expect(preview, findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('chat-search')), 'zebra');
    await settle(tester);

    void kept(String when) {
      expect(textOf(tester, 'composer-input'), 'half a question', reason: when);
      expect(find.byType(ChatFileChip), findsOneWidget, reason: when);
      expect(transcript(tester), same(scrolled), reason: when);
      expect(scrolled.pixels, greaterThan(0), reason: when);
      expect(scrolled.extentAfter, greaterThan(100), reason: when);
    }

    // The history has the keyboard: it stays in view over the narrow chat.
    await turn(tester, narrow);
    kept('narrow');
    expect(textOf(tester, 'chat-search'), 'zebra');
    expect(find.byKey(const ValueKey('panel-scrim')), findsOneWidget);
    // Closed, the files are under it, still open at the same file.
    await tap(tester, 'panel-close');
    await turn(tester, wide);
    kept('wide again');
    await tap(tester, 'files-open');
    await turn(tester, narrow);
    await turn(tester, wide);
    expect(preview, findsNothing);
    await tap(tester, 'files-open');
    expect(find.byKey(const ValueKey('files-row-/notes/a.md')), findsOneWidget);

    // A preview open over the narrow chat is there beside the wide one, and back.
    await tap(tester, 'files-row-/notes/a.md');
    await turn(tester, narrow);
    kept('files over the chat');
    expect(preview, findsOneWidget);
    await turn(tester, wide);
    expect(preview, findsOneWidget);
    expect(find.byKey(const ValueKey('panel-scrim')), findsNothing);
    kept('files beside');
  });

  testWidgets('a search typed in a panel is there after the screen turns twice', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = wide;
    addTearDown(tester.view.reset);
    final controller = FakeController();
    addTearDown(controller.dispose);
    late ChatStore store;
    await tester.runAsync(() async {
      store = ChatStore(await databaseFactoryMemory.openDatabase('turn-search'));
      await store.save('chat-a', [
        {'id': 'u', 'role': 'user', 'content': 'A saved chat about zebras'},
      ]);
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AgentChat(controller: controller, history: store),
        ),
      ),
    );
    await settle(tester);
    final list = tester.element(find.byType(ChatHistoryList));
    await tester.enterText(find.byKey(const ValueKey('chat-search')), 'zebra');
    FocusManager.instance.primaryFocus?.unfocus();
    await settle(tester);
    // Nothing of it has the keyboard: the narrow chat hides the list, and keeps it.
    await turn(tester, narrow);
    expect(find.byType(ChatHistoryList), findsNothing);
    await turn(tester, wide);
    expect(tester.element(find.byType(ChatHistoryList)), same(list));
    expect(textOf(tester, 'chat-search'), 'zebra');
  });

  testWidgets('the graph sheet keeps the chat\'s box and what is open in it', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = narrow;
    addTearDown(tester.view.reset);
    final controller = FakeController();
    addTearDown(controller.dispose);
    controller.events(graphRun());
    await tester.pumpWidget(
      MaterialApp(
        // An app's own bar over the chat: the sheet covers the chat, not the screen.
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.only(top: 40),
            child: AgentChat(controller: controller),
          ),
        ),
      ),
    );
    await settle(tester);
    final sheet = find.byType(GraphSheet);
    Rect chat() => tester.getRect(find.byType(AgentChat));

    await tester.ensureVisible(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.pump();
    await tester.pump();
    expect(tester.getRect(sheet), chat(), reason: 'as it opens');
    await settle(tester);
    await tester.tap(find.byKey(const ValueKey('graph-node-draft')));
    await settle(tester);
    final visit = find.byWidgetPredicate((w) => w is GraphVisitsPanel);
    expect(visit, findsOneWidget);
    final canvas = tester.element(find.byType(GraphCanvas));

    for (final size in [wide, const Size(1400, 900), narrow]) {
      tester.view.physicalSize = size;
      // The frame that lays the chat out, and the one that follows it.
      await tester.pump();
      await tester.pump();
      expect(tester.getRect(sheet), chat(), reason: '$size');
      await settle(tester);
      expect(visit, findsOneWidget, reason: '$size');
      expect(tester.element(find.byType(GraphCanvas)), same(canvas), reason: '$size');
      expect(tester.takeException(), isNull, reason: '$size');
    }
  });
}
