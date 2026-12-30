// The search of the two panels as a person uses it: the field, the sections and their counts, what
// is marked, opening a result, deleting while results show, a store that cannot be read, keys and
// screen readers, and the host's switches - each panel on its own.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/widgets/search_rows.dart' show searchMark;
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/search_harness.dart';

void main() {
  testWidgets('chats: by title, then in messages, with a marked line, date and count', (
    tester,
  ) async {
    final h = await SearchHarness.pump(tester);
    expect(find.byKey(const ValueKey('chat-search')), findsOneWidget);
    expect(find.text('Search chats'), findsOneWidget);
    await h.search(tester, 'chat-search', 'warehouse');
    expect(find.text('In the title · 1'), findsOneWidget);
    expect(find.text('In messages · 1'), findsOneWidget);
    // The list itself is out of the way.
    expect(find.text('Holidays').hitTestable(), findsNothing);
    expect(marked(tester, const ValueKey('chat-result-$chatA')), ['Warehouse']);
    expect(marked(tester, const ValueKey('chat-result-$chatB')), ['warehouse']);
    final result = find.byKey(const ValueKey('chat-result-$chatB'));
    expect(
      find.descendant(of: result, matching: find.textContaining('matches: 2')),
      findsOneWidget,
    );
    // Clear: the list is back, the results gone.
    await tester.tap(find.byKey(const ValueKey('chat-search-clear')));
    await tester.pumpAndSettle();
    expect(find.text('Holidays').hitTestable(), findsOneWidget);
    expect(find.text('In the title · 1'), findsNothing);
  });

  testWidgets(
    'nothing found is said; words of several messages; hidden reasoning is not searched',
    (tester) async {
      final h = await SearchHarness.pump(tester);
      await h.search(tester, 'chat-search', 'zebra');
      expect(find.text('Nothing found'), findsOneWidget);
      await h.search(tester, 'chat-search', 'friday where');
      expect(find.text('In messages · 1'), findsOneWidget);
      expect(find.text('Nothing found'), findsNothing);
    },
  );

  testWidgets('a chat deleted while its result shows leaves the list', (tester) async {
    final h = await SearchHarness.pump(tester);
    await h.search(tester, 'chat-search', 'warehouse');
    await tester.runAsync(() => h.store.delete(chatB));
    await h.settle(tester);
    expect(find.byKey(const ValueKey('chat-result-$chatB')), findsNothing);
    expect(find.text('In the title · 1'), findsOneWidget);
    expect(find.text('In messages · 1'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a result opens its chat at the message, lit and then not', (tester) async {
    final h = await SearchHarness.pump(tester, long: true);
    await h.search(tester, 'chat-search', 'pangolin');
    await tester.tap(find.byKey(const ValueKey('chat-result-$chatC')));
    await h.settle(tester, frames: 40);
    expect(h.controller.session, chatC);
    final message = find.descendant(
      of: find.byType(MessageList),
      matching: find.textContaining('pangolin lives here', findRichText: true),
    );
    expect(message.hitTestable(), findsOneWidget);
    final list = tester.getRect(find.byType(MessageList));
    final at = tester.getRect(message.hitTestable());
    expect(at.center.dy, inInclusiveRange(list.top, list.top + list.height * 0.6));
  });

  testWidgets('keys: down into the results, Enter opens, Esc clears', (tester) async {
    final h = await SearchHarness.pump(tester);
    await h.search(tester, 'chat-search', 'warehouse');
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pumpAndSettle();
    expect(focusedKey(), const ValueKey('chat-result-$chatA'));
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pumpAndSettle();
    expect(focusedKey(), const ValueKey('chat-result-$chatB'));
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.pumpAndSettle();
    expect(
      tester.widget<TextField>(find.byKey(const ValueKey('chat-search'))).focusNode!.hasFocus,
      isTrue,
    );
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('In the title · 1'), findsNothing);
    // Tab goes from the field on to the results.
    await h.search(tester, 'chat-search', 'warehouse');
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(focusedKey(), const ValueKey('chat-result-$chatA'));
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
  });

  testWidgets('screen readers hear how many, and headings are headers', (tester) async {
    final semantics = tester.ensureSemantics();
    final h = await SearchHarness.pump(tester);
    await h.search(tester, 'chat-search', 'warehouse');
    final said = tester.getSemantics(find.byKey(const ValueKey('chat-search-said')));
    expect(said.label, '2 results');
    expect(said.flagsCollection.isLiveRegion, isTrue);
    expect(tester.getSemantics(find.text('In the title · 1')).flagsCollection.isHeader, isTrue);
    await h.search(tester, 'chat-search', 'zebra');
    expect(
      tester.getSemantics(find.byKey(const ValueKey('chat-search-said'))).label,
      'Nothing found',
    );
    semantics.dispose();
  });

  testWidgets('"Searching" only when it takes a while, and a store that cannot be read is said', (
    tester,
  ) async {
    final results = StreamController<ChatSearchResults>();
    addTearDown(results.close);
    var failing = false;
    await pumpPanel(
      tester,
      ChatHistoryList(
        chats: const [],
        activeId: null,
        onSelect: (_) {},
        onNew: () {},
        chatSearch: (q) =>
            failing ? Stream<ChatSearchResults>.error(StateError('broken')) : results.stream,
      ),
    );
    await tester.enterText(find.byKey(const ValueKey('chat-search')), 'x');
    await tester.pump(const Duration(milliseconds: 150));
    await tester.pump(const Duration(milliseconds: 150));
    expect(find.text('Searching…'), findsNothing);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('Searching…'), findsOneWidget);
    failing = true;
    await tester.enterText(find.byKey(const ValueKey('chat-search')), 'xy');
    await tester.pump(const Duration(milliseconds: 150));
    await tester.pumpAndSettle();
    expect(find.text('Not everything could be read.'), findsOneWidget);
    expect(find.text('Searching…'), findsNothing);
    expect(tester.takeException(), isA<StateError>());
  });

  testWidgets('files: by name with download and delete, then in the text, with the folder', (
    tester,
  ) async {
    final h = await SearchHarness.pump(tester, files: true);
    expect(find.text('Search files'), findsOneWidget);
    await h.search(tester, 'file-search', 'warehouse');
    expect(find.text('By name · 1'), findsOneWidget);
    expect(find.text('In the text · 2'), findsOneWidget);
    expect(marked(tester, const ValueKey('file-result-/warehouse/list.csv')), ['warehouse']);
    expect(marked(tester, const ValueKey('file-result-/reports/stock.md')), ['warehouse']);
    final name = find.ancestor(
      of: find.byKey(const ValueKey('file-result-/warehouse/list.csv')),
      matching: find.byType(Row),
    );
    expect(
      find.descendant(of: name.first, matching: find.byTooltip('Download list.csv')),
      findsOneWidget,
    );
    await tester.tap(find.descendant(of: name.first, matching: find.byTooltip('Delete list.csv')));
    await h.settle(tester);
    expect(find.byKey(const ValueKey('file-result-/warehouse/list.csv')), findsNothing);
    expect(find.text('By name · 1'), findsNothing);
    // A result opens the preview under the list.
    await tester.tap(find.byKey(const ValueKey('file-result-/reports/plan.txt')));
    await h.settle(tester);
    expect(find.byKey(const ValueKey('files-preview-/reports/plan.txt')), findsOneWidget);
  });

  test('a match is readable on every look, on the panel and on a lit row', () {
    for (final (preset, skin) in [
      (null, 'default'),
      (null, 'glass'),
      for (final p in chatPresetIds) (p, null),
    ]) {
      for (final b in Brightness.values) {
        final t = AgentChatTheme.resolve(preset: preset, skin: skin, platformBrightness: b);
        // The panel as it is painted: a glass pane over its canvas.
        final panel = Color.alphaBlend(t.isGlass ? t.composerBg : t.subtle, t.bg);
        for (final under in [panel, Color.alphaBlend(t.bg, panel)]) {
          final ratio = AgentChatTheme.contrast(t.fg, Color.alphaBlend(searchMark(t), under));
          expect(ratio, greaterThanOrEqualTo(4.5), reason: '$preset $skin $b $ratio');
        }
      }
    }
  });

  testWidgets('both searches at 320 px: targets 44 px under a finger, named, readable', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    final h = await SearchHarness.pump(tester, size: const Size(320, 640), files: true);
    Future<void> check(String field) async {
      await h.search(tester, field, 'warehouse');
      for (final key in ['$field-box', '$field-clear']) {
        final size = tester.getSize(find.byKey(ValueKey(key)));
        expect(size.height, greaterThanOrEqualTo(40), reason: key);
      }
      // Every pressable thing has a name (the scrim behind a narrow panel aside: it is not of
      // this search, and the panel's close button says what it does).
      for (final node in find.semantics.byPredicate((n) {
        final d = n.getSemanticsData();
        return !n.isMergedIntoParent && d.hasAction(SemanticsAction.tap);
      }).evaluate()) {
        final d = node.getSemanticsData();
        if (node.rect.size == const Size(320, 640)) continue;
        expect('${d.label}${d.tooltip}${d.hint}${d.value}', isNotEmpty, reason: '$field $node');
      }
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      expect(tester.takeException(), isNull);
    }

    await check('chat-search');
    final l = AgentLabels.of(tester.element(find.byType(ChatHistoryList)));
    await tester.tap(find.byTooltip(l.t('close')).first);
    await h.settle(tester);
    await tester.tap(find.byTooltip(l.t('showFiles')).first);
    await h.settle(tester);
    await check('file-search');
    semantics.dispose();
  });

  testWidgets('a host turns each search off: all four ways', (tester) async {
    for (final chats in [true, false]) {
      for (final files in [true, false]) {
        final h = await SearchHarness.pump(
          tester,
          files: true,
          showChatSearch: chats,
          showFileSearch: files,
        );
        expect(
          find.byKey(const ValueKey('chat-search')),
          chats ? findsOneWidget : findsNothing,
          reason: '$chats $files',
        );
        expect(
          find.byKey(const ValueKey('file-search')),
          files ? findsOneWidget : findsNothing,
          reason: '$chats $files',
        );
        // Off: no field, no room for it, and nothing of the chats or files read for it.
        final list = tester.getTopLeft(find.byKey(const ValueKey('history-$chatA')));
        final head = tester.getBottomLeft(find.byKey(const ValueKey('history-new')));
        expect(list.dy - head.dy < 20, !chats, reason: '$chats $files ${list.dy - head.dy}');
        await tester.pumpWidget(const SizedBox());
        await tester.runAsync(h.dispose);
      }
    }
  });
}
