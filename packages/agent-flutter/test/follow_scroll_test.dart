// The transcript while an answer streams (`FollowScrollController`, the web's `useFollowScroll`):
// at the end it stays at the end IN THE SAME FRAME as each piece (no frame drawn at the old
// position, no jump a frame later, no scroll notification per piece - a jump would also end the
// person's drag), the last line above the composer and the keyboard; a person who moved up is left
// where they read, also when the activity above folds at the end of the run; back at the end it
// follows again; their own message takes the view to the end; a chat opened is shown at its end.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

/// A long answer, a few words at a time (lines, a list, a code block: blocks of every kind).
List<String> answerPieces() {
  final text = StringBuffer();
  for (var i = 1; i <= 14; i++) {
    text.write('Paragraph $i of the answer says something long enough to wrap on a phone. ');
    text.write('It goes on for a while, so that the transcript keeps growing.\n\n');
    if (i == 6) text.write('- one point\n- another point\n\n');
    if (i == 10) text.write('```js\nconst x = 42\nconsole.log(x)\n```\n\n');
  }
  final s = text.toString();
  final pieces = <String>[];
  for (var at = 0; at < s.length; at += 9) {
    pieces.add(s.substring(at, at + 9 > s.length ? s.length : at + 9));
  }
  return pieces;
}

class StreamingChat {
  StreamingChat(this.c, this.notifications);
  final FakeController c;
  final List<ScrollNotification> notifications;
}

Future<StreamingChat> pumpStreamingChat(
  WidgetTester tester, {
  Size size = const Size(390, 844),
  bool second = true,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  final c = FakeController()..events(conversation());
  final notes = <ScrollNotification>[];
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: SafeArea(
          child: NotificationListener<ScrollNotification>(
            onNotification: (n) {
              if (n.metrics.axis == Axis.vertical) notes.add(n);
              return false;
            },
            child: AgentChat(controller: c, title: 'Assistant'),
          ),
        ),
      ),
    ),
  );
  await tester.pump();
  if (second) {
    c.status('running');
    c.events([
      {'type': 'run.start', 'goal': 'Tell me more, at length.'},
    ]);
    await tester.pump();
  }
  return StreamingChat(c, notes);
}

ScrollPosition transcript(WidgetTester tester) {
  final list = find.descendant(of: find.byType(MessageList), matching: find.byType(Scrollable));
  return tester.state<ScrollableState>(list.first).position;
}

double gap(ScrollPosition p) => p.maxScrollExtent - p.pixels;

/// The bottom of the last line of the answer drawn, against the top of the composer.
({double lastLine, double composerTop}) bottoms(WidgetTester tester) {
  final composer = tester.getRect(find.byType(AgentComposer)).top;
  var last = double.negativeInfinity;
  for (final e in find.textContaining('Paragraph').evaluate()) {
    final r = tester.getRect(find.byWidget(e.widget));
    if (r.bottom > last) last = r.bottom;
  }
  return (lastLine: last, composerTop: composer);
}

Future<void> stream(
  WidgetTester tester,
  FakeController c,
  Iterable<String> pieces,
  void Function(int i) each,
) async {
  var i = 0;
  for (final p in pieces) {
    c.events([
      {'type': 'final.text-delta', 'delta': p},
    ]);
    // ONE frame per piece: what is asserted is what that frame drew.
    await tester.pump(const Duration(milliseconds: 16));
    each(i++);
  }
}

