// The search moves rather than jumps: the geometry and the opacity are read frame by frame (16 ms)
// while results change, arrive late, replace the list and give it back, and while a result's
// message is scrolled to - and again where the system asks for no movement.

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/widgets/flip_column.dart';
import 'package:dudko_agent_flutter/src/widgets/reveal.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/search_harness.dart';

const _frame = Duration(milliseconds: 16);

String _id(int i) => 'chat-${i.toString().padLeft(3, '0')}';

ChatSearchHit _hit(int i) =>
    ChatSearchHit(chatId: _id(i), title: 'Chat $i', updatedAt: 1000000 - i);

ChatRecord _chat(int i) =>
    ChatRecord.header(id: _id(i), title: 'Listed $i', createdAt: i, updatedAt: 1000000 - i);

/// A list of chats whose search the test answers itself: [answer] for what each query finds.
class _Panel {
  final out = <String, StreamController<ChatSearchResults>>{};
  Widget widget({List<ChatRecord> chats = const [], Widget? child}) => ChatHistoryList(
    chats: chats,
    activeId: null,
    onSelect: (_) {},
    onNew: () {},
    chatSearch: (q) => (out[q] = StreamController<ChatSearchResults>()).stream,
  );

  void answer(String q, Iterable<int> ids, {bool done = true}) {
    out[q]!.add(ChatSearchResults(inTitle: [for (final i in ids) _hit(i)], done: done));
    if (done) unawaited(out[q]!.close());
  }
}

Future<void> _type(WidgetTester tester, String text) async {
  await tester.enterText(find.byKey(const ValueKey('chat-search')), text);
  // The pause before a search starts.
  await tester.pump(const Duration(milliseconds: 160));
}

RenderFlipColumn _column(WidgetTester tester) =>
    tester.renderObject<RenderFlipColumn>(find.byType(FlipColumn));

/// Where each row is on the screen, the fading ones left out.
Map<String, double> _tops(WidgetTester tester) {
  final column = _column(tester);
  final origin = column.localToGlobal(Offset.zero).dy;
  return {
    for (final MapEntry(:key, :value) in column.debugRows.entries)
      if (!value.leaving) key: origin + value.top,
  };
}

/// [frames] frames on, what [read] gives at each.
Future<List<T>> _sample<T>(WidgetTester tester, T Function() read, {int frames = 24}) async {
  final out = [read()];
  for (var i = 0; i < frames; i++) {
    await tester.pump(_frame);
    out.add(read());
  }
  return out;
}

double _step(List<double> at) =>
    [for (var i = 1; i < at.length; i++) (at[i] - at[i - 1]).abs()].fold(0, math.max);

double _fade(WidgetTester tester, Finder of) => tester
    .widget<FadeTransition>(
      find.ancestor(of: of, matching: find.byType(FadeTransition, skipOffstage: false)).first,
    )
    .opacity
    .value;

/// Long enough for every movement to end, while a search that has not ended keeps its spinner.
Future<void> _rest(WidgetTester tester) => _sample(tester, () => 0, frames: 30);

/// How strongly the found message is tinted now.
double _light(WidgetTester tester) {
  final frame = find.byWidgetPredicate(
    (w) => w is MessageFrame && w.id == 'msg-11',
    skipOffstage: false,
  );
  if (frame.evaluate().isEmpty) return 0;
  final box = tester.widget<DecoratedBox>(
    find
        .descendant(
          of: frame,
          matching: find.byType(DecoratedBox, skipOffstage: false),
          skipOffstage: false,
        )
        .first,
  );
  return (box.decoration as BoxDecoration).color?.a ?? 0;
}

void _reduceMotion(WidgetTester tester) {
  tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(
    disableAnimations: true,
    reduceMotion: true,
  );
  addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
}

