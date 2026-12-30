// The side panels of the chat: their widths (the handle, its keys, a double click, right to
// left, a window that shrinks), the chat's column never squeezed, and nothing jumping - the
// geometry is read frame by frame.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' show databaseFactoryMemory;

import 'helpers/fake_controller.dart';

const frame = Duration(milliseconds: 16);

final historyHandle = find.byKey(const ValueKey('resize-history'));
final filesHandle = find.byKey(const ValueKey('resize-files'));

double historyWidth(WidgetTester tester) => tester.getSize(find.byType(ChatHistoryList)).width;
double filesWidth(WidgetTester tester) => tester.getSize(find.byType(FilesPanel)).width;

/// What the chat's own column has: the window less the panels and their lines.
double column(WidgetTester tester) =>
    tester.view.physicalSize.width -
    (find.byType(ChatHistoryList).evaluate().isEmpty ? 0 : historyWidth(tester) + 1) -
    (find.byType(FilesPanel).evaluate().isEmpty ? 0 : filesWidth(tester) + 1);

/// The chat with both panels open, in a window of [size] (logical pixels).
Future<FakeController> pumpBoth(
  WidgetTester tester, {
  Size size = const Size(1280, 800),
  TextDirection direction = TextDirection.ltr,
  bool resizableHistory = true,
  bool resizableFiles = true,
  double? history,
  double? files,
  ValueChanged<double?>? onHistory,
  ValueChanged<double?>? onFiles,
  AgentMotion motion = AgentMotion.auto,
  bool coarse = false,
  Map<String, String> tokens = const {},
  FakeViewPadding notch = FakeViewPadding.zero,
  Widget? headerEnd,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  tester.view.padding = notch;
  tester.view.viewPadding = notch;
  addTearDown(tester.view.reset);
  final controller = FakeController();
  addTearDown(controller.dispose);
  late ChatStore store;
  final vfs = VirtualFileSystem();
  await tester.runAsync(() async {
    final db = await databaseFactoryMemory.openDatabase('panels-${DateTime.now().microsecond}');
    store = ChatStore(db);
    await store.save('chat-a', [
      {'id': 'u', 'role': 'user', 'content': 'A saved chat with a rather long title'},
    ]);
    await vfs.write('/notes/a.md', '# A');
  });
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Directionality(
          textDirection: direction,
          child: SafeArea(
            child: AgentChat(
              controller: controller,
              history: store,
              files: vfs,
              defaultHistoryOpen: true,
              defaultFilesOpen: true,
              resizableHistory: resizableHistory,
              resizableFiles: resizableFiles,
              historyWidth: history,
              filesWidth: files,
              onHistoryWidthChange: onHistory,
              onFilesWidthChange: onFiles,
              motion: motion,
              coarsePointer: coarse,
              tokens: tokens,
              headerEnd: headerEnd,
            ),
          ),
        ),
      ),
    ),
  );
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 100));
  }
  return controller;
}

/// Every frame's value of [read] over the next [frames].
Future<List<double>> sample(WidgetTester tester, double Function() read, {int frames = 20}) async {
  final out = [read()];
  for (var i = 0; i < frames; i++) {
    await tester.pump(frame);
    out.add(read());
  }
  return out;
}

/// No frame takes more than [share] of the whole way, and the way is monotonous.
void expectSmooth(List<double> values, {double share = 0.4, String? reason}) {
  final whole = (values.last - values.first).abs();
  expect(whole, greaterThan(8), reason: 'something moved: $values');
  final sign = (values.last - values.first).sign;
  for (var i = 1; i < values.length; i++) {
    final step = values[i] - values[i - 1];
    expect(step.abs(), lessThanOrEqualTo(whole * share), reason: '${reason ?? ''} $values');
    expect(step * sign, greaterThanOrEqualTo(-0.5), reason: '${reason ?? ''} $values');
  }
}

