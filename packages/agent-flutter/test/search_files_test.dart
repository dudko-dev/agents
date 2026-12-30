// The files' search over the folder tree: a match shows its row and folder, its preview opens
// under that row, what the agent writes meanwhile moves nothing, and clearing gives the tree back
// as it was left. The geometry is read frame by frame (16 ms).

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'files_tree_test.dart' show expectSmooth, folder, frame, preview, row, workspace;
import 'helpers/search_harness.dart';

String _two(int i) => i.toString().padLeft(2, '0');

/// Three folders and files beside them; `needle` is in the name of one file and in the text of
/// every seventh file of `beta` and of [matches] root files.
Map<String, String> _tree({int matches = 0}) => {
  for (var i = 0; i < 8; i++) '/alpha/a-${_two(i)}.txt': 'x',
  for (var i = 0; i < 16; i++) '/beta/b-${_two(i)}.txt': i % 7 == 0 ? 'a needle here' : 'x',
  for (var i = 0; i < 20; i++) '/root-${_two(i)}.txt': i < matches ? 'needle and hay' : 'x',
  '/gamma/deep/needle-notes.md': '# Notes\n\nplain\n\nwords',
  '/gamma/newest.txt': 'x',
};

Finder _result(String path) => find.byKey(ValueKey('file-result-$path'));
final _results = find.byKey(const ValueKey('file-search-results'));
final _field = find.byKey(const ValueKey('file-search'));

/// Let the store's reads, the search's pauses and the movement end.
Future<void> _settle(WidgetTester tester, {int frames = 20}) async {
  for (var i = 0; i < frames; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Future<void> _pump(
  WidgetTester tester,
  WorkspaceFiles files, {
  Size size = const Size(360, 560),
  FilesViewState? view,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: FilesPanel(files: files, view: view),
      ),
    ),
  );
  await _settle(tester);
}

Future<void> _search(WidgetTester tester, String query) async {
  await tester.tap(_field);
  await tester.enterText(_field, query);
  await _settle(tester);
}

Future<void> _clear(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('file-search-clear')));
  await tester.pump();
}

ScrollPosition _position(WidgetTester tester) => tester
    .state<ScrollableState>(
      find.descendant(of: find.byType(FilesList), matching: find.byType(Scrollable)).first,
    )
    .position;

/// The rows of results wholly in view, each with where it is.
Map<String, double> _shown(WidgetTester tester) {
  final list = tester.getRect(_results);
  return {
    for (final e in find.byType(ChatPressable).evaluate())
      if (e.widget.key case ValueKey<String>(:final value) when value.startsWith('file-result-'))
        if (tester.getRect(find.byWidget(e.widget)) case final r
            when r.top >= list.top && r.bottom <= list.bottom)
          value: r.top,
  };
}

Future<List<T>> _sample<T>(WidgetTester tester, T Function() read, {int frames = 40}) async {
  final out = <T>[read()];
  for (var i = 0; i < frames; i++) {
    if (i % 4 == 0) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
    }
    await tester.pump(frame);
    out.add(read());
  }
  return out;
}

/// A file written as the agent writes it, while the panel shows.
Future<void> _write(WidgetTester tester, WorkspaceFiles files, String path, String text) async {
  await tester.runAsync(() async {
    await files.vfs.write(path, text);
    await files.refresh();
  });
}