void main() {
  testWidgets('typing on: rows that stay slide to their places, gone rows fade', (tester) async {
    final panel = _Panel();
    await pumpPanel(tester, panel.widget());
    await _type(tester, 'a');
    panel.answer('a', [for (var i = 0; i < 12; i++) i]);
    await tester.pumpAndSettle();
    final element = tester.element(find.byKey(ValueKey('chat-result-${_id(8)}')));
    final before = _tops(tester);
    await _type(tester, 'ab');
    // What is shown stays until the new results are there.
    expect(_tops(tester), before);
    panel.answer('ab', [1, 4, 8]);
    await tester.pump();
    final frames = await _sample(tester, () => (_tops(tester), _column(tester).debugRows));
    final after = frames.last.$1;
    for (final (row, i) in [(_id(1), 1), (_id(4), 4), (_id(8), 8)]) {
      final path = [for (final f in frames) f.$1[row]!];
      final way = before[row]! - after[row]!;
      expect(way, greaterThan(30), reason: 'row $i moves up');
      expect(path.first, before[row], reason: 'starts where it was');
      // Never back, never a leap: no frame takes more than a third of the way.
      for (var k = 1; k < path.length; k++) {
        expect(path[k], lessThanOrEqualTo(path[k - 1] + 0.01));
      }
      expect(_step(path), lessThan(way * 0.34), reason: 'row $i: $path');
      debugPrint('row $i: ${way.round()} px, largest frame ${_step(path).toStringAsFixed(1)} px');
    }
    // The row is the same element: it moved, it was not built anew.
    expect(tester.element(find.byKey(ValueKey('chat-result-${_id(8)}'))), same(element));
    // A gone row fades over several frames where it was.
    final gone = [for (final f in frames) f.$2[_id(0)]?.opacity ?? 0.0];
    expect(gone.where((o) => o > 0.02 && o < 0.98).length, greaterThan(2), reason: '$gone');
    expect(gone.last, 0);
    // The heading stays lit through it, its count changed.
    expect([for (final f in frames) f.$2['section:title']!.opacity], everyElement(1.0));
    expect(find.text('In the title · 3'), findsOneWidget);
  });

  testWidgets('results that arrive late do not push the row under the pointer or the keyboard', (
    tester,
  ) async {
    for (final keyboard in [false, true]) {
      for (final many in [true, false]) {
        final panel = _Panel();
        await pumpPanel(tester, panel.widget());
        await _type(tester, 'a');
        final first = [for (var i = 10; i < (many ? 40 : 14); i++) i];
        panel.answer('a', first, done: false);
        await _rest(tester);
        final row = find.byKey(ValueKey('chat-result-${_id(12)}'));
        TestGesture? mouse;
        if (keyboard) {
          for (var i = 0; i < 3; i++) {
            await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
            await _rest(tester);
          }
          expect(focusedKey(), ValueKey('chat-result-${_id(12)}'));
        } else {
          mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
          await mouse.addPointer(location: Offset.zero);
          await mouse.moveTo(tester.getCenter(row));
          await tester.pump();
        }
        final at = tester.getTopLeft(row).dy;
        // Five more, newer: they go above.
        panel.answer('a', [0, 1, 2, 3, 4, ...first]);
        await tester.pump();
        final path = await _sample(tester, () => tester.getTopLeft(row).dy);
        expect(
          path,
          everyElement(closeTo(at, 0.5)),
          reason: 'keyboard $keyboard, many $many: $path',
        );
        await mouse?.removePointer();
        await tester.pumpWidget(const SizedBox());
      }
    }
  });

  testWidgets('the list and the results cross-fade: the panel is never faint, and the list comes '
      'back where it was', (tester) async {
    final panel = _Panel();
    await pumpPanel(tester, panel.widget(chats: [for (var i = 0; i < 40; i++) _chat(i)]));
    await tester.drag(find.byKey(ValueKey('history-${_id(5)}')), const Offset(0, -300));
    await tester.pumpAndSettle();
    final list = find.byKey(ValueKey('history-${_id(12)}'));
    final was = tester.getTopLeft(list).dy;
    (double, double) read() {
      final results = find.byKey(const ValueKey('chat-search-results'), skipOffstage: false);
      final old = find.byType(ListView, skipOffstage: false);
      return (_fade(tester, old), results.evaluate().isEmpty ? 0 : _fade(tester, results));
    }

    await _type(tester, 'a');
    panel.answer('a', [1, 2, 3]);
    await tester.pump();
    final there = await _sample(tester, read, frames: 14);
    for (final (l, r) in there) {
      expect(l + r, greaterThan(0.99), reason: '$there');
    }
    expect(there.where((f) => f.$2 > 0.02 && f.$2 < 0.98).length, greaterThan(4));
    expect(there.last, (0.0, 1.0));
    // Another letter: the results stay as they are, the list never shows through.
    await tester.enterText(find.byKey(const ValueKey('chat-search')), 'ab');
    final between = await _sample(tester, read, frames: 14);
    panel.answer('ab', [1, 2]);
    between.addAll(await _sample(tester, read, frames: 14));
    expect(between, everyElement((0.0, 1.0)));
    // Cleared: back the same way, at the scroll place it had.
    await tester.tap(find.byKey(const ValueKey('chat-search-clear')));
    await tester.pump();
    final back = await _sample(tester, read, frames: 14);
    for (final (l, r) in back) {
      expect(l + r, greaterThan(0.99), reason: '$back');
    }
    expect(back.last, (1.0, 0.0));
    expect(tester.getTopLeft(list).dy, was);
  });

  testWidgets('the field does not move its text when the clear button comes', (tester) async {
    final panel = _Panel();
    await pumpPanel(tester, panel.widget());
    final field = find.byKey(const ValueKey('chat-search'));
    final was = tester.getRect(field);
    final box = tester.getRect(find.byKey(const ValueKey('chat-search-box')));
    await _type(tester, 'a');
    panel.answer('a', [1]);
    await tester.pumpAndSettle();
    expect(tester.getRect(field), was);
    expect(tester.getRect(find.byKey(const ValueKey('chat-search-box'))), box);
  });

  testWidgets('a found message is scrolled to smoothly, its light comes and goes', (tester) async {
    final h = await SearchHarness.pump(tester, long: true);
    // The conversation is open at its end first: the message is far above.
    await tester.tap(find.byKey(const ValueKey('history-$chatC')));
    await h.settle(tester);
    await h.search(tester, 'chat-search', 'pangolin');
    final transcript = find.byType(MessageList);
    ScrollPosition position() => tester
        .state<ScrollableState>(
          find.descendant(of: transcript, matching: find.byType(Scrollable)).first,
        )
        .position;
    final end = position().pixels;
    expect(end, position().maxScrollExtent);
    double seen() =>
        _fade(tester, find.descendant(of: transcript, matching: find.byType(ListView)));
    await tester.tap(find.byKey(const ValueKey('chat-result-$chatC')));
    final frames = await _sample(
      tester,
      () => (position().pixels, seen(), _light(tester)),
      frames: 170,
    );
    final view = position().viewportDimension;
    final target = position().pixels;
    expect((end - target).abs(), greaterThan(view * 3), reason: 'it was far');
    // While it is seen, no frame takes it further than a fifth of the view; the one jump there
    // is to near the place is made while it is not.
    var largest = 0.0;
    var hidden = 0;
    for (var i = 1; i < frames.length; i++) {
      final d = (frames[i].$1 - frames[i - 1].$1).abs();
      if (frames[i - 1].$2 > 0.25 && frames[i].$2 > 0.25) {
        largest = math.max(largest, d);
      } else if (d > view * 0.2) {
        hidden++;
      }
    }
    debugPrint(
      'reveal: ${(end - target).round()} px away, view ${view.round()} px, largest seen frame '
      '${largest.toStringAsFixed(1)} px',
    );
    expect(largest, lessThan(view * 0.2), reason: '${frames.map((f) => f.$1.round()).toList()}');
    expect(hidden, lessThanOrEqualTo(1));
    final glow = [for (final f in frames) f.$3];
    expect(glow.first, 0);
    expect(glow.reduce(math.max), closeTo(0.22, 0.005));
    expect(glow.last, 0);
    expect(
      [for (var i = 1; i < glow.length; i++) (glow[i] - glow[i - 1]).abs()].reduce(math.max),
      lessThan(0.04),
    );
    final message = find.descendant(
      of: transcript,
      matching: find.textContaining('pangolin lives here', findRichText: true),
    );
    expect(message.hitTestable(), findsOneWidget);
    // A later frame stays put: nothing pulls the view back to the end.
    await h.settle(tester);
    expect(position().pixels, closeTo(target, 0.5));
  });

  testWidgets('reduced motion: rows, panels and the found message change at once', (tester) async {
    _reduceMotion(tester);
    final panel = _Panel();
    await pumpPanel(tester, panel.widget());
    await _type(tester, 'a');
    panel.answer('a', [for (var i = 0; i < 12; i++) i]);
    await tester.pumpAndSettle();
    await _type(tester, 'ab');
    panel.answer('ab', [1, 4, 8]);
    await tester.pump();
    await tester.pump(_frame);
    final path = await _sample(tester, () => (_tops(tester), _column(tester).debugRows.length));
    expect(path.map((f) => f.$1.toString()).toSet(), hasLength(1), reason: 'no slide');
    // The three rows and the heading: the gone ones are gone.
    expect(path.map((f) => f.$2).toSet(), {4});
  });

  testWidgets('reduced motion: opening a result jumps to the message, without gliding', (
    tester,
  ) async {
    _reduceMotion(tester);
    final h = await SearchHarness.pump(tester, long: true);
    await tester.tap(find.byKey(const ValueKey('history-$chatC')));
    await h.settle(tester);
    await h.search(tester, 'chat-search', 'pangolin');
    ScrollPosition position() => tester
        .state<ScrollableState>(
          find.descendant(of: find.byType(MessageList), matching: find.byType(Scrollable)).first,
        )
        .position;
    await tester.tap(find.byKey(const ValueKey('chat-result-$chatC')));
    final path = await _sample(tester, () => position().pixels.roundToDouble(), frames: 30);
    expect(path.toSet().length, 2, reason: '$path');
    // The tint is a fade, not a movement: it is still seen for its time.
    await tester.pump(const Duration(milliseconds: 500));
    expect(_light(tester), greaterThan(0.2));
  });

  testWidgets('five hundred results: a screenful is built, frames of the movement are cheap', (
    tester,
  ) async {
    final panel = _Panel();
    await pumpPanel(tester, panel.widget());
    await _type(tester, 'a');
    panel.answer('a', [for (var i = 0; i < 500; i++) i]);
    await tester.pumpAndSettle();
    expect(find.text('In the title · 500'), findsOneWidget);
    expect(_column(tester).debugRows.length, lessThanOrEqualTo(61));
    await _type(tester, 'ab');
    panel.answer('ab', [for (var i = 1; i < 500; i += 2) i]);
    await tester.pump();
    final times = <double>[];
    for (var i = 0; i < 20; i++) {
      final clock = Stopwatch()..start();
      await tester.pump(_frame);
      times.add(clock.elapsedMicroseconds / 1000);
    }
    times.sort();
    debugPrint(
      '500 results, debug test build: frames median ${times[10].toStringAsFixed(2)} ms, '
      'worst ${times.last.toStringAsFixed(2)} ms',
    );
    expect(times[10], lessThan(16));
    // Scrolled to the end of what is built: more come.
    await tester.drag(find.byKey(const ValueKey('chat-search-results')), const Offset(0, -5000));
    await tester.pumpAndSettle();
    expect(_column(tester).debugRows.length, greaterThan(61));
  });
}