void main() {
  testWidgets('at the end: every piece is followed in its own frame, with no scroll per piece', (
    tester,
  ) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    expect(gap(p), lessThan(0.5));
    chat.notifications.clear();
    var grew = 0;
    var last = p.maxScrollExtent;
    await stream(tester, chat.c, answerPieces(), (i) {
      // Drawn at the end in the frame the piece arrived in - never a frame behind.
      expect(gap(p), lessThan(0.5), reason: 'piece $i drawn away from the end');
      if (p.maxScrollExtent > last + 0.5) grew++;
      last = p.maxScrollExtent;
      // The last line is on the screen, above the composer.
      final b = bottoms(tester);
      expect(
        b.lastLine,
        lessThanOrEqualTo(b.composerTop + 0.5),
        reason: 'piece $i under the composer',
      );
    });
    expect(grew, greaterThan(10), reason: 'the answer grew the transcript');
    // Corrected during layout: no jumpTo / animateTo, so no scroll notification at all.
    expect(chat.notifications, isEmpty);
    expect(tester.takeException(), isNull);
    chat.c.dispose();
  });

  testWidgets('a person who moved up stays where they read while the answer streams', (
    tester,
  ) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    final pieces = answerPieces();
    await stream(tester, chat.c, pieces.take(60), (_) {});
    // They move up (a drag down the screen).
    await tester.drag(find.byType(MessageList), const Offset(0, 300));
    await tester.pumpAndSettle();
    final at = p.pixels;
    expect(gap(p), greaterThan(200));
    final word = find.textContaining('Paragraph 2 ');
    expect(word, findsOneWidget);
    final y = tester.getRect(word).top;
    await stream(tester, chat.c, pieces.skip(60).take(80), (i) {
      expect(p.pixels, closeTo(at, 0.5), reason: 'piece $i moved the view');
      expect(tester.getRect(word).top, closeTo(y, 0.5), reason: 'piece $i moved what they read');
    });
    expect(tester.takeException(), isNull);
    chat.c.dispose();
  });

  testWidgets('back at the end, the answer is followed again', (tester) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    final pieces = answerPieces();
    await stream(tester, chat.c, pieces.take(60), (_) {});
    await tester.drag(find.byType(MessageList), const Offset(0, 300));
    await tester.pumpAndSettle();
    expect(gap(p), greaterThan(200));
    // Down to near the end (within 80 px of it).
    await tester.drag(find.byType(MessageList), Offset(0, -(gap(p) - 40)));
    await tester.pumpAndSettle();
    await stream(tester, chat.c, pieces.skip(60).take(30), (i) {
      expect(gap(p), lessThan(0.5), reason: 'piece $i not followed');
    });
    chat.c.dispose();
  });

  testWidgets('the end of the run: the view stays at the end as the activity folds', (
    tester,
  ) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    await stream(tester, chat.c, answerPieces().take(80), (_) {});
    chat.c.events([
      {'type': 'final', 'text': answerPieces().take(80).join()},
    ]);
    chat.c.status('ready');
    await tester.pump();
    expect(gap(p), lessThan(0.5));
    await tester.pumpAndSettle();
    expect(gap(p), lessThan(0.5));
    expect(tester.takeException(), isNull);
    chat.c.dispose();
  });

  testWidgets('reading the answer: the end of the run does not move what they read', (
    tester,
  ) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    await stream(tester, chat.c, answerPieces(), (_) {});
    // Up to the answer's first paragraphs (the activity above them still open).
    final word = find.textContaining('Paragraph 3 ');
    await tester.dragUntilVisible(word, find.byType(MessageList), const Offset(0, 200));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(MessageList), const Offset(0, -20));
    await tester.pumpAndSettle();
    expect(gap(p), greaterThan(200));
    final y = tester.getRect(word).top;
    chat.c.events([
      {'type': 'final', 'text': answerPieces().join()},
    ]);
    chat.c.status('ready');
    await tester.pump();
    expect(tester.getRect(word).top, closeTo(y, 1), reason: 'the folding moved the answer');
    await tester.pumpAndSettle();
    expect(tester.getRect(word).top, closeTo(y, 1));
    chat.c.dispose();
  });

  testWidgets('reading the answer: activity that grows above it does not move what they read', (
    tester,
  ) async {
    final chat = await pumpStreamingChat(tester);
    const step = {'id': 'r1', 'description': 'Read the sources'};
    chat.c.events([
      {
        'type': 'plan.created',
        'plan': {
          'steps': [step],
        },
      },
      {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
    ]);
    await tester.pump();
    final p = transcript(tester);
    await stream(tester, chat.c, answerPieces(), (_) {});
    final word = find.textContaining('Paragraph 3 ');
    await tester.dragUntilVisible(word, find.byType(MessageList), const Offset(0, 200));
    await tester.pump(const Duration(milliseconds: 300));
    expect(gap(p), greaterThan(200));
    final y = tester.getRect(word).top;
    final before = p.maxScrollExtent;
    // The running step calls tools: its rows are added ABOVE the answer's text.
    for (var i = 0; i < 6; i++) {
      chat.c.events([
        {
          'type': 'step.tool-call',
          'step': step,
          'name': 'search_$i',
          'input': {'q': 'query number $i'},
        },
      ]);
      await tester.pump(const Duration(milliseconds: 16));
      expect(tester.getRect(word).top, closeTo(y, 1), reason: 'call $i moved what they read');
    }
    expect(p.maxScrollExtent, greaterThan(before + 20), reason: 'the activity grew');
    chat.c.dispose();
  });

  testWidgets('their own message takes the view to the end, wherever they were', (tester) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    await stream(tester, chat.c, answerPieces().take(80), (_) {});
    await tester.drag(find.byType(MessageList), const Offset(0, 300));
    await tester.pumpAndSettle();
    expect(gap(p), greaterThan(200));
    chat.c.events([
      {'type': 'final', 'text': answerPieces().take(80).join()},
      {'type': 'run.start', 'goal': 'And one more thing.'},
    ]);
    await tester.pump();
    expect(gap(p), lessThan(0.5));
    chat.c.dispose();
  });

  testWidgets('the keyboard: the last line stays above the composer', (tester) async {
    final chat = await pumpStreamingChat(tester);
    final p = transcript(tester);
    await stream(tester, chat.c, answerPieces().take(80), (_) {});
    tester.view.viewInsets = const FakeViewPadding(bottom: 300 * 2);
    addTearDown(tester.view.resetViewInsets);
    await tester.pump();
    expect(gap(p), lessThan(0.5));
    await stream(tester, chat.c, answerPieces().skip(80).take(20), (i) {
      expect(gap(p), lessThan(0.5));
      final b = bottoms(tester);
      expect(b.lastLine, lessThanOrEqualTo(b.composerTop + 0.5));
      expect(b.composerTop, lessThan(844 - 300));
    });
    chat.c.dispose();
  });

  testWidgets(
    'the keyboard: a slow drag up from the end is the person\'s, whatever the inset does',
    variant: TargetPlatformVariant.only(TargetPlatform.iOS),
    (tester) async {
      final chat = await pumpStreamingChat(tester);
      final p = transcript(tester);
      await stream(tester, chat.c, answerPieces().take(200), (_) {});
      chat.c.events([
        {'type': 'final', 'text': answerPieces().take(200).join()},
      ]);
      chat.c.status('ready');
      await tester.pumpAndSettle();
      tester.view.viewInsets = const FakeViewPadding(bottom: 300 * 2);
      addTearDown(tester.view.resetViewInsets);
      await tester.pumpAndSettle();
      expect(gap(p), lessThan(0.5));
      final start = p.pixels;
      // A finger moving a pixel a frame, while the keyboard's inset moves the viewport by half a
      // pixel from frame to frame (as an iOS keyboard does): each move is smaller than the bounce
      // allowance, each frame changes the viewport's size.
      final finger = await tester.startGesture(
        tester.getCenter(find.byType(MessageList)),
        kind: PointerDeviceKind.touch,
      );
      for (var i = 0; i < 60; i++) {
        await finger.moveBy(const Offset(0, 1));
        tester.view.viewInsets = FakeViewPadding(bottom: 600.0 + i % 2);
        await tester.pump(const Duration(milliseconds: 8));
      }
      await finger.up();
      final moved = start - p.pixels;
      expect(moved, greaterThan(30), reason: 'the drag did not move the transcript');
      // Let go: the inset still moves, and what they moved up to stays.
      for (var i = 0; i < 30; i++) {
        tester.view.viewInsets = FakeViewPadding(bottom: 600.0 + i % 2);
        await tester.pump(const Duration(milliseconds: 16));
      }
      await tester.pumpAndSettle();
      expect(gap(p), greaterThan(30), reason: 'pulled back to the end');
      // They read: what arrives next leaves them where they are.
      final at = p.pixels;
      chat.c.status('running');
      await tester.pump();
      await stream(tester, chat.c, answerPieces().take(20), (i) {
        expect(p.pixels, closeTo(at, 0.5), reason: 'piece $i moved the view');
      });
      chat.c.dispose();
    },
  );

  testWidgets('320 px: followed in every frame, nothing overflows', (tester) async {
    final chat = await pumpStreamingChat(tester, size: const Size(320, 640));
    final p = transcript(tester);
    chat.notifications.clear();
    await stream(tester, chat.c, answerPieces(), (i) {
      expect(gap(p), lessThan(0.5), reason: 'piece $i drawn away from the end');
      final b = bottoms(tester);
      expect(b.lastLine, lessThanOrEqualTo(b.composerTop + 0.5));
    });
    expect(chat.notifications, isEmpty);
    expect(tester.takeException(), isNull);
    chat.c.dispose();
  });

  testWidgets('a conversation opened is shown at its end in its first frame', (tester) async {
    final chat = await pumpStreamingChat(tester, size: const Size(390, 420), second: false);
    final p = transcript(tester);
    expect(p.maxScrollExtent, greaterThan(0));
    expect(gap(p), lessThan(0.5));
    chat.c.dispose();
  });

  test('followsAfterScroll: the web rule', () {
    const end = ScrollMeasure(scrollTop: 1000, scrollHeight: 1800, clientHeight: 800);
    // A move up beyond 2 px leaves the end; 2 px or less does not (a bounce, rounding).
    expect(
      followsAfterScroll(
        true,
        end,
        const ScrollMeasure(scrollTop: 997, scrollHeight: 1800, clientHeight: 800),
      ),
      isFalse,
    );
    expect(
      followsAfterScroll(
        true,
        end,
        const ScrollMeasure(scrollTop: 998.5, scrollHeight: 1800, clientHeight: 800),
      ),
      isTrue,
    );
    // A move down to within 80 px of the end follows again; further away it does not.
    const up = ScrollMeasure(scrollTop: 500, scrollHeight: 1800, clientHeight: 800);
    expect(
      followsAfterScroll(
        false,
        up,
        const ScrollMeasure(scrollTop: 930, scrollHeight: 1800, clientHeight: 800),
      ),
      isTrue,
    );
    expect(
      followsAfterScroll(
        false,
        up,
        const ScrollMeasure(scrollTop: 900, scrollHeight: 1800, clientHeight: 800),
      ),
      isFalse,
    );
    // The content changed size since: the move is the layout's.
    expect(
      followsAfterScroll(
        true,
        end,
        const ScrollMeasure(scrollTop: 500, scrollHeight: 1700, clientHeight: 800),
      ),
      isTrue,
    );
    // Coming back from beyond the end (a bounce) is not a move up.
    expect(
      followsAfterScroll(
        true,
        const ScrollMeasure(scrollTop: 1040, scrollHeight: 1800, clientHeight: 800),
        end,
      ),
      isTrue,
    );
    expect(endGap(up), 500);
  });
}