Future<void> doubleTap(WidgetTester tester, Finder at) async {
  final where = tester.getCenter(at);
  await tester.tapAt(where);
  await tester.pump(const Duration(milliseconds: 60));
  await tester.tapAt(where);
  await tester.pump();
}

void main() {
  testWidgets('both panels open at 900 px: the chat keeps a column to read and type in', (
    tester,
  ) async {
    await pumpBoth(tester, size: const Size(900, 700));
    expect(tester.takeException(), isNull);
    expect(column(tester), greaterThanOrEqualTo(359.5));
    final composer = tester.getSize(find.byKey(const ValueKey('composer-input'))).width;
    expect(composer, greaterThan(200));
  });

  testWidgets('a drag: the edge is where the pointer is at every frame, the chat keeps its '
      'room, the host is told once', (tester) async {
    final told = <double?>[];
    await pumpBoth(tester, onHistory: told.add);
    final start = historyWidth(tester);
    final gesture = await tester.startGesture(
      tester.getCenter(historyHandle),
      kind: PointerDeviceKind.mouse,
    );
    await tester.pump();
    var x = 0.0;
    for (final dx in [10.0, 7.0, 25.0, -12.0, 40.0]) {
      x += dx;
      await gesture.moveBy(Offset(dx, 0));
      await tester.pump();
      expect(historyWidth(tester), moreOrLessEquals(start + x, epsilon: 0.01));
    }
    // Far past the largest width: it gives a little and no further.
    await gesture.moveBy(const Offset(600, 0));
    await tester.pump();
    expect(historyWidth(tester), inInclusiveRange(480, 488.5));
    await gesture.up();
    final back = await sample(tester, () => historyWidth(tester));
    expect(back.last, 480);
    expect(told, [480]);
    // And under the smallest.
    final again = await tester.startGesture(
      tester.getCenter(historyHandle),
      kind: PointerDeviceKind.mouse,
    );
    await again.moveBy(const Offset(-900, 0));
    await tester.pump();
    expect(historyWidth(tester), inInclusiveRange(191.5, 200));
    await again.up();
    await sample(tester, () => historyWidth(tester));
    expect(historyWidth(tester), 200);
    expect(told, [480, 200]);
  });

  testWidgets('the files panel drags from its own inner edge, and never takes the chat', (
    tester,
  ) async {
    final told = <double?>[];
    await pumpBoth(tester, size: const Size(1000, 700), onFiles: told.add);
    final start = filesWidth(tester);
    final gesture = await tester.startGesture(
      tester.getCenter(filesHandle),
      kind: PointerDeviceKind.mouse,
    );
    await gesture.moveBy(const Offset(-20, 0));
    await tester.pump();
    expect(filesWidth(tester), moreOrLessEquals(start + 20, epsilon: 0.01));
    await gesture.moveBy(const Offset(-600, 0));
    await tester.pump();
    // The chat keeps its column: the files get what the chats' panel leaves.
    expect(column(tester), greaterThanOrEqualTo(351));
    await gesture.up();
    await sample(tester, () => filesWidth(tester));
    expect(column(tester), greaterThanOrEqualTo(359.5));
    expect(told.single, 1000 - 360 - 2 - historyWidth(tester));
  });

  testWidgets('a double click puts the default back, moving there frame by frame', (tester) async {
    final told = <double?>[];
    await pumpBoth(tester, history: 440, onHistory: told.add);
    expect(historyWidth(tester), 440);
    await doubleTap(tester, historyHandle);
    final widths = await sample(tester, () => historyWidth(tester));
    expect(widths.last, 240);
    expect(told, [null]);
    expectSmooth(widths, reason: 'reset');
  });

  testWidgets('keys: arrows step it, Home and End go to the bounds; a screen reader has a '
      'slider', (tester) async {
    final semantics = tester.ensureSemantics();
    final told = <double?>[];
    await pumpBoth(tester, onHistory: told.add, onFiles: told.add);
    Future<void> focus(Finder handle) async {
      final node = Focus.of(
        tester.element(find.descendant(of: handle, matching: find.byType(MouseRegion)).first),
      );
      node.requestFocus();
      await tester.pump();
    }

    await focus(historyHandle);
    final history = historyWidth(tester);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await sample(tester, () => historyWidth(tester));
    expect(historyWidth(tester), history + 16);
    await tester.sendKeyEvent(LogicalKeyboardKey.home);
    await sample(tester, () => historyWidth(tester));
    expect(historyWidth(tester), 200);
    await tester.sendKeyEvent(LogicalKeyboardKey.end);
    await sample(tester, () => historyWidth(tester));
    expect(historyWidth(tester), 480);
    await focus(filesHandle);
    final files = filesWidth(tester);
    // The files are on the other side: the edge goes left to widen them.
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
    await sample(tester, () => filesWidth(tester));
    expect(filesWidth(tester), files + 16);
    final node = tester.getSemantics(find.bySemanticsLabel('Resize the chats panel'));
    expect(node, isSemantics(label: 'Resize the chats panel', isSlider: true, value: '480 px'));
    expect(find.bySemanticsLabel('Resize the files panel'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('right to left: the panels and their handles change sides', (tester) async {
    await pumpBoth(tester, direction: TextDirection.rtl);
    // The saved chats are on the right, their handle on their left edge.
    final list = tester.getRect(find.byType(ChatHistoryList));
    expect(list.right, 1280);
    expect(tester.getCenter(historyHandle).dx, closeTo(list.left, 20));
    final start = historyWidth(tester);
    final gesture = await tester.startGesture(
      tester.getCenter(historyHandle),
      kind: PointerDeviceKind.mouse,
    );
    await gesture.moveBy(const Offset(-30, 0));
    await tester.pump();
    expect(historyWidth(tester), moreOrLessEquals(start + 30, epsilon: 0.01));
    await gesture.up();
    final files = tester.getRect(find.byType(FilesPanel));
    expect(files.left, 0);
    expect(tester.getCenter(filesHandle).dx, closeTo(files.right, 20));
    expect(tester.takeException(), isNull);
  });

  testWidgets('a host turns each handle off on its own; a narrow chat has none', (tester) async {
    await pumpBoth(tester, resizableHistory: false);
    expect(historyHandle, findsNothing);
    expect(filesHandle, findsOneWidget);
    await pumpBoth(tester, resizableFiles: false);
    expect(historyHandle, findsOneWidget);
    expect(filesHandle, findsNothing);
    await pumpBoth(tester, size: const Size(390, 800));
    expect(historyHandle, findsNothing);
    expect(filesHandle, findsNothing);
  });

  testWidgets('under a finger the grip is 40 px wide and drags the panel, not the list', (
    tester,
  ) async {
    await pumpBoth(tester, coarse: true);
    final grip = tester.getRect(filesHandle);
    expect(grip.width, 40);
    expect(grip.height, 64);
    final start = filesWidth(tester);
    await tester.drag(filesHandle, const Offset(-60, 4));
    await sample(tester, () => filesWidth(tester));
    expect(filesWidth(tester), greaterThan(start + 40));
  });

  testWidgets('the narrowest wide chat: both panels at their smallest, the chat still usable', (
    tester,
  ) async {
    await pumpBoth(tester, size: const Size(760, 800));
    expect(historyWidth(tester), 200);
    expect(filesWidth(tester), 240);
    expect(column(tester), 318);
    expect(tester.takeException(), isNull);
  });

  // A phone on its side, its notch kept clear of by the app around the chat (a `SafeArea`): the
  // column between the panels keeps clear of nothing twice, and its header holds its buttons.
  testWidgets('both panels on a phone on its side with a notch: the header holds its buttons', (
    tester,
  ) async {
    const gear = SizedBox(key: ValueKey('gear'), width: 44, height: 44);
    await pumpBoth(
      tester,
      size: const Size(932, 430),
      coarse: true,
      notch: const FakeViewPadding(left: 59, right: 59, bottom: 21),
      headerEnd: gear,
    );
    final header = tester.getRect(find.byKey(const ValueKey('chat-header')));
    final history = tester.getRect(find.byType(ChatHistoryList));
    final files = tester.getRect(find.byType(FilesPanel));
    expect(history.left, 59);
    expect(files.right, 932 - 59);
    // The header has the whole column between the panels.
    expect(header.left - history.right, lessThanOrEqualTo(24));
    expect(files.left - header.right, lessThanOrEqualTo(24));
    final end = tester.getRect(find.byKey(const ValueKey('gear')));
    expect(end.width, 44);
    expect(end.right, lessThanOrEqualTo(header.right + 0.5));
    expect(tester.takeException(), isNull);
  });

  testWidgets('the bounds are the theme\'s tokens', (tester) async {
    await pumpBoth(
      tester,
      tokens: const {'--awr-sidebar-max-width': '320px', '--awr-files-min-width': '280px'},
    );
    await tester.drag(historyHandle, const Offset(500, 0), kind: PointerDeviceKind.mouse);
    await tester.pumpAndSettle();
    expect(historyWidth(tester), 320);
    await tester.drag(filesHandle, const Offset(500, 0), kind: PointerDeviceKind.mouse);
    await tester.pumpAndSettle();
    expect(filesWidth(tester), 280);
  });

  testWidgets('a window that shrinks: the panels give way softly, the chat stays usable', (
    tester,
  ) async {
    await pumpBoth(tester, size: const Size(1400, 800), history: 400, files: 500);
    expect(historyWidth(tester), 400);
    expect(filesWidth(tester), 500);
    tester.view.physicalSize = const Size(1000, 800);
    await tester.pump();
    final columns = <double>[];
    final widths = await sample(tester, () {
      columns.add(column(tester));
      return filesWidth(tester);
    });
    expect(
      columns.reduce((a, b) => a < b ? a : b),
      greaterThanOrEqualTo(299.5),
      reason: '$columns',
    );
    expect(column(tester), greaterThanOrEqualTo(359.5));
    expect(widths.last, lessThan(500));
    // Back to a wide window: the person's widths again.
    tester.view.physicalSize = const Size(1400, 800);
    await tester.pump();
    final wider = await sample(tester, () => filesWidth(tester));
    expect(wider.last, 500);
    expectSmooth(wider, reason: 'growing back');
    expect(tester.takeException(), isNull);
  });

  testWidgets('a panel opened later comes in from its side, one that was open does not', (
    tester,
  ) async {
    await pumpBoth(tester);
    double left() => tester.getTopLeft(find.byType(FilesPanel)).dx;
    final there = left();
    await tester.tap(find.byKey(const ValueKey('files-open')));
    await tester.pump();
    expect(find.byType(FilesPanel), findsNothing);
    await tester.tap(find.byKey(const ValueKey('files-open')));
    await tester.pump();
    final xs = await sample(tester, left);
    expect(xs.first, moreOrLessEquals(there + 16, epsilon: 0.5));
    expect(xs.last, there);
    expectSmooth(xs, reason: 'entrance');
  });

  for (final (name, motion, reduce) in [
    ('the system asks for less motion', AgentMotion.auto, true),
    ('motion: none', AgentMotion.none, false),
  ]) {
    testWidgets('$name: a reset is at its width in the next frame', (tester) async {
      tester.platformDispatcher.accessibilityFeaturesTestValue = FakeAccessibilityFeatures(
        disableAnimations: reduce,
      );
      addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
      await pumpBoth(tester, history: 440, motion: motion);
      await doubleTap(tester, historyHandle);
      expect(historyWidth(tester), 240);
    });
  }
}
