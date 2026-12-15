// The image viewer, the context meter and the saved chats' list, as a person uses them: a picture
// over the chat with its neighbours (buttons, keys), zoom, download and share; where the tokens
// went, the limit that stopped a run, the last compaction, Compact; the chats with their time,
// switching off while a run goes - at 320 and 390 px with the accessibility guidelines.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

Future<void> pump(WidgetTester tester, Widget child, {Size size = const Size(390, 844)}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: child)),
    ),
  );
  await tester.pump();
}

List<ViewerImage> pictures(int n) => [
  for (var i = 0; i < n; i++)
    ViewerImage(
      bytes: img.encodePng(img.Image(width: 8 + i, height: 6)),
      name: 'p$i.png',
    ),
];

String title(WidgetTester tester) =>
    tester.widget<Text>(find.byKey(const ValueKey('viewer-title'))).data!;

void main() {
  group('the image viewer', () {
    testWidgets('neighbours by buttons and keys, around the ends; zoom; download and share', (
      tester,
    ) async {
      final saved = <String>[];
      final shared = <String>[];
      await pump(
        tester,
        ImageViewer(
          images: pictures(3),
          index: 1,
          onDownload: (i) async => saved.add(i.name),
          onShare: (i) async => shared.add(i.name),
        ),
      );
      expect(title(tester), 'p1.png · 2 of 3');
      await tester.tap(find.byTooltip('Next picture'));
      await tester.pumpAndSettle();
      expect(title(tester), 'p2.png · 3 of 3');
      await tester.tap(find.byTooltip('Next picture'));
      await tester.pumpAndSettle();
      expect(title(tester), 'p0.png · 1 of 3');
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
      await tester.pumpAndSettle();
      expect(title(tester), 'p2.png · 3 of 3');
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
      await tester.pumpAndSettle();
      expect(title(tester), 'p0.png · 1 of 3');
      final viewer = tester.widget<InteractiveViewer>(find.byType(InteractiveViewer).first);
      expect(viewer.transformationController!.value.getMaxScaleOnAxis(), 1);
      await tester.tap(find.byKey(const ValueKey('viewer-zoom')));
      await tester.pump();
      expect(viewer.transformationController!.value.getMaxScaleOnAxis(), 2);
      await tester.tap(find.byKey(const ValueKey('viewer-zoom')));
      await tester.pump();
      expect(viewer.transformationController!.value.getMaxScaleOnAxis(), 1);
      await tester.tap(find.byTooltip('Download p0.png'));
      await tester.tap(find.byTooltip('Share p0.png'));
      expect(saved, ['p0.png']);
      expect(shared, ['p0.png']);
    });

    testWidgets('one picture: no neighbours, no count; Escape closes the dialog', (tester) async {
      await pump(
        tester,
        Builder(
          builder: (context) =>
              ChatButton(label: 'open', onPressed: () => showImageViewer(context, pictures(1))),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(title(tester), 'p0.png');
      expect(find.byTooltip('Next picture'), findsNothing);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('viewer-title')), findsNothing);
    });

    testWidgets('a picture an answer wrote opens in the viewer, with the answer\'s others', (
      tester,
    ) async {
      final vfs = VirtualFileSystem();
      await tester.runAsync(() async {
        for (final p in pictures(2)) {
          await vfs.write('/media/${p.name}', p.bytes, mimeType: 'image/png');
        }
      });
      final c = FakeController()
        ..events([
          {'type': 'run.start', 'goal': 'Draw'},
          for (final n in ['p0.png', 'p1.png'])
            {'type': 'file.written', 'path': '/media/$n', 'mediaType': 'image/png', 'bytes': 9},
          {'type': 'final', 'text': 'Two pictures.'},
          {'type': 'done'},
        ]);
      await pump(tester, AgentChat(controller: c, files: vfs));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pump();
      await tester.runAsync(() async {
        await tester.tap(find.byKey(const ValueKey('file-chip-/media/p1.png')));
        await Future<void>.delayed(const Duration(milliseconds: 30));
      });
      await tester.pumpAndSettle();
      expect(title(tester), 'p1.png · 2 of 2');
    });

    for (final width in [320.0, 390.0]) {
      testWidgets('${width.round()} px: the viewer - a11y', (tester) async {
        await pump(tester, ImageViewer(images: pictures(3)), size: Size(width, 700));
        expect(tester.takeException(), isNull);
        await expectLater(tester, meetsGuideline(webTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      });
    }
  });

  group('the context meter', () {
    testWidgets('the breakdown, the bar, the limit, the last compaction, Compact', (tester) async {
      var compacted = 0;
      await pump(
        tester,
        ContextMeter(
          usage: const UsageView({
            'inputTokens': 12000,
            'outputTokens': 800,
            'totalTokens': 12800,
            'reasoningTokens': 300,
            'cachedInputTokens': 6000,
          }),
          budgetTokens: 16000,
          budget: const {'kind': 'total', 'tokens': 12800, 'cap': 12000},
          compactions: const [
            CompactionView({'scope': 'history', 'beforeTokens': 9000, 'afterTokens': 2000}),
          ],
          onCompact: () => compacted++,
        ),
      );
      expect(find.textContaining('cached 6.0k (50%)'), findsOneWidget);
      expect(find.textContaining('think 300'), findsOneWidget);
      // The bar's own name, as on the web (its `title`).
      expect(find.byTooltip('13k of 16k tokens'), findsOneWidget);
      expect(
        find.text('total token limit reached (12800/12000) - the assistant stopped early.'),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('context-compacted')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('context-compact')));
      expect(compacted, 1);
    });

    testWidgets('nothing spent, compacted or budgeted: nothing drawn', (tester) async {
      await pump(tester, const ContextMeter(usage: UsageView({})));
      expect(find.byKey(const ValueKey('context-breakdown')), findsNothing);
    });

    testWidgets('in the chat: Compact asks the controller, off while a run goes', (tester) async {
      final c = FakeController()
        ..events([
          {'type': 'run.start', 'goal': 'x'},
          {
            'type': 'usage',
            'phase': 'execute',
            'usage': {'inputTokens': 500, 'outputTokens': 20, 'totalTokens': 520},
          },
          {'type': 'final', 'text': 'y'},
          {'type': 'done'},
        ]);
      await pump(tester, AgentChat(controller: c, showContext: 8000));
      await tester.tap(find.byKey(const ValueKey('context-compact')));
      await tester.pump();
      expect(c.calls, contains('compact'));
      c.status('running');
      await tester.pump();
      expect(find.byKey(const ValueKey('context-compact')), findsNothing);
    });
  });

  group('the saved chats', () {
    test('a chat\'s time: the hour today, the date before', () {
      final now = DateTime(2026, 12, 9, 18);
      expect(chatTimeOf(DateTime(2026, 12, 9, 9, 5).millisecondsSinceEpoch, now: now), '09:05');
      expect(
        chatTimeOf(DateTime(2026, 11, 30, 23, 59).millisecondsSinceEpoch, now: now),
        '2026-11-30',
      );
    });

    testWidgets('the list: a heading, the time and messages, the delete named; off while busy', (
      tester,
    ) async {
      final at = DateTime(2026, 1, 2, 3, 4).millisecondsSinceEpoch;
      final rec = ChatRecord(
        id: 'chat-x',
        title: 'Old chat',
        createdAt: at,
        updatedAt: at,
        messages: const [
          {'id': 'm', 'role': 'user', 'content': 'hi', 'pending': false},
        ],
      );
      final picked = <String>[];
      Widget list({required bool disabled}) => SizedBox(
        width: 300,
        height: 400,
        child: ChatHistoryList(
          chats: [rec],
          activeId: 'other',
          onSelect: (c) => picked.add(c.id),
          onNew: () => picked.add('new'),
          onDelete: (c) => picked.add('delete:${c.id}'),
          disabled: disabled,
        ),
      );
      await pump(tester, list(disabled: false));
      expect(find.text('Chats'), findsOneWidget);
      // An earlier day: the date as the platform writes it (the web's `toLocaleDateString`).
      expect(find.text('01/02/2026 · 1 message'), findsOneWidget);
      await tester.tap(find.text('Old chat'));
      await tester.tap(find.byTooltip('Delete the chat: Old chat'));
      await tester.tap(find.byKey(const ValueKey('history-new')));
      expect(picked, ['chat-x', 'delete:chat-x', 'new']);
      await pump(tester, list(disabled: true));
      await tester.tap(find.text('Old chat'));
      await tester.tap(find.byTooltip('Delete the chat: Old chat'));
      await tester.tap(find.byKey(const ValueKey('history-new')));
      expect(picked, hasLength(3));
    });
  });
}