void main() {
  testWidgets('a match shows its row and folder; clearing gives the tree back as it was left', (
    tester,
  ) async {
    final files = await workspace(tester, _tree());
    final view = FilesViewState();
    await _pump(tester, files, view: view);
    // The person closes one folder, opens another and scrolls.
    await tester.tap(folder('/gamma'));
    await tester.pumpAndSettle();
    await tester.tap(folder('/alpha'));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(FilesList), const Offset(0, -220));
    await tester.pumpAndSettle();
    final folders = view.openFolders;
    final scrolled = _position(tester).pixels;
    final at = tester.getTopLeft(row('/alpha/a-06.txt')).dy;

    await _search(tester, 'needle');
    expect(find.text('By name · 1'), findsOneWidget);
    expect(find.text('In the text · 3'), findsOneWidget);
    // A file of a closed folder is shown with its folder, whole.
    final named = _result('/gamma/deep/needle-notes.md');
    final line = find.descendant(of: named, matching: find.text('gamma/deep', findRichText: true));
    expect(line, findsOneWidget);
    expect(
      tester.renderObject<RenderBox>(line).size.width,
      greaterThanOrEqualTo(tester.renderObject<RenderBox>(line).getMaxIntrinsicWidth(100) - 0.5),
    );
    expect(marked(tester, const ValueKey('file-result-/gamma/deep/needle-notes.md')), ['needle']);

    await _clear(tester);
    // From the first frame it is seen in, the tree is where it was.
    final back = await _sample(tester, () => tester.getTopLeft(row('/alpha/a-06.txt')).dy);
    for (final y in back) {
      expect(y, moreOrLessEquals(at, epsilon: 0.5), reason: '$back');
    }
    expect(view.openFolders, folders);
    expect(_position(tester).pixels, moreOrLessEquals(scrolled, epsilon: 0.5));
    expect(tester.widget<EditableText>(find.byType(EditableText)).controller.text, isEmpty);
  });

  testWidgets('files written while a search is on: the tree comes back with the same rows under '
      'the eye', (tester) async {
    final files = await workspace(tester, _tree());
    await _pump(tester, files);
    await tester.tap(folder('/alpha'));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(FilesList), const Offset(0, -220));
    await tester.pumpAndSettle();
    final at = tester.getTopLeft(row('/alpha/a-06.txt')).dy;
    await _search(tester, 'needle');
    await _write(tester, files, '/alpha/a-00a.txt', 'new');
    await _write(tester, files, '/alpha/a-00b.txt', 'new');
    await _settle(tester);
    await _clear(tester);
    await _settle(tester);
    expect(tester.getTopLeft(row('/alpha/a-06.txt')).dy, moreOrLessEquals(at, epsilon: 0.5));
  });

  testWidgets('a tree nobody touched does not go to a file written while a search is on, and '
      'what was deleted does not fold away on return', (tester) async {
    final files = await workspace(tester, _tree());
    await _pump(tester, files);
    await _search(tester, 'needle');
    await tester.runAsync(() async {
      await files.vfs.delete('/gamma/newest.txt');
      await files.vfs.write('/zz-newest.txt', 'new');
      await files.refresh();
    });
    await _settle(tester);
    await _clear(tester);
    double top() => tester.getTopLeft(row('/root-00.txt')).dy;
    final back = await _sample(tester, top);
    expect(_position(tester).pixels, 0);
    expect({...back}.length, 1, reason: '$back');
  });

  testWidgets('a result\'s preview opens under its row, one at a time, and closes the same way', (
    tester,
  ) async {
    final files = await workspace(tester, _tree());
    await _pump(tester, files, size: const Size(360, 900));
    await _search(tester, 'needle');
    double top(String path) => tester.getTopLeft(_result(path)).dy;

    final below = top('/beta/b-07.txt');
    await tester.tap(_result('/beta/b-00.txt'));
    final opening = await _sample(tester, () => top('/beta/b-07.txt'));
    await _settle(tester);
    expect(preview('/beta/b-00.txt'), findsOneWidget);
    final gap =
        tester.getTopLeft(preview('/beta/b-00.txt')).dy -
        tester.getBottomLeft(_result('/beta/b-00.txt')).dy;
    expect(gap, inInclusiveRange(0, 12));
    // The next row is under the preview, and got there frame by frame.
    expect(top('/beta/b-07.txt'), greaterThan(tester.getBottomLeft(preview('/beta/b-00.txt')).dy));
    expect(top('/beta/b-07.txt'), greaterThan(below + 60));
    expectSmooth([...opening, top('/beta/b-07.txt')], reason: 'opening');

    // Another one: the first closes, the pressed row stays under the pointer.
    final held = top('/beta/b-07.txt');
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: tester.getCenter(_result('/beta/b-07.txt')));
    addTearDown(mouse.removePointer);
    await tester.tap(_result('/beta/b-07.txt'));
    final ys = await _sample(tester, () => top('/beta/b-07.txt'));
    await _settle(tester);
    for (final y in ys) {
      expect(y, moreOrLessEquals(held, epsilon: 1), reason: '$ys');
    }
    expect(preview('/beta/b-00.txt'), findsNothing);
    expect(preview('/beta/b-07.txt'), findsOneWidget);
    await mouse.moveTo(const Offset(500, 850));
    await _settle(tester);

    // Closed by its button, frame by frame; a press on the row closes it too.
    double under() => top('/beta/b-14.txt');
    await tester.tap(find.byTooltip('Close the preview'));
    final closing = await _sample(tester, under);
    expectSmooth(closing, reason: 'closing');
    await _settle(tester);
    expect(preview('/beta/b-07.txt'), findsNothing);
    await tester.tap(_result('/beta/b-07.txt'));
    await _settle(tester);
    expect(preview('/beta/b-07.txt'), findsOneWidget);
    await tester.tap(_result('/beta/b-07.txt'));
    await _settle(tester);
    expect(preview('/beta/b-07.txt'), findsNothing);
  });

  testWidgets('the last result in view: its preview is brought into view', (tester) async {
    final files = await workspace(tester, _tree(matches: 14));
    await _pump(tester, files);
    await _search(tester, 'needle');
    final path = _shown(tester).keys.last.substring('file-result-'.length);
    await tester.tap(_result(path));
    await _settle(tester);
    final list = tester.getRect(_results);
    expect(tester.getTopLeft(preview(path)).dy + 40, lessThan(list.bottom));
    expect(tester.getTopLeft(_result(path)).dy, greaterThanOrEqualTo(list.top - 0.5));
  });

  for (final open in [true, false]) {
    testWidgets('a file written while a search is on moves nothing '
        '(${open ? 'a preview open, scrolled' : 'at the top, nobody at the list'})', (
      tester,
    ) async {
      final files = await workspace(tester, _tree(matches: 14));
      await _pump(tester, files);
      await _search(tester, 'needle');
      if (open) {
        await tester.drag(_results, const Offset(0, -200));
        await _settle(tester);
        final path = _shown(tester).keys.elementAt(1).substring('file-result-'.length);
        await tester.tap(_result(path));
        await _settle(tester);
        expect(preview(path), findsOneWidget);
      }
      final before = _shown(tester);
      expect(before.length, greaterThan(open ? 1 : 3));
      final shownPreview = find.byType(FilePreview);
      final previewAt = open ? tester.getRect(shownPreview) : null;

      // One that sorts first by name, one that sorts first by its text.
      await _write(tester, files, '/aaa-needle.txt', 'x');
      await _write(tester, files, '/aaa-other.txt', 'a needle too');
      final frames = await _sample(
        tester,
        () => (_shown(tester), open ? tester.getRect(shownPreview) : null),
        frames: 80,
      );
      for (final (now, shown) in frames) {
        for (final MapEntry(:key, :value) in before.entries) {
          expect(now[key], isNotNull, reason: key);
          expect(now[key], moreOrLessEquals(value, epsilon: 1), reason: key);
        }
        if (open) {
          expect(shown!.top, moreOrLessEquals(previewAt!.top, epsilon: 1));
          expect(shown.height, moreOrLessEquals(previewAt.height, epsilon: 1));
        }
      }
      final typed = find.descendant(
        of: _field,
        matching: find.byType(EditableText),
        matchRoot: true,
      );
      expect(tester.widget<EditableText>(typed).controller.text, 'needle');
      // They are under what was there, past a line.
      _position(tester).jumpTo(_position(tester).maxScrollExtent);
      await _settle(tester);
      _position(tester).jumpTo(_position(tester).maxScrollExtent);
      await _settle(tester);
      final rule = tester.getTopLeft(find.byKey(const ValueKey('search-late'))).dy;
      for (final path in ['/aaa-needle.txt', '/aaa-other.txt']) {
        expect(tester.getTopLeft(_result(path)).dy, greaterThan(rule), reason: path);
      }
    });
  }

  testWidgets('a result\'s file deleted by the agent folds away; what is read stays put', (
    tester,
  ) async {
    final files = await workspace(tester, _tree(matches: 14));
    await _pump(tester, files);
    await _search(tester, 'needle');
    await tester.drag(_results, const Offset(0, -200));
    await _settle(tester);
    final keys = _shown(tester).keys.toList();
    final kept = keys[1];
    final at = _shown(tester)[kept]!;
    await tester.runAsync(() async {
      await files.vfs.delete('/beta/b-00.txt');
      await files.refresh();
    });
    final ys = await _sample(tester, () => _shown(tester)[kept], frames: 60);
    for (final y in ys) {
      expect(y, moreOrLessEquals(at, epsilon: 1), reason: '$ys');
    }
    expect(_result('/beta/b-00.txt'), findsNothing);
  });

  for (final (name, motion, ios) in [
    ('AgentChat.motion reduced', AgentMotion.reduced, false),
    ('AgentChat.motion none', AgentMotion.none, false),
    ('iOS Reduce Motion', AgentMotion.auto, true),
  ]) {
    testWidgets('$name: results and their preview change without travel', (tester) async {
      if (ios) {
        tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(
          reduceMotion: true,
        );
        addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
      }
      final h = await SearchHarness.pump(tester, files: true, motion: motion);
      await h.search(tester, 'file-search', 'warehouse');
      double top() => tester.getTopLeft(_result('/reports/stock.md')).dy;
      final from = top();
      await tester.tap(_result('/warehouse/list.csv'));
      final opening = await _sample(tester, top);
      await h.settle(tester);
      expect(top(), greaterThan(from + 40));
      expect({...opening, top()}.length, 2, reason: 'opening: $opening');
      await tester.tap(find.byTooltip('Close the preview'));
      final closing = await _sample(tester, top);
      expect({...closing}.length, lessThanOrEqualTo(2), reason: 'closing: $closing');
      expect(top(), moreOrLessEquals(from, epsilon: 0.5));
      // Typing on: the row by name goes and the others are up at once.
      await tester.enterText(_field, 'warehouse boxes');
      final typed = await _sample(tester, top, frames: 60);
      await h.settle(tester);
      expect(_result('/warehouse/list.csv'), findsNothing);
      expect({...typed, top()}.length, 2, reason: 'typing: $typed');
    });
  }

  testWidgets('typing on: result rows fold away and the others move up frame by frame', (
    tester,
  ) async {
    final files = await workspace(tester, _tree());
    await _pump(tester, files, size: const Size(360, 900));
    await _search(tester, 'needle');
    double top() => tester.getTopLeft(_result('/beta/b-00.txt')).dy;
    final from = top();
    // Only texts have "here": the result by name above goes.
    await tester.enterText(_field, 'needle here');
    final ys = await _sample(tester, top, frames: 60);
    await _settle(tester);
    expect(_result('/gamma/deep/needle-notes.md'), findsNothing);
    expect(top(), lessThan(from - 30));
    expectSmooth([...ys, top()], reason: 'a row moving up');
  });
}
